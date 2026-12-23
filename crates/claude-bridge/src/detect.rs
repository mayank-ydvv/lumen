//! Is Claude Code installed, and is it a version Lumen can drive?

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// How long `claude --version` may take. The first run after an update can be slow.
const TIME_LIMIT: Duration = Duration::from_secs(10);
/// The major version whose messages Lumen knows.
const KNOWN_MAJOR: u32 = 2;

/// An installed Claude Code.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Detected {
    /// The program.
    pub program: PathBuf,
    /// Its version, such as `2.1.355`.
    pub version: String,
    /// Whether Lumen knows how to talk to this version. If not, it still runs in a plain tab.
    pub supported: bool,
}

/// Asks `program` for its version. `None` if it doesn't answer like Claude Code. Blocks for up
/// to ten seconds.
#[must_use]
pub fn detect(program: &Path, search_path: &str) -> Option<Detected> {
    let mut command = Command::new(program);
    command
        .arg("--version")
        .env("PATH", search_path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    lumen_tools::no_window(&mut command);
    let mut child = command.spawn().ok()?;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if started.elapsed() < TIME_LIMIT => {
                std::thread::sleep(Duration::from_millis(10));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let mut text = String::new();
    child.stdout?.take(1024).read_to_string(&mut text).ok()?;
    let version = version(&text)?;
    let major: u32 = version.split('.').next()?.parse().ok()?;
    Some(Detected {
        program: program.to_owned(),
        supported: major == KNOWN_MAJOR,
        version,
    })
}

/// Whether someone is signed in to `program`, by its own answer. It says so with its exit code;
/// what it prints, such as an address, isn't looked at. Blocks for up to ten seconds.
#[must_use]
pub fn signed_in(program: &Path, search_path: &str, folder: &Path) -> bool {
    let tool = lumen_tools::Tool {
        program: program.to_owned(),
        search_path: search_path.to_owned(),
        folder: folder.to_owned(),
    };
    let keep = lumen_tools::Keep::Start(0);
    tool.run(&["auth", "status"], &[], b"", keep, TIME_LIMIT)
        .is_ok_and(|answer| answer.ok)
}

/// `2.1.355 (Claude Code)` → `2.1.355`.
fn version(text: &str) -> Option<String> {
    let (version, name) = text.trim().split_once(' ')?;
    let numbers = version.split('.').count() == 3
        && version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ".-".contains(c));
    (numbers && name == "(Claude Code)").then(|| version.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_claude_codes_version() {
        assert_eq!(version("2.1.355 (Claude Code)\n").unwrap(), "2.1.355");
        for other in ["", "2.1.355", "claude 3", "2.1 (Claude Code)", "v18.0.0 x"] {
            assert_eq!(version(other), None, "{other}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn the_exit_code_says_whether_someone_is_signed_in() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("lumen-signed-in-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let program = dir.join("claude");
        for (code, expected) in [(0, true), (1, false)] {
            let script = format!("#!/bin/sh\n[ \"$*\" = 'auth status' ] || exit 1\nexit {code}\n");
            std::fs::write(&program, script).unwrap();
            std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
            assert_eq!(signed_in(&program, "/usr/bin:/bin", &dir), expected);
        }
        assert!(!signed_in(&dir.join("missing"), "", &dir));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_new_major_version_is_found_but_not_supported() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("lumen-detect-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let program = dir.join("claude");
        std::fs::write(&program, "#!/bin/sh\necho '3.0.1 (Claude Code)'\n").unwrap();
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
        let found = detect(&program, "/usr/bin:/bin").unwrap();
        assert_eq!((found.version.as_str(), found.supported), ("3.0.1", false));
        assert_eq!(detect(&dir.join("missing"), ""), None);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
