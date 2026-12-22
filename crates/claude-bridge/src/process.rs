//! Runs agent programs: one process and two threads per session.
//!
//! The reader thread turns lines into events and makes undo points before it lets the agent go
//! on. The writer thread owns the pipe to the agent, so nothing in Lumen waits for a slow one.

use crate::adapter::{AgentAdapter, Answer, Change, Incoming, Mode, Start};
use crate::event::AgentEvent;
use crate::{BridgeError, head};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, ChildStderr, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

/// Most sessions at once: each is a large program.
pub const MAX_SESSIONS: usize = 4;
/// Longest line read. Longer ones are skipped, so a session can't fill the memory.
const MAX_LINE: usize = 32 * 1024 * 1024;
/// How long a session may take to end by itself.
const GRACE: Duration = Duration::from_secs(2);
/// Variables that would make Claude Code think it runs inside another Claude Code.
const OWN_VARIABLES: [&str; 4] = [
    "CLAUDECODE",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_SSE_PORT",
    "CLAUDE_CODE_CHILD_SESSION",
];

/// Names a running session.
pub type SessionId = u32;

/// What a session needs from the app. Called on the session's reader thread.
pub trait Host: Send + 'static {
    /// Shows an event.
    fn event(&self, event: AgentEvent);
    /// Makes an undo point. The agent waits until this returns.
    fn before(&self, change: Change);
}

struct Session {
    adapter: Mutex<Box<dyn AgentAdapter>>,
    /// `None` once the session is being closed.
    lines: Mutex<Option<Sender<String>>>,
    child: Mutex<Child>,
    /// Lumen ended it, so its end is no error.
    closing: AtomicBool,
    ended: AtomicBool,
}

fn lock<T: ?Sized>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The running sessions.
#[derive(Clone, Default)]
pub struct Agents(Arc<Inner>);

#[derive(Default)]
struct Inner {
    next: AtomicU32,
    sessions: Mutex<HashMap<SessionId, Arc<Session>>>,
}

impl std::fmt::Debug for Agents {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Agents")
            .field("sessions", &lock(&self.0.sessions).len())
            .finish()
    }
}

/// Keeps Windows from opening a console window for a program.
#[cfg_attr(
    not(windows),
    expect(clippy::missing_const_for_fn, reason = "not on Windows")
)]
pub(crate) fn no_window(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = command;
}

