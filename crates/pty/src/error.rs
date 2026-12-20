//! Errors returned by the PTY layer.

use crate::PaneId;

/// Everything that can go wrong while managing a pseudo-terminal.
#[derive(Debug, thiserror::Error)]
pub enum PtyError {
    /// The OS could not create a pseudo-terminal.
    #[error("could not open a pseudo-terminal: {0}")]
    Open(String),
    /// The shell or program could not be started.
    #[error("could not start {program}: {reason}")]
    Spawn {
        /// Program that failed to start.
        program: String,
        /// Underlying reason from the OS.
        reason: String,
    },
    /// The pseudo-terminal could not be resized.
    #[error("could not resize the terminal: {0}")]
    Resize(String),
    /// No pane with this id exists (it was closed or never opened).
    #[error("no terminal pane with id {0}")]
    UnknownPane(PaneId),
    /// Reading from or writing to the terminal failed.
    #[error("terminal I/O failed: {0}")]
    Io(#[from] std::io::Error),
}

/// Result type of this crate.
pub type Result<T> = std::result::Result<T, PtyError>;
