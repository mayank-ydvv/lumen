//! Practice for lessons: prepared answers, played as the events of a real session.
//!
//! No agent runs, nothing is sent and no command is run. The only thing that really happens is
//! that an accepted change is written into the lesson's practice folder. What can be written
//! comes from the lesson; a learner's own words get in only as text.

use crate::adapter::{Answer, Change};
use crate::claude::card;
use crate::event::{Ask, AskBody, Choice, Outcome, Question};
use crate::markdown::{self, Streaming};
use crate::review::{Chunk, FileDiff, Review};
use crate::{AgentEvent, BridgeError, Host};
use lumen_diff::hidden::visible;
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};
use std::{fs, io, thread};

/// The most characters of a learner's answer that are used.
const MAX_ANSWER: usize = 60;
/// Said when a message comes that the lesson has no answer for.
const PREPARED: &str = "This is practice, so I only have prepared answers, and none for that. \
                        The top of this panel says what comes next.";

/// One step of a rehearsal: what the agent does, and what the learner should do then.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Part {
    /// What the agent does. Empty if it waits for the learner.
    #[serde(default)]
    pub play: Vec<Beat>,
    /// What the learner should do.
    pub goal: Goal,
    /// What to say when they do something else. The question then comes again.
    #[serde(default)]
    pub otherwise: String,
    /// The agent's words once it is done; may be empty.
    #[serde(default)]
    pub close: String,
}

/// One thing the agent does. Texts may hold `{key}`, the answer to an earlier question.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "lowercase", deny_unknown_fields)]
pub enum Beat {
    /// Writes something, as Markdown.
    Say(String),
    /// Reads a file.
    Look(String),
    /// Asks to create a file or to change it.
    Change {
        /// Its name.
        file: String,
        /// All of its new text.
        text: String,
    },
    /// Asks to run a command, which is never run.
    Run {
        /// The command.
        command: String,
        /// Why, in the agent's words.
        why: String,
        /// What it would print.
        #[serde(default)]
        output: String,
    },
    /// Asks a question.
    Question {
        /// Names the answer.
        key: String,
        /// The question.
        question: String,
        /// One or two words for it.
        header: String,
        /// Ready answers. The first one counts when the lesson goes on after a restart.
        options: Vec<Ready>,
    },
    /// Shows a plan, as Markdown.
    Plan(String),
    /// Works on these things, one after the other, until it is stopped.
    Work(Vec<String>),
}

/// A ready answer.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Ready {
    /// The answer.
    pub label: String,
    /// What it means.
    pub about: String,
}

/// What the learner should do.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Goal {
    /// Write a message; any will do. This is a good one.
    Write(String),
    /// Choose “Plan first”.
    Mode,
    /// Say yes.
    Accept,
    /// Say no.
    Refuse,
    /// Accept a change without the parts that hold this text.
    Without(String),
    /// Answer the question.
    Answer,
    /// Go back to an undo point.
    Undo,
    /// Stop the agent.
    Stop,
}

impl Part {
    /// Whether the agent does something in this part. It then has to follow a message or
    /// another part of this kind.
    #[must_use]
    pub const fn plays(&self) -> bool {
        !self.play.is_empty()
    }

    /// Says what is wrong with a part, if anything is.
    ///
    /// # Errors
    /// If its goal can't be reached, or a file isn't directly in the practice folder.
    pub fn check(&self) -> Result<(), String> {
        let asks = |b: &Beat| !matches!(b, Beat::Say(_) | Beat::Look(_));
        let (last, before) = match self.play.split_last() {
            Some((last, before)) => (Some(last), before),
            None => (None, &[][..]),
        };
        if before.iter().any(asks) {
            return Err("only the last thing the agent does can ask or go on for long".into());
        }
        let fits = match (&self.goal, last) {
            (Goal::Write(_) | Goal::Mode | Goal::Undo, None)
            | (Goal::Answer, Some(Beat::Question { .. }))
            | (Goal::Without(_), Some(Beat::Change { .. }))
            | (
                Goal::Accept | Goal::Refuse,
                Some(Beat::Change { .. } | Beat::Run { .. } | Beat::Plan(_)),
            ) => true,
            (Goal::Stop, Some(Beat::Work(_))) => self.close.is_empty(),
            _ => false,
        };
        if !fits {
            return Err("the goal doesn't fit what the agent does".into());
        }
        let decides = last.is_some() && self.goal != Goal::Stop;
        if decides == self.otherwise.is_empty() {
            return Err("`otherwise` belongs to every question, and only there".into());
        }
        for beat in &self.play {
            match beat {
                Beat::Look(file) | Beat::Change { file, .. } if !is_plain(file) => {
                    return Err(format!("`{file}` isn't a plain file name"));
                }
                Beat::Question { options, .. } if options.is_empty() => {
                    return Err("a question needs answers".into());
                }
                _ => {}
            }
        }
        Ok(())
    }

