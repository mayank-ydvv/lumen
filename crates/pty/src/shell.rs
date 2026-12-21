//! Finds the user's default shell on each platform, without assuming any fixed path.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

/// A program to run in a terminal pane, with its arguments.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShellCommand {
    /// Program path or name (names are looked up on `PATH`).
    pub program: PathBuf,
    /// Arguments passed to the program.
    pub args: Vec<OsString>,
}

impl ShellCommand {
    /// A command with no arguments.
    #[must_use]
    pub fn new(program: impl Into<PathBuf>) -> Self {
        Self {
            program: program.into(),
            args: Vec::new(),
        }
    }

    /// Adds one argument.
    #[must_use]
    pub fn arg(mut self, arg: impl Into<OsString>) -> Self {
        self.args.push(arg.into());
        self
    }
}

/// The user's default shell for this OS, as it would be started in a new terminal.
#[must_use]
pub fn default_shell() -> ShellCommand {
    #[cfg(unix)]
    {
        resolve_unix(
            std::env::var_os("SHELL"),
            passwd_shell,
            cfg!(target_os = "macos"),
        )
    }
    #[cfg(windows)]
    {
        resolve_windows(
            std::env::var_os("PATH").as_deref(),
            std::env::var_os("ComSpec"),
            Path::is_file,
        )
    }
}

/// Unix resolution: `$SHELL`, then the passwd entry, then `sh`.
///
/// `login` adds `-l` (macOS starts terminal shells as login shells so apps opened from
/// Finder still get the user's `PATH`).
pub fn resolve_unix(
    shell_var: Option<OsString>,
    passwd: impl FnOnce() -> Option<PathBuf>,
    login: bool,
) -> ShellCommand {
    let program = shell_var
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| passwd().filter(|p| p.is_absolute()))
        .unwrap_or_else(|| PathBuf::from("sh"));
    let cmd = ShellCommand::new(program);
    if login { cmd.arg("-l") } else { cmd }
}

/// Windows resolution: `pwsh.exe` on `PATH`, then `powershell.exe`, then `%ComSpec%`,
/// then `cmd.exe`. `exists` decides whether a candidate file is present.
///
/// Complexity: O(d) file checks for d directories on `PATH`, at most twice.
pub fn resolve_windows(
    path_var: Option<&OsStr>,
    comspec: Option<OsString>,
    exists: impl Fn(&Path) -> bool,
) -> ShellCommand {
    let dirs: Vec<PathBuf> = path_var
        .map(|p| std::env::split_paths(p).collect())
        .unwrap_or_default();
    let find = |exe: &str| dirs.iter().map(|d| d.join(exe)).find(|p| exists(p));
    if let Some(pwsh) = find("pwsh.exe") {
        return ShellCommand::new(pwsh).arg("-NoLogo");
    }
    if let Some(powershell) = find("powershell.exe") {
        return ShellCommand::new(powershell).arg("-NoLogo");
    }
    comspec
        .filter(|c| !c.is_empty())
        .map_or_else(|| ShellCommand::new("cmd.exe"), ShellCommand::new)
}

#[cfg(unix)]
fn passwd_shell() -> Option<PathBuf> {
    nix::unistd::User::from_uid(nix::unistd::getuid())
        .ok()
        .flatten()
        .map(|user| user.shell)
        .filter(|shell| !shell.as_os_str().is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    // Unix paths: "/bin/zsh" is not absolute on Windows (no drive letter).
    #[cfg(unix)]
    #[test]
    fn unix_prefers_shell_variable() {
        let cmd = resolve_unix(Some("/bin/zsh".into()), || Some("/bin/bash".into()), false);
        assert_eq!(cmd, ShellCommand::new("/bin/zsh"));
    }

    // Unix paths: "/bin/zsh" is not absolute on Windows (no drive letter).
    #[cfg(unix)]
    #[test]
    fn unix_falls_back_to_passwd_then_sh() {
        let cmd = resolve_unix(Some("".into()), || Some("/usr/bin/fish".into()), false);
        assert_eq!(cmd.program, PathBuf::from("/usr/bin/fish"));
        let cmd = resolve_unix(None, || None, false);
        assert_eq!(cmd.program, PathBuf::from("sh"));
    }

    // Unix paths: "/bin/zsh" is not absolute on Windows (no drive letter).
    #[cfg(unix)]
    #[test]
    fn unix_login_flag_is_added_when_asked() {
        let cmd = resolve_unix(Some("/bin/zsh".into()), || None, true);
        assert_eq!(cmd.args, vec![OsString::from("-l")]);
    }

    #[test]
    fn windows_prefers_pwsh_then_powershell_then_comspec() {
        let path = std::env::join_paths(["tools", "System32"]).unwrap();
        let both = |p: &Path| p.ends_with("pwsh.exe") || p.ends_with("powershell.exe");
        let cmd = resolve_windows(Some(&path), None, both);
        assert!(cmd.program.ends_with("pwsh.exe"));

        let only_ps = |p: &Path| p.ends_with("powershell.exe");
        let cmd = resolve_windows(Some(&path), None, only_ps);
        assert!(cmd.program.ends_with("powershell.exe"));

        let cmd = resolve_windows(Some(&path), Some("C:/Windows/cmd.exe".into()), |_| false);
        assert_eq!(cmd.program, PathBuf::from("C:/Windows/cmd.exe"));

        let cmd = resolve_windows(None, None, |_| false);
        assert_eq!(cmd.program, PathBuf::from("cmd.exe"));
    }
}
