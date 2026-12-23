//! Practice folders: a fresh one for every run of a lesson. It isn't a locked box — the shell
//! is real — but Lumen itself only ever writes, checks and deletes in here.

use crate::lessons::Lesson;
use std::fs;
use std::io::{self, ErrorKind};
use std::path::{Component, Path, PathBuf};

/// Marks a folder as made by Lumen; nothing without it is ever deleted.
const MARKER: &str = ".lumen-lesson";
const PRACTICE: &str = "practice";
const GIT_SETTINGS: &str = "gitconfig";

/// Git settings for lessons, in place of the user's own.
const GIT_CONFIG: &str = "[user]
\tname = Lumen Learner
\temail = learner@example.invalid
[init]
\tdefaultBranch = main
\tdefaultRefFormat = files
[commit]
\tgpgSign = false
";

/// The folder of one run of a lesson.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Practice {
    /// `<lesson id>-<number>`.
    pub run: String,
    folder: PathBuf,
}

impl Practice {
    /// Makes a fresh folder for `lesson` under `root`, with its files. `number` must be new
    /// for every run (the time does).
    ///
    /// # Errors
    /// Fails if `root` is a link, or on an I/O error.
    pub fn create(root: &Path, lesson: &Lesson, number: u64) -> io::Result<Self> {
        fs::create_dir_all(root)?;
        if !is_real_folder(root) {
            return Err(io::Error::new(
                ErrorKind::InvalidInput,
                "the lessons folder is a link",
            ));
        }
        let run = format!("{}-{number}", lesson.id);
        let folder = root.join(&run);
        fs::create_dir(&folder)?;
        fs::write(
            folder.join(MARKER),
            "Made by Lumen for a lesson. It is deleted later.\n",
        )?;
        fs::write(folder.join(GIT_SETTINGS), GIT_CONFIG)?;
        let practice = folder.join(PRACTICE);
        fs::create_dir(&practice)?;
        for item in &lesson.setup {
            let (name, is_file) = match (&item.file, &item.folder) {
                (Some(file), _) => (file, true),
                (None, Some(folder)) => (folder, false),
                (None, None) => continue,
            };
            let Some(path) = inside(&practice, name) else {
                continue;
            };
            if is_file {
                if let Some(parent) = path.parent() {
                    fs::create_dir_all(parent)?;
                }
                fs::write(path, &item.text)?;
            } else {
                fs::create_dir_all(path)?;
            }
        }
        Ok(Self { run, folder })
    }

    /// The folder of an earlier run, if it is still there.
    #[must_use]
    pub fn find(root: &Path, run: &str) -> Option<Self> {
        lesson_of(run)?;
        let folder = root.join(run);
        let ours =
            is_real_folder(root) && is_run(&folder) && is_real_folder(&folder.join(PRACTICE));
        ours.then(|| Self {
            run: run.to_owned(),
            folder,
        })
    }

    /// Where the shell starts and everything is checked.
    #[must_use]
    pub fn path(&self) -> PathBuf {
        self.folder.join(PRACTICE)
    }

    /// Where undo points of the Agent panel are kept: outside of what the learner sees.
    #[must_use]
    pub fn undo_store(&self) -> PathBuf {
        self.folder.join("undo")
    }

    /// Environment for the lesson's shell: its own Git settings, and Git never looks for a
    /// repository above the practice folder.
    #[must_use]
    pub fn env(&self) -> [(String, String); 2] {
        let text = |path: PathBuf| path.to_string_lossy().into_owned();
        [
            (
                "GIT_CONFIG_GLOBAL".to_owned(),
                text(self.folder.join(GIT_SETTINGS)),
            ),
            (
                "GIT_CEILING_DIRECTORIES".to_owned(),
                text(self.folder.clone()),
            ),
        ]
    }
}

/// The lesson id in the name of a run; `None` if it isn't one.
#[must_use]
pub fn lesson_of(run: &str) -> Option<&str> {
    let (id, number) = run.rsplit_once('-')?;
    let plain = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-';
    // A plugin's lesson is `<plugin>.<lesson>`.
    let parts: Vec<_> = id.split('.').collect();
    let id_ok = parts.len() <= 2 && parts.iter().all(|p| !p.is_empty() && p.bytes().all(plain));
    let number_ok = !number.is_empty() && number.bytes().all(|b| b.is_ascii_digit());
    (id_ok && number_ok).then_some(id)
}

