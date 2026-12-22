//! The programs on the user's `PATH`, found the way their shell does.

use crate::typo::TypoTree;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::SystemTime;

/// Most programs listed; the rest of an enormous `PATH` is ignored.
const MAX_PROGRAMS: usize = 20_000;
/// Program lists kept, one per different `PATH` in use.
const MAX_LISTS: usize = 4;

/// Commands every shell has built in, so they are on no `PATH`.
const BUILT_IN: [&str; 24] = [
    "alias", "bg", "cd", "command", "echo", "eval", "exec", "exit", "export", "fg", "history",
    "jobs", "kill", "pwd", "read", "set", "source", "test", "trap", "type", "ulimit", "umask",
    "unset", "wait",
];

/// The first `name` on `search_path` (a `PATH` value). Relative entries are skipped: what
/// they mean depends on the current folder, so a cloned repository could answer for them.
/// O(entries) file checks.
#[must_use]
pub fn find_program(name: &str, search_path: &str) -> Option<PathBuf> {
    folders(search_path).find_map(|dir| {
        // npm installs programs as `.cmd` files on Windows.
        let endings: &[&str] = if cfg!(windows) {
            &[".exe", ".cmd"]
        } else {
            &[""]
        };
        endings
            .iter()
            .map(|ending| dir.join(format!("{name}{ending}")))
            .find(|file| is_program(file))
    })
}

fn folders(search_path: &str) -> impl Iterator<Item = PathBuf> + '_ {
    std::env::split_paths(search_path).filter(|dir| dir.is_absolute())
}

/// A file the user may run (on Unix, any execute bit).
fn is_program(path: &Path) -> bool {
    let Ok(meta) = path.metadata() else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.is_file() && meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        meta.is_file()
    }
}

/// The name a program is run by, from its file name.
fn command_name(file: &str) -> Option<&str> {
    #[cfg(windows)]
    {
        let (stem, extension) = file.rsplit_once('.')?;
        ["exe", "cmd", "bat", "com", "ps1"]
            .iter()
            .any(|e| extension.eq_ignore_ascii_case(e))
            .then_some(stem)
    }
    #[cfg(not(windows))]
    {
        (!file.starts_with('.')).then_some(file)
    }
}

/// Everything that can be run by name in one shell: programs, aliases and functions.
#[derive(Debug, Default)]
pub struct Programs {
    /// Sorted, without repeats.
    pub names: Vec<String>,
    /// The same names, for "did you mean".
    pub typos: TypoTree,
}

impl Programs {
    /// Lists every folder on `search_path`. O(files) checks.
    #[must_use]
    pub fn list(search_path: &str, shell_names: &[String]) -> Self {
        let mut names: Vec<String> = shell_names.to_vec();
        names.extend(BUILT_IN.map(str::to_owned));
        for dir in folders(search_path) {
            let Ok(entries) = std::fs::read_dir(dir) else {
                continue;
            };
            for entry in entries.filter_map(Result::ok) {
                if names.len() >= MAX_PROGRAMS {
                    break;
                }
                let file = entry.file_name();
                if let Some(name) = file.to_str().and_then(command_name)
                    && is_program(&entry.path())
                {
                    names.push(name.to_owned());
                }
            }
        }
        names.sort_unstable();
        names.dedup();
        let typos = TypoTree::new(names.iter().map(String::as_str));
        Self { names, typos }
    }
}

/// What a list was made from; a different key means it is out of date.
#[derive(Debug, Clone, PartialEq)]
struct Key {
    search_path: String,
    names: Arc<[String]>,
    /// When each folder last changed: a program was installed or removed.
    changed: Vec<Option<SystemTime>>,
}

/// Remembers program lists until `PATH`, a folder on it or the shell's own names change.
#[derive(Debug, Default)]
pub struct ProgramCache {
    lists: Mutex<Vec<(Key, Arc<Programs>)>>,
}

impl ProgramCache {
    /// The programs a shell can run. O(folders) when nothing changed, else a new listing.
    pub fn get(&self, search_path: &str, names: &Arc<[String]>) -> Arc<Programs> {
        let key = Key {
            search_path: search_path.to_owned(),
            names: Arc::clone(names),
            changed: folders(search_path)
                .map(|d| d.metadata().and_then(|m| m.modified()).ok())
                .collect(),
        };
        // Held while listing, so panes opening together list once.
        let mut lists = self.lists.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(i) = lists.iter().position(|(k, _)| *k == key) {
            let entry = lists.remove(i);
            let found = Arc::clone(&entry.1);
            lists.push(entry);
            return found;
        }
        let programs = Arc::new(Programs::list(search_path, names));
        lists.retain(|(k, _)| k.search_path != key.search_path || k.names != key.names);
        if lists.len() >= MAX_LISTS {
            lists.remove(0);
        }
        lists.push((key, Arc::clone(&programs)));
        programs
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn finds_the_first_absolute_program() {
        assert_eq!(
            find_program("sh", "bin:.::/nowhere:/bin:/usr/bin"),
            Some(PathBuf::from("/bin/sh"))
        );
        assert_eq!(find_program("sh", ".:bin:"), None);
        assert_eq!(find_program("hosts", "/etc"), None); // not executable
    }

    #[test]
    fn lists_programs_again_only_when_something_changed() {
        let dir = std::env::temp_dir().join(format!("lumen-programs-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let add = |name: &str, mode: u32| {
            let file = dir.join(name);
            std::fs::write(&file, "").unwrap();
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(mode)).unwrap();
        };
        add("tool", 0o755);
        add("notes", 0o644);
        let path = format!(".:{}", dir.display());
        let shell: Arc<[String]> = Arc::from(["ll".to_owned(), "tool".to_owned()]);
        let cache = ProgramCache::default();
        let own = |p: &Programs| {
            let names = p.names.iter().filter(|n| !BUILT_IN.contains(&n.as_str()));
            names.cloned().collect::<Vec<_>>()
        };
        let first = cache.get(&path, &shell);
        assert_eq!(own(&first), ["ll", "tool"]);
        assert_eq!(first.typos.closest("tolo", 1), ["tool"]);
        assert!(Arc::ptr_eq(&first, &cache.get(&path, &shell)));
        std::thread::sleep(std::time::Duration::from_millis(20));
        add("newer", 0o755);
        assert_eq!(own(&cache.get(&path, &shell)), ["ll", "newer", "tool"]);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
