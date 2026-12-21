//! Headless throughput of the PTY pipeline: `cat`s a file through a real PTY, the reader,
//! the batcher, the shell-integration parser (with a pane nonce, as in the app) and flow
//! control, with an instant "UI" that acks every batch.
//!
//! Usage: `cargo run --release -p lumen-pty --example cat_bench -- <file>`
#![allow(
    missing_docs,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::cast_precision_loss
)]

use lumen_pty::{Output, OutputSink, PtyManager, ShellCommand, SpawnOptions, Trust};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;

struct Counter {
    bytes: AtomicUsize,
    batches: AtomicUsize,
    largest: AtomicUsize,
    manager: OnceLock<(Arc<PtyManager>, u32)>,
    /// Cursor queries (`ESC[6n`, sent by Windows `ConPTY` at start) seen before the pane id was known.
    unanswered: AtomicUsize,
    done: Mutex<Option<Sender<()>>>,
}

impl OutputSink for Counter {
    fn on_output(&self, out: Output) {
        let data = out.data;
        self.bytes.fetch_add(data.len(), Ordering::Relaxed);
        self.batches.fetch_add(1, Ordering::Relaxed);
        self.largest.fetch_max(data.len(), Ordering::Relaxed);
        let queries = data.windows(4).filter(|w| *w == b"\x1b[6n").count();
        if let Some((manager, pane)) = self.manager.get() {
            let _ = manager.ack(*pane, out.consumed);
            for _ in 0..queries {
                let _ = manager.write(*pane, b"\x1b[1;1R");
            }
        } else {
            self.unanswered.fetch_add(queries, Ordering::Relaxed);
        }
    }
    fn on_exit(&self, _code: Option<u32>) {
        if let Some(tx) = self.done.lock().unwrap().take() {
            let _ = tx.send(());
        }
    }
}

fn main() {
    let path = std::env::args().nth(1).expect("usage: cat_bench <file>");
    #[cfg(unix)]
    let command = ShellCommand::new("cat").arg(&path);
    #[cfg(windows)]
    let command = ShellCommand::new("cmd.exe")
        .arg("/C")
        .arg(format!("type {path}"));

    let manager = Arc::new(PtyManager::new());
    let (tx, rx) = channel();
    let counter = Arc::new(Counter {
        bytes: AtomicUsize::new(0),
        batches: AtomicUsize::new(0),
        largest: AtomicUsize::new(0),
        manager: OnceLock::new(),
        unanswered: AtomicUsize::new(0),
        done: Mutex::new(Some(tx)),
    });
    let opts = SpawnOptions {
        command,
        cwd: None,
        env: vec![],
        cols: 120,
        rows: 40,
        trust: Trust::Nonce("0123456789abcdef0123456789abcdef".into()),
    };
    let start = Instant::now();
    let sink = Arc::clone(&counter);
    let pane = manager.spawn(&opts, |_| sink).expect("spawn");
    let _ = counter.manager.set((Arc::clone(&manager), pane));
    for _ in 0..counter.unanswered.swap(0, Ordering::Relaxed) {
        let _ = manager.write(pane, b"\x1b[1;1R");
    }
    rx.recv().expect("exit");
    let secs = start.elapsed().as_secs_f64();
    let bytes = counter.bytes.load(Ordering::Relaxed);
    let batches = counter.batches.load(Ordering::Relaxed);
    println!(
        "{:.1} MB in {secs:.2} s = {:.0} MB/s; {batches} batches, avg {:.1} KB, largest {:.1} KB",
        bytes as f64 / 1e6,
        bytes as f64 / 1e6 / secs,
        bytes as f64 / batches.max(1) as f64 / 1024.0,
        counter.largest.load(Ordering::Relaxed) as f64 / 1024.0,
    );
    let mirror = Instant::now();
    manager.mirrors().flush();
    println!(
        "search mirror: {} of {batches} batches skipped, caught up {:.0} ms after the last byte",
        manager.mirrors().skipped(),
        mirror.elapsed().as_secs_f64() * 1e3,
    );
}
