//! Lists the shells installed on this machine, for the shell picker and profiles.

use crate::shell::{ShellCommand, default_shell};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

/// A shell Lumen can start.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DetectedShell {
    /// Stable id, e.g. `zsh`, `pwsh`, `wsl:Ubuntu`.
    pub id: String,
    /// Name for menus, e.g. `Zsh`, `PowerShell 7`, `Ubuntu (WSL)`.
    pub name: String,
    /// How to start it.
    pub command: ShellCommand,
}

fn title_case(stem: &str) -> String {
    let mut chars = stem.chars();
    chars.next().map_or_else(String::new, |c| {
        c.to_uppercase().chain(chars).collect::<String>()
    })
}

/// File stem of a program, e.g. `/bin/zsh` → `zsh`.
fn stem(program: &Path) -> String {
    program
        .file_stem()
        .map_or_else(String::new, |s| s.to_string_lossy().into_owned())
}

/// Installed shells; the user's default shell comes first.
#[must_use]
pub fn detect_shells() -> Vec<DetectedShell> {
    #[cfg(unix)]
    {
        let listed = std::fs::read_to_string("/etc/shells").unwrap_or_default();
        unix_shells(
            &default_shell(),
            &listed,
            Path::is_file,
            cfg!(target_os = "macos"),
        )
    }
    #[cfg(windows)]
    {
        windows_shells(&default_shell(), Path::is_file, wsl_distros())
    }
}

/// Default shell, then every existing absolute path in `/etc/shells`, one per name
/// (`/bin/bash` and `/usr/bin/bash` are the same shell to a user). O(n) lines.
pub fn unix_shells(
    default: &ShellCommand,
    etc_shells: &str,
    exists: impl Fn(&Path) -> bool,
    login: bool,
) -> Vec<DetectedShell> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    let mut push = |cmd: ShellCommand| {
        let id = stem(&cmd.program);
        if !id.is_empty() && seen.insert(id.clone()) {
            out.push(DetectedShell {
                name: title_case(&id),
                id,
                command: cmd,
            });
        }
    };
    push(default.clone());
    for line in etc_shells.lines().map(str::trim) {
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let path = PathBuf::from(line);
        if path.is_absolute() && exists(&path) {
            let cmd = ShellCommand::new(path);
            push(if login { cmd.arg("-l") } else { cmd });
        }
    }
    out
}

/// Default shell, PowerShell 7, Windows PowerShell, Command Prompt, Git Bash, then WSL distros.
pub fn windows_shells(
    default: &ShellCommand,
    exists: impl Fn(&Path) -> bool,
    wsl: Vec<String>,
) -> Vec<DetectedShell> {
    let mut out: Vec<DetectedShell> = Vec::new();
    let mut push = |id: &str, name: &str, cmd: ShellCommand| {
        if !out.iter().any(|s| s.id == id) {
            out.push(DetectedShell {
                id: id.to_owned(),
                name: name.to_owned(),
                command: cmd,
            });
        }
    };
    let names = |stem: &str| match stem {
        "pwsh" => "PowerShell 7",
        "powershell" => "Windows PowerShell",
        "cmd" => "Command Prompt",
        _ => "Shell",
    };
    let default_id = stem(&default.program).to_lowercase();
    push(&default_id, names(&default_id), default.clone());
    let system_root =
        std::env::var_os("SystemRoot").map_or_else(|| PathBuf::from(r"C:\Windows"), PathBuf::from);
    let powershell = system_root.join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    if exists(&powershell) {
        push(
            "powershell",
            "Windows PowerShell",
            ShellCommand::new(powershell).arg("-NoLogo"),
        );
    }
    push(
        "cmd",
        "Command Prompt",
        ShellCommand::new(system_root.join(r"System32\cmd.exe")),
    );
    for base in ["ProgramFiles", "ProgramFiles(x86)"]
        .iter()
        .filter_map(std::env::var_os)
    {
        let bash = PathBuf::from(base).join(r"Git\bin\bash.exe");
        if exists(&bash) {
            push(
                "git-bash",
                "Git Bash",
                ShellCommand::new(bash).arg("--login").arg("-i"),
            );
            break;
        }
    }
    for distro in wsl {
        let cmd = ShellCommand::new("wsl.exe").arg("-d").arg(&distro);
        push(&format!("wsl:{distro}"), &format!("{distro} (WSL)"), cmd);
    }
    out
}

/// WSL distro names from `wsl.exe -l -q`, which writes UTF-16LE (with or without a BOM).
#[cfg(windows)]
fn wsl_distros() -> Vec<String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    std::process::Command::new("wsl.exe")
        .args(["-l", "-q"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| parse_wsl_list(&o.stdout))
        .unwrap_or_default()
}

/// Decodes `wsl.exe -l -q` output (UTF-16LE) into distro names. O(n) bytes.
#[must_use]
pub fn parse_wsl_list(bytes: &[u8]) -> Vec<String> {
    let units: Vec<u16> = bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| u16::from_le_bytes(*pair))
        .collect();
    String::from_utf16_lossy(&units)
        .trim_start_matches('\u{feff}')
        .lines()
        .map(|l| l.trim_matches(|c: char| c.is_whitespace() || c == '\0'))
        .filter(|l| !l.is_empty())
        .map(str::to_owned)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg(unix)] // `/bin/bash` is not an absolute path on Windows
    fn unix_lists_default_first_then_etc_shells_once_per_name() {
        let etc =
            "# comment\n/bin/bash\n/bin/zsh\n/usr/bin/zsh\n/opt/missing/fish\nrelative/sh\n\n";
        let shells = unix_shells(
            &ShellCommand::new("/bin/zsh").arg("-l"),
            etc,
            |p| !p.starts_with("/opt"),
            true,
        );
        let ids: Vec<_> = shells.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(ids, ["zsh", "bash"]);
        assert_eq!(shells[0].name, "Zsh");
        assert_eq!(shells[1].command.args, [std::ffi::OsString::from("-l")]);
    }

    #[test]
    fn windows_lists_builtin_shells_and_wsl() {
        // A bare name: backslash paths only split on Windows.
        let default = ShellCommand::new("pwsh.exe").arg("-NoLogo");
        let shells = windows_shells(&default, |_| true, vec!["Ubuntu".into()]);
        let ids: Vec<_> = shells.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(ids[..3], ["pwsh", "powershell", "cmd"]);
        assert!(ids.contains(&"wsl:Ubuntu"));
        let wsl = shells.iter().find(|s| s.id == "wsl:Ubuntu").unwrap();
        assert_eq!(wsl.name, "Ubuntu (WSL)");
        assert_eq!(
            wsl.command.args,
            ["-d", "Ubuntu"].map(std::ffi::OsString::from)
        );
    }

    #[test]
    fn wsl_list_is_utf16_with_optional_bom_and_nul_padding() {
        let text = "\u{feff}Ubuntu-22.04\r\ndocker-desktop\r\n\r\n";
        let bytes: Vec<u8> = text.encode_utf16().flat_map(u16::to_le_bytes).collect();
        assert_eq!(parse_wsl_list(&bytes), ["Ubuntu-22.04", "docker-desktop"]);
        assert_eq!(parse_wsl_list(&[]), Vec::<String>::new());
    }

    #[test]
    fn detection_finds_at_least_the_default_shell() {
        assert_ne!(detect_shells(), Vec::new());
    }
}
