//! All open panes, addressed by id.

use crate::PaneId;
use crate::backend::PaneBackend;
use crate::error::{PtyError, Result};
use crate::mirror::MirrorHub;
use crate::session::{Output, OutputSink, PtySession, SpawnOptions};
use lumen_shell_integration::{EnvUpdate, EventKind, Parser, ShellKind, Trust};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

/// How long [`PtyManager::kill_all`] waits after hanging up before force-killing.
const HANG_UP_GRACE: Duration = Duration::from_millis(300);

/// Owns every pane's [`PtySession`]. Thread-safe; the map lock is held only to look
/// up a session, never during I/O, so a slow pane cannot block the others.
#[derive(Default)]
pub struct PtyManager {
    next_id: AtomicU32,
    sessions: Mutex<HashMap<PaneId, Arc<dyn PaneBackend>>>,
    mirrors: MirrorHub,
    observers: Mutex<Option<Arc<ObserverFactory>>>,
    environments: Mutex<HashMap<PaneId, Arc<Mutex<ShellEnv>>>>,
}

/// What Lumen's hooks last reported about a pane's shell. Empty without hooks.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ShellEnv {
    /// Its `PATH`.
    pub path: Option<String>,
    /// Its alias and function names.
    pub names: Arc<[String]>,
    /// The folder it is in.
    pub cwd: Option<String>,
    /// It is `PowerShell`, which quotes differently from the others.
    pub powershell: bool,
}

impl ShellEnv {
    fn apply(&mut self, update: EnvUpdate) {
        match update {
            EnvUpdate::SearchPath(path) => self.path = Some(path),
            EnvUpdate::Names(names) => self.names = names.into(),
        }
    }
}

/// Sees one pane's parsed output on its batcher thread: every batch, in order, never
/// dropped (unlike the search mirror). Must be quick; it runs on the output hot path.
pub trait PaneObserver: Send {
    /// A batch, after markers were parsed out.
    fn output(&mut self, out: &Output);
    /// The pane's process exited; no more output follows.
    fn exited(&mut self);
}

/// Makes the observer for a new pane, or `None` to leave it unobserved.
pub type ObserverFactory = dyn Fn(PaneId) -> Option<Box<dyn PaneObserver>> + Send + Sync;

impl std::fmt::Debug for PtyManager {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PtyManager")
            .field("panes", &self.len())
            .finish_non_exhaustive()
    }
}

/// Finds shell-integration markers in a pane's output, then passes the output with them
/// removed to the app's sink, and a copy to the text mirror.
struct Integrated {
    pane: PaneId,
    inner: Arc<dyn OutputSink>,
    mirrors: MirrorHub,
    /// Only the pane's batcher thread uses this, so the lock is never contended.
    state: Mutex<(Parser, Option<Box<dyn PaneObserver>>)>,
    /// Kept only for panes with Lumen's hooks: other folders and paths can't be trusted.
    env: Option<Arc<Mutex<ShellEnv>>>,
}

impl Integrated {
    fn note_environment(&self, updates: Vec<EnvUpdate>, out: &Output) {
        let Some(env) = &self.env else { return };
        let cwd = out.events.iter().rev().find_map(|e| match &e.kind {
            EventKind::Cwd { path } => Some(path),
            _ => None,
        });
        if updates.is_empty() && cwd.is_none() {
            return;
        }
        let mut env = env.lock().unwrap_or_else(PoisonError::into_inner);
        for update in updates {
            env.apply(update);
        }
        if let Some(cwd) = cwd {
            env.cwd = Some(cwd.clone());
        }
    }
}

impl OutputSink for Integrated {
    /// O(n) in the batch (see [`Parser::feed`]).
    fn on_output(&self, out: Output) {
        let mut state = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        let (parser, observer) = &mut *state;
        let parsed = parser.feed(out.data);
        let out = Output {
            data: parsed.data,
            events: parsed.events,
            consumed: out.consumed,
        };
        self.note_environment(parsed.env, &out);
        if let Some(observer) = observer {
            observer.output(&out);
        }
        drop(state);
        self.mirrors.feed(self.pane, &out.data);
        self.inner.on_output(out);
    }

