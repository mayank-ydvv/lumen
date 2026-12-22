//! Claude Code's messages: the only place that knows their form.
//!
//! Checked against Claude Code 2.1.355 with the recordings in `tests/fixtures`. Fields that are
//! missing or have another form are treated as absent.

use crate::adapter::{AgentAdapter, Answer, Change, Incoming, Mode, Start};
use crate::event::{
    Account, AgentEvent, Ask, AskBody, Choice, Model, Outcome, Question, Todo, TodoState, ToolCard,
    ToolKind,
};
use crate::hidden::{self, visible};
use crate::markdown::{self, Streaming};
use crate::review::Review;
use crate::{head, policy};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, VecDeque};
use std::ffi::OsString;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// Tool output shown at first, and the most kept for "Show all", in bytes.
const SHOWN_OUTPUT: usize = 4 * 1024;
const KEPT_OUTPUT: usize = 256 * 1024;
/// All tool output kept for "Show all".
const KEPT_IN_ALL: usize = 8 * 1024 * 1024;
/// The most of a tool's input shown.
const SHOWN_DETAIL: usize = 16 * 1024;
/// The most to-dos kept.
const MAX_TODOS: usize = 200;
/// Shortest time between two updates of the text being written.
const TEXT_PAUSE: Duration = Duration::from_millis(40);
/// Tools that change files or run commands. Claude Code tells Lumen before each of them.
const CHANGING: &str = "Edit|Write|NotebookEdit|MultiEdit|Bash|PowerShell";

/// Talks to Claude Code.
#[derive(Debug)]
pub struct Claude {
    cwd: PathBuf,
    mode: Mode,
    next: u32,
    open: HashMap<String, OpenAsk>,
    text: Option<Text>,
    texts: u32,
    /// The last message that arrived piece by piece, so its complete form isn't shown again.
    streamed: String,
    todos: Vec<Todo>,
    /// Uses of the to-do tools, waiting for their result.
    todo_uses: HashMap<String, (String, Value)>,
    /// What to tell the agent about a change that was only partly accepted, by tool use.
    notes: HashMap<String, String>,
    outputs: VecDeque<(String, String)>,
    outputs_size: usize,
    model: String,
    sign_in: bool,
}

/// A question Claude Code waits on.
#[derive(Debug)]
struct OpenAsk {
    input: Value,
    always: Vec<Value>,
    questions: Vec<String>,
    tool_use: String,
    review: Option<Review>,
}

/// The text being written.
#[derive(Debug)]
struct Text {
    id: u32,
    markdown: Streaming,
    sent: Option<Instant>,
    waiting: usize,
}

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn number(value: &Value, key: &str) -> u32 {
    let number = value.get(key).and_then(Value::as_u64).unwrap_or(0);
    u32::try_from(number).unwrap_or(u32::MAX)
}

fn flag(value: &Value, key: &str) -> bool {
    value.get(key).and_then(Value::as_bool).unwrap_or(false)
}

fn list<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value
        .get(key)
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

fn event(event: AgentEvent) -> Vec<Incoming> {
    vec![Incoming::Event(event)]
}

/// Removes control characters: these texts come from a program and can hold colour codes.
fn clean(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' && chars.peek() == Some(&'[') {
            chars.next();
            for c in chars.by_ref() {
                if ('@'..='~').contains(&c) {
                    break;
                }
            }
        } else if c == '\n' || c == '\t' || !c.is_control() {
            out.push(c);
        }
    }
    out
}

impl Claude {
    /// For a session in `cwd` that asks as much as `mode` says.
    #[must_use]
    pub fn new(cwd: &Path, mode: Mode) -> Self {
        Self {
            cwd: cwd.to_owned(),
            mode,
            next: 0,
            open: HashMap::new(),
            text: None,
            texts: 0,
            streamed: String::new(),
            todos: Vec::new(),
            todo_uses: HashMap::new(),
            notes: HashMap::new(),
            outputs: VecDeque::new(),
            outputs_size: 0,
            model: String::new(),
            sign_in: false,
        }
    }