impl Agents {
    /// Starts a session. `host` is made with the session's id.
    ///
    /// # Errors
    /// If too many sessions run or the program doesn't start.
    pub fn start<H: Host>(
        &self,
        start: &Start,
        mut adapter: Box<dyn AgentAdapter>,
        host: impl FnOnce(SessionId) -> H,
    ) -> Result<SessionId, BridgeError> {
        // Held until the session is in, so two starts can't both take the last place.
        let mut sessions = lock(&self.0.sessions);
        sessions.retain(|_, s| !s.ended.load(Ordering::Acquire));
        if sessions.len() >= MAX_SESSIONS {
            return Err(BridgeError::TooMany(sessions.len()));
        }
        let mut command = Command::new(&start.program);
        command
            .args(adapter.arguments(start))
            .current_dir(&start.cwd)
            .env("PATH", &start.search_path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        for name in OWN_VARIABLES {
            command.env_remove(name);
        }
        no_window(&mut command);
        #[cfg(unix)]
        std::os::unix::process::CommandExt::process_group(&mut command, 0);
        let program = start.program.display().to_string();
        let mut child = command
            .spawn()
            .map_err(|error| BridgeError::Start(program, error))?;
        let (stdin, stdout, stderr) =
            (child.stdin.take(), child.stdout.take(), child.stderr.take());
        let (Some(mut stdin), Some(stdout), Some(stderr)) = (stdin, stdout, stderr) else {
            return Err(BridgeError::Ended);
        };
        let (lines, outgoing) = channel::<String>();
        for line in adapter.hello() {
            let _ = lines.send(line);
        }
        let session = Arc::new(Session {
            adapter: Mutex::new(adapter),
            lines: Mutex::new(Some(lines)),
            child: Mutex::new(child),
            closing: AtomicBool::new(false),
            ended: AtomicBool::new(false),
        });
        let id = self.0.next.fetch_add(1, Ordering::Relaxed) + 1;
        thread::spawn(move || {
            for mut line in outgoing {
                line.push('\n');
                if stdin.write_all(line.as_bytes()).is_err() || stdin.flush().is_err() {
                    break;
                }
            }
        });
        let last_words = thread::spawn(move || last_words(stderr));
        let (host, reader) = (host(id), Arc::clone(&session));
        thread::spawn(move || {
            reader.read(BufReader::new(stdout), &host);
            let error = reader.finish(&last_words.join().unwrap_or_default());
            host.event(AgentEvent::Ended { error });
        });
        sessions.insert(id, session);
        Ok(id)
    }

    fn get(&self, id: SessionId) -> Result<Arc<Session>, BridgeError> {
        lock(&self.0.sessions)
            .get(&id)
            .filter(|s| !s.ended.load(Ordering::Acquire))
            .cloned()
            .ok_or(BridgeError::Ended)
    }

    /// Sends a message from the person.
    ///
    /// # Errors
    /// If the session has ended.
    pub fn send(&self, id: SessionId, text: &str) -> Result<(), BridgeError> {
        self.get(id)?.write(|adapter| Some(adapter.prompt(text)))
    }

    /// Answers a question.
    ///
    /// # Errors
    /// If the session has ended or the question isn't open.
    pub fn answer(&self, id: SessionId, ask: &str, answer: &Answer) -> Result<(), BridgeError> {
        self.get(id)?.write(|adapter| adapter.answer(ask, answer))
    }

    /// Stops the current work; the session goes on.
    ///
    /// # Errors
    /// If the session has ended.
    pub fn stop(&self, id: SessionId) -> Result<(), BridgeError> {
        self.get(id)?.write(|adapter| Some(adapter.stop()))
    }

    /// Changes how much a session asks.
    ///
    /// # Errors
    /// If the session has ended.
    pub fn set_mode(&self, id: SessionId, mode: Mode) -> Result<(), BridgeError> {
        self.get(id)?.write(|adapter| Some(adapter.set_mode(mode)))
    }

    /// Changes the model.
    ///
    /// # Errors
    /// If the session has ended.
    pub fn set_model(&self, id: SessionId, model: &str) -> Result<(), BridgeError> {
        self.get(id)?
            .write(|adapter| Some(adapter.set_model(model)))
    }

    /// The whole output of a tool, if it is still kept.
    ///
    /// # Errors
    /// If the session has ended.
    pub fn output(&self, id: SessionId, tool_use: &str) -> Result<Option<String>, BridgeError> {
        Ok(lock(&self.get(id)?.adapter).output(tool_use))
    }

    /// Ends a session and everything it started, without waiting for it.
    pub fn close(&self, id: SessionId) {
        let session = lock(&self.0.sessions).remove(&id);
        if let Some(session) = session {
            session.hang_up();
            thread::spawn(move || session.wait_or_kill());
        }
    }

    /// Ends all sessions and waits, for up to two seconds, until they are gone.
    pub fn close_all(&self) {
        let sessions: Vec<_> = lock(&self.0.sessions).drain().map(|(_, s)| s).collect();
        for session in &sessions {
            session.hang_up();
        }
        for session in sessions {
            session.wait_or_kill();
        }
    }
}

impl Session {
    /// Sends the line `make` returns. The adapter stays locked, so lines leave in the order they
    /// were made.
    fn write(
        &self,
        make: impl FnOnce(&mut dyn AgentAdapter) -> Option<String>,
    ) -> Result<(), BridgeError> {
        let mut adapter = lock(&self.adapter);
        let line = make(&mut **adapter).ok_or(BridgeError::NoQuestion)?;
        let lines = lock(&self.lines);
        let sent = lines.as_ref().is_some_and(|l| l.send(line).is_ok());
        sent.then_some(()).ok_or(BridgeError::Ended)
    }

