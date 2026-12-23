//! What Lumen says about itself, and its notes on its own errors.

use super::IpcError;
use crate::crash;
use serde::Serialize;
use specta::Type;
use tauri::{AppHandle, Manager};

fn io(message: impl std::fmt::Display) -> IpcError {
    IpcError {
        code: "io".to_owned(),
        message: message.to_string(),
    }
}

/// What the About page shows.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct About {
    /// `1.2.3`.
    pub version: String,
    /// Such as `macos (aarch64)`.
    pub system: String,
    /// Files in the folder of error notes.
    pub notes: u32,
    /// Whether this build can look for updates.
    pub updates: bool,
}

/// The version, the system and how many error notes there are.
#[tauri::command]
#[must_use]
#[allow(clippy::needless_pass_by_value)] // Tauri commands take owned arguments.
pub fn about(app: AppHandle) -> About {
    let notes = crash::folder().map_or(0, crash::count);
    About {
        version: app.package_info().version.to_string(),
        system: format!("{} ({})", std::env::consts::OS, std::env::consts::ARCH),
        notes: u32::try_from(notes).unwrap_or(u32::MAX),
        updates: super::update::offered(),
    }
}

/// Shows the folder of error notes in the file manager.
///
/// # Errors
/// `io` if it can't be made or opened.
#[tauri::command]
pub fn error_notes_open() -> Result<(), IpcError> {
    let folder = crash::folder().ok_or_else(|| io("There is no folder for them."))?;
    std::fs::create_dir_all(folder)
        .and_then(|()| open::that_detached(folder))
        .map_err(io)
}

/// Notes an error in the window. Only its kind and the places in the code are kept.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri commands take owned arguments.
pub fn window_error(kind: String, stack: String) {
    crash::window_error(&kind, &stack);
}

/// Starts Lumen again, after the window broke. The session comes back as after any quit.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri commands take owned arguments.
pub fn app_restart(app: AppHandle) {
    // Else the exit would wait for a window that can't save any more.
    app.state::<super::lifecycle::QuitState>().skip();
    app.request_restart();
}
