//! What a pane runs: a local PTY ([`crate::PtySession`]) or another source of terminal bytes
//! (an SSH channel). Every backend's output goes through the same batcher, flow control and
//! text mirror, so the UI treats all panes alike.

use std::sync::mpsc::{SyncSender, TrySendError};

use crate::error::Result;
use crate::session::Msg;

/// A pane's input side and lifecycle, as the [`crate::PtyManager`] drives it.
pub trait PaneBackend: Send + Sync {
    /// Sends input (keystrokes, pastes).
    ///
    /// # Errors
    /// When the pane can no longer take input.
    fn write(&self, data: &[u8]) -> Result<()>;

    /// The terminal's new size in character cells.
    ///
    /// # Errors
    /// When the size can't be applied.
    fn resize(&self, cols: u16, rows: u16) -> Result<()>;

    /// Records that the UI has rendered `bytes` of output (flow control).
    fn ack(&self, bytes: usize);

    /// Process id of the local program, if there is one.
    fn pid(&self) -> Option<u32> {
        None
    }

    /// Whether the program or connection has ended.
    fn has_exited(&self) -> bool;

    /// Asks the program or connection to end, without waiting.
    fn hang_up(&self);

    /// Ends it for certain, after [`hang_up`](Self::hang_up) was not enough.
    fn force_kill(&self);
}

/// Where a non-PTY backend puts its output: the input of the pane's batcher thread
/// (see [`crate::session::start_output`]).
#[derive(Debug, Clone)]
pub struct OutputFeed {
    pub(crate) tx: SyncSender<Msg>,
}

/// Result of [`OutputFeed::try_send`].
#[derive(Debug, PartialEq, Eq)]
pub enum Fed {
    /// Queued.
    Sent,
    /// The UI is behind: the bytes are handed back; wait a moment and retry. Not reading
    /// more meanwhile is what slows the sender down (backpressure).
    Full(Vec<u8>),
    /// The pane was closed.
    Closed,
}

impl OutputFeed {
    /// Queues output without blocking.
    #[must_use]
    pub fn try_send(&self, data: Vec<u8>) -> Fed {
        match self.tx.try_send(Msg::Data(data)) {
            Ok(()) => Fed::Sent,
            Err(TrySendError::Full(Msg::Data(data))) => Fed::Full(data),
            Err(_) => Fed::Closed,
        }
    }

    /// Reports the end, after any output already queued. `None` = no exit status.
    pub fn finish(self, code: Option<u32>) {
        // Blocking is fine here: it happens once, and the batcher drains the queue.
        let _ = self.tx.send(Msg::Exited(code));
    }
}