    fn request(&mut self, request: &Value) -> String {
        self.next += 1;
        json!({
            "type": "control_request",
            "request_id": format!("lumen-{}", self.next),
            "request": request,
        })
        .to_string()
    }

    fn system(&mut self, message: &Value) -> Vec<Incoming> {
        match text(message, "subtype") {
            "init" => {
                text(message, "model").clone_into(&mut self.model);
                event(AgentEvent::Ready {
                    conversation: text(message, "session_id").to_owned(),
                    model: self.model.clone(),
                    version: text(message, "claude_code_version").to_owned(),
                })
            }
            "api_retry" => {
                let sign_in = message.get("error_status").and_then(Value::as_u64) == Some(401)
                    || text(message, "error") == "authentication_failed";
                event(AgentEvent::Retry {
                    attempt: number(message, "attempt"),
                    max: number(message, "max_retries"),
                    sign_in,
                })
            }
            "compact_boundary" => event(AgentEvent::Note {
                text: "Earlier messages were summarized to make room.".to_owned(),
            }),
            "permission_denied" => event(AgentEvent::Note {
                text: format!(
                    "{} was refused by a rule in your settings.",
                    clean(text(message, "tool_name"))
                ),
            }),
            // Progress of hooks, background work and the program's own screen.
            _ => Vec::new(),
        }
    }

    /// Text as it is written.
    fn stream(&mut self, message: &Value) -> Vec<Incoming> {
        if message
            .get("parent_tool_use_id")
            .is_some_and(|p| !p.is_null())
        {
            return Vec::new();
        }
        let Some(part) = message.get("event") else {
            return Vec::new();
        };
        match text(part, "type") {
            "message_start" => {
                let id = part.get("message").map_or("", |m| text(m, "id"));
                id.clone_into(&mut self.streamed);
                Vec::new()
            }
            "content_block_start" => {
                match part.get("content_block").map_or("", |b| text(b, "type")) {
                    "text" => {
                        self.texts += 1;
                        self.text = Some(Text {
                            id: self.texts,
                            markdown: Streaming::default(),
                            sent: None,
                            waiting: 0,
                        });
                        Vec::new()
                    }
                    "thinking" | "redacted_thinking" => event(AgentEvent::Thinking),
                    _ => Vec::new(),
                }
            }
            "content_block_delta" => {
                let piece = part.get("delta").map_or("", |d| text(d, "text"));
                match &mut self.text {
                    Some(text) if !piece.is_empty() => text.push(piece),
                    _ => Vec::new(),
                }
            }
            "content_block_stop" => self.text.take().map_or_else(Vec::new, |mut t| t.flush()),
            _ => Vec::new(),
        }
    }

    fn assistant(&mut self, message: &Value) -> Vec<Incoming> {
        self.sign_in |= text(message, "error") == "authentication_failed";
        let parent = message
            .get("parent_tool_use_id")
            .and_then(Value::as_str)
            .map(str::to_owned);
        let Some(body) = message.get("message") else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for block in list(body, "content") {
            match text(block, "type") {
                "text" if parent.is_none() && text(body, "id") != self.streamed => {
                    self.texts += 1;
                    out.push(Incoming::Event(AgentEvent::Text {
                        id: self.texts,
                        add: markdown::parse(text(block, "text")),
                        tail: Vec::new(),
                    }));
                }
                "tool_use" | "server_tool_use" => {
                    let (id, tool) = (text(block, "id"), text(block, "name"));
                    let input = block.get("input").cloned().unwrap_or_default();
                    let card = card(&self.cwd, tool, &input);
                    let diff = Review::of(&self.cwd, tool, &input).map(|r| r.diff);
                    if parent.is_none() && self.todo_use(id, tool, input) {
                        if tool == "TodoWrite" {
                            out.push(self.todo_event());
                        }
                        continue;
                    }
                    out.push(Incoming::Event(AgentEvent::Tool {
                        id: id.to_owned(),
                        parent: parent.clone(),
                        card,
                        diff,
                    }));
                }
                _ => {}
            }
        }
        out
    }

