//! Lumen desktop app: builds the Tauri application and registers the typed IPC layer.

pub mod ipc;

/// Builds and runs the Tauri application until the last window closes.
///
/// # Errors
/// Returns an error if the Tauri runtime fails to start.
pub fn run() -> anyhow::Result<()> {
    let ipc = ipc::builder();
    tauri::Builder::default()
        .invoke_handler(ipc.invoke_handler())
        .setup(move |app| {
            ipc.mount_events(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())?;
    Ok(())
}
