//! For tests and measurements only: runs a script inside the real window and writes down what it
//! returns, so the app can be checked without hands on it and without its window in front.
//! Exists only in builds made with `--features drive`; release builds never are.
//!
//! `LUMEN_DRIVE=<script.js> LUMEN_DRIVE_OUT=<file>` runs the script as the body of an async
//! function once the page is ready, writes `{"ok": …}` or `{"error": …}`, and quits.

use std::sync::mpsc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, WebviewWindow};

const PATIENCE: Duration = Duration::from_secs(120);
const READY: &str = "document.querySelector('[data-region=\"terminal\"]') !== null";

/// Starts waiting for the page, if the environment asks for it.
pub fn start(app: &AppHandle) {
    let (Some(script), Some(out)) = (
        std::env::var_os("LUMEN_DRIVE"),
        std::env::var_os("LUMEN_DRIVE_OUT"),
    ) else {
        return;
    };
    let app = app.clone();
    std::thread::spawn(move || {
        let answer = match (
            std::fs::read_to_string(script),
            app.get_webview_window("main"),
        ) {
            (Ok(script), Some(window)) => run(&window, &script),
            _ => None,
        };
        let answer = answer.unwrap_or_else(|| r#"{"error":"no answer"}"#.to_owned());
        if let Err(err) = std::fs::write(out, answer) {
            eprintln!("lumen: drive: {err}");
        }
        app.state::<crate::ipc::lifecycle::QuitState>().skip();
        app.exit(0);
    });
}

fn run(window: &WebviewWindow, script: &str) -> Option<String> {
    let until = Instant::now() + PATIENCE;
    while ask(window, READY).as_deref() != Some("true") {
        if Instant::now() > until {
            return None;
        }
    }
    let _ = window.eval(format!(
        "window.__drive = null; (async () => {{ {script}\n }})().then(\
         (ok) => {{ window.__drive = {{ ok: ok ?? null }}; }},\
         (e) => {{ window.__drive = {{ error: `${{e}}\\n${{e?.stack}}` }}; }});"
    ));
    while Instant::now() < until {
        if let Some(answer) = ask(window, "window.__drive").filter(|a| a.starts_with('{')) {
            return Some(answer);
        }
    }
    None
}

/// The value of an expression as JSON, after a short pause.
fn ask(window: &WebviewWindow, expression: &str) -> Option<String> {
    std::thread::sleep(Duration::from_millis(100));
    let (tx, rx) = mpsc::channel();
    window
        .eval_with_callback(expression, move |json| {
            let _ = tx.send(json);
        })
        .ok()?;
    rx.recv_timeout(Duration::from_secs(5)).ok()
}
