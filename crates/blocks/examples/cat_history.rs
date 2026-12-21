//! `cat_bench` with history on: the file is printed inside a recorded command (a nonce
//! command-start mark first), so every batch also passes the block tracker's capture, and
//! the finished block is written to an in-memory history.
//!
//! Usage (Unix): `cargo run --release -p lumen-blocks --example cat_history -- <file>`
#![allow(
    missing_docs,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::cast_precision_loss
)]

use lumen_blocks::{HistoryWriter, Limits};
use lumen_pty::{Output, OutputSink, PtyManager, ShellCommand, SpawnOptions, Trust};
use lumen_storage::{HistoryQuery, Store};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

const NONCE: &str = "0123456789abcdef0123456789abcdef";

struct Counter {
    bytes: AtomicUsize,
    acks: OnceLock<(Arc<PtyManager>, u32)>,
    pending: AtomicUsize,
    done: Mutex<Option<Sender<()>>>,
}

impl OutputSink for Counter {
    fn on_output(&self, out: Output) {
        self.bytes.fetch_add(out.data.len(), Ordering::Relaxed);
        match self.acks.get() {
            Some((manager, pane)) => {
                let _ = manager.ack(
                    *pane,
                    out.consumed + self.pending.swap(0, Ordering::Relaxed),
                );
            }
            None => {
                self.pending.fetch_add(out.consumed, Ordering::Relaxed);
            }
        }
    }
    fn on_exit(&self, _code: Option<u32>) {
        if let Some(tx) = self.done.lock().unwrap().take() {
            let _ = tx.send(());
        }
    }
}

fn main() {
    let path = std::env::args().nth(1).expect("usage: cat_history <file>");
    let store = Arc::new(Store::open_in_memory().unwrap());
    let manager = Arc::new(PtyManager::new());
    manager.set_observers(
        HistoryWriter::start(Arc::clone(&store), Limits::default())
            .unwrap()
            .observers(),
    );
    let script = format!(
        "printf '\\033]133;C;n={NONCE};cmd=cat\\007'; cat \"$0\"; printf '\\033]133;D;0;n={NONCE}\\007'"
    );
    let mut opts = SpawnOptions::default_shell(120, 40);
    opts.command = ShellCommand::new("sh").arg("-c").arg(script).arg(&path);
    opts.trust = Trust::Nonce(NONCE.into());
    let (tx, rx) = channel();
    let counter = Arc::new(Counter {
        bytes: AtomicUsize::new(0),
        acks: OnceLock::new(),
        pending: AtomicUsize::new(0),
        done: Mutex::new(Some(tx)),
    });
    let start = Instant::now();
    let sink = Arc::clone(&counter);
    let pane = manager.spawn(&opts, |_| sink).expect("spawn");
    let _ = counter.acks.set((Arc::clone(&manager), pane));
    let _ = manager.ack(pane, counter.pending.swap(0, Ordering::Relaxed));
    rx.recv().expect("exit");
    let secs = start.elapsed().as_secs_f64();
    let bytes = counter.bytes.load(Ordering::Relaxed) as f64;
    println!(
        "{:.1} MB in {secs:.2} s = {:.0} MB/s with history on",
        bytes / 1e6,
        bytes / 1e6 / secs
    );
    std::thread::sleep(Duration::from_millis(400)); // the writer flushes every 250 ms
    let rows = store
        .search_blocks(&HistoryQuery {
            limit: 5,
            ..Default::default()
        })
        .unwrap();
    let row = rows.first().expect("the command was recorded");
    let saved = store.block_output(row.id).unwrap().unwrap_or_default();
    println!(
        "recorded `{}` (exit {:?}): {} bytes of output, {} saved",
        row.command,
        row.exit_code,
        row.output_size,
        saved.len()
    );
}