    /// Every text the learner gets to see.
    #[must_use]
    pub fn texts(&self) -> Vec<&str> {
        let mut all: Vec<&str> = vec![&self.otherwise, &self.close];
        if let Goal::Write(message) = &self.goal {
            all.push(message);
        }
        for beat in &self.play {
            match beat {
                Beat::Say(text) | Beat::Plan(text) => all.push(text),
                Beat::Work(texts) => all.extend(texts.iter().map(String::as_str)),
                Beat::Run { why, .. } => all.push(why),
                Beat::Question {
                    question, options, ..
                } => {
                    all.push(question);
                    all.extend(options.iter().flat_map(|o| [&*o.label, &*o.about]));
                }
                Beat::Look(_) | Beat::Change { .. } => {}
            }
        }
        all
    }
}

/// A name of a file directly in a folder, on every system.
fn is_plain(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('.')
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
}

/// What a rehearsal needs besides showing events. Called on its thread.
pub trait Stage: Host {
    /// The learner did what the part asked for. Gives the next part, if one follows directly.
    fn reached(&self) -> Option<Part>;
    /// They did something else.
    fn missed(&self, why: &str);
}

enum Input {
    Cue(Part),
    Message,
    Answer(Answer),
    Stop,
    PlanFirst,
    Undone,
    Close,
}

/// The question that waits for an answer.
struct Open {
    id: String,
    /// It wants a text, not yes or no.
    wants_text: bool,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A running rehearsal. It ends when the last copy of this is gone.
#[derive(Clone)]
pub struct Rehearsal {
    inputs: Sender<Input>,
    open: Arc<Mutex<Option<Open>>>,
}

impl std::fmt::Debug for Rehearsal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Rehearsal").finish_non_exhaustive()
    }
}

/// How fast the agent writes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pace {
    /// Like a real one, only sooner done.
    Lifelike,
    /// Without any waiting, for tests.
    Instant,
}

impl Rehearsal {
    /// Starts a rehearsal in `folder`. First it makes the files what they are after the parts
    /// in `done`, for a lesson that goes on in the middle.
    ///
    /// # Errors
    /// If a file can't be written.
    pub fn start(
        folder: &Path,
        done: &[Part],
        now: Option<Part>,
        pace: Pace,
        stage: impl Stage,
    ) -> io::Result<Self> {
        let answers = catch_up(folder, done)?;
        let (inputs, received) = channel();
        let open = Arc::new(Mutex::new(None));
        let mut player = Player {
            stage,
            folder: folder.to_owned(),
            inputs: received,
            open: Arc::clone(&open),
            pace,
            part: now,
            due: false,
            working: false,
            early: None,
            texts: 0,
            uses: 0,
            answers,
        };
        thread::Builder::new()
            .name("rehearsal".into())
            .spawn(move || player.run())?;
        Ok(Self { inputs, open })
    }

    fn input(&self, input: Input) -> Result<(), BridgeError> {
        self.inputs.send(input).map_err(|_| BridgeError::Ended)
    }

    /// Goes on with this part.
    ///
    /// # Errors
    /// If it has ended.
    pub fn cue(&self, part: Part) -> Result<(), BridgeError> {
        self.input(Input::Cue(part))
    }

    /// The learner wrote a message. What it says doesn't matter.
    ///
    /// # Errors
    /// If it has ended.
    pub fn send(&self) -> Result<(), BridgeError> {
        self.input(Input::Message)
    }

    /// Answers a question.
    ///
    /// # Errors
    /// If it has ended, or that question isn't open or asks for something else.
    pub fn answer(&self, ask: &str, answer: Answer) -> Result<(), BridgeError> {
        let mut open = lock(&self.open);
        let texts = matches!(answer, Answer::Answers { .. });
        let fits = open.as_ref().is_some_and(|o| {
            o.id == ask && (texts == o.wants_text || matches!(answer, Answer::Deny { .. }))
        });
        if !fits {
            return Err(BridgeError::NoQuestion);
        }
        *open = None;
        self.input(Input::Answer(answer))
    }

    /// Stops the agent.
    ///
    /// # Errors
    /// If it has ended.
    pub fn stop(&self) -> Result<(), BridgeError> {
        self.input(Input::Stop)
    }

    /// The learner chose “Plan first”.
    ///
    /// # Errors
    /// If it has ended.
    pub fn plan_first(&self) -> Result<(), BridgeError> {
        self.input(Input::PlanFirst)
    }

