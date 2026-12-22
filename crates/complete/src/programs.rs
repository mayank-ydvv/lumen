//! Finding programs the way the user's shell does.

use std::path::{Path, PathBuf};

/// The first `name` on `search_path` (a `PATH` value). Relative entries are skipped: what
/// they mean depends on the current folder, so a cloned repository could answer for them.
/// O(entries) file checks.
#[must_use]
pub fn find_program(name: &str, search_path: &str) -> Option<PathBuf> {
    std::env::split_paths(search_path)
        .filter(|dir| dir.is_absolute())
        .find_map(|dir| {
            let file = dir.join(name);
            #[cfg(windows)]
            let file = file.with_extension("exe");
            is_program(&file).then_some(file)
        })
}

/// A file the user may run (on Unix, any execute bit).
#[must_use]
pub fn is_program(path: &Path) -> bool {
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

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn finds_the_first_absolute_program() {
        assert_eq!(
            find_program("sh", "bin:.::/nowhere:/bin:/usr/bin"),
            Some(PathBuf::from("/bin/sh"))
        );
        assert_eq!(find_program("sh", ".:bin:"), None);
        assert_eq!(find_program("hosts", "/etc"), None); // not executable
    }
}
