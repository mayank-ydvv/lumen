//! Starts the first shell while the window is still loading, so that its prompt is waiting
//! when the terminal is drawn instead of the other way round.
//!
//! The last session leaves a [`FirstPane`] note. The shell it names starts at once; the UI
//! doesn't know: its first [`pty_spawn`](crate::ipc::pty::pty_spawn) for the same profile and
//! folder is given this pane, output so far included. A shell nobody asked for is ended.

use crate::ipc::pty::{SpawnedPane, launch};
use lumen_pty::{Output, OutputSink, PaneId, PtyManager};
use lumen_storage::Store;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::JoinHandle;
use std::time::Duration;
use tauri::{AppHandle, Manager};

const KEY: &str = "first_pane";
/// How long a shell waits for the window to ask for it.
const UNCLAIMED: Duration = Duration::from_secs(15);

/// What the first pane of the next launch will be.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct FirstPane {
    /// A saved profile or detected shell; `None` = the default.
    pub profile: Option<String>,
    /// The folder it reopens in.
    pub cwd: Option<String>,
    /// Width in character cells.
    pub cols: u16,
    /// Height in character cells.
    pub rows: u16,
}

impl FirstPane {
    /// Whether a shell can be started for it without asking anyone: never a connection to
    /// another computer, nor a lesson, whose folder and checks belong to a run.
    fn startable(&self) -> bool {
        let special = |p: &str| p.starts_with("ssh:") || p.starts_with("lesson:");
        self.cols > 0 && self.rows > 0 && !self.profile.as_deref().is_some_and(special)
    }

    /// Leaves the note for the next launch.
    ///
    /// # Errors
    /// Fails if the database cannot be written.
    pub fn save(&self, store: &Store) -> lumen_storage::Result<()> {
        store.put(KEY, self)
    }

    /// The next launch starts afresh, in a window of the same size.
    ///
    /// # Errors
    /// Fails if the database cannot be read or written.
    pub fn forget_pane(store: &Store) -> lumen_storage::Result<()> {
        match store.get::<Self>(KEY)? {
            Some(first) => Self {
                profile: None,
                cwd: None,
                ..first
            }
            .save(store),
            None => Ok(()),
        }
    }
}

enum Sink {
    /// Output so far (at most what flow control lets through unread), and whether the program
    /// has ended.
    Waiting(Vec<Output>, bool),
    Attached(Arc<dyn OutputSink>),
}

/// Keeps a pane's output until someone wants it.
struct EarlySink(Mutex<Sink>);

impl EarlySink {
    fn new() -> Self {
        Self(Mutex::new(Sink::Waiting(Vec::new(), false)))
    }

    /// Hands over everything so far, then all that follows. False if the program has already
    /// ended: its pane is of no use.
    fn attach(&self, to: Arc<dyn OutputSink>) -> bool {
        let mut sink = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if let Sink::Waiting(kept, ended) = &mut *sink {
            if *ended {
                return false;
            }
            for out in kept.drain(..) {
                to.on_output(out);
            }
            *sink = Sink::Attached(to);
        }
        true
    }
}

impl OutputSink for EarlySink {
    fn on_output(&self, out: Output) {
        match &mut *self.0.lock().unwrap_or_else(PoisonError::into_inner) {
            Sink::Waiting(kept, _) => kept.push(out),
            Sink::Attached(to) => to.on_output(out),
        }
    }

    fn on_exit(&self, code: Option<u32>) {
        match &mut *self.0.lock().unwrap_or_else(PoisonError::into_inner) {
            Sink::Waiting(_, ended) => *ended = true,
            Sink::Attached(to) => to.on_exit(code),
        }
    }
}

struct Ready {
    first: FirstPane,
    launched: SpawnedPane,
    sink: Arc<EarlySink>,
}

#[derive(Default)]
enum Slot {
    #[default]
    Empty,
    Starting(JoinHandle<Option<Ready>>),
    Ready(Ready),
}

/// The shell that was started early, if any.
#[derive(Default)]
pub struct EarlyShell(Mutex<Slot>);

impl EarlyShell {
    /// Takes the shell out if `wanted` says it is the right one. Waits for one that is just
    /// starting (a few milliseconds): asking the system for a second one takes as long.
    fn take(&self, wanted: impl FnOnce(&FirstPane) -> bool) -> Option<Ready> {
        let mut slot = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let ready = match std::mem::take(&mut *slot) {
            Slot::Empty => None,
            Slot::Starting(thread) => thread.join().ok().flatten(),
            Slot::Ready(ready) => Some(ready),
        }?;
        if wanted(&ready.first) {
            return Some(ready);
        }
        *slot = Slot::Ready(ready);
        None
    }

    /// Gives the early shell to a pane that wants the same profile and folder. In a narrower pane
    /// than the shell was told, what it has printed would wrap (zsh and fish start with a mark
    /// as wide as the line, which then stays behind): it is ended, and the pane gets a new one.
    pub fn claim(
        &self,
        manager: &PtyManager,
        wanted: &FirstPane,
        sink: impl FnOnce(PaneId) -> Arc<dyn OutputSink>,
    ) -> Option<SpawnedPane> {
        let ready = self.take(|f| f.profile == wanted.profile && f.cwd == wanted.cwd)?;
        let pane = ready.launched.pane;
        if ready.first.cols > wanted.cols {
            let _ = manager.kill(pane);
            return None;
        }
        // Before its output is drawn, so that the shell redraws for the right width.
        if (ready.first.cols, ready.first.rows) != (wanted.cols, wanted.rows) {
            let _ = manager.resize(pane, wanted.cols, wanted.rows);
        }
        if ready.sink.attach(sink(pane)) {
            return Some(ready.launched);
        }
        let _ = manager.kill(pane);
        None
    }
}