    /// The learner went back to an undo point.
    ///
    /// # Errors
    /// If it has ended.
    pub fn undone(&self) -> Result<(), BridgeError> {
        self.input(Input::Undone)
    }

    /// Ends it.
    pub fn close(&self) {
        let _ = self.input(Input::Close);
    }
}

type Answers = HashMap<String, String>;

/// Why the agent broke off.
enum Cut {
    Stopped,
    Closed,
}

struct Player<S> {
    stage: S,
    folder: PathBuf,
    inputs: Receiver<Input>,
    open: Arc<Mutex<Option<Open>>>,
    pace: Pace,
    part: Option<Part>,
    /// The part's turn to be played has come.
    due: bool,
    /// The learner sees the agent working.
    working: bool,
    /// Done while the agent was still finishing the part before.
    early: Option<Input>,
    texts: u32,
    uses: u32,
    answers: Answers,
}

impl<S: Stage> Player<S> {
    fn run(&mut self) {
        loop {
            let went = match self.part.clone() {
                Some(part) if self.due => self.play(&part),
                _ => self.wait(),
            };
            match went {
                Ok(()) => {}
                Err(Cut::Closed) => return,
                Err(Cut::Stopped) => self.stopped(),
            }
        }
    }

    /// Waits for the learner while the agent does nothing.
    fn wait(&mut self) -> Result<(), Cut> {
        let input = match self.early.take() {
            Some(input) => input,
            None => self.inputs.recv().map_err(|_| Cut::Closed)?,
        };
        let goal = self.part.as_ref().map(|p| &p.goal);
        match input {
            Input::Close => return Err(Cut::Closed),
            Input::Cue(part) => self.part = Some(part),
            Input::Message => {
                self.working = true;
                if matches!(goal, Some(Goal::Write(_))) {
                    return self.reach();
                }
                if self.part.as_ref().is_some_and(Part::plays) {
                    // It was stopped, and now goes on.
                    self.due = true;
                } else {
                    self.think()?;
                    self.say(PREPARED)?;
                    self.rest(Outcome::Done);
                }
            }
            Input::PlanFirst if goal == Some(&Goal::Mode) => return self.reach(),
            Input::Undone if goal == Some(&Goal::Undo) => return self.reach(),
            Input::PlanFirst | Input::Undone | Input::Answer(_) | Input::Stop => {}
        }
        Ok(())
    }

    /// The part's goal is reached: goes on with the next one, or finishes the turn.
    fn reach(&mut self) -> Result<(), Cut> {
        let close = self.part.take().map(|p| p.close).unwrap_or_default();
        let next = self.stage.reached();
        self.due = next.as_ref().is_some_and(Part::plays);
        self.part = next;
        if !close.is_empty() {
            self.say(&close)?;
        }
        let goes_on = self.due || matches!(self.early, Some(Input::Message));
        if self.working && !goes_on {
            self.rest(Outcome::Done);
        }
        Ok(())
    }

    fn stopped(&mut self) {
        *lock(&self.open) = None;
        self.due = false;
        self.rest(Outcome::Stopped);
        if self.part.as_ref().is_some_and(|p| p.goal == Goal::Stop) {
            // Nothing is said after it, so nothing can break off again.
            let _ = self.reach();
        } else if self.part.as_ref().is_some_and(Part::plays) {
            self.stage.event(AgentEvent::Note {
                text: "To go on with the lesson, write any message.".into(),
            });
        }
    }

    fn rest(&mut self, outcome: Outcome) {
        self.working = false;
        self.stage.event(AgentEvent::TurnDone {
            outcome,
            message: None,
            tokens: 0,
            cost: 0.0,
        });
    }

    fn play(&mut self, part: &Part) -> Result<(), Cut> {
        self.due = false;
        self.think()?;
        for beat in &part.play {
            match beat {
                Beat::Say(text) => self.say(text)?,
                Beat::Look(file) => self.look(file)?,
                Beat::Work(things) => self.work(things)?,
                Beat::Question { .. } => self.question(part, beat)?,
                Beat::Change { .. } | Beat::Run { .. } | Beat::Plan(_) => {
                    self.decision(part, beat)?;
                }
            }
        }
        self.reach()
    }

    /// Waits, but reacts to the learner.
    fn pause(&mut self, millis: u64) -> Result<(), Cut> {
        let until = Instant::now()
            + match self.pace {
                Pace::Lifelike => Duration::from_millis(millis),
                Pace::Instant => Duration::ZERO,
            };
        loop {
            let left = until.saturating_duration_since(Instant::now());
            match self.inputs.recv_timeout(left) {
                Err(RecvTimeoutError::Timeout) => return Ok(()),
                Err(RecvTimeoutError::Disconnected) => return Err(Cut::Closed),
                Ok(input) => self.meanwhile(input)?,
            }
        }
    }