    /// Tool results.
    fn user(&mut self, message: &Value) -> Vec<Incoming> {
        let Some(body) = message.get("message") else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for block in list(body, "content") {
            if text(block, "type") != "tool_result" {
                continue;
            }
            let id = text(block, "tool_use_id");
            let ok = !flag(block, "is_error");
            if let Some((tool, input)) = self.todo_uses.remove(id) {
                if ok && self.todo_result(&tool, &input, message.get("tool_use_result")) {
                    out.push(self.todo_event());
                }
                continue;
            }
            let output = clean(&result_text(block.get("content")));
            let (shown, cut) = head(&output, SHOWN_OUTPUT);
            out.push(Incoming::Event(AgentEvent::ToolDone {
                id: id.to_owned(),
                ok,
                output: shown.to_owned(),
                cut,
            }));
            if cut {
                self.keep(id, head(&output, KEPT_OUTPUT).0.to_owned());
            }
        }
        out
    }

    /// Keeps an output for "Show all", dropping the oldest beyond the limit.
    fn keep(&mut self, id: &str, output: String) {
        self.outputs_size += output.len();
        self.outputs.push_back((id.to_owned(), output));
        while self.outputs_size > KEPT_IN_ALL {
            let Some((_, old)) = self.outputs.pop_front() else {
                break;
            };
            self.outputs_size -= old.len();
        }
    }

    /// Whether `tool` is one of the to-do tools, which the list shows instead of a card.
    fn todo_use(&mut self, id: &str, tool: &str, input: Value) -> bool {
        match tool {
            "TodoWrite" => {
                self.todos = list(&input, "todos")
                    .iter()
                    .take(MAX_TODOS)
                    .enumerate()
                    .map(|(at, todo)| Todo {
                        id: at.to_string(),
                        text: clean(text(todo, "content")),
                        state: todo_state(text(todo, "status")),
                    })
                    .collect();
            }
            "TaskCreate" | "TaskUpdate" | "TaskList" | "TaskGet" => {}
            _ => return false,
        }
        self.todo_uses
            .insert(id.to_owned(), (tool.to_owned(), input));
        true
    }

    /// Applies a finished change to the to-do list; whether it changed. O(to-dos).
    fn todo_result(&mut self, tool: &str, input: &Value, result: Option<&Value>) -> bool {
        match tool {
            "TaskCreate" => {
                let id = result
                    .and_then(|r| r.get("task"))
                    .map_or("", |t| text(t, "id"));
                if id.is_empty() || self.todos.len() >= MAX_TODOS {
                    return false;
                }
                self.todos.push(Todo {
                    id: id.to_owned(),
                    text: clean(text(input, "subject")),
                    state: TodoState::Waiting,
                });
                true
            }
            "TaskUpdate" => {
                let id = text(input, "taskId");
                let status = text(input, "status");
                if status == "deleted" {
                    self.todos.retain(|t| t.id != id);
                    return true;
                }
                let Some(todo) = self.todos.iter_mut().find(|t| t.id == id) else {
                    return false;
                };
                if !status.is_empty() {
                    todo.state = todo_state(status);
                }
                if !text(input, "subject").is_empty() {
                    todo.text = clean(text(input, "subject"));
                }
                true
            }
            _ => false,
        }
    }

    fn todo_event(&self) -> Incoming {
        Incoming::Event(AgentEvent::Todos {
            todos: self.todos.clone(),
        })
    }

    fn result(&mut self, message: &Value) -> Vec<Incoming> {
        let stopped = text(message, "terminal_reason").starts_with("aborted");
        let outcome = if stopped {
            Outcome::Stopped
        } else if std::mem::take(&mut self.sign_in) {
            Outcome::SignIn
        } else if flag(message, "is_error") || text(message, "subtype") != "success" {
            Outcome::Failed
        } else {
            Outcome::Done
        };
        let words = match outcome {
            Outcome::Failed | Outcome::SignIn => list(message, "errors")
                .iter()
                .filter_map(Value::as_str)
                .find(|e| !e.starts_with('['))
                .or_else(|| message.get("result").and_then(Value::as_str)),
            Outcome::Done | Outcome::Stopped => None,
        };
        let usage = message.get("modelUsage").and_then(Value::as_object);
        let tokens = usage
            .into_iter()
            .flat_map(Map::values)
            .map(|model| {
                [
                    "inputTokens",
                    "outputTokens",
                    "cacheReadInputTokens",
                    "cacheCreationInputTokens",
                ]
                .iter()
                .fold(0_u32, |sum, key| sum.saturating_add(number(model, key)))
            })
            .fold(0, u32::saturating_add);
        let done = AgentEvent::TurnDone {
            outcome,
            message: words.map(|w| clean(head(w, SHOWN_OUTPUT).0)),
            tokens,
            cost: message
                .get("total_cost_usd")
                .and_then(Value::as_f64)
                .unwrap_or(0.0),
        };
        let ask = self.request(&json!({ "subtype": "get_context_usage", "detail": "summary" }));
        vec![Incoming::Event(done), Incoming::Reply(ask)]
    }

