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

    /// Lets the next quit through without asking the UI.
    pub fn skip(&self) {
        self.0.store(true, Ordering::SeqCst);
    }
}

/// Holds a quit the first time: tells the UI to save and starts the grace timer.
/// Returns whether the caller must prevent the close/exit it is handling.
#[must_use]
pub fn hold_for_save(app: &AppHandle) -> bool {
    if !app.state::<QuitState>().should_hold() {
        return false;
    }
    if QuitRequested.emit_to(app, "main").is_err() {
        return false; // no UI to save anything: just quit
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(SAVE_GRACE);
        app.exit(0);
    });
    true
}

/// Menu id of the macOS app menu's Quit item, which Lumen handles itself.
pub const QUIT_MENU_ID: &str = "lumen-quit";

/// The default menu, with the macOS app menu's Quit replaced by one that saves first:
/// the built-in Quit item terminates the app without an `ExitRequested` event.
///
/// # Errors
/// Returns an error if the menu cannot be built.
#[cfg(target_os = "macos")]
pub fn app_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem, MenuItemKind};
    let menu = Menu::default(app)?;
    if let Some(MenuItemKind::Submenu(app_menu)) = menu.items()?.into_iter().next() {
        // The built-in Quit is the app menu's last item.
        let last = app_menu.items()?.len().saturating_sub(1);
        app_menu.remove_at(last)?;
        let name = &app.package_info().name;
        app_menu.append(&MenuItem::with_id(
            app,
            QUIT_MENU_ID,
            format!("Quit {name}"),
            true,
            Some("CmdOrCtrl+Q"),
        )?)?;
    }
    Ok(menu)
}

/// Lumen's own Quit menu item: save first, unless the UI was already asked.
pub fn quit_from_menu(app: &AppHandle) {
    if !hold_for_save(app) {
        app.exit(0);
    }
}

/// The UI has saved: quit now.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri passes command arguments by value
pub fn app_quit(app: AppHandle) {
    app.state::<QuitState>().skip();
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
