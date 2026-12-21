//! Best-effort working directory of a running process, used to reopen a restored pane
//! where it was. Phase 2's shell integration (OSC 7) replaces this with exact reports.

use std::path::PathBuf;

/// The current directory of process `pid`, if this OS lets us read it.
///
/// - Linux: the `/proc/<pid>/cwd` link.
/// - macOS: `lsof -a -p <pid> -d cwd -Fn` (always installed; reading another process's cwd
///   otherwise needs `proc_pidinfo`, which would need `unsafe` code).
/// - Windows: not available (`None`); restored panes start in their profile's folder.
#[must_use]
pub fn process_cwd(pid: u32) -> Option<PathBuf> {
    #[cfg(target_os = "linux")]
    {
        std::fs::read_link(format!("/proc/{pid}/cwd")).ok()
    }
    #[cfg(target_os = "macos")]
    {
        let out = std::process::Command::new("/usr/sbin/lsof")
            .args(["-a", "-p", &pid.to_string(), "-d", "cwd", "-Fn"])
            .stderr(std::process::Stdio::null())
            .output()
            .ok()?;
        parse_lsof_cwd(&String::from_utf8_lossy(&out.stdout))
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        let _ = pid;
        None
    }
}

/// `lsof -Fn` prints one field per line; the path is the line starting with `n`.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn parse_lsof_cwd(output: &str) -> Option<PathBuf> {
    output
        .lines()
        .find_map(|line| line.strip_prefix('n'))
        .filter(|p| p.starts_with('/'))
        .map(PathBuf::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_lsof_field_output() {
        assert_eq!(
            parse_lsof_cwd("p123\nfcwd\nn/Users/me/my project\n"),
            Some(PathBuf::from("/Users/me/my project"))
        );
        assert_eq!(parse_lsof_cwd(""), None);
    }

    #[cfg(any(target_os = "linux", target_os = "macos"))]
    #[test]
    fn reads_the_cwd_of_a_child_process() {
        let dir = std::env::temp_dir().canonicalize().unwrap();
        let mut child = std::process::Command::new("sleep")
            .arg("5")
            .current_dir(&dir)
            .spawn()
            .unwrap();
        let found = process_cwd(child.id()).map(|p| p.canonicalize().unwrap());
        let _ = child.kill();
        let _ = child.wait();
        assert_eq!(found, Some(dir));
    }
}