    /// Answers to Lumen's own requests.
    fn response(message: &Value) -> Vec<Incoming> {
        let Some(answer) = message.get("response").and_then(|r| r.get("response")) else {
            return Vec::new();
        };
        if answer.get("totalTokens").is_some() {
            return event(AgentEvent::Context {
                used: number(answer, "totalTokens"),
                max: number(answer, "maxTokens"),
            });
        }
        let Some(account) = answer.get("account") else {
            return Vec::new();
        };
        let models = list(answer, "models").iter().map(|model| Model {
            id: text(model, "value").to_owned(),
            name: clean(text(model, "displayName")),
            about: clean(text(model, "description")),
        });
        event(AgentEvent::Account {
            account: signed_in(account),
            models: models.collect(),
        })
    }

    /// Claude Code asks Lumen something.
    fn asked(&mut self, message: &Value) -> Vec<Incoming> {
        let id = text(message, "request_id");
        let Some(request) = message.get("request") else {
            return Vec::new();
        };
        match text(request, "subtype") {
            "hook_callback" => {
                let input = request.get("input").cloned().unwrap_or_default();
                let mut out = Vec::new();
                let mut answer = json!({});
                if text(request, "callback_id") == "before" {
                    out.push(Incoming::Before(self.change(&input)));
                } else if let Some(note) = self.notes.remove(text(&input, "tool_use_id")) {
                    answer = json!({ "hookSpecificOutput": {
                        "hookEventName": "PostToolUse",
                        "additionalContext": note,
                    }});
                }
                out.push(Incoming::Reply(success(id, &answer)));
                out
            }
            "can_use_tool" => self.permission(id, request),
            // Claude Code would wait for ever without an answer.
            other => vec![
                Incoming::Event(AgentEvent::Unknown { kind: clean(other) }),
                Incoming::Reply(
                    json!({
                        "type": "control_response",
                        "response": {
                            "subtype": "error",
                            "request_id": id,
                            "error": "Not supported by this app",
                        },
                    })
                    .to_string(),
                ),
            ],
        }
    }

    fn change(&self, hook: &Value) -> Change {
        let input = hook.get("tool_input").cloned().unwrap_or_default();
        let tool = text(hook, "tool_name");
        let file = file_of(&input);
        Change {
            tool_use: text(hook, "tool_use_id").to_owned(),
            title: card(&self.cwd, tool, &input).title,
            file: file.map(|f| self.cwd.join(f)),
        }
    }

