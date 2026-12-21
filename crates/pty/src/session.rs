//! One running pseudo-terminal: the child process plus its reader, batcher and waiter threads.

use crate::PaneId;
use crate::backend::{OutputFeed, PaneBackend};
use crate::batcher::Batcher;
use crate::error::{PtyError, Result};
use crate::flow::FlowGate;
use crate::shell::ShellCommand;
use lumen_shell_integration::{ShellEvent, Trust};
use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};
use std::io::{ErrorKind, Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, SyncSender, sync_channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

/// Size of one read from the PTY.
const READ_BUF: usize = 64 * 1024;
/// Reads queued between the reader and the batcher (16 × 64 KB = 1 MB at most).
const QUEUE_DEPTH: usize = 16;
/// After the child exits, how long to keep collecting trailing output before reporting
/// the exit (on Windows the reader may never see end-of-file).
const EXIT_LINGER: Duration = Duration::from_millis(100);

/// One batch of a pane's output.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Output {
    /// Terminal output to draw (any bytes, not necessarily valid UTF-8), with
    /// shell-integration markers removed once the pane's sink layer has parsed it.
    pub data: Vec<u8>,
    /// Shell-integration events, with offsets into `data`.
    pub events: Vec<ShellEvent>,
    /// Raw bytes this batch stands for, markers included: what flow control counts, so the
    /// UI acks this number, not `data.len()`.
    pub consumed: usize,
}

impl Output {
    /// Raw output with no events yet.
    #[must_use]
    pub fn raw(data: Vec<u8>) -> Self {
        let consumed = data.len();
        Self {
            data,
            events: Vec::new(),
            consumed,
        }
    }
}

/// Receives a pane's output and exit, on the pane's batcher thread.
pub trait OutputSink: Send + Sync + 'static {
    /// A batch of output.
    fn on_output(&self, out: Output);
    /// The child exited; `None` when it was ended by a signal.
    fn on_exit(&self, code: Option<u32>);
}

/// What to run in a new pane and how big the terminal is.
#[derive(Debug, Clone)]
pub struct SpawnOptions {
    /// Program and arguments.
    pub command: ShellCommand,
    /// Working directory; the user's home when `None`.
    pub cwd: Option<PathBuf>,
    /// Extra environment variables, applied after Lumen's defaults.
    pub env: Vec<(String, String)>,
    /// Width in character cells.
    pub cols: u16,
    /// Height in character cells.
    pub rows: u16,
    /// Which shell-integration markers to accept (see [`Trust`]).
    pub trust: Trust,
}

impl SpawnOptions {
    /// The user's default shell at the given size.
    #[must_use]
    pub fn default_shell(cols: u16, rows: u16) -> Self {
        Self {
            command: crate::shell::default_shell(),
            cwd: None,
            env: Vec::new(),
            cols,
            rows,
            trust: Trust::Plain,
        }
    }
}

pub(crate) enum Msg {
    Data(Vec<u8>),
    Exited(Option<u32>),
}

/// A running pseudo-terminal and its child process.
pub struct PtySession {
    id: PaneId,
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    pid: Option<u32>,
    flow: Arc<FlowGate>,
    exited: Arc<AtomicBool>,
}

impl std::fmt::Debug for PtySession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PtySession")
            .field("id", &self.id)
            .field("pid", &self.pid)
            .finish_non_exhaustive()
    }
}