    /// Something the learner did while the agent works or waits for an answer.
    fn meanwhile(&mut self, input: Input) -> Result<(), Cut> {
        match input {
            Input::Close => return Err(Cut::Closed),
            Input::Stop => return Err(Cut::Stopped),
            Input::Cue(part) => self.part = Some(part),
            Input::Message | Input::PlanFirst | Input::Undone
                if self.part.as_ref().is_some_and(|p| !p.plays()) =>
            {
                self.early = Some(input);
            }
            Input::Message => self.stage.event(AgentEvent::Note {
                text: "This is practice: I answer when I am done with this.".into(),
            }),
            Input::Answer(_) | Input::PlanFirst | Input::Undone => {}
        }
        Ok(())
    }

    fn think(&mut self) -> Result<(), Cut> {
        self.stage.event(AgentEvent::Thinking);
        self.pause(700)
    }

    /// Writes a text a few words at a time.
    fn say(&mut self, text: &str) -> Result<(), Cut> {
        let text = fill(text, &self.answers, markdown_text);
        self.texts += 1;
        let id = self.texts;
        let mut written = Streaming::default();
        let mut words = text.split_inclusive(' ').peekable();
        while words.peek().is_some() {
            for word in words.by_ref().take(3) {
                written.push(word);
            }
            let (add, tail) = written.take();
            self.stage.event(AgentEvent::Text { id, add, tail });
            self.pause(60)?;
        }
        self.stage.event(AgentEvent::Text {
            id,
            add: written.finish(),
            tail: Vec::new(),
        });
        self.pause(400)
    }

    fn next_use(&mut self) -> String {
        self.uses += 1;
        format!("practice-{}", self.uses)
    }

    fn tool(&self, id: &str, tool: &str, input: &Value, diff: Option<FileDiff>) {
        self.stage.event(AgentEvent::Tool {
            id: id.to_owned(),
            parent: None,
            card: card(&self.folder, tool, input),
            diff,
        });
    }

    fn done(&self, id: &str, ok: bool, output: &str) {
        self.stage.event(AgentEvent::ToolDone {
            id: id.to_owned(),
            ok,
            output: output.to_owned(),
            cut: false,
        });
    }

    fn look(&mut self, file: &str) -> Result<(), Cut> {
        let id = self.next_use();
        self.tool(&id, "Read", &json!({ "file_path": file }), None);
        self.pause(600)?;
        self.done(&id, true, "");
        Ok(())
    }

    fn work(&mut self, things: &[String]) -> Result<(), Cut> {
        for thing in things {
            self.say(thing)?;
            self.pause(1500)?;
        }
        self.stage.event(AgentEvent::Thinking);
        loop {
            let input = self.inputs.recv().map_err(|_| Cut::Closed)?;
            self.meanwhile(input)?;
        }
    }

    /// Shows a question and waits for the answer to it.
    fn ask(&mut self, ask: Ask) -> Result<Answer, Cut> {
        *lock(&self.open) = Some(Open {
            id: ask.id.clone(),
            wants_text: matches!(ask.body, AskBody::Questions { .. }),
        });
        self.stage.event(AgentEvent::Ask { ask });
        loop {
            match self.inputs.recv().map_err(|_| Cut::Closed)? {
                Input::Answer(answer) => return Ok(answer),
                Input::Message => self.stage.event(AgentEvent::Note {
                    text: "This is practice: answer the question first.".into(),
                }),
                input => self.meanwhile(input)?,
            }
        }
    }

    fn question(&mut self, part: &Part, beat: &Beat) -> Result<(), Cut> {
        let Beat::Question {
            key,
            question,
            header,
            options,
        } = beat
        else {
            return Ok(());
        };
        loop {
            let id = self.next_use();
            let input = json!({ "query": question });
            self.tool(&id, "AskUserQuestion", &input, None);
            let shown = Question {
                question: question.clone(),
                header: header.clone(),
                several: false,
                options: options
                    .iter()
                    .map(|o| Choice {
                        label: o.label.clone(),
                        about: o.about.clone(),
                    })
                    .collect(),
            };
            let body = AskBody::Questions {
                questions: vec![shown],
            };
            let ask = self.make_ask(&id, "AskUserQuestion", &input, None, body);
            if let Answer::Answers { answers } = self.ask(ask)?
                && let Some(answer) = answers.first().map(|a| plain(a)).filter(|a| !a.is_empty())
            {
                self.done(&id, true, &answer);
                self.answers.insert(key.clone(), answer);
                return Ok(());
            }
            self.done(&id, false, "You didn’t answer.");
            self.again(part)?;
        }
    }

