//! Runs a program such as `git` or `docker` for one answer: with a limit on time and output, no
//! console window, and nothing left behind when it takes too long.
//!
//! Arguments are passed as they are, never through a shell.

use std::ffi::OsStr;
use std::io::{Read, Write as _};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

/// How often a running program is looked at.
const POLL: Duration = Duration::from_millis(10);
/// How long to wait for the rest of the output once a program has ended. Something it left
/// running in the background may hold the pipe open for ever.
const REST: Duration = Duration::from_millis(300);

/// A program and where it runs.
#[derive(Debug, Clone)]
pub struct Tool {
    /// Its file.
    pub program: PathBuf,
    /// The `PATH` it gets.
    pub search_path: String,
    /// The folder it runs in.
    pub folder: PathBuf,
}

/// Which part of long output to keep.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Keep {
    /// The first so many bytes.
    Start(usize),
    /// The last so many bytes.
    End(usize),
}

/// What a program answered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Answer {
    /// It ended without an error.
    pub ok: bool,
    /// What it printed.
    pub output: Vec<u8>,
    /// What it printed as an error, at most the last 16 KB.
    pub errors: String,
    /// Not all of the output is here.
    pub cut: bool,
}

/// Why there is no answer.
#[derive(Debug)]
pub enum ToolError {
    /// It could not be started.
    Start(std::io::Error),
    /// It took too long and was ended.
    TooLong,
}

impl std::fmt::Display for ToolError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Start(err) => write!(f, "it could not be started: {err}"),
            Self::TooLong => f.write_str("it took too long and was stopped"),
        }
    }
}

impl std::error::Error for ToolError {}

impl Tool {
    /// Runs the program with `args` and `input`, and waits for at most `limit`.
    ///
    /// # Errors
    /// Fails if it can't be started or takes too long. An error of its own is an [`Answer`].
    pub fn run<S: AsRef<OsStr>>(
        &self,
        args: &[S],
        envs: &[(&str, Option<&str>)],
        input: &[u8],
        keep: Keep,
        limit: Duration,
    ) -> Result<Answer, ToolError> {
        self.run_with(args, envs, input, keep, limit, false)
    }

    /// Like [`Self::run`], but with its errors in the output, where it printed them.
    ///
    /// # Errors
    /// Fails if it can't be started or takes too long.
    pub fn run_together<S: AsRef<OsStr>>(
        &self,
        args: &[S],
        envs: &[(&str, Option<&str>)],
        keep: Keep,
        limit: Duration,
    ) -> Result<Answer, ToolError> {
        self.run_with(args, envs, b"", keep, limit, true)
    }

    fn run_with<S: AsRef<OsStr>>(
        &self,
        args: &[S],
        envs: &[(&str, Option<&str>)],
        input: &[u8],
        keep: Keep,
        limit: Duration,
        together: bool,
    ) -> Result<Answer, ToolError> {
        let mut command = Command::new(&self.program);
        command
            .args(args)
            .env("PATH", &self.search_path)
            .current_dir(&self.folder)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        for (name, value) in envs {
            match value {
                Some(value) => command.env(name, value),
                None => command.env_remove(name),
            };
        }
        no_window(&mut command);
        #[cfg(unix)]
        std::os::unix::process::CommandExt::process_group(&mut command, 0);
        let mut both = None;
        if together {
            let (reader, writer) = std::io::pipe().map_err(ToolError::Start)?;
            command.stderr(writer.try_clone().map_err(ToolError::Start)?);
            command.stdout(writer);
            both = Some(reader);
        }
        let mut child = command.spawn().map_err(ToolError::Start)?;
        // It holds our ends of the pipe, which would keep the reader waiting.
        drop(command);
        let output = match both {
            Some(both) => collect(Some(both), keep),
            None => collect(child.stdout.take(), keep),
        };
        let errors = collect(child.stderr.take(), Keep::End(16 * 1024));
        if let Some(mut stdin) = child.stdin.take() {
            let input = input.to_vec();
            // On its own, so that a program that doesn't read can't hold this up. It may end
            // without reading; its answer says why.
            std::thread::spawn(move || stdin.write_all(&input));
        }
        let started = Instant::now();
        let ok = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status.success(),
                Ok(None) if started.elapsed() < limit => std::thread::sleep(POLL),
                _ => {
                    end(&mut child);
                    return Err(ToolError::TooLong);
                }
            }
        };
        let until = Instant::now() + REST;
        let (output, cut) = output.finish(until);
        let (errors, _) = errors.finish(until);
        Ok(Answer {
            ok,
            output,
            errors: String::from_utf8_lossy(&errors).into_owned(),
            cut,
        })
    }
}

/// Ends a program and everything it started that is still in its group. It is asked first, so
/// that it can remove its lock files.
fn end(child: &mut Child) {
    #[cfg(unix)]
    {
        kill_group(child.id(), nix::sys::signal::Signal::SIGTERM);
        let asked = Instant::now();
        while matches!(child.try_wait(), Ok(None)) && asked.elapsed() < REST {
            std::thread::sleep(POLL);
        }
        kill_group(child.id(), nix::sys::signal::Signal::SIGKILL);
    }
    #[cfg(windows)]
    kill_tree(child.id());
    let _ = child.kill();
    let _ = child.wait();
}

#[derive(Debug, Default)]
struct Bytes {
    kept: Vec<u8>,
    cut: bool,
}

