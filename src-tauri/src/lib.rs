//! Lumen desktop app: builds the Tauri application and registers the typed IPC layer.

pub mod crash;
#[cfg(feature = "drive")]
pub mod drive;
pub mod early;
pub mod ipc;
pub mod node;
pub mod quake;
#[cfg(target_os = "macos")]
pub mod siri_badge;
pub mod trace;

use lumen_pty::PtyManager;
use lumen_storage::Store;
use std::sync::Arc;
use tauri::webview::PageLoadEvent;
use tauri::{App, Manager, RunEvent, WebviewWindowBuilder, WindowEvent};

/// Ends every shell and agent session, side by side: each may take two seconds.
pub(crate) fn end_programs(app: &tauri::AppHandle) {
    let agents = app.state::<ipc::agent::AgentState>().inner().clone();
    let agents = std::thread::spawn(move || agents.close_all());
    app.state::<PtyManager>().kill_all();
    let _ = agents.join();
}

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

/// Opens the main window as `tauri.conf.json` describes it. The configuration says
/// `create: false`, because Tauri would otherwise open it before `setup`, and making it takes
/// about 100 ms in which the first shell can already start.
fn create_main_window(app: &App) -> anyhow::Result<()> {
    let config = app.config().app.windows.first();
    let config = config.ok_or_else(|| anyhow::anyhow!("no window in tauri.conf.json"))?;
    WebviewWindowBuilder::from_config(app.handle(), config)?.build()?;
    trace::mark("window made");
    Ok(())
}

/// Everything between Tauri's start and the first window.
fn set_up(app: &mut App, ipc: &tauri_specta::Builder<tauri::Wry>) -> anyhow::Result<()> {
    trace::mark("setup");
    if let Ok(data) = app.path().app_data_dir() {
        crash::watch(data.join("error-notes"));
    }
    ipc.mount_events(app)?;
    if ipc::update::offered() {
        app.handle()
            .plugin(tauri_plugin_updater::Builder::new().build())?;
    }
    let store = Arc::new(open_store(app)?);
    let settings = ipc::settings::stored_settings(&store);
    // Finished commands go to history from each pane's output thread.
    match lumen_blocks::HistoryWriter::start(Arc::clone(&store), settings.history_bytes()) {
        Ok(writer) => {
            app.state::<PtyManager>().set_observers(writer.observers());
            app.manage(writer);
        }
        Err(err) => eprintln!("lumen: command history unavailable: {err}"),
    }
    quake::set_hotkey(app.handle(), settings.quake_hotkey);
    app.manage(store);
    early::start(app.handle());
    create_main_window(app)?;
    #[cfg(feature = "drive")]
    drive::start(app.handle());
    #[cfg(target_os = "macos")]
    {
        app.set_menu(ipc::lifecycle::app_menu(app.handle())?)?;
        if let Some(window) = app.get_webview_window("main") {
            siri_badge::switch_off(&window)?;
        }
    }
    Ok(())
}

/// Builds and runs the Tauri application until the last window closes.
///
/// # Errors
/// Returns an error if the Tauri runtime fails to start.
pub fn run() -> anyhow::Result<()> {
    trace::mark("main");
    let ipc = ipc::builder();
    let app = tauri::Builder::default()
        .manage(PtyManager::new())
        .manage(early::EarlyShell::default())
        .manage(ipc::lifecycle::QuitState::default())
        .manage(ipc::ssh::SshState::default())
        .manage(ipc::context::ContextState::default())
        .manage(ipc::computer::ComputerState::default())
        .manage(ipc::diagnose::ProgramState::default())
        .manage(ipc::complete::SpecState::default())
        .manage(ipc::learn::PageState::default())
        .manage(ipc::lessons::LessonState::default())
        .manage(ipc::ai::AiState::default())
        .manage(ipc::agent::AgentState::default())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(quake::on_shortcut)
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .manage(ipc::plugins::PluginState::default())
        .manage(ipc::update::UpdateState::default())
        .register_asynchronous_uri_scheme_protocol(
            ipc::plugins::SCHEME,
            |ctx, request, responder| {
                let app = ctx.app_handle().clone();
                std::thread::spawn(move || {
                    responder.respond(ipc::plugins::serve(&app, request.uri()));
                });
            },
        )
        .invoke_handler(ipc.invoke_handler())
        .on_menu_event(|app, event| {
            if event.id() == ipc::lifecycle::QUIT_MENU_ID {
                ipc::lifecycle::quit_from_menu(app);
            }
        })
        .on_page_load(|webview, payload| {
            if webview.label() == "main" {
                trace::mark(match payload.event() {
                    PageLoadEvent::Started => "page started",
                    PageLoadEvent::Finished => "page loaded",
                });
            }
        })
        .setup(move |app| Ok(set_up(app, &ipc)?))
        .on_window_event(|window, event| {
            let quake = window.label() == quake::LABEL;
            match event {
                // The drop-down only hides; its shells live until Lumen quits.
                WindowEvent::CloseRequested { api, .. } if quake => {
                    api.prevent_close();
                    let _ = window.hide();
                }
                WindowEvent::Focused(false) if quake => {
                    let _ = window.hide();
                }
                // Give the UI a moment to save the session before the main window goes.
                WindowEvent::CloseRequested { api, .. } => {
                    if ipc::lifecycle::hold_for_save(window.app_handle()) {
                        api.prevent_close();
                    }
                }
                // Closing the main window quits Lumen: no shells may be left behind it.
                WindowEvent::Destroyed if !quake => end_programs(window.app_handle()),
                _ => {}
            }
        })
        .build(tauri::generate_context!())?;
    app.run(|app, event| match event {
        // A user quit (Cmd+Q, menu, logout) has no code; app.exit(n) has one and goes through.
        RunEvent::ExitRequested {
            code: None, api, ..
        } => {
            if ipc::lifecycle::hold_for_save(app) {
                api.prevent_exit();
            }
        }
        RunEvent::Exit => end_programs(app),
        _ => {}
    });
    Ok(())
}
