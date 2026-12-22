//! Pseudo-terminal management: spawn shells, resize, read/write, and batch output for the UI.
//!
//! Part of the Lumen core. See `CLAUDE.md` (sections 4.1 and 6) for where this crate fits.
//!
//! Each pane runs three threads: a **reader** that only reads the PTY into a bounded
//! queue, a **batcher** that coalesces output ([`batcher`]) and respects the UI's
//! flow control ([`flow`]), and a **waiter** that reports the child's exit.

mod backend;
pub mod batcher;
pub mod cwd;
mod error;
pub mod flow;
mod manager;
pub mod mirror;
mod session;
pub mod shell;
pub mod shells;

pub use backend::{Fed, OutputFeed, PaneBackend};
pub use error::{PtyError, Result};
pub use lumen_shell_integration::{EventKind, ShellEvent, Trust};
pub use manager::{ObserverFactory, PaneObserver, PtyManager, ShellEnv};
pub use mirror::{Hit, MatchOptions, MirrorHub};
pub use session::{Output, OutputSink, PtySession, SpawnOptions, start_output};
pub use shell::{ShellCommand, default_shell};
pub use shells::{DetectedShell, detect_shells};

/// Identifies a terminal pane for the lifetime of the app.
pub type PaneId = u32;