struct Collector {
    bytes: Arc<Mutex<Bytes>>,
    reader: Option<std::thread::JoinHandle<()>>,
}

impl Collector {
    /// What was read by `until` at the latest.
    fn finish(self, until: Instant) -> (Vec<u8>, bool) {
        let reading = |r: &std::thread::JoinHandle<()>| !r.is_finished();
        while self.reader.as_ref().is_some_and(reading) && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(1));
        }
        let mut bytes = self.bytes.lock().unwrap_or_else(PoisonError::into_inner);
        (std::mem::take(&mut bytes.kept), bytes.cut)
    }
}

/// Reads to the end on a thread of its own and keeps a bounded piece. O(output) time, O(kept)
/// memory.
fn collect(from: Option<impl Read + Send + 'static>, keep: Keep) -> Collector {
    let bytes = Arc::new(Mutex::new(Bytes::default()));
    let shared = Arc::clone(&bytes);
    let reader = from.map(|mut from| {
        std::thread::spawn(move || {
            let mut chunk = vec![0; 16 * 1024];
            while let Ok(read @ 1..) = from.read(&mut chunk) {
                let mut bytes = shared.lock().unwrap_or_else(PoisonError::into_inner);
                match keep {
                    Keep::Start(max) => {
                        let room = max - bytes.kept.len();
                        bytes.kept.extend_from_slice(&chunk[..read.min(room)]);
                        bytes.cut |= read > room;
                    }
                    Keep::End(max) => {
                        bytes.kept.extend_from_slice(&chunk[..read]);
                        // Dropped in large steps, so each byte is moved only about once.
                        if bytes.kept.len() > max * 2 {
                            let extra = bytes.kept.len() - max;
                            bytes.kept.drain(..extra);
                            bytes.cut = true;
                        }
                    }
                }
            }
            if let Keep::End(max) = keep {
                let mut bytes = shared.lock().unwrap_or_else(PoisonError::into_inner);
                if let Some(extra @ 1..) = bytes.kept.len().checked_sub(max) {
                    bytes.kept.drain(..extra);
                    bytes.cut = true;
                }
            }
        })
    });
    Collector { bytes, reader }
}

/// Keeps Windows from opening a console window for a program.
#[cfg_attr(
    not(windows),
    expect(clippy::missing_const_for_fn, reason = "not on Windows")
)]
pub fn no_window(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = command;
}

/// Sends a signal to a program that leads its group, and to all in it.
#[cfg(unix)]
pub fn kill_group(id: u32, signal: nix::sys::signal::Signal) {
    if let Ok(id) = i32::try_from(id) {
        let _ = nix::sys::signal::killpg(nix::unistd::Pid::from_raw(id), signal);
    }
}

/// Ends a program and all it started. Windows has no process groups to signal; `taskkill`
/// follows the tree.
#[cfg(windows)]
pub fn kill_tree(id: u32) {
    let root = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
    let taskkill = std::path::Path::new(&root).join(r"System32\taskkill.exe");
    let mut command = Command::new(taskkill);
    command.args(["/PID", &id.to_string(), "/T", "/F"]);
    no_window(&mut command);
    let _ = command.stdout(Stdio::null()).stderr(Stdio::null()).status();
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn sh(script: &str, keep: Keep, limit: Duration) -> Result<Answer, ToolError> {
        let tool = Tool {
            program: "/bin/sh".into(),
            search_path: "/bin:/usr/bin".to_owned(),
            folder: std::env::temp_dir(),
        };
        tool.run(
            &["-c", script, "x", "$(no)"],
            &[("X", Some("y"))],
            b"in",
            keep,
            limit,
        )
    }

    #[test]
    fn answers_with_output_errors_and_input() {
        let limit = Duration::from_secs(10);
        let answer = sh(
            "cat; echo \"$1$X\"; echo bad >&2; exit 3",
            Keep::Start(100),
            limit,
        )
        .unwrap();
        assert_eq!(answer.output, b"in$(no)y\n");
        assert_eq!((answer.ok, answer.errors.as_str()), (false, "bad\n"));
        let lines = "seq 1 100000";
        let start = sh(lines, Keep::Start(4), limit).unwrap();
        assert_eq!((start.output.as_slice(), start.cut), (&b"1\n2\n"[..], true));
        let end = sh(lines, Keep::End(7), limit).unwrap();
        assert_eq!((end.output.as_slice(), end.cut), (&b"100000\n"[..], true));
        assert!(!sh("echo hi", Keep::End(3), limit).unwrap().cut);
        let tool = Tool {
            program: "/bin/sh".into(),
            search_path: "/bin:/usr/bin".to_owned(),
            folder: std::env::temp_dir(),
        };
        let script = "echo 1; echo 2 >&2; echo 3";
        let both = tool.run_together(&["-c", script], &[], Keep::End(100), limit);
        assert_eq!(both.unwrap().output, b"1\n2\n3\n");
    }

    #[test]
    fn never_waits_longer_than_asked() {
        let started = Instant::now();
        let slow = sh(
            "sleep 30 & sleep 30",
            Keep::Start(1),
            Duration::from_millis(100),
        );
        assert!(matches!(slow, Err(ToolError::TooLong)));
        // Something left in the background keeps the pipe open.
        let left = sh(
            "sleep 5 & echo done",
            Keep::Start(10),
            Duration::from_secs(10),
        )
        .unwrap();
        assert_eq!(left.output, b"done\n");
        assert!(started.elapsed() < Duration::from_secs(4));
    }
}
