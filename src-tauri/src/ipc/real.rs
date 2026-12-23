//! The lesson that is for real: looks at this computer to see whether a step is done, so that
//! what is there already is skipped. It only looks. The learner runs every command.

use super::agent::{AgentState, real};
use super::settings::stored_settings;
use lumen_claude_bridge::signed_in;
use lumen_complete::find_program;
use lumen_learn::Sight;
use lumen_pty::{PaneId, PtyManager};
use lumen_storage::Store;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Manager as _};

/// Where Anthropic's installer puts the program, inside the home folder.
const INSTALLED_IN: &str = ".local/bin";
/// How many files of a folder are looked at for a page.
const MOST_FILES: usize = 1_000;
/// Some disks keep times in steps of up to two seconds.
const CLOCK: Duration = Duration::from_secs(2);

/// Whether what a step asks for is so. `began` is when the lesson was started. Blocks, for up to
/// a few seconds if Claude Code has to be asked.
pub(super) fn holds(app: &AppHandle, sight: &Sight, pane: PaneId, began: SystemTime) -> bool {
    let env = app.state::<PtyManager>().environment(pane);
    let (cwd, path) = env.map_or((None, None), |e| (e.cwd, e.path));
    let cwd = cwd.map(PathBuf::from);
    let path = path.unwrap_or_default();
    let Ok(home) = app.path().home_dir() else {
        return false;
    };
    let claude = || {
        let own = home.join(INSTALLED_IN);
        find_program("claude", &path).or_else(|| find_program("claude", &own.to_string_lossy()))
    };
    let talks = || app.state::<AgentState>().talks_in(&real(cwd.clone()?));
    match sight {
        Sight::Installed => claude().is_some(),
        Sight::Reachable => find_program("claude", &path).is_some(),
        Sight::SignedIn => claude().is_some_and(|program| signed_in(&program, &path, &home)),
        Sight::Made(name) => home.join(name).is_dir(),
        Sight::Inside(name) => cwd.is_some_and(|dir| same(&dir, &home.join(name))),
        Sight::Ai => stored_settings(&app.state::<Arc<Store>>()).ai,
        Sight::Session => talks().is_some(),
        Sight::Asked => talks() == Some(true),
        Sight::Page => cwd.is_some_and(|dir| newest_page(&dir, began).is_some()),
    }
}

fn same(a: &Path, b: &Path) -> bool {
    matches!((a.canonicalize(), b.canonicalize()), (Ok(a), Ok(b)) if a == b)
}

/// The page in `folder` that changed last, if that was after `began`. Links don't count, and
/// neither do folders inside. O(files), at most [`MOST_FILES`].
pub(super) fn newest_page(folder: &Path, began: SystemTime) -> Option<PathBuf> {
    let since = began.checked_sub(CLOCK).unwrap_or(began);
    let page = |entry: std::fs::DirEntry| {
        let path = entry.path();
        let kind = path.extension()?.to_str()?.to_ascii_lowercase();
        let meta = entry.metadata().ok()?; // of a link itself, not of what it leads to
        let changed = meta.modified().ok()?;
        (meta.is_file() && matches!(&*kind, "html" | "htm") && changed >= since)
            .then_some((changed, path))
    };
    let files = std::fs::read_dir(folder).ok()?.take(MOST_FILES).flatten();
    files.filter_map(page).max().map(|(_, path)| path)
}

/// The file in the home folder with the settings of a bash or zsh, as the official guide
/// has it. On macOS, terminals start bash as a login shell, which reads the first of three.
pub(super) fn profile_file(zsh: bool, home: &Path) -> &'static str {
    if zsh {
        ".zshrc"
    } else if cfg!(target_os = "macos") {
        let there = |name: &&&str| home.join(name).is_file();
        [".bash_profile", ".bash_login", ".profile"]
            .iter()
            .find(there)
            .copied()
            .unwrap_or(".bash_profile")
    } else {
        ".bashrc"
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn finds_the_page_that_was_just_made() {
        let dir = std::env::temp_dir().join(format!("lumen-real-page-{}", std::process::id()));
        fs::create_dir_all(dir.join("folder.html")).unwrap();
        fs::write(dir.join("notes.txt"), "x").unwrap();
        let long_ago = SystemTime::now() - Duration::from_secs(3_600);
        assert_eq!(newest_page(&dir, long_ago), None);
        for (name, age) in [("old.html", 7_200), ("first.html", 60), ("Second.HTML", 5)] {
            fs::write(dir.join(name), "x").unwrap();
            let file = fs::File::options()
                .write(true)
                .open(dir.join(name))
                .unwrap();
            file.set_modified(SystemTime::now() - Duration::from_secs(age))
                .unwrap();
        }
        assert_eq!(newest_page(&dir, long_ago), Some(dir.join("Second.HTML")));
        assert_eq!(newest_page(&dir, SystemTime::now()), None);
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("/etc/hosts", dir.join("link.html")).unwrap();
            assert_eq!(newest_page(&dir, long_ago), Some(dir.join("Second.HTML")));
        }
        assert_eq!(newest_page(&dir.join("missing"), long_ago), None);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn bash_keeps_using_the_file_it_reads_today() {
        let home = std::env::temp_dir().join(format!("lumen-real-home-{}", std::process::id()));
        fs::create_dir_all(&home).unwrap();
        assert_eq!(profile_file(true, &home), ".zshrc");
        fs::write(home.join(".profile"), "").unwrap();
        // A new `.bash_profile` would make bash on macOS ignore this one.
        let expected = if cfg!(target_os = "macos") {
            ".profile"
        } else {
            ".bashrc"
        };
        assert_eq!(profile_file(false, &home), expected);
        fs::remove_dir_all(home).unwrap();
    }
}
