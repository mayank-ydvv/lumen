//! File names and package scripts for autocomplete.

use serde::Deserialize;
use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// Most names offered from one folder.
const MAX_NAMES: usize = 1_000;
/// Reading a folder stops after this long (network drives, enormous folders).
const MAX_TIME: Duration = Duration::from_millis(50);
/// Folders searched upwards for a `package.json`.
pub(crate) const MAX_PARENTS: usize = 32;
const MAX_PACKAGE: u64 = 1024 * 1024;

/// A name in a folder.
#[derive(Debug)]
pub struct Entry {
    pub name: String,
    pub is_dir: bool,
}

/// `\\host\share`, `//host/share` and mixed forms. On Windows, only looking at one sends the
/// user's credentials to that host.
pub fn is_network_path(path: &str) -> bool {
    let mut chars = path.chars();
    matches!(
        (chars.next(), chars.next()),
        (Some('\\' | '/'), Some('\\' | '/'))
    )
}

/// The folder that `typed` (everything up to the last separator of a path) points to.
pub fn folder(typed: &str, cwd: Option<&Path>, home: Option<&Path>) -> Option<PathBuf> {
    if cfg!(windows) && is_network_path(typed) {
        return None;
    }
    if let Some(rest) = typed.strip_prefix('~') {
        // `~someone/` isn't looked up.
        let rest = rest.strip_prefix(['/', '\\'])?;
        // Joined with a leading separator, it would point outside the home folder.
        return Some(home?.join(rest.trim_start_matches(['/', '\\'])));
    }
    let path = Path::new(typed);
    if path.is_absolute() {
        return Some(path.to_owned());
    }
    Some(cwd?.join(path))
}

/// Names in `dir` that may match `typed`: those containing its first letter, hidden ones only
/// when it starts with a dot. O(entries), bounded by [`MAX_NAMES`] and [`MAX_TIME`].
pub fn list(dir: &Path, typed: &str, folders_only: bool) -> Vec<Entry> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let started = Instant::now();
    let first = typed.chars().next().map(|c| c.to_lowercase().to_string());
    let mut found = Vec::new();
    for (i, entry) in entries.filter_map(Result::ok).enumerate() {
        if found.len() >= MAX_NAMES || (i % 64 == 63 && started.elapsed() > MAX_TIME) {
            break;
        }
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if name.starts_with('.') != typed.starts_with('.')
            || first
                .as_ref()
                .is_some_and(|f| !name.to_lowercase().contains(f))
        {
            continue;
        }
        let is_dir = match entry.file_type() {
            Ok(t) if t.is_symlink() => entry.path().is_dir(),
            Ok(t) => t.is_dir(),
            Err(_) => false,
        };
        if is_dir || !folders_only {
            found.push(Entry { name, is_dir });
        }
    }
    found.sort_unstable_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    found
}

#[derive(Deserialize)]
struct Package {
    #[serde(default)]
    scripts: BTreeMap<String, String>,
}

/// Scripts of the nearest `package.json` at or above `cwd`, with what they run.
pub fn scripts(cwd: &Path) -> Vec<(String, String)> {
    let Some(file) = cwd
        .ancestors()
        .take(MAX_PARENTS)
        .map(|d| d.join("package.json"))
        .find(|f| f.is_file())
    else {
        return Vec::new();
    };
    let mut text = String::new();
    let read =
        std::fs::File::open(file).and_then(|f| f.take(MAX_PACKAGE).read_to_string(&mut text));
    if read.is_err() {
        return Vec::new();
    }
    serde_json::from_str::<Package>(&text)
        .map(|p| p.scripts.into_iter().collect())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn network_paths_are_recognised_in_every_spelling() {
        for path in ["//h/s", r"\\h\s", r"/\h\s", r"\/h/s"] {
            assert!(is_network_path(path), "{path}");
        }
        for path in ["/usr", "./a//b", "~/x", r"C:\x", r"\x", ""] {
            assert!(!is_network_path(path), "{path}");
        }
    }

    #[test]
    fn a_home_path_never_leaves_the_home_folder_by_extra_separators() {
        let home = Path::new("home");
        for typed in ["~/", "~//", r"~/\\h\s/", "~///h/s/"] {
            let folder = folder(typed, None, Some(home)).unwrap();
            assert!(folder.starts_with(home), "{typed}: {folder:?}");
        }
    }
}