    fn permission(&mut self, id: &str, request: &Value) -> Vec<Incoming> {
        let tool = text(request, "tool_name");
        let tool_use = text(request, "tool_use_id");
        let input = request.get("input").cloned().unwrap_or_default();
        if self.accepts(request, tool, &input) {
            return vec![
                Incoming::Event(AgentEvent::Accepted {
                    id: tool_use.to_owned(),
                }),
                Incoming::Reply(success(id, &allow(&input, &[]))),
            ];
        }
        let always: Vec<Value> = if flag(request, "suppress_always_allow_rule") {
            Vec::new()
        } else {
            list(request, "permission_suggestions")
                .iter()
                .filter(|s| text(s, "type") == "addRules" && text(s, "behavior") == "allow")
                .map(|s| {
                    let mut rule = s.clone();
                    // Never wider than what the button says: this project, on this computer.
                    rule["destination"] = json!("localSettings");
                    rule
                })
                .collect()
        };
        let rules = always
            .iter()
            .flat_map(|s| list(s, "rules"))
            .map(rule_text)
            .collect();
        let card = card(&self.cwd, tool, &input);
        let questions = questions(&input);
        let review = Review::of(&self.cwd, tool, &input);
        let body = match tool {
            "AskUserQuestion" => AskBody::Questions {
                questions: questions.clone(),
            },
            "ExitPlanMode" => AskBody::Plan {
                plan: markdown::parse(text(&input, "plan")),
            },
            _ if review.is_some() => AskBody::Change {
                diff: review.as_ref().map(|r| r.diff.clone()).unwrap_or_default(),
            },
            _ if card.kind == ToolKind::Command => AskBody::Command {
                command: text(&input, "command").to_owned(),
                shown: hidden::is_in(&input).then(|| visible(text(&input, "command")).into_owned()),
            },
            _ => {
                let all = serde_json::to_string_pretty(&input).unwrap_or_default();
                let all = visible(&all);
                let (shown, cut) = head(&all, KEPT_OUTPUT);
                AskBody::Other {
                    input: shown.to_owned(),
                    cut,
                }
            }
        };
        let why = text(request, "decision_reason");
        let ask = Ask {
            id: id.to_owned(),
            tool_use: tool_use.to_owned(),
            card,
            why: (!why.is_empty()).then(|| clean(why)),
            always: rules,
            careful: flag(request, "default_to_no")
                || text(request, "decision_reason_type") == "safetyCheck",
            hidden: hidden::is_in(&input),
            body,
        };
        self.open.insert(
            id.to_owned(),
            OpenAsk {
                input,
                always,
                questions: questions.into_iter().map(|q| q.question).collect(),
                tool_use: tool_use.to_owned(),
                review,
            },
        );
        event(AgentEvent::Ask { ask })
    }

    /// Whether "Accept edits" covers this. Anything Claude Code gave a reason for asks.
    fn accepts(&self, request: &Value, tool: &str, input: &Value) -> bool {
        let given = |key| request.get(key).is_some_and(|v| !v.is_null());
        self.mode == Mode::AcceptEdits
            && matches!(tool, "Edit" | "Write" | "NotebookEdit" | "MultiEdit")
            && !flag(request, "default_to_no")
            && !flag(request, "requires_user_interaction")
            && !given("decision_reason")
            && !given("decision_reason_type")
            && !given("blocked_path")
            && file_of(input)
                .is_some_and(|f| policy::is_plain_project_file(&self.cwd, Path::new(f)))
    }
}

impl Text {
    fn push(&mut self, piece: &str) -> Vec<Incoming> {
        self.markdown.push(piece);
        self.waiting += piece.len();
        // A long unfinished block costs more to read and send, so it is sent less often.
        let pause = TEXT_PAUSE + Duration::from_micros(self.waiting as u64);
        if self.sent.is_some_and(|at| at.elapsed() < pause) {
            return Vec::new();
        }
        let (add, tail) = self.markdown.take();
        if !add.is_empty() {
            self.waiting = 0;
        }
        self.sent = Some(Instant::now());
        event(AgentEvent::Text {
            id: self.id,
            add,
            tail,
        })
    }

    fn flush(&mut self) -> Vec<Incoming> {
        let (mut add, tail) = self.markdown.take();
        add.extend(tail);
        event(AgentEvent::Text {
            id: self.id,
            add,
            tail: Vec::new(),
        })
    }
}

impl AgentAdapter for Claude {
    fn arguments(&self, start: &Start) -> Vec<OsString> {
        let mut args: Vec<OsString> = [
            "-p",
            "--output-format",
            "stream-json",
            "--input-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
            "--permission-prompt-tool=stdio",
            "--permission-mode",
            wire_mode(start.mode),
        ]
        .iter()
        .map(OsString::from)
        .collect();
        if !start.trusted {
            args.extend(["--setting-sources".into(), "user".into()]);
        }
        if let Some(model) = &start.model {
            args.push(format!("--model={model}").into());
        }
        if let Some(resume) = &start.resume {
            args.push(format!("--resume={}", resume.conversation).into());
            if resume.fork {
                args.push("--fork-session".into());
            }
        }
        args
    }

