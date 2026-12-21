//! Integration tests: real child processes in real pseudo-terminals.
#![allow(missing_docs, clippy::unwrap_used)]

use lumen_pty::{Output, OutputSink, PaneId, PtyManager, ShellCommand, SpawnOptions, Trust};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Default)]
struct Collect {
    out: Mutex<Vec<u8>>,
    exit: Mutex<Option<Sender<Option<u32>>>>,
}

impl OutputSink for Collect {
    fn on_output(&self, out: Output) {
        self.out.lock().unwrap().extend_from_slice(&out.data);
    }
    fn on_exit(&self, code: Option<u32>) {
        if let Some(tx) = self.exit.lock().unwrap().take() {
            let _ = tx.send(code);
        }
    }
}

/// Windows `ConPTY` asks the terminal for the cursor position (`ESC[6n`) when it starts and
/// holds the child until it gets an answer. In the app xterm.js answers; here the test does.
const CURSOR_QUERY: &str = "\x1b[6n";
const CURSOR_REPLY: &[u8] = b"\x1b[1;1R";

/// A spawned pane plus the test's side of the terminal conversation.
struct Pane<'a> {
    manager: &'a PtyManager,
    id: PaneId,
    sink: Arc<Collect>,
    exit: Receiver<Option<u32>>,
    answered: usize,
}

fn start(manager: &PtyManager, command: ShellCommand) -> Pane<'_> {
    let (tx, exit) = channel();
    let sink = Arc::new(Collect::default());
    *sink.exit.lock().unwrap() = Some(tx);
    let opts = SpawnOptions {
        command,
        cwd: None,
        env: vec![],
        cols: 80,
        rows: 24,
        trust: Trust::Plain,
    };
    let for_spawn = Arc::clone(&sink);
    let id = manager.spawn(&opts, |_| for_spawn).unwrap();
    Pane {
        manager,
        id,
        sink,
        exit,
        answered: 0,
    }
}

impl Pane<'_> {
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.sink.out.lock().unwrap()).into_owned()
    }

    fn answer_queries(&mut self) {
        let asked = self.text().matches(CURSOR_QUERY).count();
        while self.answered < asked {
            let _ = self.manager.write(self.id, CURSOR_REPLY);
            self.answered += 1;
        }
    }

    /// Lets the child run for `time`, answering terminal queries meanwhile.
    fn pump(&mut self, time: Duration) {
        let end = Instant::now() + time;
        while Instant::now() < end {
            self.answer_queries();
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    /// Waits for the exit report (the exit code, `None` for a signal).
    fn wait_exit(&mut self, timeout: Duration) -> Result<Option<u32>, &'static str> {
        let end = Instant::now() + timeout;
        while Instant::now() < end {
            self.answer_queries();
            match self.exit.recv_timeout(Duration::from_millis(10)) {
                Ok(code) => return Ok(code),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return Err("sink dropped"),
            }
        }
        Err("no exit report")
    }

    #[cfg(unix)]
    fn wait_for_text(&mut self, needle: &str, timeout: Duration) -> bool {
        let end = Instant::now() + timeout;
        while Instant::now() < end {
            if self.text().contains(needle) {
                return true;
            }
            self.pump(Duration::from_millis(20));
        }
        false
    }
}

#[cfg(unix)]
fn sh(script: &str) -> ShellCommand {
    ShellCommand::new("sh").arg("-c").arg(script)
}

fn long_running() -> ShellCommand {
    #[cfg(unix)]
    let cmd = ShellCommand::new("sleep").arg("30");
    #[cfg(windows)]
    let cmd = ShellCommand::new("ping.exe")
        .arg("-n")
        .arg("30")
        .arg("127.0.0.1");
    cmd
}

const EXIT_TIMEOUT: Duration = Duration::from_secs(10);

