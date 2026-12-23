//! Starts shells with Lumen's hooks, without touching the user's dotfiles.
//!
//! The hook scripts are compiled in and written once to a folder named by a hash of their
//! contents ([`install`]), so an update never runs stale hooks. [`inject`] then gives the
//! arguments and environment that make each shell load them after the user's own files:
//!
//! - zsh: `ZDOTDIR` points at a shim whose `.zshenv` restores the user's `ZDOTDIR`.
//! - bash: `--init-file` with a wrapper that sources the usual startup files itself.
//! - fish: a `vendor_conf.d` folder prepended to `XDG_DATA_DIRS` (restored by the script).
//! - PowerShell: `-NoExit -Command`, which runs after the user's profile.
//!
//! Anything else (cmd.exe, WSL, unknown shells, or a shell asked to run a script) starts
//! without hooks.

use std::ffi::OsString;
use std::hash::{BuildHasher, Hasher};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

const ZSHENV: &str = include_str!("../../../shell/zshenv.zsh");
const ZSH: &str = include_str!("../../../shell/lumen.zsh");
const BASH: &str = include_str!("../../../shell/lumen.bash");
const FISH: &str = include_str!("../../../shell/lumen.fish");
const PWSH: &str = include_str!("../../../shell/lumen.ps1");

/// Where each script goes inside the install folder.
const FILES: [(&str, &str); 5] = [
    ("zsh/.zshenv", ZSHENV),
    ("zsh/lumen.zsh", ZSH),
    ("bash/lumen.bash", BASH),
    ("fish/fish/vendor_conf.d/lumen.fish", FISH),
    ("pwsh/lumen.ps1", PWSH),
];

/// Environment variable that carries the pane's nonce to the hooks (which unset it).
pub const NONCE_VAR: &str = "LUMEN_SI_NONCE";

/// Set when prompts get two empty lines above them, where Lumen draws a heading.
pub const GAP_VAR: &str = "LUMEN_SI_GAP";

/// A shell Lumen has hooks for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShellKind {
    /// zsh
    Zsh,
    /// bash 3.2+
    Bash,
    /// fish 3.1+
    Fish,
    /// PowerShell 7 (`pwsh`) or Windows PowerShell 5.1 (`powershell`)
    Pwsh,
}

impl ShellKind {
    /// The kind of shell a program is, from its file name (`/bin/zsh`, `pwsh.exe`).
    #[must_use]
    pub fn of(program: &Path) -> Option<Self> {
        let stem = program.file_stem()?.to_str()?.to_ascii_lowercase();
        match stem.as_str() {
            "zsh" => Some(Self::Zsh),
            "bash" => Some(Self::Bash),
            "fish" => Some(Self::Fish),
            "pwsh" | "powershell" => Some(Self::Pwsh),
            _ => None,
        }
    }
}

/// How to start a shell with hooks.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Injection {
    /// The shell's full argument list (replaces the original).
    pub args: Vec<OsString>,
    /// Variables to set on top of the inherited environment.
    pub env: Vec<(String, String)>,
    /// The pane's secret; markers must carry it.
    pub nonce: String,
}

/// Writes the hook scripts under `base` (Lumen's app-data folder) and returns the folder
/// that holds them, `base/shell-integration/<content hash>`. Files already there with the
/// right contents are left alone; others are written through a temporary file and a rename,
/// so a shell starting at the same moment never reads half a script.
///
/// # Errors
/// Returns the I/O error if a folder or file can't be written.
pub fn install(base: &Path) -> io::Result<PathBuf> {
    let dir = base.join("shell-integration").join(content_hash());
    for (rel, contents) in FILES {
        let path = dir.join(rel);
        if std::fs::read(&path).is_ok_and(|have| have == contents.as_bytes()) {
            continue;
        }
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let tmp = path.with_extension(format!("tmp{}", std::process::id()));
        std::fs::write(&tmp, contents)?;
        std::fs::rename(&tmp, &path)?;
    }
    Ok(dir)
}

/// FNV-1a over all scripts, as 16 hex digits: stable across builds and Rust versions.
fn content_hash() -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for (rel, contents) in FILES {
        for byte in rel.bytes().chain([0]).chain(contents.bytes()) {
            hash ^= u64::from(byte);
            hash = hash.wrapping_mul(0x0100_0000_01b3);
        }
    }
    format!("{hash:016x}")
}

/// A fresh 128-bit nonce as 32 hex digits.
///
/// Uses the standard library's randomly keyed `SipHash` (`RandomState`, seeded from the OS)
/// over a counter and the time, so no new dependency is needed. The nonce only has to be
/// unguessable by text printed in the pane, not by code running as the user.
#[must_use]
pub fn new_nonce() -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let mut words = [0u64; 2];
    for word in &mut words {
        let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
        hasher.write_u64(COUNTER.fetch_add(1, Ordering::Relaxed));
        hasher.write_u128(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| d.as_nanos()),
        );
        *word = hasher.finish();
    }
    format!("{:016x}{:016x}", words[0], words[1])
}

