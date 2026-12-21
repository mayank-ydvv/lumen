//! Integration tests: real child processes in real pseudo-terminals.
#![allow(missing_docs, clippy::unwrap_used)]

use lumen_pty::{OutputSink, PtyManager, ShellCommand, SpawnOptions};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;
#[cfg(unix)]
use std::time::Instant;

#[derive(Default)]
struct Collect {
    out: Mutex<Vec<u8>>,
    exit: Mutex<Option<Sender<Option<u32>>>>,
}

impl OutputSink for Collect {
    fn on_output(&self, data: Vec<u8>) {
        self.out.lock().unwrap().extend_from_slice(&data);
    }
    fn on_exit(&self, code: Option<u32>) {
        if let Some(tx) = self.exit.lock().unwrap().take() {
            let _ = tx.send(code);
        }
    }
}

fn sink() -> (Arc<Collect>, Receiver<Option<u32>>) {
    let (tx, rx) = channel();
    let sink = Arc::new(Collect::default());
    *sink.exit.lock().unwrap() = Some(tx);
    (sink, rx)
}

fn opts(command: ShellCommand) -> SpawnOptions {
    SpawnOptions {
        command,
        cwd: None,
        env: vec![],
        cols: 80,
        rows: 24,
    }
}

fn text(sink: &Collect) -> String {
    String::from_utf8_lossy(&sink.out.lock().unwrap()).into_owned()
}

#[cfg(unix)]
fn wait_for_text(sink: &Collect, needle: &str, timeout: Duration) -> bool {
    let end = Instant::now() + timeout;
    while Instant::now() < end {
        if text(sink).contains(needle) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    false
}

#[cfg(unix)]
fn sh(script: &str) -> ShellCommand {
    ShellCommand::new("sh").arg("-c").arg(script)
}

#[test]
fn runs_a_command_and_reports_output_and_exit_code() {
    #[cfg(unix)]
    let cmd = sh("printf hello-lumen");
    #[cfg(windows)]
    let cmd = ShellCommand::new("cmd.exe")
        .arg("/C")
        .arg("echo hello-lumen");

    let manager = PtyManager::new();
    let (sink, exit) = sink();
    manager.spawn(&opts(cmd), |_| sink.clone()).unwrap();
    let code = exit.recv_timeout(Duration::from_secs(10)).unwrap();
    assert!(
        text(&sink).contains("hello-lumen"),
        "output: {:?}",
        text(&sink)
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
    let (sink, exit) = sink();
    manager.spawn(&opts(cmd), |_| sink).unwrap();
    assert_eq!(exit.recv_timeout(Duration::from_secs(10)).unwrap(), Some(3));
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
    let (sink, exit) = sink();
    let id = manager.spawn(&opts(cmd), |_| sink.clone()).unwrap();
    manager.write(id, b"ping\r").unwrap();
    exit.recv_timeout(Duration::from_secs(10)).unwrap();
    assert!(
        text(&sink).contains("got-ping"),
        "output: {:?}",
        text(&sink)
    );
}

#[cfg(unix)]
#[test]
fn resize_is_seen_by_the_child() {
    let manager = PtyManager::new();
    let (sink, exit) = sink();
    let id = manager
        .spawn(&opts(sh("sleep 0.5; stty size")), |_| sink.clone())
        .unwrap();
    manager.resize(id, 100, 30).unwrap();
    exit.recv_timeout(Duration::from_secs(10)).unwrap();
    assert!(text(&sink).contains("30 100"), "output: {:?}", text(&sink));
}

#[test]
fn kill_ends_a_long_running_child() {
    #[cfg(unix)]
    let cmd = ShellCommand::new("sleep").arg("30");
    #[cfg(windows)]
    let cmd = ShellCommand::new("ping.exe")
        .arg("-n")
        .arg("30")
        .arg("127.0.0.1");

    let manager = PtyManager::new();
    let (sink, exit) = sink();
    let id = manager.spawn(&opts(cmd), |_| sink).unwrap();
    std::thread::sleep(Duration::from_millis(300));
    manager.kill(id).unwrap();
    assert!(exit.recv_timeout(Duration::from_secs(5)).is_ok());
    assert!(manager.is_empty());
}

#[test]
fn ctrl_c_interrupts_the_foreground_program() {
    #[cfg(unix)]
    let cmd = ShellCommand::new("sleep").arg("30");
    #[cfg(windows)]
    let cmd = ShellCommand::new("ping.exe")
        .arg("-n")
        .arg("30")
        .arg("127.0.0.1");

    let manager = PtyManager::new();
    let (sink, exit) = sink();
    let id = manager.spawn(&opts(cmd), |_| sink).unwrap();
    std::thread::sleep(Duration::from_millis(300));
    manager.write(id, b"\x03").unwrap();
    let code = exit.recv_timeout(Duration::from_secs(5));
    assert!(code.is_ok(), "Ctrl+C did not end the program");
    #[cfg(unix)]
    assert_eq!(code.unwrap(), None, "expected an exit by signal (SIGINT)");
}

#[cfg(unix)]
#[test]
fn kill_all_also_ends_background_grandchildren() {
    use nix::sys::signal::kill;
    use nix::unistd::Pid;

    let manager = PtyManager::new();
    let (sink, _exit) = sink();
    manager
        .spawn(&opts(sh("sleep 30 & echo pid=$!; wait")), |_| sink.clone())
        .unwrap();
    assert!(wait_for_text(&sink, "pid=", Duration::from_secs(5)));
    std::thread::sleep(Duration::from_millis(100));
    let out = text(&sink);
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