#[test]
fn runs_a_command_and_reports_output_and_exit_code() {
    #[cfg(unix)]
    let cmd = sh("printf hello-lumen");
    #[cfg(windows)]
    let cmd = ShellCommand::new("cmd.exe")
        .arg("/C")
        .arg("echo hello-lumen");

    let manager = PtyManager::new();
    let mut pane = start(&manager, cmd);
    let code = pane.wait_exit(EXIT_TIMEOUT).unwrap();
    assert!(
        pane.text().contains("hello-lumen"),
        "output: {:?}",
        pane.text()
    );
    assert_eq!(code, Some(0));
}

#[test]
fn passes_exit_codes_through() {
    #[cfg(unix)]
    let cmd = sh("exit 3");
    #[cfg(windows)]
    let cmd = ShellCommand::new("cmd.exe").arg("/C").arg("exit 3");

    let manager = PtyManager::new();
    let mut pane = start(&manager, cmd);
    assert_eq!(pane.wait_exit(EXIT_TIMEOUT), Ok(Some(3)));
}

#[test]
fn input_reaches_the_child() {
    #[cfg(unix)]
    let cmd = sh("read line; echo got-$line");
    #[cfg(windows)]
    let cmd = ShellCommand::new("cmd.exe")
        .arg("/C")
        .arg("set /p line= & call echo got-%line%");

    let manager = PtyManager::new();
    let mut pane = start(&manager, cmd);
    pane.pump(Duration::from_millis(300));
    manager.write(pane.id, b"ping\r").unwrap();
    pane.wait_exit(EXIT_TIMEOUT).unwrap();
    assert!(
        pane.text().contains("got-ping"),
        "output: {:?}",
        pane.text()
    );
}

#[cfg(unix)]
#[test]
fn resize_is_seen_by_the_child() {
    let manager = PtyManager::new();
    let mut pane = start(&manager, sh("sleep 0.5; stty size"));
    manager.resize(pane.id, 100, 30).unwrap();
    pane.wait_exit(EXIT_TIMEOUT).unwrap();
    assert!(pane.text().contains("30 100"), "output: {:?}", pane.text());
}

#[test]
fn kill_ends_a_long_running_child() {
    let manager = PtyManager::new();
    let mut pane = start(&manager, long_running());
    pane.pump(Duration::from_millis(300));
    manager.kill(pane.id).unwrap();
    pane.wait_exit(Duration::from_secs(5)).unwrap();
    assert!(manager.is_empty());
}

#[test]
fn ctrl_c_interrupts_the_foreground_program() {
    let manager = PtyManager::new();
    let mut pane = start(&manager, long_running());
    pane.pump(Duration::from_millis(500));
    manager.write(pane.id, b"\x03").unwrap();
    let code = pane.wait_exit(Duration::from_secs(5));
    assert!(code.is_ok(), "Ctrl+C did not end the program");
    #[cfg(unix)]
    assert_eq!(code, Ok(None), "expected an exit by signal (SIGINT)");
}

#[cfg(unix)]
#[test]
fn kill_all_also_ends_background_grandchildren() {
    use nix::sys::signal::kill;
    use nix::unistd::Pid;

    let manager = PtyManager::new();
    let mut pane = start(&manager, sh("sleep 30 & echo pid=$!; wait"));
    assert!(pane.wait_for_text("pid=", Duration::from_secs(5)));
    pane.pump(Duration::from_millis(100));
    let out = pane.text();
    let pid: i32 = out
        .split("pid=")
        .nth(1)
        .and_then(|s| s.split_whitespace().next())
        .and_then(|s| s.parse().ok())
        .unwrap_or_else(|| panic!("no pid in {out:?}"));

    manager.kill_all();
    let end = Instant::now() + Duration::from_secs(3);
    while Instant::now() < end && kill(Pid::from_raw(pid), None).is_ok() {
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(
        kill(Pid::from_raw(pid), None).is_err(),
        "grandchild {pid} still alive"
    );
}

#[test]
fn unknown_pane_is_an_error() {
    let manager = PtyManager::new();
    assert!(manager.write(42, b"x").is_err());
    assert!(manager.kill(42).is_err());
}
