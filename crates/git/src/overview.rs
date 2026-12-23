//! Everything the Git panel shows at a glance: the branch, the changed files, and an unfinished
//! merge or rebase with the commands that go on with it.

use crate::GitError;
use crate::status::{head_name, upstream_distance};
use git2::{BranchType, Repository, RepositoryState, Status, StatusOptions};
use lumen_diff::hidden::visible;
use serde::Serialize;
use specta::Type;
use std::path::Path;

/// Most files listed in each group.
const MAX_FILES: usize = 1_000;
/// Longest message handed over to be edited, in bytes.
const MAX_MESSAGE: usize = 64 * 1024;

/// The state of a repository.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
#[serde(rename = "GitOverview")]
pub struct Overview {
    /// The project's top folder.
    pub root: String,
    /// Branch name, or a short commit id when `detached`.
    pub name: String,
    /// No branch is checked out.
    pub detached: bool,
    /// The branch it is compared with, e.g. `origin/main`.
    pub upstream: Option<String>,
    /// Commits not pushed.
    pub ahead: u32,
    /// Commits not pulled.
    pub behind: u32,
    /// Changes that go into the next commit.
    pub staged: Vec<ChangedFile>,
    /// Changes that don't yet.
    pub unstaged: Vec<ChangedFile>,
    /// Files that both sides changed.
    pub conflicts: Vec<Conflict>,
    /// Files left out of the lists because there are too many.
    pub more: u32,
    /// Something unfinished.
    pub operation: Option<Operation>,
    /// The message Git prepared for the commit that ends a merge.
    pub message: Option<String>,
    /// The last commit, which can be changed.
    pub last: Option<LastCommit>,
    /// Commands to run in the terminal.
    pub commands: Commands,
}

/// What happened to a file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum FileState {
    /// It is new.
    New,
    /// Its contents or permissions changed.
    Changed,
    /// It is gone.
    Deleted,
    /// It has another name.
    Renamed,
    /// It became a link, or stopped being one.
    Kind,
}

/// A changed file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    /// Its path in the project. A folder that is new as a whole ends with `/`.
    pub path: String,
    /// The path for the screen, with hidden characters written out.
    pub shown: String,
    /// Its name before, if it was renamed.
    pub from: Option<String>,
    /// What happened to it.
    pub state: FileState,
}

/// A file that both sides changed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    /// Its path in the project.
    pub path: String,
    /// The path for the screen.
    pub shown: String,
    /// It exists on this side.
    pub ours: bool,
    /// It exists on the other side.
    pub theirs: bool,
}

/// An operation that stopped in the middle.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
#[serde(rename = "GitOperation")]
pub enum Operation {
    /// A merge. A commit ends it.
    Merge,
    /// A rebase, which moves commits: "ours" is then the branch they move to.
    Rebase,
    /// Copying a commit.
    CherryPick,
    /// Taking a commit back.
    Revert,
}

/// The last commit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LastCommit {
    /// Its whole message.
    pub message: String,
    /// The upstream branch has it, so changing it needs a forced push.
    pub pushed: bool,
}

/// Commands for the terminal. They are made here from fixed words: a name from the repository
/// never becomes part of one, except a remote's name of plain letters.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
#[serde(rename = "GitCommands")]
pub struct Commands {
    /// Sends the commits.
    pub push: Option<String>,
    /// Gets the others' commits.
    pub pull: Option<String>,
    /// Goes on with the operation.
    pub proceed: Option<String>,
    /// Gives the operation up.
    pub abort: Option<String>,
}

/// Opens the repository around `dir`, with its top folder.
pub(crate) fn open(dir: &Path) -> Result<Repository, GitError> {
    let repo = Repository::discover(dir).map_err(|err| match err.code() {
        git2::ErrorCode::NotFound => GitError::NoRepository,
        _ => err.into(),
    })?;
    if repo.workdir().is_none() {
        return Err(GitError::NoRepository);
    }
    Ok(repo)
}