    fn hello(&mut self) -> Vec<String> {
        let before = json!([{ "matcher": CHANGING, "hookCallbackIds": ["before"], "timeout": 60 }]);
        let after =
            json!([{ "matcher": "Edit|Write", "hookCallbackIds": ["after"], "timeout": 10 }]);
        vec![self.request(&json!({
            "subtype": "initialize",
            "hooks": { "PreToolUse": before, "PostToolUse": after },
        }))]
    }

    fn read(&mut self, line: &str) -> Vec<Incoming> {
        let Ok(message) = serde_json::from_str::<Value>(line) else {
            return event(AgentEvent::Unknown {
                kind: "text".to_owned(),
            });
        };
        match text(&message, "type") {
            "system" => self.system(&message),
            "stream_event" => self.stream(&message),
            "assistant" => self.assistant(&message),
            "user" => self.user(&message),
            "result" => self.result(&message),
            "control_request" => self.asked(&message),
            "control_response" => Self::response(&message),
            "control_cancel_request" => {
                let id = text(&message, "request_id");
                match self.open.remove(id) {
                    Some(_) => event(AgentEvent::AskGone { id: id.to_owned() }),
                    None => Vec::new(),
                }
            }
            "keep_alive"
            | "tool_progress"
            | "control_request_progress"
            | "rate_limit_event"
            | "tool_use_summary"
            | "auth_status"
            | "prompt_suggestion" => Vec::new(),
            other => event(AgentEvent::Unknown {
                kind: clean(head(other, 60).0),
            }),
        }
    }

    fn prompt(&mut self, text: &str) -> String {
        json!({
            "type": "user",
            "message": { "role": "user", "content": text },
            "parent_tool_use_id": null,
        })
        .to_string()
    }

    fn answer(&mut self, id: &str, answer: &Answer) -> Option<String> {
        let open = self.open.get(id)?;
        let body = match answer {
            Answer::Allow { .. } if !open.questions.is_empty() => return None,
            Answer::Allow {
                parts: Some(parts), ..
            } => {
                let (input, note) = open.review.as_ref()?.accept(&open.input, parts)?;
                if let Some(note) = note {
                    self.notes.insert(open.tool_use.clone(), note);
                }
                allow(&input, &[])
            }
            Answer::Allow { always, .. } => {
                allow(&open.input, if *always { &open.always } else { &[] })
            }
            Answer::Deny { reason } => {
                let reason = reason.trim();
                let message = if reason.is_empty() {
                    "The user said no.".to_owned()
                } else {
                    format!("The user said no: {reason}")
                };
                json!({ "behavior": "deny", "message": message })
            }
            Answer::Answers { answers } => {
                if open.questions.is_empty() || answers.len() != open.questions.len() {
                    return None;
                }
                let answers: Map<String, Value> = open
                    .questions
                    .iter()
                    .cloned()
                    .zip(answers.iter().map(|a| json!(a)))
                    .collect();
                let mut input = open.input.clone();
                input["answers"] = Value::Object(answers);
                allow(&input, &[])
            }
        };
        self.open.remove(id);
        Some(success(id, &body))
    }

    fn stop(&mut self) -> String {
        self.request(&json!({ "subtype": "interrupt" }))
    }

    fn set_mode(&mut self, mode: Mode) -> String {
        self.mode = mode;
        self.request(&json!({ "subtype": "set_permission_mode", "mode": wire_mode(mode) }))
    }

    fn set_model(&mut self, model: &str) -> String {
        self.request(&json!({ "subtype": "set_model", "model": model }))
    }

    fn output(&self, tool_use: &str) -> Option<String> {
        self.outputs
            .iter()
            .find(|(id, _)| id == tool_use)
            .map(|(_, output)| output.clone())
    }
}

/// "Accept edits" is Lumen's own, so Claude Code keeps asking.
fn wire_mode(mode: Mode) -> &'static str {
    match mode {
        Mode::Ask | Mode::AcceptEdits => "default",
        Mode::Plan => "plan",
    }
}

