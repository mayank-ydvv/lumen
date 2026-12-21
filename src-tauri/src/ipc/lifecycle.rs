//! Quitting with a chance to save: the core asks the UI to save the session first.
//!
//! Closing the window or quitting (Cmd+Q, the app menu, logging out) is held once and
//! [`QuitRequested`] is sent; the UI saves, then calls [`app_quit`]. If the UI does not
//! answer within [`SAVE_GRACE`], the app quits anyway, so a hung page can't block it.

use serde::Serialize;
use specta::Type;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_specta::Event;

/// How long the UI gets to save before the app quits regardless.
pub const SAVE_GRACE: Duration = Duration::from_secs(2);

/// Sent once when the user closes the window or quits: save now, then call `app_quit`.
#[derive(Debug, Clone, Serialize, Type, Event)]
pub struct QuitRequested;

/// Whether the UI has already been asked; the second request goes through.
#[derive(Debug, Default)]
pub struct QuitState(AtomicBool);

impl QuitState {
    /// True the first time only: hold the quit and ask the UI to save.
    pub fn should_hold(&self) -> bool {
        !self.0.swap(true, Ordering::SeqCst)
    }
}

/// Holds a quit the first time: tells the UI to save and starts the grace timer.
/// Returns whether the caller must prevent the close/exit it is handling.
#[must_use]
pub fn hold_for_save(app: &AppHandle) -> bool {
    if !app.state::<QuitState>().should_hold() {
        return false;
    }
    if QuitRequested.emit(app).is_err() {
        return false; // no UI to save anything: just quit
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(SAVE_GRACE);
        app.exit(0);
    });
    true
}

/// The UI has saved: quit now.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri passes command arguments by value
pub fn app_quit(app: AppHandle) {
    app.state::<QuitState>().0.store(true, Ordering::SeqCst);
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_first_quit_is_held() {
        let state = QuitState::default();
        assert!(state.should_hold());
        assert!(!state.should_hold());
        assert!(!state.should_hold());
    }
}