impl PtySession {
    /// Opens a PTY, starts the command in it, and starts the I/O threads.
    ///
    /// # Errors
    /// Fails if the PTY cannot be opened, the program cannot be started, or a thread
    /// cannot be created.
    pub fn spawn(id: PaneId, opts: &SpawnOptions, sink: Arc<dyn OutputSink>) -> Result<Self> {
        let pair = native_pty_system()
            .openpty(size(opts.cols, opts.rows))
            .map_err(|e| PtyError::Open(format!("{e:#}")))?;
        let child = pair
            .slave
            .spawn_command(command_builder(opts))
            .map_err(|e| PtyError::Spawn {
                program: opts.command.program.display().to_string(),
                reason: format!("{e:#}"),
            })?;
        // The child holds its own handle to the slave side; ours must close so the
        // reader sees end-of-file when the child exits.
        drop(pair.slave);

        let reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| PtyError::Open(format!("{e:#}")))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| PtyError::Open(format!("{e:#}")))?;
        let pid = child.process_id();
        let killer = child.clone_killer();
        let flow = Arc::new(FlowGate::new());
        let exited = Arc::new(AtomicBool::new(false));

        let (tx, rx) = sync_channel::<Msg>(QUEUE_DEPTH);
        spawn_thread(format!("pty-{id}-reader"), {
            let tx = tx.clone();
            move || read_loop(reader, &tx)
        })?;
        spawn_thread(format!("pty-{id}-waiter"), {
            let exited = Arc::clone(&exited);
            let mut child = child;
            move || {
                let code = child
                    .wait()
                    .ok()
                    .and_then(|status| status.signal().is_none().then(|| status.exit_code()));
                exited.store(true, Ordering::SeqCst);
                let _ = tx.send(Msg::Exited(code));
            }
        })?;
        spawn_thread(format!("pty-{id}-batcher"), {
            let flow = Arc::clone(&flow);
            move || batch_loop(&rx, &flow, sink.as_ref())
        })?;

        Ok(Self {
            id,
            master: Mutex::new(pair.master),
            writer: Mutex::new(writer),
            killer: Mutex::new(killer),
            pid,
            flow,
            exited,
        })
    }

    /// Sends input (keystrokes, pastes) to the child.
    ///
    /// # Errors
    /// Fails if the PTY is closed.
    pub fn write(&self, data: &[u8]) -> Result<()> {
        let mut writer = self.writer.lock().unwrap_or_else(PoisonError::into_inner);
        writer.write_all(data)?;
        writer.flush()?;
        Ok(())
    }

    /// Tells the PTY (and so the child) the new size in character cells.
    ///
    /// # Errors
    /// Fails if the OS rejects the resize.
    pub fn resize(&self, cols: u16, rows: u16) -> Result<()> {
        self.master
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .resize(size(cols, rows))
            .map_err(|e| PtyError::Resize(format!("{e:#}")))
    }

    /// Records that the UI has rendered `bytes` of output.
    pub fn ack(&self, bytes: usize) {
        self.flow.ack(bytes);
    }

    /// Process id of the shell, when the OS reports one.
    #[must_use]
    pub fn pid(&self) -> Option<u32> {
        self.pid
    }

    /// Whether the child process has exited.
    #[must_use]
    pub fn has_exited(&self) -> bool {
        self.exited.load(Ordering::SeqCst)
    }

    /// Asks the child and everything it started to end, without waiting.
    ///
    /// On Unix this sends SIGHUP to the child's whole process group (the shell leads its
    /// own session), as closing a terminal window does. On Windows it terminates the child.
    pub fn hang_up(&self) {
        self.flow.close();
        #[cfg(unix)]
        if signal_group(self.pid, nix::sys::signal::Signal::SIGHUP) {
            return;
        }
        let _ = self
            .killer
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .kill();
    }

    /// Ends the child for certain: SIGKILL to its process group on Unix, terminate on
    /// Windows. Used when [`hang_up`](Self::hang_up) was not enough.
    pub fn force_kill(&self) {
        #[cfg(unix)]
        if signal_group(self.pid, nix::sys::signal::Signal::SIGKILL) {
            return;
        }
        let _ = self
            .killer
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .kill();
    }
}

impl PaneBackend for PtySession {
    fn write(&self, data: &[u8]) -> Result<()> {
        Self::write(self, data)
    }

    fn resize(&self, cols: u16, rows: u16) -> Result<()> {
        Self::resize(self, cols, rows)
    }

    fn ack(&self, bytes: usize) {
        Self::ack(self, bytes);
    }

    fn pid(&self) -> Option<u32> {
        Self::pid(self)
    }

    fn has_exited(&self) -> bool {
        Self::has_exited(self)
    }

    fn hang_up(&self) {
        Self::hang_up(self);
    }

    fn force_kill(&self) {
        Self::force_kill(self);
    }
}

