//! Records finished commands in the history database, off the output threads.

use crate::text::plain_text;
use crate::tracker::{Finished, Tracker};
use lumen_pty::{ObserverFactory, PaneObserver};
use lumen_storage::{NewBlock, Store};
use std::fmt::Write as _;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, SyncSender, sync_channel};
use std::time::{Duration, Instant};

/// Finished commands waiting to be written; beyond this, new ones are dropped.
const QUEUE: usize = 4096;
/// Longest a finished command waits before it is written.
const FLUSH_AFTER: Duration = Duration::from_millis(250);
/// Most commands written in one transaction.
const BATCH: usize = 100;

/// Most commands kept; the oldest go first.
const MAX_BLOCKS: u64 = 100_000;

/// The history writer thread and the queue that feeds it.
#[derive(Clone)]
pub struct HistoryWriter {
    queue: SyncSender<Finished>,
    store: Arc<Store>,
    /// Most bytes of saved output kept, all commands together.
    max_output: Arc<AtomicU64>,
}

impl std::fmt::Debug for HistoryWriter {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HistoryWriter")
            .field("max_output", &self.max_output)
            .finish_non_exhaustive()
    }
}

impl HistoryWriter {
    /// Starts the writer thread. Beyond `max_output` bytes of saved output, or 100,000
    /// commands, the oldest commands go.
    ///
    /// # Errors
    /// Fails if the thread can't be started.
    pub fn start(store: Arc<Store>, max_output: u64) -> std::io::Result<Self> {
        let (queue, rx) = sync_channel(QUEUE);
        let max_output = Arc::new(AtomicU64::new(max_output));
        let writer = Self {
            queue,
            store: Arc::clone(&store),
            max_output: Arc::clone(&max_output),
        };
        std::thread::Builder::new()
            .name("history-writer".into())
            .spawn(move || write_loop(&rx, &store, MAX_BLOCKS, &max_output))?;
        Ok(writer)
    }

    /// Changes how much output is kept. Lowering it deletes the oldest commands beyond the
    /// new limit and gives their space back to the disk, on a background thread.
    pub fn set_max_output(&self, bytes: u64) {
        if self.max_output.swap(bytes, Ordering::Relaxed) <= bytes {
            return;
        }
        let store = Arc::clone(&self.store);
        let shrink = move || {
            let done = match store.prune_blocks(MAX_BLOCKS, bytes) {
                Ok(0) => Ok(()),
                Ok(_) => store.compact(),
                Err(err) => Err(err),
            };
            if let Err(err) = done {
                eprintln!("lumen: history not shrunk: {err}");
            }
        };
        if let Err(err) = std::thread::Builder::new()
            .name("history-shrink".into())
            .spawn(shrink)
        {
            eprintln!("lumen: history not shrunk: {err}");
        }
    }

    /// Gives each new pane a [`Tracker`] that reports to this writer.
    #[must_use]
    pub fn observers(&self) -> Arc<ObserverFactory> {
        let queue = self.queue.clone();
        Arc::new(move |_pane| Some(Box::new(Tracker::new(queue.clone())) as Box<dyn PaneObserver>))
    }
}

/// Saved output: plain text of the head, then a note, then the tail when the middle was
/// left out. O(kept bytes).
fn to_block(done: Finished) -> NewBlock {
    let mut output = plain_text(&done.head);
    if let Some(tail) = done.tail {
        let kept = done.head.len() + tail.len();
        let skipped = done.output_size.saturating_sub(kept as u64);
        let _ = write!(output, "\n… {skipped} bytes not kept …\n");
        output.push_str(&plain_text(&tail));
    }
    NewBlock {
        command: done.command,
        truncated: done.truncated,
        cwd: done.cwd,
        started_at: done.started_at,
        ended_at: done.ended_at,
        exit_code: done.exit_code,
        output,
        output_size: done.output_size,
    }
}

/// Collects commands for up to [`FLUSH_AFTER`] or [`BATCH`] commands, then writes them in
/// one transaction and prunes to the limits. Ends, after a last write, when every queue
/// sender is gone.
fn write_loop(rx: &Receiver<Finished>, store: &Store, max_blocks: u64, max_output: &AtomicU64) {
    let mut batch: Vec<NewBlock> = Vec::new();
    let mut deadline: Option<Instant> = None;
    loop {
        let msg = match deadline {
            Some(at) => rx.recv_timeout(at.saturating_duration_since(Instant::now())),
            None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
        };
        let disconnected = match msg {
            Ok(done) => {
                batch.push(to_block(done));
                deadline.get_or_insert_with(|| Instant::now() + FLUSH_AFTER);
                false
            }
            Err(RecvTimeoutError::Timeout) => false,
            Err(RecvTimeoutError::Disconnected) => true,
        };
        let due = deadline.is_some_and(|at| Instant::now() >= at);
        if !batch.is_empty() && (disconnected || due || batch.len() >= BATCH) {
            let written = store
                .add_blocks(&batch)
                .and_then(|()| store.prune_blocks(max_blocks, max_output.load(Ordering::Relaxed)));
            if let Err(err) = written {
                eprintln!("lumen: history not saved: {err}");
            }
            batch.clear();
            deadline = None;
        }
        if disconnected {
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lumen_storage::HistoryQuery;

    fn finished(command: &str, head: &[u8], tail: Option<&[u8]>, size: u64) -> Finished {
        Finished {
            command: command.into(),
            truncated: false,
            cwd: Some("/w".into()),
            started_at: 1,
            ended_at: 2,
            exit_code: Some(0),
            head: head.to_vec(),
            tail: tail.map(<[u8]>::to_vec),
            output_size: size,
        }
    }

    #[test]
    fn saved_output_is_plain_text_with_a_note_for_the_gap() {
        let block = to_block(finished(
            "make",
            b"\x1b[32mstart\x1b[0m\r\n",
            Some(b"end\r\n"),
            1_000,
        ));
        assert_eq!(block.output, "start\n\n… 979 bytes not kept …\nend\n");
        assert_eq!(block.output_size, 1_000);
    }

    #[test]
    fn writes_batches_and_flushes_when_the_queue_closes() {
        let store = Arc::new(Store::open_in_memory().unwrap());
        let (tx, rx) = sync_channel(QUEUE);
        let thread = {
            let store = Arc::clone(&store);
            std::thread::spawn(move || {
                write_loop(&rx, &store, 2, &AtomicU64::new(u64::MAX));
            })
        };
        for cmd in ["one", "two", "three"] {
            tx.send(finished(cmd, b"out", None, 3)).unwrap();
        }
        drop(tx);
        thread.join().unwrap();
        let rows = store
            .search_blocks(&HistoryQuery {
                limit: 10,
                ..Default::default()
            })
            .unwrap();
        let commands: Vec<_> = rows.iter().map(|r| r.command.as_str()).collect();
        assert_eq!(
            commands,
            ["three", "two"],
            "pruned to the limit, oldest first"
        );
    }
}
