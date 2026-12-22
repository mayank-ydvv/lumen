//! A notification when a long command ends while Lumen is in the background.

// Tauri builds command arguments by value from the request, so they cannot be borrowed.
#![allow(clippy::needless_pass_by_value)]

use super::settings::stored_settings;
use lumen_pty::{PaneId, PtyManager};
use lumen_storage::Store;
use std::sync::Arc;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_notification::NotificationExt;

/// Shorter commands say nothing.
const LONG_SECONDS: u32 = 10;

/// `42s`, `1m 05s`, `2h 03m`.
fn duration(seconds: u32) -> String {
    match (seconds / 3600, seconds / 60 % 60, seconds % 60) {
        (0, 0, s) => format!("{s}s"),
        (0, m, s) => format!("{m}m {s:02}s"),
        (h, m, _) => format!("{h}h {m:02}m"),
    }
}

/// Title and text. Only the program's name: its arguments can hold secrets, and
/// notifications show on lock screens.
fn text(command: Option<&str>, exit: Option<i32>, seconds: u32) -> (String, String) {
    let name = command.and_then(lumen_complete::program_name);
    let name = name.as_deref().unwrap_or("A command");
    let title = match exit {
        Some(0) | None => format!("{name} finished"),
        Some(code) => format!("{name} failed (exit {code})"),
    };
    (title, format!("After {}", duration(seconds)))
}

/// Tells the user that a command ended, if it was long, no Lumen window has the focus, and
/// the setting is on. The system asks for permission the first time. Only for panes with
/// Lumen's hooks: elsewhere any output could claim that a command ended.
#[tauri::command]
pub fn command_ended(
    app: AppHandle,
    manager: State<'_, PtyManager>,
    store: State<'_, Arc<Store>>,
    pane: PaneId,
    command: Option<String>,
    exit: Option<i32>,
    seconds: u32,
) {
    let focused = || {
        app.webview_windows()
            .values()
            .any(|w| w.is_focused().unwrap_or(false))
    };
    if seconds < LONG_SECONDS
        || focused()
        || manager.environment(pane).is_none()
        || !stored_settings(&store).notify
    {
        return;
    }
    let (title, body) = text(command.as_deref(), exit, seconds);
    let shown = app.notification().builder().title(title).body(body).show();
    if let Err(err) = shown {
        eprintln!("lumen: notification not shown: {err}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_the_program_and_never_its_arguments() {
        for (command, exit, seconds, title, body) in [
            (
                Some("cargo test --all"),
                Some(0),
                12,
                "cargo finished",
                "After 12s",
            ),
            (
                Some("API_KEY=abc sudo ./deploy.sh s3cret"),
                Some(2),
                65,
                "deploy.sh failed (exit 2)",
                "After 1m 05s",
            ),
            (
                Some("KEY='a;b' x"),
                Some(0),
                7380,
                "A command finished",
                "After 2h 03m",
            ),
            (None, None, 10, "A command finished", "After 10s"),
        ] {
            assert_eq!(
                text(command, exit, seconds),
                (title.to_owned(), body.to_owned())
            );
        }
    }
}