/// Starts a batcher thread for a backend that isn't a local PTY. Returns where to send its
/// output and the flow gate to [`ack`](FlowGate::ack) and [`close`](FlowGate::close).
///
/// # Errors
/// If the thread can't be created.
pub fn start_output(id: PaneId, sink: Arc<dyn OutputSink>) -> Result<(OutputFeed, Arc<FlowGate>)> {
    let flow = Arc::new(FlowGate::new());
    let (tx, rx) = sync_channel::<Msg>(QUEUE_DEPTH);
    spawn_thread(format!("pane-{id}-batcher"), {
        let flow = Arc::clone(&flow);
        move || batch_loop(&rx, &flow, sink.as_ref())
    })?;
    Ok((OutputFeed { tx }, flow))
}

impl Drop for PtySession {
    fn drop(&mut self) {
        self.flow.close();
    }
}

#[cfg(unix)]
fn signal_group(pid: Option<u32>, signal: nix::sys::signal::Signal) -> bool {
    let Some(group) = pid.and_then(|p| i32::try_from(p).ok()) else {
        return false;
    };
    nix::sys::signal::killpg(nix::unistd::Pid::from_raw(group), signal).is_ok()
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: rows.max(1),
        cols: cols.max(1),
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn command_builder(opts: &SpawnOptions) -> CommandBuilder {
    let mut cmd = CommandBuilder::new(&opts.command.program);
    cmd.args(&opts.command.args);
    if let Some(cwd) = opts.cwd.clone().or_else(std::env::home_dir) {
        cmd.cwd(cwd);
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "Lumen");
    #[cfg(unix)]
    if ["LC_ALL", "LC_CTYPE", "LANG"]
        .iter()
        .all(|k| std::env::var_os(k).is_none_or(|v| v.is_empty()))
    {
        cmd.env("LANG", "en_US.UTF-8");
    }
    for (key, value) in &opts.env {
        cmd.env(key, value);
    }
    cmd
}

fn spawn_thread(name: String, f: impl FnOnce() + Send + 'static) -> Result<()> {
    thread::Builder::new().name(name).spawn(f)?;
    Ok(())
}

/// Reads the PTY until end-of-file. Does nothing else, so it never stalls on UI work;
/// it blocks only when the batcher's bounded queue is full (backpressure).
fn read_loop(mut reader: Box<dyn Read + Send>, tx: &SyncSender<Msg>) {
    let mut buf = vec![0u8; READ_BUF];
    loop {
        match reader.read(&mut buf) {
            Ok(0) => return,
            Ok(n) => {
                if tx.send(Msg::Data(buf[..n].to_vec())).is_err() {
                    return;
                }
            }
            Err(e) if e.kind() == ErrorKind::Interrupted => {}
            // EIO is how Linux and macOS report that the child side closed.
            Err(_) => return,
        }
    }
}

/// Batches output for the UI and reports the exit after trailing output.
///
/// Complexity: O(n) over the bytes read; each byte is copied once into a batch.
fn batch_loop(rx: &Receiver<Msg>, flow: &FlowGate, sink: &dyn OutputSink) {
    let mut batcher = Batcher::new();
    let mut exit_code: Option<Option<u32>> = None;
    let emit = |batch: Vec<u8>| {
        flow.add(batch.len());
        sink.on_output(Output::raw(batch));
    };
    loop {
        // Returns at once after the pane is closed, so a closing pane still drains to
        // its exit instead of waiting for acks that will never come.
        flow.wait_for_capacity();
        let timeout = match (exit_code, batcher.deadline()) {
            (Some(_), _) => Some(EXIT_LINGER),
            (None, Some(deadline)) => Some(deadline.saturating_duration_since(Instant::now())),
            (None, None) => None,
        };
        let msg = match timeout {
            Some(t) => rx.recv_timeout(t),
            None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
        };
        match msg {
            Ok(Msg::Data(chunk)) => {
                if let Some(batch) = batcher.push(&chunk, Instant::now()) {
                    emit(batch);
                }
            }
            Ok(Msg::Exited(code)) => exit_code = Some(code),
            Err(RecvTimeoutError::Timeout) if exit_code.is_none() => {
                if let Some(batch) = batcher.poll(Instant::now()) {
                    emit(batch);
                }
            }
            Err(_) => break, // stream ended, or the child exited and output went quiet
        }
    }
    if let Some(batch) = batcher.drain() {
        emit(batch);
    }
    sink.on_exit(exit_code.flatten());
}