/// The state of the repository around `dir`. Changes nothing, not even Git's own files.
/// O(files in the project).
///
/// # Errors
/// Fails outside a repository, and for ones that can't be read.
pub fn overview(dir: &Path) -> Result<Overview, GitError> {
    let repo = open(dir)?;
    let (name, detached) = head_name(&repo).ok_or(GitError::NoRepository)?;
    let mut found = Overview {
        root: root(&repo),
        name: visible(&name).into_owned(),
        detached,
        ..Overview::default()
    };
    if let Some((ahead, behind)) = upstream_distance(&repo) {
        found.ahead = small(ahead);
        found.behind = small(behind);
    }
    let branch = (!detached)
        .then(|| repo.find_branch(&name, BranchType::Local).ok())
        .flatten();
    found.upstream = branch
        .and_then(|b| b.upstream().ok())
        .and_then(|b| Some(visible(b.name().ok()?).into_owned()));
    files(&repo, &mut found)?;
    conflicts(&repo, &mut found)?;
    found.operation = match repo.state() {
        RepositoryState::Merge => Some(Operation::Merge),
        RepositoryState::Rebase
        | RepositoryState::RebaseInteractive
        | RepositoryState::RebaseMerge
        | RepositoryState::ApplyMailboxOrRebase => Some(Operation::Rebase),
        RepositoryState::CherryPick | RepositoryState::CherryPickSequence => {
            Some(Operation::CherryPick)
        }
        RepositoryState::Revert | RepositoryState::RevertSequence => Some(Operation::Revert),
        _ => None,
    };
    if found.operation == Some(Operation::Merge) {
        found.message = repo.message().ok().map(|m| without_comments(&m));
    }
    let last = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
    found.last = last.and_then(|commit| {
        let message = String::from_utf8_lossy(commit.message_bytes()).into_owned();
        (message.len() <= MAX_MESSAGE).then(|| LastCommit {
            message: message.trim_end().to_owned(),
            pushed: found.upstream.is_some() && found.ahead == 0,
        })
    });
    found.commands = commands(&repo, &found);
    Ok(found)
}

/// The top folder of the project around `dir`, as in [`Overview::root`].
///
/// # Errors
/// Fails outside a repository.
pub fn top(dir: &Path) -> Result<String, GitError> {
    Ok(root(&open(dir)?))
}

/// The top folder as text, without a separator at the end.
pub(crate) fn root(repo: &Repository) -> String {
    let root = repo.workdir().unwrap_or(repo.path());
    let text = root.display().to_string();
    match text.trim_end_matches(['/', '\\']) {
        "" => text,
        short => short.to_owned(),
    }
}

fn small(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

fn files(repo: &Repository, found: &mut Overview) -> Result<(), GitError> {
    let mut options = StatusOptions::new();
    options
        .include_untracked(true)
        .include_ignored(false)
        .exclude_submodules(true)
        .renames_head_to_index(true)
        .update_index(false); // never write to the user's repository
    let mut left_out = 0;
    for entry in repo.statuses(Some(&mut options))?.iter() {
        let status = entry.status();
        if status.is_conflicted() {
            continue;
        }
        let path = String::from_utf8_lossy(entry.path_bytes()).into_owned();
        let changes = [(true, of_index(status)), (false, of_work_tree(status))];
        for (staged, state) in changes {
            let Some(state) = state else { continue };
            let list = if staged {
                &mut found.staged
            } else {
                &mut found.unstaged
            };
            if list.len() == MAX_FILES {
                left_out += 1;
                continue;
            }
            // The path of a rename is the old one in the index's part of the entry.
            let delta = entry
                .head_to_index()
                .filter(|_| state == FileState::Renamed);
            let names = delta.and_then(|d| {
                let name = |f: git2::DiffFile<'_>| {
                    Some(String::from_utf8_lossy(f.path_bytes()?).into_owned())
                };
                Some((name(d.old_file())?, name(d.new_file())?))
            });
            let (from, path) = match names {
                Some((from, to)) => (Some(from), to),
                None => (None, now(&entry).unwrap_or_else(|| path.clone())),
            };
            list.push(ChangedFile {
                shown: match &from {
                    Some(from) => format!("{} → {}", visible(from), visible(&path)),
                    None => visible(&path).into_owned(),
                },
                path,
                from,
                state,
            });
        }
    }
    found.more = left_out;
    Ok(())
}