    fn read<H: Host>(&self, mut stdout: impl BufRead, host: &H) {
        let mut line = Vec::new();
        loop {
            line.clear();
            match read_line(&mut stdout, &mut line) {
                Ok(Line::End) | Err(_) => return,
                Ok(Line::TooLong) => host.event(AgentEvent::Unknown {
                    kind: "very long message".to_owned(),
                }),
                Ok(Line::Read) => {
                    let text = String::from_utf8_lossy(&line);
                    if text.trim().is_empty() {
                        continue;
                    }
                    let incoming = lock(&self.adapter).read(&text);
                    for incoming in incoming {
                        match incoming {
                            Incoming::Event(event) => host.event(event),
                            Incoming::Before(change) => host.before(change),
                            Incoming::Reply(line) => {
                                if let Some(lines) = &*lock(&self.lines) {
                                    let _ = lines.send(line);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    /// After the last line: waits for the program and says what went wrong, if anything did.
    fn finish(&self, last_words: &str) -> Option<String> {
        *lock(&self.lines) = None;
        self.wait_or_kill();
        let status = lock(&self.child).try_wait().ok().flatten();
        let failed = !status.is_some_and(|s| s.success());
        (failed && !self.closing.load(Ordering::Acquire)).then(|| {
            let words = last_words.trim();
            if words.is_empty() {
                "It ended without saying why.".to_owned()
            } else {
                words.to_owned()
            }
        })
    }

    /// Asks the program to end: its input closes and, on Unix, its whole group gets a signal.
    fn hang_up(&self) {
        self.closing.store(true, Ordering::Release);
        *lock(&self.lines) = None;
        #[cfg(unix)]
        self.signal(nix::sys::signal::Signal::SIGTERM);
    }

    /// Waits until the program is gone; after the grace time, ends it and what it started.
    fn wait_or_kill(&self) {
        let started = Instant::now();
        while started.elapsed() < GRACE {
            if !matches!(lock(&self.child).try_wait(), Ok(None)) {
                break;
            }
            thread::sleep(Duration::from_millis(20));
        }
        if self.ended.swap(true, Ordering::AcqRel) {
            return;
        }
        let mut child = lock(&self.child);
        if matches!(child.try_wait(), Ok(None)) {
            #[cfg(windows)]
            kill_tree(child.id());
            #[cfg(unix)]
            kill_group(child.id(), nix::sys::signal::Signal::SIGKILL);
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    /// Only while the program hasn't been waited for: afterwards its number may be another's.
    #[cfg(unix)]
    fn signal(&self, signal: nix::sys::signal::Signal) {
        let mut child = lock(&self.child);
        if matches!(child.try_wait(), Ok(None)) {
            kill_group(child.id(), signal);
        }
    }
}

#[cfg(unix)]
fn kill_group(id: u32, signal: nix::sys::signal::Signal) {
    if let Ok(id) = i32::try_from(id) {
        let _ = nix::sys::signal::killpg(nix::unistd::Pid::from_raw(id), signal);
    }
}

/// Windows has no process groups to signal; `taskkill` follows the tree.
#[cfg(windows)]
fn kill_tree(id: u32) {
    let root = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
    let taskkill = std::path::Path::new(&root).join(r"System32\taskkill.exe");
    let mut command = Command::new(taskkill);
    command.args(["/PID", &id.to_string(), "/T", "/F"]);
    no_window(&mut command);
    let _ = command.stdout(Stdio::null()).stderr(Stdio::null()).status();
}

enum Line {
    Read,
    TooLong,
    End,
}

/// Reads one line into `line`, without its end. O(length), and never more than [`MAX_LINE`] in
/// memory.
fn read_line(from: &mut impl BufRead, line: &mut Vec<u8>) -> std::io::Result<Line> {
    let limit = u64::try_from(MAX_LINE).unwrap_or(u64::MAX);
    if from.take(limit).read_until(b'\n', line)? == 0 {
        return Ok(Line::End);
    }
    if line.pop_if(|b| *b == b'\n').is_some() || line.len() < MAX_LINE {
        return Ok(Line::Read);
    }
    line.clear();
    // The rest of the line, in small pieces.
    loop {
        let buffer = from.fill_buf()?;
        let Some(end) = buffer.iter().position(|b| *b == b'\n') else {
            let length = buffer.len();
            if length == 0 {
                return Ok(Line::TooLong);
            }
            from.consume(length);
            continue;
        };
        from.consume(end + 1);
        return Ok(Line::TooLong);
    }
}

/// The end of what the program wrote as errors.
fn last_words(mut stderr: ChildStderr) -> String {
    const KEPT: usize = 4 * 1024;
    let mut kept = Vec::new();
    let mut buffer = [0; 4096];
    while let Ok(length @ 1..) = stderr.read(&mut buffer) {
        kept.extend_from_slice(&buffer[..length]);
        if kept.len() > 2 * KEPT {
            kept.drain(..kept.len() - KEPT);
        }
    }
    let text = String::from_utf8_lossy(&kept);
    head(text.trim(), 2 * KEPT).0.to_owned()
}
