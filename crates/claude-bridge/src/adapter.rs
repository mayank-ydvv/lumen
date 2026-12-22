//! What Lumen needs from an agent program. An adapter only translates: it reads lines and
//! writes lines, and [`crate::process`] does everything with processes and threads.

use crate::event::AgentEvent;
use serde::Deserialize;
use specta::Type;
use std::ffi::OsString;
use std::path::PathBuf;

/// Which session to start.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Start {
    /// The program, already checked by [`crate::detect()`].
    pub program: PathBuf,
    /// The project folder.
    pub cwd: PathBuf,
    /// The `PATH` of the person's shell.
    pub search_path: String,
    /// Whether the person trusts the project's own settings, hooks and servers.
    pub trusted: bool,
    /// How much it asks at first.
    pub mode: Mode,
    /// The model, or the agent's own choice.
    pub model: Option<String>,
    /// An earlier conversation to go on with.
    pub resume: Option<Resume>,
}

/// An earlier conversation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Resume {
    /// The agent's id for it.
    pub conversation: String,
    /// Go on in a copy and leave the original as it is.
    pub fork: bool,
}

/// How much a session asks. "Skip all checks" is not offered.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    /// Ask before each change and command, unless the person's own rules allow it.
    Ask,
    /// File edits inside the project go through; everything else asks. Done by Lumen, see
    /// [`crate::policy`].
    AcceptEdits,
    /// Look and plan, change nothing.
    Plan,
}

/// The person's answer to a question.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Type)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Answer {
    /// Yes.
    Allow {
        /// Also save the rules shown with the question.
        always: bool,
        /// For a file change: only these parts of it. `None` for all of it.
        parts: Option<Vec<u32>>,
    },
    /// No.
    Deny {
        /// Why, for the agent. May be empty.
        reason: String,
    },
    /// The chosen answers, one text per question, in order.
    Answers {
        /// Several choices are joined with a comma, as the agent expects.
        answers: Vec<String>,
    },
}

/// A tool is about to change something: the moment for an undo point.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Change {
    /// The tool use.
    pub tool_use: String,
    /// The file about to change; `None` for a command, which can change anything.
    pub file: Option<PathBuf>,
    /// What to call the undo point.
    pub title: String,
}

/// What a line from the agent means, in the order to act on it.
#[derive(Debug, Clone, PartialEq)]
pub enum Incoming {
    /// Show this.
    Event(AgentEvent),
    /// Make an undo point now. The agent waits for the reply that follows.
    Before(Change),
    /// Send this line back.
    Reply(String),
}

/// Translates between Lumen and one kind of agent program.
pub trait AgentAdapter: Send + 'static {
    /// The arguments for a session.
    fn arguments(&self, start: &Start) -> Vec<OsString>;
    /// Lines to send as soon as the program runs.
    fn hello(&mut self) -> Vec<String>;
    /// What a line from the program means. Never fails: unknown lines become
    /// [`AgentEvent::Unknown`].
    fn read(&mut self, line: &str) -> Vec<Incoming>;
    /// The line for a message from the person.
    fn prompt(&mut self, text: &str) -> String;
    /// The line that answers a question, or `None` if it isn't open (any more) or the answer
    /// doesn't fit it.
    fn answer(&mut self, id: &str, answer: &Answer) -> Option<String>;
    /// The line that stops the current work.
    fn stop(&mut self) -> String;
    /// Changes how much the session asks.
    fn set_mode(&mut self, mode: Mode) -> String;
    /// The line that changes the model.
    fn set_model(&mut self, model: &str) -> String;
    /// The whole output of a tool, if it is still kept.
    fn output(&self, tool_use: &str) -> Option<String>;
}
