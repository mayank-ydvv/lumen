//! Turns one pane's shell events into finished commands.

use crate::capture::Capture;
use lumen_pty::{EventKind, Output, PaneObserver};
use std::sync::mpsc::SyncSender;
use std::time::{SystemTime, UNIX_EPOCH};

/// A command that ran to the end (or until the next prompt, or the pane closing).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Finished {
    /// The command line as typed.
    pub command: String,
    /// The hooks cut the command line short.
    pub truncated: bool,
    /// The folder it ran in, when the shell reported one.
    pub cwd: Option<String>,
    /// Start, in Unix milliseconds.
    pub started_at: i64,
    /// End, in Unix milliseconds.
    pub ended_at: i64,
    /// Exit status, when the shell reported one.
    pub exit_code: Option<i32>,
    /// The first bytes of output (raw terminal bytes).
    pub head: Vec<u8>,
    /// The last bytes, when the middle was left out.
    pub tail: Option<Vec<u8>>,
    /// Bytes of output in all.
    pub output_size: u64,
}

struct Running {
    /// `None` for commands the shell marked without their text (typed with a leading
    /// space): tracked so their output doesn't run into the next block, never recorded.
    command: Option<String>,
    truncated: bool,
    cwd: Option<String>,
    started_at: i64,
    output: Capture,
}

/// One pane's block tracker. Runs on the pane's batcher thread (see [`PaneObserver`]).
pub struct Tracker {
    cwd: Option<String>,
    running: Option<Running>,
    done: SyncSender<Finished>,
    now: fn() -> i64,
}

fn unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

impl Tracker {
    /// A tracker that sends finished commands to `done` (dropped, never waited for, when
    /// the queue is full: the output thread must not stall).
    #[must_use]
    pub fn new(done: SyncSender<Finished>) -> Self {
        Self::with_clock(done, unix_ms)
    }

    fn with_clock(done: SyncSender<Finished>, now: fn() -> i64) -> Self {
        Self {
            cwd: None,
            running: None,
            done,
            now,
        }
    }

    fn finish(&mut self, exit_code: Option<i32>) {
        let Some(run) = self.running.take() else {
            return;
        };
        let Some(command) = run.command.filter(|c| !c.trim().is_empty()) else {
            return;
        };
        let output_size = run.output.total();
        let (head, tail) = run.output.into_parts();
        let _ = self.done.try_send(Finished {
            command,
            truncated: run.truncated,
            cwd: run.cwd,
            started_at: run.started_at,
            ended_at: (self.now)(),
            exit_code,
            head,
            tail,
            output_size,
        });
    }

    fn apply(&mut self, kind: &EventKind) {
        match kind {
            EventKind::CommandStart { command, truncated } => {
                self.finish(None);
                self.running = Some(Running {
                    command: command.clone(),
                    truncated: *truncated,
                    cwd: self.cwd.clone(),
                    started_at: (self.now)(),
                    output: Capture::default(),
                });
            }
            EventKind::CommandEnd { exit } => self.finish(*exit),
            // A prompt while a command runs: its end mark was lost (e.g. the shell was
            // replaced by `exec`); close it without an exit status.
            EventKind::PromptStart => self.finish(None),
            EventKind::Cwd { path } => self.cwd = Some(path.clone()),
            EventKind::InputStart | EventKind::Context { .. } => {}
        }
    }
}

impl PaneObserver for Tracker {
    /// O(batch): output is copied into the capture only while a command runs.
    fn output(&mut self, out: &Output) {
        let mut start = 0;
        for event in &out.events {
            let at = (event.offset as usize).clamp(start, out.data.len());
            if let Some(run) = &mut self.running {
                run.output.push(&out.data[start..at]);
            }
            start = at;
            self.apply(&event.kind);
        }
        if let Some(run) = &mut self.running {
            run.output.push(&out.data[start..]);
        }
    }

    fn exited(&mut self) {
        self.finish(None);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lumen_pty::ShellEvent;
    use std::sync::mpsc::{Receiver, sync_channel};

    fn tracker() -> (Tracker, Receiver<Finished>) {
        let (tx, rx) = sync_channel(16);
        (Tracker::with_clock(tx, || 42), rx)
    }

    fn out(data: &str, events: &[(usize, EventKind)]) -> Output {
        Output {
            data: data.as_bytes().to_vec(),
            events: events
                .iter()
                .map(|(o, k)| ShellEvent {
                    offset: u32::try_from(*o).unwrap(),
                    kind: k.clone(),
                })
                .collect(),
            consumed: data.len(),
        }
    }

    fn start(cmd: Option<&str>) -> EventKind {
        EventKind::CommandStart {
            command: cmd.map(Into::into),
            truncated: false,
        }
    }

    #[test]
    fn a_command_its_output_folder_and_exit_code() {
        let (mut t, rx) = tracker();
        t.output(&out(
            "$ ",
            &[
                (
                    0,
                    EventKind::Cwd {
                        path: "/repo".into(),
                    },
                ),
                (0, EventKind::PromptStart),
            ],
        ));
        t.output(&out("ls\r\nfile", &[(4, start(Some("ls")))]));
        t.output(&out(
            " two\r\n$ ",
            &[
                (6, EventKind::CommandEnd { exit: Some(0) }),
                (6, EventKind::PromptStart),
            ],
        ));
        let done = rx.try_recv().unwrap();
        assert_eq!(done.command, "ls");
        assert_eq!(done.cwd.as_deref(), Some("/repo"));
        assert_eq!(done.exit_code, Some(0));
        assert_eq!(done.head, b"file two\r\n");
        assert_eq!(done.output_size, 10);
        assert!(
            rx.try_recv().is_err(),
            "the prompt after the end adds nothing"
        );
    }

    #[test]
    fn a_lost_end_mark_closes_the_command_at_the_next_prompt_or_exit() {
        let (mut t, rx) = tracker();
        t.output(&out("x", &[(0, start(Some("exec zsh")))]));
        t.output(&out("$ ", &[(0, EventKind::PromptStart)]));
        assert_eq!(rx.try_recv().unwrap().exit_code, None);
        t.output(&out("", &[(0, start(Some("sleep 9")))]));
        t.exited();
        assert_eq!(rx.try_recv().unwrap().command, "sleep 9");
    }

    #[test]
    fn commands_without_text_are_tracked_but_never_recorded() {
        let (mut t, rx) = tracker();
        t.output(&out("secret out", &[(0, start(None))]));
        t.output(&out("", &[(0, EventKind::CommandEnd { exit: Some(0) })]));
        t.output(&out("", &[(0, start(Some("  ")))]));
        t.output(&out("", &[(0, EventKind::CommandEnd { exit: Some(0) })]));
        assert!(rx.try_recv().is_err());
    }

    #[test]
    fn a_full_queue_drops_instead_of_blocking() {
        let (tx, rx) = sync_channel(1);
        let mut t = Tracker::with_clock(tx, || 0);
        for _ in 0..3 {
            t.output(&out(
                "",
                &[
                    (0, start(Some("true"))),
                    (0, EventKind::CommandEnd { exit: Some(0) }),
                ],
            ));
        }
        assert_eq!(rx.try_iter().count(), 1);
    }
}
