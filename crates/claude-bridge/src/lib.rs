//! Agent bridge: runs the user's own, unmodified Claude Code and turns its stream into typed
//! events for the Agent panel.
//!
//! Claude Code is started in its line-by-line JSON mode and asks for permission over the same
//! pipe, the way Anthropic's Agent SDK drives it. That exchange isn't documented as something to
//! build on, so everything that knows about it is in [`claude`], and anything it doesn't
//! recognise becomes [`AgentEvent::Unknown`] instead of an error.
//!
//! Lumen never sees Claude credentials: signing in happens in Claude Code itself.

pub mod adapter;
pub mod claude;
pub mod config;
pub mod detect;
pub mod event;
pub mod markdown;
pub mod mcp;
pub mod past;
pub mod place;
pub mod policy;
pub mod process;
pub mod rehearsal;
pub mod review;
pub mod trust;

pub use adapter::{AgentAdapter, Answer, Change, Incoming, Mode, Resume, Start};
pub use claude::Claude;
pub use detect::{Detected, detect, signed_in};
pub use event::AgentEvent;
pub use lumen_diff::{head, hidden};
pub use process::{Agents, Host, SessionId};
pub use rehearsal::{Pace, Part, Rehearsal, Stage};

/// Why a session could not be started or used.
#[derive(Debug, thiserror::Error)]
pub enum BridgeError {
    /// The program could not be started.
    #[error("{0} could not be started: {1}")]
    Start(String, std::io::Error),
    /// As many sessions run as may.
    #[error("{0} sessions are already running")]
    TooMany(usize),
    /// The session has ended or never existed.
    #[error("the session has ended")]
    Ended,
    /// The question was answered or withdrawn before.
    #[error("that question is no longer open")]
    NoQuestion,
}