/// Starts the shell the last session's note names. Returns at once.
pub fn start(app: &AppHandle) {
    let state = app.state::<EarlyShell>();
    let handle = app.clone();
    let thread = std::thread::spawn(move || {
        let store = handle.state::<Arc<Store>>();
        let first = store.get::<FirstPane>(KEY).ok().flatten()?;
        if !first.startable() {
            return None;
        }
        let sink = Arc::new(EarlySink::new());
        let size = (first.cols, first.rows);
        let launched = launch(
            &handle,
            first.profile.as_deref(),
            first.cwd.as_deref(),
            size,
            |_| Arc::clone(&sink) as Arc<dyn OutputSink>,
        )
        .ok()?;
        Some(Ready {
            first,
            launched,
            sink,
        })
    });
    *state.0.lock().unwrap_or_else(PoisonError::into_inner) = Slot::Starting(thread);
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(UNCLAIMED);
        if let Some(ready) = handle.state::<EarlyShell>().take(|_| true) {
            let _ = handle.state::<PtyManager>().kill(ready.launched.pane);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct Seen(Mutex<Vec<String>>);

    impl OutputSink for Seen {
        fn on_output(&self, out: Output) {
            let text = String::from_utf8_lossy(&out.data).into_owned();
            self.0.lock().unwrap().push(text);
        }
        fn on_exit(&self, code: Option<u32>) {
            self.0.lock().unwrap().push(format!("exit {code:?}"));
        }
    }

    fn early(profile: Option<&str>, sink: &Arc<EarlySink>) -> EarlyShell {
        EarlyShell(Mutex::new(Slot::Ready(Ready {
            first: FirstPane {
                profile: profile.map(str::to_owned),
                cwd: None,
                cols: 80,
                rows: 24,
            },
            launched: SpawnedPane {
                pane: 7,
                shell: "zsh".to_owned(),
                integration: true,
            },
            sink: Arc::clone(sink),
        })))
    }

    fn wanted(profile: Option<&str>) -> FirstPane {
        FirstPane {
            profile: profile.map(str::to_owned),
            cwd: None,
            cols: 100,
            rows: 30,
        }
    }

    #[test]
    fn the_first_matching_pane_gets_the_shell_and_all_its_output() {
        let sink = Arc::new(EarlySink::new());
        let shell = early(Some("fish"), &sink);
        let manager = PtyManager::new();
        sink.on_output(Output::raw(b"one".to_vec()));
        sink.on_output(Output::raw(b"two".to_vec()));
        let seen = Arc::new(Seen::default());
        let to = || Arc::clone(&seen) as Arc<dyn OutputSink>;

        assert!(shell.claim(&manager, &wanted(None), |_| to()).is_none());
        let got = shell.claim(&manager, &wanted(Some("fish")), |_| to());
        assert_eq!(got.map(|l| l.pane), Some(7));
        assert!(
            shell
                .claim(&manager, &wanted(Some("fish")), |_| to())
                .is_none()
        );

        sink.on_output(Output::raw(b"three".to_vec()));
        sink.on_exit(Some(0));
        assert_eq!(
            *seen.0.lock().unwrap(),
            ["one", "two", "three", "exit Some(0)"]
        );
    }

    #[test]
    fn a_shell_started_too_wide_is_not_handed_out() {
        let sink = Arc::new(EarlySink::new());
        let shell = early(None, &sink);
        sink.on_output(Output::raw(b"%".to_vec()));
        let narrow = FirstPane {
            cols: 79,
            ..wanted(None)
        };
        let to = |_| Arc::new(Seen::default()) as Arc<dyn OutputSink>;
        let manager = PtyManager::new();
        assert!(shell.claim(&manager, &narrow, to).is_none());
        // Nor to the next pane: it is gone.
        assert!(shell.claim(&manager, &wanted(None), to).is_none());
    }

    #[test]
    fn a_shell_that_already_ended_is_not_handed_out() {
        let sink = Arc::new(EarlySink::new());
        let shell = early(None, &sink);
        sink.on_exit(Some(1));
        let to = |_| Arc::new(Seen::default()) as Arc<dyn OutputSink>;
        assert!(shell.claim(&PtyManager::new(), &wanted(None), to).is_none());
    }

    #[test]
    fn connections_and_lessons_never_start_by_themselves() {
        assert!(wanted(None).startable());
        assert!(wanted(Some("zsh")).startable());
        assert!(!wanted(Some("ssh:host-1")).startable());
        assert!(!wanted(Some("lesson:abc")).startable());
        assert!(!FirstPane::default().startable());
    }

    #[test]
    fn a_cleared_session_keeps_only_the_size() {
        let store = Store::open_in_memory().unwrap();
        FirstPane::forget_pane(&store).unwrap();
        assert_eq!(store.get::<FirstPane>(KEY).unwrap(), None);
        wanted(Some("zsh")).save(&store).unwrap();
        FirstPane::forget_pane(&store).unwrap();
        assert_eq!(store.get::<FirstPane>(KEY).unwrap(), Some(wanted(None)));
    }
}
