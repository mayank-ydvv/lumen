//! The drop-down ("quake") terminal: a second, borderless window that a global hotkey slides
//! in at the top of the screen under the pointer, and hides again.
//!
//! It is created the first time the hotkey is pressed, so it costs nothing until used. The
//! hotkey is off by default. The window never saves or restores a session (the UI checks its
//! label), and closing it only hides it: its shells live until Lumen quits.

use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use tauri_plugin_global_shortcut::{
    Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutEvent, ShortcutState,
};

use crate::ipc::settings::QuakeHotkey;

/// The drop-down window's label (the main window is `main`).
pub const LABEL: &str = "quake";
/// Share of the screen's height the window takes.
const HEIGHT_PERCENT: u32 = 40;

/// The key combination for a hotkey setting; `None` when off.
#[must_use]
pub fn shortcut(hotkey: QuakeHotkey) -> Option<Shortcut> {
    match hotkey {
        QuakeHotkey::Off => None,
        QuakeHotkey::CtrlBackquote => {
            Some(Shortcut::new(Some(Modifiers::CONTROL), Code::Backquote))
        }
        QuakeHotkey::AltSpace => Some(Shortcut::new(Some(Modifiers::ALT), Code::Space)),
        QuakeHotkey::F12 => Some(Shortcut::new(None, Code::F12)),
    }
}

/// Registers the hotkey (replacing any previous one), or none for `Off`. A key another app
/// already owns is reported and skipped: Lumen keeps working without the drop-down.
pub fn set_hotkey(app: &AppHandle, hotkey: QuakeHotkey) {
    let shortcuts = app.global_shortcut();
    if let Err(err) = shortcuts.unregister_all() {
        eprintln!("lumen: could not clear the drop-down hotkey: {err}");
    }
    if let Some(key) = shortcut(hotkey)
        && let Err(err) = shortcuts.register(key)
    {
        eprintln!("lumen: drop-down hotkey unavailable (another app may use it): {err}");
    }
}

/// Global-shortcut handler: toggles on key down only.
pub fn on_shortcut(app: &AppHandle, _shortcut: &Shortcut, event: ShortcutEvent) {
    if event.state == ShortcutState::Pressed
        && let Err(err) = toggle(app)
    {
        eprintln!("lumen: drop-down terminal failed: {err}");
    }
}

/// Shows the window (creating it on first use) on the screen under the pointer, or hides it
/// when it is already in front.
///
/// # Errors
/// If the window can't be created, placed or shown.
pub fn toggle(app: &AppHandle) -> tauri::Result<()> {
    let window = match app.get_webview_window(LABEL) {
        Some(window) => window,
        None => create(app)?,
    };
    if window.is_visible()? && window.is_focused()? {
        return window.hide();
    }
    place(app, &window)?;
    window.show()?;
    window.set_focus()
}

fn create(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("Lumen")
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .visible(false)
        .visible_on_all_workspaces(true)
        .build()?;
    #[cfg(target_os = "macos")]
    crate::siri_badge::switch_off(&window)?;
    Ok(window)
}

/// Full width of the work area (menu bar and dock/taskbar excluded) of the screen under the
/// pointer, `HEIGHT_PERCENT` of its height, at its top.
fn place(app: &AppHandle, window: &WebviewWindow) -> tauri::Result<()> {
    let under_pointer = app
        .cursor_position()
        .ok()
        .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten());
    let Some(monitor) = under_pointer.or(window.primary_monitor()?) else {
        return Ok(());
    };
    let area = monitor.work_area();
    let (pos, size) = frame(
        (area.position.x, area.position.y),
        (area.size.width, area.size.height),
    );
    window.set_size(PhysicalSize::new(size.0, size.1))?;
    window.set_position(PhysicalPosition::new(pos.0, pos.1))
}

/// Position and size for a work area given as (x, y) and (width, height). O(1).
fn frame(origin: (i32, i32), size: (u32, u32)) -> ((i32, i32), (u32, u32)) {
    (origin, (size.0, size.1 * HEIGHT_PERCENT / 100))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn off_has_no_shortcut_and_each_choice_maps_to_one() {
        assert_eq!(shortcut(QuakeHotkey::Off), None);
        let keys = [
            QuakeHotkey::CtrlBackquote,
            QuakeHotkey::AltSpace,
            QuakeHotkey::F12,
        ]
        .map(|h| shortcut(h).unwrap());
        assert_eq!(
            keys[0],
            Shortcut::new(Some(Modifiers::CONTROL), Code::Backquote)
        );
        assert_eq!(keys[1], Shortcut::new(Some(Modifiers::ALT), Code::Space));
        assert_eq!(keys[2], Shortcut::new(None, Code::F12));
    }

    #[test]
    fn frame_spans_the_width_at_the_top_of_the_work_area() {
        assert_eq!(frame((0, 25), (2560, 1415)), ((0, 25), (2560, 566)));
        // A second screen to the left, at negative coordinates.
        assert_eq!(frame((-1920, 0), (1920, 1040)), ((-1920, 0), (1920, 416)));
    }
}
