//! Lumen desktop app: builds the Tauri application and registers the typed IPC layer.

pub mod ipc;

use lumen_pty::PtyManager;
use tauri::{Manager, RunEvent, WindowEvent};

/// Builds and runs the Tauri application until the last window closes.
///
/// # Errors
/// Returns an error if the Tauri runtime fails to start.
pub fn run() -> anyhow::Result<()> {
    let ipc = ipc::builder();
    let app = tauri::Builder::default()
        .manage(PtyManager::new())
        .invoke_handler(ipc.invoke_handler())
        .setup(move |app| {
            ipc.mount_events(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window must not leave shells running behind it.
            if matches!(event, WindowEvent::Destroyed) {
                window.state::<PtyManager>().kill_all();
            }
        })
        .build(tauri::generate_context!())?;
    app.run(|app, event| {
        if matches!(event, RunEvent::Exit) {
            app.state::<PtyManager>().kill_all();
        }
    });
    Ok(())
}