fn success(id: &str, response: &Value) -> String {
    json!({
        "type": "control_response",
        "response": { "subtype": "success", "request_id": id, "response": response },
    })
    .to_string()
}

fn allow(input: &Value, always: &[Value]) -> Value {
    let mut answer = json!({ "behavior": "allow", "updatedInput": input });
    if !always.is_empty() {
        answer["updatedPermissions"] = json!(always);
    }
    answer
}

fn signed_in(account: &Value) -> Account {
    let given = |key| !matches!(text(account, key), "" | "none");
    if !matches!(text(account, "apiProvider"), "" | "firstParty") {
        Account::Other
    } else if given("apiKeySource") {
        Account::ApiKey
    } else if given("tokenSource") || given("subscriptionType") || given("email") {
        Account::Plan
    } else {
        Account::SignedOut
    }
}

/// `Bash(npm run *)`, the way Claude Code's settings write it.
fn rule_text(rule: &Value) -> String {
    let tool = text(rule, "toolName");
    match rule.get("ruleContent").and_then(Value::as_str) {
        Some(content) => visible(&format!("{tool}({content})")).into_owned(),
        None => visible(tool).into_owned(),
    }
}

fn todo_state(status: &str) -> TodoState {
    match status {
        "in_progress" => TodoState::Doing,
        "completed" => TodoState::Done,
        _ => TodoState::Waiting,
    }
}

fn questions(input: &Value) -> Vec<Question> {
    let question = |q: &Value| Question {
        // Not cleaned: the answer has to name the question exactly.
        question: text(q, "question").to_owned(),
        header: clean(text(q, "header")),
        several: flag(q, "multiSelect"),
        options: list(q, "options")
            .iter()
            .map(|o| Choice {
                label: clean(text(o, "label")),
                about: clean(text(o, "description")),
            })
            .collect(),
    };
    list(input, "questions").iter().map(question).collect()
}

pub(crate) fn file_of(input: &Value) -> Option<&str> {
    ["file_path", "notebook_path"]
        .iter()
        .find_map(|key| input.get(key)?.as_str())
}

/// A tool result is a text or a list of parts.
fn result_text(content: Option<&Value>) -> String {
    match content {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(parts)) => {
            let mut all = String::new();
            for part in parts {
                if !all.is_empty() {
                    all.push('\n');
                }
                match text(part, "type") {
                    "text" => all.push_str(text(part, "text")),
                    other => {
                        let _ = write!(all, "[{other}]");
                    }
                }
            }
            all
        }
        _ => String::new(),
    }
}

/// How a tool use looks in the chat.
pub(crate) fn card(cwd: &Path, tool: &str, input: &Value) -> ToolCard {
    let kind = match tool {
        "Edit" | "Write" | "NotebookEdit" | "MultiEdit" => ToolKind::Edit,
        "Bash" | "PowerShell" => ToolKind::Command,
        "Read" => ToolKind::Read,
        "Glob" | "Grep" | "LS" | "ToolSearch" => ToolKind::Search,
        "WebFetch" | "WebSearch" => ToolKind::Web,
        "Agent" | "Task" => ToolKind::Agent,
        _ => ToolKind::Other,
    };
    let in_project = |file: &str| {
        Path::new(file)
            .strip_prefix(cwd)
            .map_or_else(|_| file.to_owned(), |f| f.display().to_string())
    };
    let title = match kind {
        ToolKind::Edit | ToolKind::Read => file_of(input).map(in_project),
        _ => ["command", "pattern", "query", "url", "description"]
            .iter()
            .find_map(|key| input.get(key)?.as_str())
            .map(str::to_owned),
    };
    let title = title.unwrap_or_else(|| tool.to_owned());
    let first = title.lines().next().unwrap_or_default();
    let detail = match input.get("command").and_then(Value::as_str) {
        Some(command) => command.to_owned(),
        None => serde_json::to_string_pretty(input).unwrap_or_default(),
    };
    ToolCard {
        tool: visible(tool).into_owned(),
        kind,
        title: visible(head(first, 200).0).into_owned(),
        detail: head(&visible(&detail), SHOWN_DETAIL).0.to_owned(),
    }
}