/// How to start `kind` with hooks from the install folder `scripts`, given its usual
/// arguments. `getenv` reads the environment the shell would inherit (with the profile's
/// variables applied); with `gap`, prompts leave room for a heading. `None` means: start it
/// as it is, without hooks.
pub fn inject(
    kind: ShellKind,
    scripts: &Path,
    args: &[OsString],
    gap: bool,
    getenv: impl Fn(&str) -> Option<String>,
) -> Option<Injection> {
    let nonce = new_nonce();
    let mut env = vec![(NONCE_VAR.to_owned(), nonce.clone())];
    if gap {
        env.push((GAP_VAR.to_owned(), "1".to_owned()));
    }
    let dir = |rel: &str| scripts.join(rel).to_str().map(str::to_owned);
    let args = match kind {
        ShellKind::Zsh => {
            env.push(("ZDOTDIR".to_owned(), dir("zsh")?));
            if let Some(orig) = getenv("ZDOTDIR") {
                env.push(("LUMEN_ORIG_ZDOTDIR".to_owned(), orig));
            }
            args.to_vec()
        }
        ShellKind::Bash => {
            let mut login = false;
            for arg in args {
                match arg.to_str()? {
                    "-l" | "--login" => login = true,
                    "-i" => {}
                    _ => return None, // a script or `-c`: not an interactive shell
                }
            }
            if login {
                env.push(("LUMEN_BASH_LOGIN".to_owned(), "1".to_owned()));
            }
            vec!["--init-file".into(), dir("bash/lumen.bash")?.into()]
        }
        ShellKind::Fish => {
            if cfg!(windows) {
                return None;
            }
            let orig = getenv("XDG_DATA_DIRS");
            let rest = orig.clone().filter(|d| !d.is_empty());
            let rest = rest.as_deref().unwrap_or("/usr/local/share:/usr/share");
            env.push((
                "XDG_DATA_DIRS".to_owned(),
                format!("{}:{rest}", dir("fish")?),
            ));
            if let Some(orig) = orig {
                env.push(("LUMEN_ORIG_XDG_DATA_DIRS".to_owned(), orig));
            }
            args.to_vec()
        }
        ShellKind::Pwsh => {
            const SAFE: [&str; 12] = [
                "-nologo",
                "-nol",
                "-noexit",
                "-noe",
                "-login",
                "-l",
                "-mta",
                "-sta",
                "-noprofile",
                "-nop",
                "-interactive",
                "-i",
            ];
            if !args.iter().all(|a| {
                a.to_str()
                    .is_some_and(|a| SAFE.contains(&a.to_ascii_lowercase().as_str()))
            }) {
                return None;
            }
            // Read as text and run, like any -Command: our own script, not the user's
            // execution-policy decision about script files.
            let script = dir("pwsh/lumen.ps1")?.replace('\'', "''");
            let mut all = args.to_vec();
            all.extend([
                "-NoExit".into(),
                "-Command".into(),
                format!("Invoke-Expression ([IO.File]::ReadAllText('{script}'))").into(),
            ]);
            all
        }
    };
    Some(Injection { args, env, nonce })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn os(args: &[&str]) -> Vec<OsString> {
        args.iter().map(OsString::from).collect()
    }

    fn get<'a>(inj: &'a Injection, key: &str) -> Option<&'a str> {
        inj.env
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_str())
    }

    #[test]
    fn shells_are_known_by_file_name() {
        assert_eq!(ShellKind::of(Path::new("/bin/zsh")), Some(ShellKind::Zsh));
        assert_eq!(
            ShellKind::of(Path::new("/opt/homebrew/bin/fish")),
            Some(ShellKind::Fish)
        );
        assert_eq!(
            ShellKind::of(&Path::new("PowerShell").join("7").join("pwsh.exe")),
            Some(ShellKind::Pwsh)
        );
        assert_eq!(
            ShellKind::of(Path::new("POWERSHELL.EXE")),
            Some(ShellKind::Pwsh)
        );
        assert_eq!(ShellKind::of(Path::new("cmd.exe")), None);
        assert_eq!(ShellKind::of(Path::new("wsl.exe")), None);
    }

    #[test]
    fn zsh_keeps_its_args_and_remembers_the_users_zdotdir() {
        let dir = Path::new("/data/si");
        let inj = inject(ShellKind::Zsh, dir, &os(&["-l"]), false, |k| {
            (k == "ZDOTDIR").then(|| "/u/.config/zsh".into())
        })
        .unwrap();
        assert_eq!(inj.args, os(&["-l"]));
        assert_eq!(get(&inj, "ZDOTDIR"), dir.join("zsh").to_str());
        assert_eq!(get(&inj, "LUMEN_ORIG_ZDOTDIR"), Some("/u/.config/zsh"));
        assert_eq!(get(&inj, NONCE_VAR), Some(inj.nonce.as_str()));
        let unset = inject(ShellKind::Zsh, dir, &[], false, |_| None).unwrap();
        assert_eq!(get(&unset, "LUMEN_ORIG_ZDOTDIR"), None);
    }

    #[test]
    fn bash_login_is_done_by_the_wrapper_and_scripts_get_no_hooks() {
        let dir = Path::new("/data/si");
        let inj = inject(ShellKind::Bash, dir, &os(&["-l"]), false, |_| None).unwrap();
        assert_eq!(
            inj.args,
            vec![
                OsString::from("--init-file"),
                dir.join("bash/lumen.bash").into()
            ]
        );
        assert_eq!(get(&inj, "LUMEN_BASH_LOGIN"), Some("1"));
        let plain = inject(ShellKind::Bash, dir, &[], false, |_| None).unwrap();
        assert_eq!(get(&plain, "LUMEN_BASH_LOGIN"), None);
        assert_eq!(
            inject(ShellKind::Bash, dir, &os(&["-c", "make"]), false, |_| None),
            None
        );
        assert_eq!(
            inject(ShellKind::Bash, dir, &os(&["script.sh"]), false, |_| None),
            None
        );
    }

    #[cfg(unix)]
    #[test]
    fn fish_finds_the_hooks_through_xdg_data_dirs_and_gets_them_back() {
        let dir = Path::new("/data/si");
        let unset = inject(ShellKind::Fish, dir, &[], false, |_| None).unwrap();
        assert_eq!(
            get(&unset, "XDG_DATA_DIRS"),
            Some("/data/si/fish:/usr/local/share:/usr/share")
        );
        assert_eq!(get(&unset, "LUMEN_ORIG_XDG_DATA_DIRS"), None);
        let set = inject(ShellKind::Fish, dir, &[], false, |_| {
            Some("/nix/share".into())
        })
        .unwrap();
        assert_eq!(get(&set, "XDG_DATA_DIRS"), Some("/data/si/fish:/nix/share"));
        assert_eq!(get(&set, "LUMEN_ORIG_XDG_DATA_DIRS"), Some("/nix/share"));
    }

    #[test]
    fn pwsh_runs_the_script_after_the_profile_unless_given_a_command() {
        let dir = Path::new("/it's/si");
        let inj = inject(ShellKind::Pwsh, dir, &os(&["-NoLogo"]), false, |_| None).unwrap();
        assert_eq!(inj.args[..3], os(&["-NoLogo", "-NoExit", "-Command"]));
        let command = inj.args[3].to_str().unwrap();
        assert!(command.contains("it''s"), "{command}");
        assert!(command.starts_with("Invoke-Expression"));
        assert_eq!(
            inject(
                ShellKind::Pwsh,
                dir,
                &os(&["-Command", "dir"]),
                false,
                |_| None
            ),
            None
        );
        assert_eq!(
            inject(ShellKind::Pwsh, dir, &os(&["-c", "dir"]), false, |_| None),
            None
        );
        assert_eq!(
            inject(
                ShellKind::Pwsh,
                dir,
                &os(&["-File", "x.ps1"]),
                false,
                |_| None
            ),
            None
        );
    }

    #[test]
    fn nonces_are_long_hex_and_differ() {
        let a = new_nonce();
        let b = new_nonce();
        assert_eq!(a.len(), 32);
        assert!(a.bytes().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    #[test]
    fn install_writes_each_script_once_into_a_content_named_folder() {
        let base = std::env::temp_dir().join(format!("lumen-si-test-{}", new_nonce()));
        let dir = install(&base).unwrap();
        assert_eq!(dir.parent().unwrap(), base.join("shell-integration"));
        for (rel, contents) in FILES {
            assert_eq!(std::fs::read_to_string(dir.join(rel)).unwrap(), contents);
        }
        let zshrc = dir.join("zsh/.zshenv");
        let before = std::fs::metadata(&zshrc).unwrap().modified().unwrap();
        assert_eq!(install(&base).unwrap(), dir);
        assert_eq!(
            std::fs::metadata(&zshrc).unwrap().modified().unwrap(),
            before
        );
        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn room_for_a_heading_is_asked_for_through_the_environment() {
        let dir = Path::new("/data/si");
        let gap = |on| {
            let inj = inject(ShellKind::Zsh, dir, &[], on, |_| None).unwrap();
            get(&inj, GAP_VAR).map(str::to_owned)
        };
        assert_eq!(gap(false), None);
        assert_eq!(gap(true).as_deref(), Some("1"));
    }
}