    /// Says why the lesson doesn't go on; the same question follows.
    fn again(&mut self, part: &Part) -> Result<(), Cut> {
        self.stage.missed(&part.otherwise);
        self.pause(600)
    }

    fn make_ask(
        &self,
        id: &str,
        tool: &str,
        input: &Value,
        why: Option<&String>,
        body: AskBody,
    ) -> Ask {
        Ask {
            id: format!("ask-{id}"),
            tool_use: id.to_owned(),
            card: card(&self.folder, tool, input),
            why: why.cloned(),
            always: Vec::new(),
            careful: false,
            hidden: false,
            body,
        }
    }

    /// Asks for a yes or no. What the lesson doesn't want never happens, and is asked again.
    fn decision(&mut self, part: &Part, beat: &Beat) -> Result<(), Cut> {
        loop {
            let id = self.next_use();
            let mut review = None;
            let (tool, input, why, body) = match beat {
                Beat::Change { file, text } => {
                    let input = write_input(file, text, &self.answers);
                    review = Review::of(&self.folder, "Write", &input);
                    let diff = review.as_ref().map(|r| r.diff.clone()).unwrap_or_default();
                    ("Write", input, None, AskBody::Change { diff })
                }
                Beat::Run { command, why, .. } => {
                    let body = AskBody::Command {
                        command: command.clone(),
                        shown: None,
                    };
                    ("Bash", json!({ "command": command }), Some(why), body)
                }
                Beat::Plan(plan) => {
                    let plan = fill(plan, &self.answers, markdown_text);
                    let body = AskBody::Plan {
                        plan: markdown::parse(&plan),
                    };
                    ("ExitPlanMode", json!({ "plan": plan }), None, body)
                }
                _ => return Ok(()),
            };
            let diff = review.as_ref().map(|r| r.diff.clone());
            self.tool(&id, tool, &input, diff.clone());
            if let Beat::Change { file, .. } = beat {
                // Where the real one makes it, too: before the question.
                self.stage.before(Change {
                    tool_use: id.clone(),
                    file: Some(self.folder.join(file)),
                    title: file.clone(),
                });
            }
            let ask = self.make_ask(&id, tool, &input, why, body);
            let answer = self.ask(ask)?;
            let refused = matches!(answer, Answer::Deny { .. });
            if fits(&part.goal, &answer, diff.as_ref()) {
                let done = if refused {
                    Ok("You said no.".to_owned())
                } else {
                    self.carry_out(beat, &input, review.as_ref(), &answer)
                };
                match done {
                    Ok(output) => {
                        self.done(&id, !refused, &output);
                        return Ok(());
                    }
                    Err(error) => {
                        self.done(&id, false, &error.to_string());
                        self.stage.missed(&format!("That didn’t work: {error}."));
                        self.pause(600)?;
                        continue;
                    }
                }
            }
            let output = if refused {
                "You said no."
            } else {
                "Practice: nothing was done."
            };
            self.done(&id, false, output);
            self.again(part)?;
        }
    }

    /// Does what was accepted, and gives the tool's output.
    fn carry_out(
        &self,
        beat: &Beat,
        input: &Value,
        review: Option<&Review>,
        answer: &Answer,
    ) -> io::Result<String> {
        match beat {
            Beat::Change { file, .. } => {
                let chosen = match (review, answer) {
                    (
                        Some(review),
                        Answer::Allow {
                            parts: Some(parts), ..
                        },
                    ) => review.accept(input, parts).map(|(input, _)| input),
                    _ => None,
                };
                let content = chosen.as_ref().unwrap_or(input)["content"].as_str();
                write(&self.folder, file, content.unwrap_or_default())?;
                Ok(String::new())
            }
            Beat::Run { output, .. } => Ok(format!("(Practice: this was not run.)\n{output}")),
            _ => Ok(String::new()),
        }
    }
}

/// Whether an answer is the one the lesson asks for.
fn fits(goal: &Goal, answer: &Answer, diff: Option<&FileDiff>) -> bool {
    let all = || diff.map(|d| parts(d, |_| true)).unwrap_or_default();
    match (goal, answer) {
        (Goal::Accept, Answer::Allow { parts, .. }) => {
            parts.as_ref().is_none_or(|p| sorted(p) == all())
        }
        (Goal::Refuse, Answer::Deny { .. }) => true,
        (Goal::Without(text), Answer::Allow { parts, .. }) => {
            let chosen = parts.as_ref().map_or_else(all, |p| sorted(p));
            diff.is_some_and(|d| chosen == parts_without(d, text))
        }
        _ => false,
    }
}

fn sorted(parts: &[u32]) -> Vec<u32> {
    let mut parts = parts.to_vec();
    parts.sort_unstable();
    parts.dedup();
    parts
}

