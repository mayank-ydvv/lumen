//! What the Agent panel draws. Sent to the UI as they happen, already parsed and cut to size.

use crate::markdown::Block;
use crate::review::FileDiff;
use serde::Serialize;
use specta::Type;

/// One thing that happened in a session.
#[derive(Debug, Clone, PartialEq, Serialize, Type)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AgentEvent {
    /// The session runs. Sent again when the model changes.
    Ready {
        /// The agent's own id for the conversation, used to resume it.
        conversation: String,
        /// The model that answers.
        model: String,
        /// The agent's version.
        version: String,
    },
    /// Who pays, and which models can be chosen.
    Account {
        /// How the agent is signed in.
        account: Account,
        /// The models offered.
        models: Vec<Model>,
    },
    /// Text from the agent. `add` is finished and never changes; `tail` replaces the last tail.
    Text {
        /// Which piece of text.
        id: u32,
        /// Finished blocks to append.
        add: Vec<Block>,
        /// The part still being written.
        tail: Vec<Block>,
    },
    /// The agent thinks. Its thoughts are not shown.
    Thinking,
    /// The agent uses a tool.
    Tool {
        /// Names this use in later events.
        id: String,
        /// The use that started the helper agent this one belongs to.
        parent: Option<String>,
        /// What to show.
        card: ToolCard,
        /// What it would change in a file, seen from before.
        diff: Option<FileDiff>,
    },
    /// A tool finished.
    ToolDone {
        /// The use.
        id: String,
        /// Whether it worked.
        ok: bool,
        /// The start of its output.
        output: String,
        /// There is more: ask the core for it.
        cut: bool,
    },
    /// The agent waits for an answer from the person.
    Ask {
        /// The question.
        ask: Ask,
    },
    /// A question no longer needs an answer.
    AskGone {
        /// The question.
        id: String,
    },
    /// Lumen allowed a file edit, because the person chose "Accept edits" for this session.
    Accepted {
        /// The tool use.
        id: String,
    },
    /// Whether the change can be undone.
    Undo {
        /// The tool use about to change something; empty if it is about the whole session.
        tool: String,
        /// The undo point made for it.
        point: Option<u32>,
        /// Why there is none.
        problem: Option<String>,
    },
    /// The whole to-do list.
    Todos {
        /// In the order they were made.
        todos: Vec<Todo>,
    },
    /// How full the conversation is.
    Context {
        /// Tokens in the conversation now.
        used: u32,
        /// Tokens that fit.
        max: u32,
    },
    /// The agent stopped working and waits for the next message.
    TurnDone {
        /// How it ended.
        outcome: Outcome,
        /// What went wrong, in the agent's words.
        message: Option<String>,
        /// Tokens used by this session, with those read from the cache.
        tokens: u32,
        /// An estimate at API prices, by the agent. Not a bill.
        cost: f64,
    },
    /// A request failed and is tried again.
    Retry {
        /// Which try comes next.
        attempt: u32,
        /// The most tries.
        max: u32,
        /// Whether the sign-in was refused.
        sign_in: bool,
    },
    /// Something worth a line.
    Note {
        /// The line.
        text: String,
    },
    /// Something this version of Lumen doesn't know.
    Unknown {
        /// What the agent calls it.
        kind: String,
    },
    /// The program ended.
    Ended {
        /// The last thing it said, if it ended by itself with an error.
        error: Option<String>,
    },
}

/// How the agent is signed in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum Account {
    /// With a Claude account.
    Plan,
    /// With an API key, billed per use.
    ApiKey,
    /// Through another provider, such as a cloud platform.
    Other,
    /// Not at all.
    SignedOut,
}

/// A model that can be chosen.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    /// What to send back.
    pub id: String,
    /// Its name.
    pub name: String,
    /// What it is good at.
    pub about: String,
}

/// What a tool does, for its icon.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum ToolKind {
    /// Changes a file.
    Edit,
    /// Runs a command.
    Command,
    /// Reads a file.
    Read,
    /// Looks for files or text.
    Search,
    /// Uses the internet.
    Web,
    /// Starts a helper agent.
    Agent,
    /// Anything else.
    Other,
}

/// A tool use in one line, with its details.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ToolCard {
    /// The agent's name for the tool.
    pub tool: String,
    /// What it does.
    pub kind: ToolKind,
    /// The file, command or search, in one line.
    pub title: String,
    /// All of the input, cut to size.
    pub detail: String,
}

/// A question to the person.
#[derive(Debug, Clone, PartialEq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Ask {
    /// Names the question in the answer.
    pub id: String,
    /// The tool use it is about.
    pub tool_use: String,
    /// The tool use, as shown in the chat.
    pub card: ToolCard,
    /// Why the agent asks, in its words.
    pub why: Option<String>,
    /// The exact rules that "Always for this project" would save. Empty if it isn't offered.
    pub always: Vec<String>,
    /// Lumen should not make "yes" the easy answer.
    pub careful: bool,
    /// The input holds characters that can't be seen. The texts shown have them written out.
    pub hidden: bool,
    /// What is asked.
    pub body: AskBody,
}

/// What a question is about.
#[derive(Debug, Clone, PartialEq, Serialize, Type)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AskBody {
    /// May this file change?
    Change {
        /// What changes in it.
        diff: FileDiff,
    },
    /// May this command run?
    Command {
        /// The whole command, exactly as it would run.
        command: String,
        /// The same with hidden characters written out, if it has any.
        shown: Option<String>,
    },
    /// The agent wants to know something.
    Questions {
        /// One to four questions.
        questions: Vec<Question>,
    },
    /// Is this plan good?
    Plan {
        /// The plan.
        plan: Vec<Block>,
    },
    /// May this other tool run?
    Other {
        /// What it would be given.
        input: String,
        /// The input is longer than what is shown.
        cut: bool,
    },
}

/// A question with ready answers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Question {
    /// The question.
    pub question: String,
    /// One or two words for it.
    pub header: String,
    /// More than one answer may be chosen.
    pub several: bool,
    /// The ready answers.
    pub options: Vec<Choice>,
}

/// A ready answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    /// The answer.
    pub label: String,
    /// What it means.
    pub about: String,
}

/// One item of the to-do list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Todo {
    /// Names it.
    pub id: String,
    /// What to do.
    pub text: String,
    /// How far it is.
    pub state: TodoState,
}

/// How far a to-do is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum TodoState {
    /// Not started.
    Waiting,
    /// Being done.
    Doing,
    /// Done.
    Done,
}

/// How a turn ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    /// The agent finished.
    Done,
    /// The person stopped it.
    Stopped,
    /// The agent isn't signed in.
    SignIn,
    /// Something went wrong.
    Failed,
}
