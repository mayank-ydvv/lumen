//! All open panes, addressed by id.

use crate::PaneId;
use crate::error::{PtyError, Result};
use crate::session::{OutputSink, PtySession, SpawnOptions};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

/// How long [`PtyManager::kill_all`] waits after hanging up before force-killing.
const HANG_UP_GRACE: Duration = Duration::from_millis(300);

/// Owns every pane's [`PtySession`]. Thread-safe; the map lock is held only to look
/// up a session, never during I/O, so a slow pane cannot block the others.
#[derive(Debug, Default)]
pub struct PtyManager {
    next_id: AtomicU32,
    sessions: Mutex<HashMap<PaneId, Arc<PtySession>>>,
}

impl PtyManager {
    /// Creates a manager with no panes.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Starts a new pane and returns its id. `make_sink` receives the new pane's id and
    /// returns where its output and exit go.
    ///
    /// # Errors
    /// See [`PtySession::spawn`].
    pub fn spawn(
        &self,
        opts: &SpawnOptions,
        make_sink: impl FnOnce(PaneId) -> Arc<dyn OutputSink>,
    ) -> Result<PaneId> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let session = PtySession::spawn(id, opts, make_sink(id))?;
        self.map().insert(id, Arc::new(session));
        Ok(id)
    }

    /// Sends input to a pane.
    ///
    /// # Errors
    /// Fails for an unknown pane or a closed PTY.
    pub fn write(&self, id: PaneId, data: &[u8]) -> Result<()> {
        self.get(id)?.write(data)
    }

    /// Resizes a pane.
    ///
    /// # Errors
    /// Fails for an unknown pane or if the OS rejects the size.
    pub fn resize(&self, id: PaneId, cols: u16, rows: u16) -> Result<()> {
        self.get(id)?.resize(cols, rows)
    }

    /// Records rendered bytes for a pane's flow control.
    ///
    /// # Errors
    /// Fails for an unknown pane.
    pub fn ack(&self, id: PaneId, bytes: usize) -> Result<()> {
        self.get(id)?.ack(bytes);
        Ok(())
    }

    /// Closes a pane: hangs up its process group now, and force-kills it after a grace
    /// period on a background thread if it is still running. Does not block.
    ///
    /// # Errors
    /// Fails for an unknown pane.
    pub fn kill(&self, id: PaneId) -> Result<()> {
        let session = self.map().remove(&id).ok_or(PtyError::UnknownPane(id))?;
        session.hang_up();
        let _ = thread::Builder::new()
            .name(format!("pty-{id}-reaper"))
            .spawn(move || {
                thread::sleep(HANG_UP_GRACE);
                if !session.has_exited() {
                    session.force_kill();
                }
            });
        Ok(())
    }

    /// Process id of a pane's shell, when the OS reports one.
    ///
    /// # Errors
    /// Fails for an unknown pane.
    pub fn pid(&self, id: PaneId) -> Result<Option<u32>> {
        Ok(self.get(id)?.pid())
    }

    /// Closes every pane and waits (up to a short grace period) for them to end,
    /// force-killing any that remain. Used when the app quits.
    pub fn kill_all(&self) {
        let sessions: Vec<_> = self.map().drain().map(|(_, s)| s).collect();
        for session in &sessions {
            session.hang_up();
        }
        let deadline = Instant::now() + HANG_UP_GRACE;
        while Instant::now() < deadline && sessions.iter().any(|s| !s.has_exited()) {
            thread::sleep(Duration::from_millis(10));
        }
        for session in sessions.iter().filter(|s| !s.has_exited()) {
            session.force_kill();
        }
    }

    /// Number of open panes.
    #[must_use]
    pub fn len(&self) -> usize {
        self.map().len()
    }

    /// Whether no panes are open.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.map().is_empty()
    }

    fn get(&self, id: PaneId) -> Result<Arc<PtySession>> {
        self.map()
            .get(&id)
            .cloned()
            .ok_or(PtyError::UnknownPane(id))
    }

    fn map(&self) -> MutexGuard<'_, HashMap<PaneId, Arc<PtySession>>> {
        self.sessions.lock().unwrap_or_else(PoisonError::into_inner)
    }
}
