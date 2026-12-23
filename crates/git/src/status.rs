//! Branch and change counts for a folder, without ever holding up the caller for long.

use git2::{BranchType, ErrorCode, Repository, StatusOptions};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

/// Where a repository's HEAD is, and what changed when that could be counted in time.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Head {
    /// Branch name, or the short commit id when no branch is checked out.
    pub name: String,
    /// No branch is checked out.
    pub detached: bool,
    /// `None` when counting takes too long (very large repositories).
    pub changes: Option<Changes>,
}

/// Differences from the last commit and from the upstream branch.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Changes {
    /// Changed, staged or untracked files (an untracked folder counts once).
    pub files: usize,
    /// Commits not pushed yet.
    pub ahead: usize,
    /// Upstream commits not merged yet.
    pub behind: usize,
}

/// After a slow count, the next one waits this many times as long as it took.
const BACK_OFF: u32 = 10;

#[derive(Debug, Default)]
struct Job {
    running: bool,
    /// Counting was slow: not again before this.
    not_before: Option<Instant>,
}

#[derive(Debug, Default)]
struct Jobs {
    by_repo: Mutex<HashMap<PathBuf, Job>>,
    finished: Condvar,
}

impl Jobs {
    fn lock(&self) -> MutexGuard<'_, HashMap<PathBuf, Job>> {
        self.by_repo.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Reads repository status with a time limit and at most one count per repository at once.
#[derive(Debug, Clone, Default)]
pub struct StatusReader {
    jobs: Arc<Jobs>,
}

impl StatusReader {
    /// The repository around `dir`, if there is one. Blocks for about `limit` at most while
    /// counting; a count that takes longer finishes in the background and is dropped.
    #[must_use]
    pub fn read(&self, dir: &Path, limit: Duration) -> Option<Head> {
        let repo = Repository::discover(dir).ok()?;
        let (name, detached) = head_name(&repo)?;
        let changes = if repo.is_bare() {
            None
        } else {
            self.count(repo.path().to_owned(), limit)
        };
        Some(Head {
            name,
            detached,
            changes,
        })
    }