/// Deletes the folders of runs that `keep` doesn't want. Only folders that Lumen made are
/// touched, and links in them are removed, never followed. Returns how many went.
pub fn prune(root: &Path, keep: impl Fn(&str) -> bool) -> usize {
    if !is_real_folder(root) {
        return 0;
    }
    let Ok(entries) = fs::read_dir(root) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|entry| {
            let name = entry.file_name();
            let ours = name
                .to_str()
                .is_some_and(|n| lesson_of(n).is_some() && !keep(n));
            // `remove_dir_all` removes links themselves and doesn't follow them.
            ours && is_run(&entry.path()) && fs::remove_dir_all(entry.path()).is_ok()
        })
        .count()
}

fn is_run(folder: &Path) -> bool {
    is_real_folder(folder) && fs::symlink_metadata(folder.join(MARKER)).is_ok_and(|m| m.is_file())
}

fn is_real_folder(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_dir())
}

/// `name` in `practice`; `None` if it would lead out of it, by `..`, as a full path, or
/// through a link on the way. The last part may itself be a link: look at it with
/// `symlink_metadata`. O(parts).
pub(crate) fn inside(practice: &Path, name: &str) -> Option<PathBuf> {
    let mut path = practice.to_path_buf();
    for part in Path::new(name).components() {
        if fs::symlink_metadata(&path).is_ok_and(|m| m.is_symlink()) {
            return None;
        }
        match part {
            Component::Normal(part) => path.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    Some(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lessons::{lesson, lessons};
    use std::sync::atomic::{AtomicU64, Ordering};

    /// A new folder under the system's temporary one, deleted afterwards.
    pub(crate) struct Temp(pub PathBuf);
    impl Temp {
        pub(crate) fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let n = NEXT.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!("lumen-learn-{}-{n}", std::process::id()));
            fs::create_dir(&path).unwrap();
            Self(path.canonicalize().unwrap())
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn names_of_runs() {
        assert_eq!(lesson_of("files-17"), Some("files"));
        assert_eq!(lesson_of("two-words-17"), Some("two-words"));
        for bad in [
            "files", "files-", "-1", "../x-1", "Files-1", "a/b-1", "files-1x", "",
        ] {
            assert_eq!(lesson_of(bad), None, "{bad}");
        }
    }

    #[test]
    fn paths_stay_inside() {
        let temp = Temp::new();
        assert_eq!(inside(&temp.0, "a/./b"), Some(temp.0.join("a/b")));
        for bad in ["..", "a/../../b", "/etc/passwd"] {
            assert_eq!(inside(&temp.0, bad), None, "{bad}");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("/etc", temp.0.join("etc")).unwrap();
            assert_eq!(inside(&temp.0, "etc/passwd"), None);
            assert_eq!(inside(&temp.0, "etc"), Some(temp.0.join("etc")));
        }
    }

    #[test]
    fn only_old_folders_made_by_lumen_are_deleted() {
        let temp = Temp::new();
        let root = temp.0.join("lessons");
        let lesson = lesson("files").unwrap();
        let old = Practice::create(&root, lesson, 1).unwrap();
        let live = Practice::create(&root, lesson, 2).unwrap();
        assert_eq!(Practice::find(&root, "files-1"), Some(old.clone()));
        assert!(
            Practice::create(&root, lesson, 2).is_err(),
            "a run is never reused"
        );
        // Things that aren't Lumen's, or lead elsewhere.
        fs::create_dir(root.join("files-3")).unwrap();
        fs::create_dir(root.join("mine")).unwrap();
        let outside = temp.0.join("outside");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("keep.txt"), "x").unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside, old.path().join("link")).unwrap();
            std::os::unix::fs::symlink(live.path(), root.join("files-4")).unwrap();
        }
        assert_eq!(prune(&root, |run| run == "files-2"), 1);
        assert_eq!(Practice::find(&root, "files-1"), None);
        assert!(live.path().join("letter.txt").is_file());
        assert!(outside.join("keep.txt").is_file());
        assert!(root.join("files-3").is_dir() && root.join("mine").is_dir());
        #[cfg(unix)]
        {
            let link = temp.0.join("link");
            std::os::unix::fs::symlink(&root, &link).unwrap();
            assert_eq!(prune(&link, |_| false), 0);
            assert!(Practice::create(&link, lesson, 9).is_err());
        }
    }

    #[test]
    fn every_lesson_is_set_up_in_full() {
        let temp = Temp::new();
        for lesson in lessons() {
            let made = Practice::create(&temp.0, lesson, 1).unwrap();
            for item in &lesson.setup {
                let name = item.file.as_ref().or(item.folder.as_ref()).unwrap();
                assert!(made.path().join(name).exists(), "{}: {name}", lesson.id);
            }
        }
    }
}