/// The numbers of the parts that `keep` wants, given their lines.
fn parts(diff: &FileDiff, keep: impl Fn(&[String]) -> bool) -> Vec<u32> {
    let mut found = Vec::new();
    for chunk in &diff.chunks {
        if let Chunk::Part {
            part,
            removed,
            added,
            ..
        } = chunk
            && (keep(removed) || keep(added))
        {
            found.push(*part);
        }
    }
    found
}

fn parts_without(diff: &FileDiff, text: &str) -> Vec<u32> {
    let unwanted = parts(diff, |lines| lines.iter().any(|l| l.contains(text)));
    let mut all = parts(diff, |_| true);
    all.retain(|p| !unwanted.contains(p));
    all
}

fn write_input(file: &str, text: &str, answers: &Answers) -> Value {
    let is_page = Path::new(file)
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("html"));
    let text = fill(text, answers, if is_page { html } else { str::to_owned });
    json!({ "file_path": file, "content": text })
}

/// Writes a file directly in `folder`, never through a link.
fn write(folder: &Path, file: &str, text: &str) -> io::Result<()> {
    let path = folder.join(file);
    let odd = path.symlink_metadata().is_ok_and(|m| !m.is_file());
    if !is_plain(file) || odd {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("{file} isn’t a normal file"),
        ));
    }
    fs::write(path, text)
}

/// Makes the files what they are once all of `parts` went as the lesson wants, and gives the
/// answers it uses.
fn catch_up(folder: &Path, parts: &[Part]) -> io::Result<Answers> {
    let mut answers = Answers::new();
    let mut before: Option<(&str, Option<String>)> = None;
    for part in parts {
        match (part.play.last(), &part.goal) {
            (Some(Beat::Question { key, options, .. }), _) => {
                if let Some(first) = options.first() {
                    answers.insert(key.clone(), plain(&first.label));
                }
            }
            (Some(Beat::Change { file, text }), Goal::Accept | Goal::Without(_)) => {
                let mut input = write_input(file, text, &answers);
                if let Goal::Without(unwanted) = &part.goal
                    && let Some(review) = Review::of(folder, "Write", &input)
                {
                    let chosen = parts_without(&review.diff, unwanted);
                    if let Some((chosen, _)) = review.accept(&input, &chosen) {
                        input = chosen;
                    }
                }
                before = Some((file, fs::read_to_string(folder.join(file)).ok()));
                write(folder, file, input["content"].as_str().unwrap_or_default())?;
            }
            (None, Goal::Undo) => match before.take() {
                Some((file, Some(text))) => write(folder, file, &text)?,
                Some((file, None)) => fs::remove_file(folder.join(file))?,
                None => {}
            },
            _ => {}
        }
    }
    Ok(answers)
}

/// A learner's answer as one short line in which nothing is hidden.
fn plain(text: &str) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let short: String = line.chars().take(MAX_ANSWER).collect();
    visible(short.trim_end()).into_owned()
}

/// Puts answers in place of `{key}`. O(length).
fn fill(text: &str, answers: &Answers, write: fn(&str) -> String) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find('{') {
        out.push_str(&rest[..start]);
        rest = &rest[start..];
        let answer = rest
            .find('}')
            .and_then(|end| Some((end, answers.get(&rest[1..end])?)));
        if let Some((end, answer)) = answer {
            out.push_str(&write(answer));
            rest = &rest[end + 1..];
        } else {
            out.push('{');
            rest = &rest[1..];
        }
    }
    out.push_str(rest);
    out
}

/// Text for a web page.
fn html(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            c => out.push(c),
        }
    }
    out
}