/// The path a file has in the index, which differs from the entry's own after a rename.
fn now(entry: &git2::StatusEntry<'_>) -> Option<String> {
    let delta = entry.index_to_workdir()?;
    let path = delta.old_file().path_bytes()?.to_vec();
    Some(String::from_utf8_lossy(&path).into_owned())
}

fn of_index(status: Status) -> Option<FileState> {
    Some(if status.is_index_renamed() {
        FileState::Renamed
    } else if status.is_index_new() {
        FileState::New
    } else if status.is_index_deleted() {
        FileState::Deleted
    } else if status.is_index_typechange() {
        FileState::Kind
    } else if status.is_index_modified() {
        FileState::Changed
    } else {
        return None;
    })
}

fn of_work_tree(status: Status) -> Option<FileState> {
    Some(if status.is_wt_new() {
        FileState::New
    } else if status.is_wt_deleted() {
        FileState::Deleted
    } else if status.is_wt_typechange() {
        FileState::Kind
    } else if status.is_wt_modified() || status.is_wt_renamed() {
        FileState::Changed
    } else {
        return None;
    })
}

fn conflicts(repo: &Repository, found: &mut Overview) -> Result<(), GitError> {
    let index = repo.index()?;
    if !index.has_conflicts() {
        return Ok(());
    }
    for conflict in index.conflicts()? {
        let conflict = conflict?;
        let sides = [&conflict.our, &conflict.their, &conflict.ancestor];
        let Some(entry) = sides.into_iter().flatten().next() else {
            continue;
        };
        if found.conflicts.len() == MAX_FILES {
            found.more += 1;
            continue;
        }
        let path = String::from_utf8_lossy(&entry.path).into_owned();
        found.conflicts.push(Conflict {
            shown: visible(&path).into_owned(),
            ours: conflict.our.is_some(),
            theirs: conflict.their.is_some(),
            path,
        });
    }
    Ok(())
}

/// Git's own notes in a prepared message start with `#`.
fn without_comments(message: &str) -> String {
    let lines = message.lines().filter(|line| !line.starts_with('#'));
    let text = lines.collect::<Vec<_>>().join("\n");
    text.trim().to_owned()
}

fn commands(repo: &Repository, found: &Overview) -> Commands {
    let mut commands = Commands::default();
    let go = |what: &str, end: &str| Some(format!("git {what} --{end}"));
    let name = match found.operation {
        Some(Operation::Merge) => {
            commands.abort = go("merge", "abort");
            return commands;
        }
        Some(Operation::Rebase) => "rebase",
        Some(Operation::CherryPick) => "cherry-pick",
        Some(Operation::Revert) => "revert",
        None => {
            if found.detached {
                return commands;
            }
            if found.upstream.is_some() {
                commands.push = Some("git push".to_owned());
                commands.pull = Some("git pull".to_owned());
            } else if let Some(remote) = remote(repo) {
                // `HEAD` instead of the branch's name, which could hold anything.
                commands.push = Some(format!("git push -u {remote} HEAD"));
            }
            return commands;
        }
    };
    commands.proceed = go(name, "continue");
    commands.abort = go(name, "abort");
    commands
}

/// Where a new branch would go: `origin`, or the only remote. Only names that mean nothing to a
/// shell or to `git`.
fn remote(repo: &Repository) -> Option<String> {
    let remotes = repo.remotes().ok()?;
    let names: Vec<&str> = remotes.iter().flatten().collect();
    let name = match names.as_slice() {
        [only] => *only,
        names => *names.iter().find(|n| **n == "origin")?,
    };
    let plain = |c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.');
    (!name.starts_with('-') && name.chars().all(plain)).then(|| name.to_owned())
}