    fn count(&self, repo: PathBuf, limit: Duration) -> Option<Changes> {
        let deadline = Instant::now() + limit;
        // Another pane may be counting: its answer can predate this command, so wait and
        // count again.
        let mut jobs = self.jobs.lock();
        while jobs.get(&repo).is_some_and(|j| j.running) {
            let left = deadline.checked_duration_since(Instant::now())?;
            jobs = self
                .jobs
                .finished
                .wait_timeout(jobs, left)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
        let job = jobs.entry(repo.clone()).or_default();
        if job.not_before.is_some_and(|t| Instant::now() < t) {
            return None;
        }
        job.running = true;
        drop(jobs);

        let (send, receive) = std::sync::mpsc::sync_channel(1);
        let shared = Arc::clone(&self.jobs);
        let key = repo.clone();
        let spawned = std::thread::Builder::new()
            .name("git-status".to_owned())
            .spawn(move || {
                let started = Instant::now();
                let _ = send.send(count_changes(&repo).ok());
                let took = started.elapsed();
                let mut jobs = shared.lock();
                if took > limit {
                    let job = jobs.entry(repo).or_default();
                    job.running = false;
                    job.not_before = Some(Instant::now() + took * BACK_OFF);
                } else {
                    jobs.remove(&repo);
                }
                shared.finished.notify_all();
            });
        if spawned.is_err() {
            self.jobs.lock().remove(&key);
            return None;
        }
        let left = deadline.saturating_duration_since(Instant::now());
        receive.recv_timeout(left).ok().flatten()
    }
}

/// Branch name (also of a branch without commits) or short commit id.
pub(crate) fn head_name(repo: &Repository) -> Option<(String, bool)> {
    match repo.head() {
        Ok(head) if repo.head_detached().unwrap_or(false) => {
            let id = head.target()?.to_string();
            Some((id.get(..7)?.to_owned(), true))
        }
        Ok(head) => Some((
            String::from_utf8_lossy(head.shorthand_bytes()).into_owned(),
            false,
        )),
        Err(err) if err.code() == ErrorCode::UnbornBranch => {
            let head = repo.find_reference("HEAD").ok()?;
            let target = String::from_utf8_lossy(head.symbolic_target_bytes()?).into_owned();
            let name = target.strip_prefix("refs/heads/").unwrap_or(&target);
            Some((name.to_owned(), false))
        }
        Err(_) => None,
    }
}

/// O(files in the work tree) stats, plus the commits between HEAD and its upstream.
fn count_changes(git_dir: &Path) -> Result<Changes, git2::Error> {
    let repo = Repository::open(git_dir)?;
    let mut options = StatusOptions::new();
    options
        .include_untracked(true)
        .include_ignored(false)
        .exclude_submodules(true)
        .update_index(false); // never write to the user's repository
    let files = repo.statuses(Some(&mut options))?.len();
    let (ahead, behind) = upstream_distance(&repo).unwrap_or_default();
    Ok(Changes {
        files,
        ahead,
        behind,
    })
}

pub(crate) fn upstream_distance(repo: &Repository) -> Option<(usize, usize)> {
    let head = repo.head().ok()?;
    let branch = repo
        .find_branch(head.shorthand().ok()?, BranchType::Local)
        .ok()?;
    let upstream = branch.upstream().ok()?.get().target()?;
    repo.graph_ahead_behind(head.target()?, upstream).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use git2::{Oid, Signature};
    use std::fs;

    const LIMIT: Duration = Duration::from_secs(20);

    struct Temp(PathBuf);

    impl Temp {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("lumen-git-{}-{name}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn commit(repo: &Repository, file: &str) -> Oid {
        fs::write(repo.workdir().unwrap().join(file), file).unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new(file)).unwrap();
        index.write().unwrap();
        let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
        let who = Signature::now("Test", "test@example.invalid").unwrap();
        let parent = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
        let parents: Vec<_> = parent.iter().collect();
        repo.commit(Some("HEAD"), &who, &who, file, &tree, &parents)
            .unwrap()
    }

    #[test]
    fn lists_local_and_remote_branches_once() {
        let dir = Temp::new("branches");
        assert_eq!(crate::branches(&dir.0), Vec::<String>::new());
        let repo = Repository::init(&dir.0).unwrap();
        let id = commit(&repo, "a");
        let at = repo.find_commit(id).unwrap();
        repo.branch("topic/x", &at, false).unwrap();
        for name in ["topic/x", "only-there"] {
            let name = format!("refs/remotes/origin/{name}");
            repo.reference(&name, id, true, "test").unwrap();
        }
        let names = crate::branches(&dir.0);
        assert_eq!(names.len(), 3, "{names:?}");
        assert!(names.contains(&"topic/x".into()) && names.contains(&"only-there".into()));
    }

    fn read(dir: &Path) -> Option<Head> {
        StatusReader::default().read(dir, LIMIT)
    }

    #[test]
    fn counts_changes_and_distance_from_upstream() {
        let temp = Temp::new("changes");
        let repo = Repository::init(&temp.0).unwrap();
        repo.set_head("refs/heads/main").unwrap();
        assert_eq!(read(&temp.0).unwrap().name, "main"); // no commits yet

        let first = commit(&repo, "a");
        repo.reference("refs/remotes/origin/main", first, true, "test")
            .unwrap();
        repo.remote("origin", "https://example.invalid/x.git")
            .unwrap();
        let mut branch = repo.find_branch("main", BranchType::Local).unwrap();
        branch.set_upstream(Some("origin/main")).unwrap();
        commit(&repo, "b");
        fs::write(temp.0.join("a"), "changed").unwrap();
        fs::create_dir(temp.0.join("new")).unwrap();
        fs::write(temp.0.join("new/x"), "").unwrap();
        fs::write(temp.0.join("new/y"), "").unwrap();

        let head = read(&temp.0.join("new")).unwrap(); // from a subfolder
        assert_eq!((head.name.as_str(), head.detached), ("main", false));
        assert_eq!(
            head.changes,
            Some(Changes {
                files: 2,
                ahead: 1,
                behind: 0
            })
        );
    }

    #[test]
    fn names_a_detached_head_by_commit() {
        let temp = Temp::new("detached");
        let repo = Repository::init(&temp.0).unwrap();
        let id = commit(&repo, "a");
        repo.set_head_detached(id).unwrap();
        let head = read(&temp.0).unwrap();
        assert!(head.detached);
        assert_eq!(head.name, id.to_string()[..7]);
    }

    #[test]
    fn no_repository_is_none() {
        let temp = Temp::new("none");
        assert_eq!(read(&temp.0), None);
    }

    #[test]
    fn out_of_time_gives_the_branch_alone_then_backs_off() {
        let temp = Temp::new("slow");
        let repo = Repository::init(&temp.0).unwrap();
        repo.set_head("refs/heads/main").unwrap();
        commit(&repo, "a");
        let reader = StatusReader::default();
        let head = reader.read(&temp.0, Duration::ZERO).unwrap();
        assert_eq!((head.name.as_str(), head.changes), ("main", None));
        // The count ends in the background and never leaves the repository marked as busy.
        let start = Instant::now();
        while reader.jobs.lock().values().any(|j| j.running) {
            assert!(start.elapsed() < LIMIT, "count never finished");
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(reader.jobs.lock().values().all(|j| j.not_before.is_some()));
    }
}