/// Text for Markdown.
fn markdown_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if c.is_ascii_punctuation() {
            let _ = write!(out, "\\{c}");
        } else {
            out.push(c);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;

    /// Shows events to the test and takes the next part from a list.
    struct Script {
        events: Sender<Seen>,
        parts: Mutex<VecDeque<Part>>,
    }

    #[derive(Debug)]
    #[expect(clippy::large_enum_variant, reason = "only for tests")]
    enum Seen {
        Event(AgentEvent),
        Before(String),
        Reached,
        Missed(String),
    }

    impl Host for Script {
        fn event(&self, event: AgentEvent) {
            let _ = self.events.send(Seen::Event(event));
        }
        fn before(&self, change: Change) {
            let _ = self.events.send(Seen::Before(change.title));
        }
    }

    impl Stage for Script {
        fn reached(&self) -> Option<Part> {
            let _ = self.events.send(Seen::Reached);
            lock(&self.parts).pop_front()
        }
        fn missed(&self, why: &str) {
            let _ = self.events.send(Seen::Missed(why.to_owned()));
        }
    }

    struct Folder(PathBuf);
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn folder(name: &str) -> Folder {
        let path =
            std::env::temp_dir().join(format!("lumen-rehearsal-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir(&path).unwrap();
        Folder(path)
    }

    fn part(value: Value) -> Part {
        let part: Part = serde_json::from_value(value).unwrap();
        part.check().unwrap();
        part
    }

    fn write() -> Part {
        part(json!({ "goal": { "write": "Make a page" } }))
    }

    fn page(goal: &Value, text: &str) -> Part {
        part(json!({
            "play": [{ "change": { "file": "page.html", "text": text } }],
            "goal": goal, "otherwise": "Say yes this time.",
        }))
    }

    struct Test {
        rehearsal: Rehearsal,
        seen: Receiver<Seen>,
    }

    impl Test {
        fn new(folder: &Folder, done: &[Part], parts: Vec<Part>) -> Self {
            let (events, seen) = channel();
            let mut parts: VecDeque<_> = parts.into();
            let first = parts.pop_front();
            let stage = Script {
                events,
                parts: Mutex::new(parts),
            };
            let rehearsal = Rehearsal::start(&folder.0, done, first, Pace::Instant, stage).unwrap();
            Self { rehearsal, seen }
        }

        fn next(&self) -> Seen {
            self.seen.recv_timeout(Duration::from_secs(5)).unwrap()
        }

        fn ask(&self) -> Ask {
            loop {
                if let Seen::Event(AgentEvent::Ask { ask }) = self.next() {
                    return ask;
                }
            }
        }

        fn missed(&self) -> String {
            loop {
                if let Seen::Missed(why) = self.next() {
                    return why;
                }
            }
        }

        fn outcome(&self) -> Outcome {
            loop {
                if let Seen::Event(AgentEvent::TurnDone { outcome, .. }) = self.next() {
                    return outcome;
                }
            }
        }
    }

    fn yes(parts: Option<Vec<u32>>) -> Answer {
        Answer::Allow {
            always: false,
            parts,
        }
    }

    fn no() -> Answer {
        Answer::Deny {
            reason: String::new(),
        }
    }

    #[test]
    fn a_learners_words_become_text_on_the_page() {
        let folder = folder("words");
        let question = part(json!({
            "play": [{ "question": {
                "key": "name", "question": "Which name?", "header": "Name",
                "options": [{ "label": "Bruno", "about": "A dog" }],
            } }],
            "goal": "answer", "otherwise": "Choose one.",
        }));
        let play = Test::new(
            &folder,
            &[],
            vec![
                write(),
                question,
                page(&json!("accept"), "<h1>{name}</h1>\n{other}"),
            ],
        );
        play.rehearsal.send().unwrap();
        let ask = play.ask();
        // A yes is no answer to a question.
        assert!(play.rehearsal.answer(&ask.id, yes(None)).is_err());
        play.rehearsal.answer(&ask.id, no()).unwrap();
        assert_eq!(play.missed(), "Choose one.");
        let answers = vec!["<script>alert('&')</script>\n\u{202e}".to_owned()];
        let ask = play.ask();
        play.rehearsal
            .answer(&ask.id, Answer::Answers { answers })
            .unwrap();
        let ask = play.ask();
        assert!(!folder.0.join("page.html").exists(), "written too early");
        play.rehearsal.answer(&ask.id, yes(None)).unwrap();
        assert_eq!(play.outcome(), Outcome::Done);
        let text = fs::read_to_string(folder.0.join("page.html")).unwrap();
        assert_eq!(
            text,
            "<h1>&lt;script&gt;alert(&#39;&amp;&#39;)&lt;/script&gt; ⟨U+202E⟩</h1>\n{other}"
        );
    }

    #[test]
    fn only_what_the_lesson_wants_is_done() {
        let folder = folder("wants");
        let play = Test::new(
            &folder,
            &[],
            vec![
                write(),
                page(&json!("accept"), "new\n"),
                page(&json!("refuse"), "bad\n"),
            ],
        );
        play.rehearsal.send().unwrap();
        let ask = play.ask();
        play.rehearsal.answer(&ask.id, no()).unwrap();
        assert_eq!(play.missed(), "Say yes this time.");
        assert!(!folder.0.join("page.html").exists());
        // The old question is gone.
        assert!(play.rehearsal.answer(&ask.id, yes(None)).is_err());
        play.rehearsal.answer(&play.ask().id, yes(None)).unwrap();
        play.rehearsal.answer(&play.ask().id, yes(None)).unwrap();
        play.missed();
        play.rehearsal.answer(&play.ask().id, no()).unwrap();
        assert_eq!(play.outcome(), Outcome::Done);
        let text = fs::read_to_string(folder.0.join("page.html")).unwrap();
        assert_eq!(text, "new\n");
    }

    const LONG: &str = "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten\n";

    #[test]
    fn a_part_can_be_left_out_and_a_restart_does_the_same() {
        let folder = folder("parts");
        fs::write(folder.0.join("page.html"), LONG).unwrap();
        let wish = LONG.replace("one", "ONE").replace("ten", "pink");
        let change = page(&json!({ "without": "pink" }), &wish);
        let play = Test::new(&folder, &[], vec![write(), change.clone()]);
        play.rehearsal.send().unwrap();
        for wrong in [yes(None), yes(Some(vec![1])), no()] {
            play.rehearsal.answer(&play.ask().id, wrong).unwrap();
            play.missed();
        }
        play.rehearsal
            .answer(&play.ask().id, yes(Some(vec![0])))
            .unwrap();
        assert_eq!(play.outcome(), Outcome::Done);
        let read = || fs::read_to_string(folder.0.join("page.html")).unwrap();
        let wanted = LONG.replace("one", "ONE");
        assert_eq!(read(), wanted);

        fs::write(folder.0.join("page.html"), LONG).unwrap();
        catch_up(&folder.0, &[write(), change.clone()]).unwrap();
        assert_eq!(read(), wanted);
        fs::write(folder.0.join("page.html"), LONG).unwrap();
        catch_up(&folder.0, &[change, part(json!({ "goal": "undo" }))]).unwrap();
        assert_eq!(read(), LONG);
    }

    #[test]
    fn stopping_and_going_on() {
        let folder = folder("stop");
        let work = part(json!({ "play": [{ "work": ["One.", "Two."] }], "goal": "stop" }));
        let play = Test::new(
            &folder,
            &[],
            vec![write(), page(&json!("accept"), "x"), write(), work],
        );
        play.rehearsal.send().unwrap();
        let ask = play.ask();
        play.rehearsal.stop().unwrap();
        assert_eq!(play.outcome(), Outcome::Stopped);
        assert!(play.rehearsal.answer(&ask.id, yes(None)).is_err());
        // Any message brings the question back.
        play.rehearsal.send().unwrap();
        play.rehearsal.answer(&play.ask().id, yes(None)).unwrap();
        assert_eq!(play.outcome(), Outcome::Done);
        play.rehearsal.send().unwrap();
        while !matches!(play.next(), Seen::Reached) {}
        play.rehearsal.stop().unwrap();
        assert_eq!(play.outcome(), Outcome::Stopped);
        assert!(matches!(play.next(), Seen::Reached));
        // The lesson is over; a message is still answered.
        play.rehearsal.send().unwrap();
        assert_eq!(play.outcome(), Outcome::Done);
        play.rehearsal.close();
        while play.seen.recv_timeout(Duration::from_secs(5)).is_ok() {}
        // Its thread lets go of the messages a moment after its last word.
        let ended = (0..100).any(|_| {
            std::thread::sleep(Duration::from_millis(20));
            play.rehearsal.send().is_err()
        });
        assert!(ended);
    }

    #[test]
    fn makes_an_undo_point_before_it_asks_and_never_writes_through_a_link() {
        let folder = folder("link");
        let play = Test::new(&folder, &[], vec![write(), page(&json!("accept"), "x")]);
        play.rehearsal.send().unwrap();
        let mut before = false;
        let ask = loop {
            match play.next() {
                Seen::Before(title) => before = title == "page.html",
                Seen::Event(AgentEvent::Ask { ask }) => break ask,
                _ => {}
            }
        };
        assert!(before);
        #[cfg(unix)]
        {
            let outside = folder.0.join("outside");
            fs::write(&outside, "mine").unwrap();
            std::os::unix::fs::symlink(&outside, folder.0.join("page.html")).unwrap();
            play.rehearsal.answer(&ask.id, yes(None)).unwrap();
            assert!(play.missed().contains("isn’t a normal file"));
            assert_eq!(fs::read_to_string(outside).unwrap(), "mine");
        }
        #[cfg(not(unix))]
        let _ = ask;
    }

    #[test]
    fn refuses_parts_that_cannot_work() {
        for wrong in [
            json!({ "goal": "accept" }),
            json!({ "goal": "answer", "play": [{ "say": "Hi" }], "otherwise": "o" }),
            json!({ "goal": "accept", "play": [{ "plan": "p" }] }),
            json!({ "goal": "accept", "otherwise": "o",
                "play": [{ "change": { "file": "../x", "text": "" } }] }),
            json!({ "goal": "refuse", "otherwise": "o",
                "play": [{ "plan": "p" }, { "plan": "p" }] }),
        ] {
            let part: Part = serde_json::from_value(wrong.clone()).unwrap();
            assert!(part.check().is_err(), "{wrong}");
        }
    }
}