    fn on_exit(&self, code: Option<u32>) {
        if let Some(observer) = &mut self.state.lock().unwrap_or_else(PoisonError::into_inner).1 {
            observer.exited();
        }
        self.inner.on_exit(code);
    }
}

impl PtyManager {
    /// Creates a manager with no panes.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Sets what observes panes started from now on (the history recorder).
    pub fn set_observers(&self, factory: Arc<ObserverFactory>) {
        *self
            .observers
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = Some(factory);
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
        let id = self.attach(
            opts.trust.clone(),
            |id, sink| {
                let session: Arc<dyn PaneBackend> = Arc::new(PtySession::spawn(id, opts, sink)?);
                Ok(session)
            },
            make_sink,
        )?;
        if ShellKind::of(&opts.command.program) == Some(ShellKind::Pwsh)
            && let Some(env) = self.environments().get(&id)
        {
            env.lock()
                .unwrap_or_else(PoisonError::into_inner)
                .powershell = true;
        }
        Ok(id)
    }

    /// Adds a pane run by another backend (an SSH connection). `start` receives the new
    /// pane's id and the sink its output must go to (through [`crate::start_output`]);
    /// `trust` says which shell-integration markers its output may carry.
    ///
    /// # Errors
    /// Whatever `start` returns.
    pub fn attach(
        &self,
        trust: Trust,
        start: impl FnOnce(PaneId, Arc<dyn OutputSink>) -> Result<Arc<dyn PaneBackend>>,
        make_sink: impl FnOnce(PaneId) -> Arc<dyn OutputSink>,
    ) -> Result<PaneId> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let env = matches!(trust, Trust::Nonce(_)).then(Arc::<Mutex<ShellEnv>>::default);
        let sink = Arc::new(Integrated {
            pane: id,
            inner: make_sink(id),
            mirrors: self.mirrors.clone(),
            state: Mutex::new((Parser::new(trust), self.observer(id))),
            env: env.clone(),
        });
        self.mirrors.open(id);
        match start(id, sink) {
            Ok(backend) => {
                self.map().insert(id, backend);
                if let Some(env) = env {
                    self.environments().insert(id, env);
                }
                Ok(id)
            }
            Err(err) => {
                self.mirrors.close(id);
                Err(err)
            }
        }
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
        self.mirrors.close(id);
        self.environments().remove(&id);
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

    /// What a pane's shell reported about itself; `None` without Lumen's hooks.
    #[must_use]
    pub fn environment(&self, id: PaneId) -> Option<ShellEnv> {
        let env = self.environments().get(&id).cloned()?;
        let env = env.lock().unwrap_or_else(PoisonError::into_inner).clone();
        Some(env)
    }

    /// The plain-text copies of every pane's output, for search across tabs.
    #[must_use]
    pub fn mirrors(&self) -> &MirrorHub {
        &self.mirrors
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

    fn get(&self, id: PaneId) -> Result<Arc<dyn PaneBackend>> {
        self.map()
            .get(&id)
            .cloned()
            .ok_or(PtyError::UnknownPane(id))
    }

    fn observer(&self, id: PaneId) -> Option<Box<dyn PaneObserver>> {
        let factory = self
            .observers
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone();
        factory.and_then(|make| make(id))
    }

    fn environments(&self) -> MutexGuard<'_, HashMap<PaneId, Arc<Mutex<ShellEnv>>>> {
        self.environments
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    fn map(&self) -> MutexGuard<'_, HashMap<PaneId, Arc<dyn PaneBackend>>> {
        self.sessions.lock().unwrap_or_else(PoisonError::into_inner)
    }
}
