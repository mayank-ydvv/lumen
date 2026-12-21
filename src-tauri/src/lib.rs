//! Lumen desktop app: builds the Tauri application and registers the typed IPC layer.

pub mod ipc;

use lumen_pty::PtyManager;
use lumen_storage::Store;
use std::sync::Arc;
use tauri::{App, Manager, RunEvent, WindowEvent};

/// Opens `lumen.db` in the app-data folder. If that fails (unwritable folder, or a file
/// from a newer Lumen), Lumen still starts with in-memory storage: nothing is saved, and
/// the file on disk is left untouched.
fn open_store(app: &App) -> anyhow::Result<Store> {
    let opened = app
        .path()
        .app_data_dir()
        .map_err(anyhow::Error::from)
        .and_then(|dir| {
            std::fs::create_dir_all(&dir)?;
            Ok(Store::open(&dir.join("lumen.db"))?)
        });
    match opened {
        Ok(store) => Ok(store),
        Err(err) => {
            eprintln!("lumen: storage unavailable, settings will not be saved: {err:#}");
            Ok(Store::open_in_memory()?)
        }
    }
}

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
            app.manage(Arc::new(open_store(app)?));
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
