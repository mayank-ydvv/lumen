//! The shell picker's list, and how a profile or shell id becomes a command to run.

use super::IpcError;
use super::settings::{Profile, Settings};
use lumen_pty::{DetectedShell, ShellCommand, SpawnOptions, detect_shells};
use lumen_storage::Store;
use serde::Serialize;
use specta::Type;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// Detected once per run, on first use (Windows asks `wsl.exe`, which takes a moment).
static SHELLS: OnceLock<Vec<DetectedShell>> = OnceLock::new();

fn shells() -> &'static [DetectedShell] {
    SHELLS.get_or_init(detect_shells)
}

/// The ids of the installed shells.
pub(crate) fn shell_ids() -> impl Iterator<Item = &'static str> {
    shells().iter().map(|s| s.id.as_str())
}

/// An installed shell, as the picker shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct ShellInfo {
    /// Stable id, e.g. `zsh`, `pwsh` or `wsl:Ubuntu`; usable as a spawn `profile`.
    pub id: String,
    /// Display name.
    pub name: String,
    /// Program path, shown as a hint.
    pub program: String,
}

/// Installed shells, the user's default first.
///
/// # Errors
/// Fails only if the background task cannot run.
#[tauri::command]
pub async fn shells_list() -> Result<Vec<ShellInfo>, IpcError> {
    tauri::async_runtime::spawn_blocking(|| {
        shells()
            .iter()
            .map(|s| ShellInfo {
                id: s.id.clone(),
                name: s.name.clone(),
                program: s.command.program.to_string_lossy().into_owned(),
            })
            .collect()
    })
    .await
    .map_err(|e| IpcError {
        code: "shells".to_owned(),
        message: e.to_string(),
    })
}

fn not_found(what: &str) -> IpcError {
    IpcError {
        code: "unknown_profile".to_owned(),
        message: format!("{what} was not found"),
    }
}

/// Builds the spawn options for `launch` (a saved profile id or a detected shell id;
/// `None` = the user's default profile, else the system default shell).
///
/// The UI never names a program directly: whatever runs comes from the user's saved
/// profiles or from the shells found on this machine (security rule: no generic exec).
/// `cwd` (a restored pane's folder) wins over the profile's, if it still exists.
pub(crate) fn resolve_launch(
    store: &Store,
    launch: Option<&str>,
    cwd: Option<&str>,
    cols: u16,
    rows: u16,
) -> Result<SpawnOptions, IpcError> {
    let mut opts = SpawnOptions::default_shell(cols, rows);
    let launch = match launch {
        Some(id) => Some(id.to_owned()),
        None => store
            .get::<Settings>("settings")
            .ok()
            .flatten()
            .and_then(|s| s.default_profile),
    };
    if let Some(id) = launch {
        let profiles: Vec<Profile> = store.profiles().unwrap_or_default();
        if let Some(profile) = profiles.into_iter().find(|p| p.id == id) {
            apply_profile(&mut opts, &profile, shells())?;
        } else if let Some(shell) = shells().iter().find(|s| s.id == id) {
            opts.command = shell.command.clone();
        } else {
            return Err(not_found(&format!("profile or shell `{id}`")));
        }
    }
    if let Some(dir) = cwd.map(PathBuf::from).filter(|d| d.is_dir()) {
        opts.cwd = Some(dir);
    }
    Ok(opts)
}

/// Program: a detected shell id, or an existing absolute path. Args replace the
/// shell's own only when the profile sets some.
fn apply_profile(
    opts: &mut SpawnOptions,
    profile: &Profile,
    detected: &[DetectedShell],
) -> Result<(), IpcError> {
    if let Some(program) = profile.program.as_deref().filter(|p| !p.is_empty()) {
        opts.command = if let Some(shell) = detected.iter().find(|s| s.id == program) {
            shell.command.clone()
        } else if Path::new(program).is_absolute() && Path::new(program).is_file() {
            ShellCommand::new(program)
        } else {
            return Err(not_found(&format!(
                "program `{program}` of profile `{}`",
                profile.name
            )));
        };
    }
    if !profile.args.is_empty() {
        opts.command.args = profile.args.iter().map(OsString::from).collect();
    }
    if let Some(dir) = profile
        .cwd
        .as_deref()
        .map(PathBuf::from)
        .filter(|d| d.is_dir())
    {
        opts.cwd = Some(dir);
    }
    opts.env.extend(
        profile
            .env
            .iter()
            .map(|v| (v.name.clone(), v.value.clone())),
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ipc::settings::EnvVar;

    fn profile(program: Option<&str>) -> Profile {
        Profile {
            id: "p".into(),
            name: "Work".into(),
            program: program.map(str::to_owned),
            args: vec![],
            cwd: None,
            env: vec![EnvVar {
                name: "FOO".into(),
                value: "bar".into(),
            }],
            theme: None,
            font_size: None,
            raw_input: false,
        }
    }

    fn detected() -> Vec<DetectedShell> {
        vec![DetectedShell {
            id: "fish".into(),
            name: "Fish".into(),
            command: ShellCommand::new("/usr/bin/fish").arg("-l"),
        }]
    }

    #[test]
    fn a_profile_can_name_a_detected_shell_and_add_env() {
        let mut opts = SpawnOptions::default_shell(80, 24);
        apply_profile(&mut opts, &profile(Some("fish")), &detected()).unwrap();
        assert_eq!(opts.command, ShellCommand::new("/usr/bin/fish").arg("-l"));
        assert_eq!(opts.env, [("FOO".to_owned(), "bar".to_owned())]);
    }

    #[test]
    fn profile_args_replace_the_shell_defaults() {
        let mut opts = SpawnOptions::default_shell(80, 24);
        let mut p = profile(Some("fish"));
        p.args = vec!["--private".into()];
        apply_profile(&mut opts, &p, &detected()).unwrap();
        assert_eq!(opts.command.args, [OsString::from("--private")]);
    }

    #[test]
    fn unknown_programs_are_refused() {
        let mut opts = SpawnOptions::default_shell(80, 24);
        let err = apply_profile(&mut opts, &profile(Some("not-a-shell")), &detected()).unwrap_err();
        assert_eq!(err.code, "unknown_profile");
    }

    #[test]
    fn unknown_launch_ids_are_refused_and_none_is_the_default_shell() {
        let store = Store::open_in_memory().unwrap();
        assert!(resolve_launch(&store, Some("nope"), None, 80, 24).is_err());
        let opts = resolve_launch(&store, None, None, 80, 24).unwrap();
        assert_eq!(opts.command, lumen_pty::default_shell());
    }

    #[test]
    fn a_restored_cwd_is_used_only_if_it_still_exists() {
        let store = Store::open_in_memory().unwrap();
        let tmp = std::env::temp_dir();
        let opts = resolve_launch(&store, None, tmp.to_str(), 80, 24).unwrap();
        assert_eq!(opts.cwd, Some(tmp));
        let gone = resolve_launch(&store, None, Some("/no/such/dir/lumen"), 80, 24).unwrap();
        assert_eq!(gone.cwd, None);
    }
}
