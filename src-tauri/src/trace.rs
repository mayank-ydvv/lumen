//! A startup log for measuring: with `LUMEN_TRACE_STARTUP=<file>`, one line per milestone,
//! `<milliseconds since 1970> <name>`. Off, it costs one check.

use lumen_pty::{EventKind, Output};
use std::io::Write;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

fn file() -> Option<&'static std::path::PathBuf> {
    static FILE: OnceLock<Option<std::path::PathBuf>> = OnceLock::new();
    FILE.get_or_init(|| std::env::var_os("LUMEN_TRACE_STARTUP").map(Into::into))
        .as_ref()
}

/// Notes that `name` has just happened.
pub fn mark(name: &str) {
    let Some(path) = file() else { return };
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0.0, |d| d.as_secs_f64() * 1000.0);
    if let Ok(mut log) = std::fs::OpenOptions::new()
        .append(true)
        .create(true)
        .open(path)
    {
        let _ = writeln!(log, "{now:.1} {name}");
    }
}

/// Bytes sent to the window up to and including the first prompt; 0 = no prompt yet.
static PROMPT_AT: AtomicUsize = AtomicUsize::new(0);
static SENT: AtomicUsize = AtomicUsize::new(0);
static ACKED: AtomicUsize = AtomicUsize::new(0);
static DRAWN: AtomicBool = AtomicBool::new(false);

/// Watches for the first prompt on its way to the window.
pub fn sent(out: &Output) {
    if file().is_none() || PROMPT_AT.load(Ordering::Relaxed) > 0 {
        return;
    }
    let total = SENT.fetch_add(out.consumed, Ordering::Relaxed) + out.consumed;
    if out.events.iter().any(|e| e.kind == EventKind::InputStart) {
        PROMPT_AT.store(total, Ordering::Relaxed);
        mark("prompt sent");
    }
}

/// The terminal has taken in `bytes`; once that covers the first prompt, it is usable. Meant
/// for a session of one pane.
pub fn acked(bytes: usize) {
    if file().is_none() || DRAWN.load(Ordering::Relaxed) {
        return;
    }
    let total = ACKED.fetch_add(bytes, Ordering::Relaxed) + bytes;
    let prompt = PROMPT_AT.load(Ordering::Relaxed);
    if prompt > 0 && total >= prompt && !DRAWN.swap(true, Ordering::Relaxed) {
        mark("prompt drawn");
    }
}
