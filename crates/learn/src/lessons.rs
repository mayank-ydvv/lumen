//! Lessons: short courses in a practice folder, checked by what a command did rather than how
//! it was written, so any correct command counts. The lessons are built into the app.

use crate::practice::inside;
use lumen_claude_bridge::Part;
use lumen_claude_bridge::rehearsal::{Beat, Goal};
use regex::Regex;
use serde::Deserialize;
use std::fs;
use std::io::Read;
use std::path::Path;
use std::sync::LazyLock;
use std::time::Duration;

/// Most of a file that is read for a check.
const MAX_READ: u64 = 64 * 1024;

/// A kind of shell a lesson works in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Shell {
    /// bash or zsh.
    Posix,
    /// fish.
    Fish,
    /// `PowerShell`.
    Powershell,
}

/// A course.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Lesson {
    /// Lowercase letters and dashes; names its practice folders and its progress.
    pub id: String,
    /// Shown in lists.
    pub title: String,
    /// One line on what it teaches.
    pub about: String,
    /// About how long it takes.
    pub minutes: u32,
    /// The course it belongs to, if it isn't one of the terminal lessons.
    #[serde(default)]
    pub course: Option<String>,
    /// The shells its commands work in. Empty if it has none.
    #[serde(default)]
    pub shells: Vec<Shell>,
    /// It works on Windows, given one of its shells.
    #[serde(default = "yes")]
    pub windows: bool,
    /// What is in the practice folder at the start.
    #[serde(default)]
    pub(crate) setup: Vec<Item>,
    /// In order.
    pub steps: Vec<Step>,
}

fn yes() -> bool {
    true
}

/// A folder, or a file with its text.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Item {
    pub folder: Option<String>,
    pub file: Option<String>,
    #[serde(default)]
    pub text: String,
}

/// One step. The texts may hold `code` in backticks.
#[derive(Debug, Clone, Deserialize)]
#[serde(try_from = "StepFile")]
pub struct Step {
    /// A few words.
    pub title: String,
    /// What there is to learn.
    pub text: String,
    /// The name of a drawing to show with it.
    pub picture: Option<String>,
    /// The words of the word list that this step explains.
    pub words: Vec<String>,
    /// A page to read more.
    pub link: Option<Link>,
    /// In a lesson with a terminal: this step is about the real Agent panel.
    pub panel: bool,
    /// What to do to get on.
    pub todo: Todo,
    /// Shown once it is done; may be empty.
    pub after: String,
}

/// A page on the internet.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Link {
    /// What to click.
    pub label: String,
    /// Its address.
    pub url: String,
}

/// What a step asks for.
#[derive(Debug, Clone)]
pub enum Todo {
    /// Only reading.
    Read,
    /// Answering a question. One of the answers is right.
    Choose {
        /// The question.
        ask: String,
        /// The answers, in order.
        options: Vec<Reply>,
    },
    /// Running a command.
    Command(Box<Exercise>),
    /// Doing something in the Agent panel, which has prepared answers.
    Panel {
        /// What to do.
        task: String,
        /// Shown when asked for; may be empty.
        hint: String,
        /// What the agent does, and what counts as done.
        part: Box<Part>,
    },
    /// Opening a page in the browser.
    Open {
        /// What to look at.
        task: String,
        /// The page's file in the practice folder, or [`NEWEST_PAGE`].
        file: String,
    },
    /// Something for real, outside the practice folder. Lumen looks whether it is so, and goes
    /// on by itself if it already is.
    Look(Box<Look>),
}

/// In place of a file's name: the newest page in the folder the pane is in.
pub const NEWEST_PAGE: &str = "*.html";

/// Something that has to be so on this computer.
#[derive(Debug, Clone)]
pub struct Look {
    /// What to do.
    pub task: String,
    /// Shown when asked for.
    pub hint: String,
    /// The command that does it, if one does.
    pub line: Option<Line>,
    /// A good message, if one is to be written.
    pub write: Option<String>,
    /// What to look for.
    pub sight: Sight,
    /// What to say while it isn't so.
    pub otherwise: String,
}

/// What Lumen looks for.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Sight {
    /// Claude Code is on this computer.
    Installed,
    /// The pane's shell finds it.
    Reachable,
    /// Someone is signed in to it.
    SignedIn,
    /// This folder is in the home folder.
    Made(String),
    /// The pane is in this folder of the home folder.
    Inside(String),
    /// Lumen's switch for AI is on.
    Ai,
    /// A real session runs in the pane's folder.
    Session,
    /// A message was sent there.
    Asked,
    /// A page was written into the pane's folder since the lesson began.
    Page,
}

impl Sight {
    /// It stays so when the lesson is left and gone on with in another pane.
    #[must_use]
    pub fn lasts(&self) -> bool {
        !matches!(
            self,
            Self::Inside(_) | Self::Session | Self::Asked | Self::Page
        )
    }

    /// It is done in the Agent panel.
    #[must_use]
    pub fn in_panel(&self) -> bool {
        matches!(self, Self::Ai | Self::Session | Self::Asked | Self::Page)
    }
}

/// A command as each kind of shell needs it.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Line {
    posix: String,
    fish: String,
    powershell: String,
}

impl Line {
    /// The command for `shell`, whose settings are in the file `profile` in the home folder.
    #[must_use]
    pub fn fill(&self, shell: Shell, profile: &str) -> String {
        match shell {
            Shell::Posix => self.posix.replace("{profile}", profile),
            Shell::Fish => self.fish.clone(),
            Shell::Powershell => self.powershell.clone(),
        }
    }
}

/// An answer to choose.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reply {
    /// The answer.
    pub label: String,
    /// What to say when it is chosen: why it is right, or what is wrong with it.
    pub say: String,
    /// Whether it is the right one.
    #[serde(default)]
    pub right: bool,
}

/// A command to run.
#[derive(Debug, Clone)]
pub struct Exercise {
    /// What to do.
    pub task: String,
    /// Shown when asked for.
    pub hint: String,
    /// A command that does it.
    pub solution: String,
    /// When it is done.
    pub check: Check,
}

/// A step as it is written in a file.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StepFile {
    title: String,
    text: String,
    picture: Option<String>,
    #[serde(default)]
    words: Vec<String>,
    link: Option<Link>,
    ask: Option<String>,
    options: Option<Vec<Reply>>,
    task: Option<String>,
    hint: Option<String>,
    solution: Option<String>,
    check: Option<Check>,
    goal: Option<Goal>,
    #[serde(default)]
    play: Vec<Beat>,
    #[serde(default)]
    otherwise: String,
    #[serde(default)]
    close: String,
    open: Option<String>,
    look: Option<Sight>,
    line: Option<Line>,
    write: Option<String>,
    #[serde(default)]
    panel: bool,
    #[serde(default)]
    after: String,
}

impl StepFile {
    /// Takes out a step for which Lumen looks at the computer.
    fn look(&mut self) -> Result<Option<Todo>, String> {
        let (line, write) = (self.line.take(), self.write.take());
        let Some(sight) = self.look.take() else {
            return if line.is_some() || write.is_some() {
                Err(format!("“{}” needs a `look`.", self.title))
            } else {
                Ok(None)
            };
        };
        if self.panel != sight.in_panel() || (self.panel && line.is_some()) {
            return Err(format!("“{}” is in the wrong place.", self.title));
        }
        let otherwise = std::mem::take(&mut self.otherwise);
        let (Some(task), Some(hint), false) =
            (self.task.take(), self.hint.take(), otherwise.is_empty())
        else {
            return Err(format!(
                "“{}” needs `task`, `hint` and `otherwise`.",
                self.title
            ));
        };
        Ok(Some(Todo::Look(Box::new(Look {
            task,
            hint,
            line,
            write,
            sight,
            otherwise,
        }))))
    }

    /// Takes out a step for the Agent panel, or one that opens a page.
    fn practice(&mut self) -> Result<Option<Todo>, String> {
        let leftover =
            !(self.play.is_empty() && self.otherwise.is_empty() && self.close.is_empty());
        let play = std::mem::take(&mut self.play);
        let part = |goal| Part {
            play,
            goal,
            otherwise: std::mem::take(&mut self.otherwise),
            close: std::mem::take(&mut self.close),
        };
        match (self.goal.take().map(part), self.open.take()) {
            (Some(part), None) => {
                part.check()
                    .map_err(|e| format!("“{}”: {e}.", self.title))?;
                Ok(Some(Todo::Panel {
                    task: self.task.take().ok_or("a goal needs a `task`")?,
                    hint: self.hint.take().unwrap_or_default(),
                    part: Box::new(part),
                }))
            }
            (None, Some(file)) if inside(Path::new("/"), &file).is_some() => Ok(Some(Todo::Open {
                task: self.task.take().ok_or("`open` needs a `task`")?,
                file,
            })),
            (None, None) if leftover => Err(format!("“{}” needs a `goal`.", self.title)),
            (None, None) => Ok(None),
            _ => Err(format!("“{}” mixes two kinds of steps.", self.title)),
        }
    }
}

impl Step {
    /// What the agent does in it, if it takes place in the Agent panel.
    #[must_use]
    pub fn part(&self) -> Option<&Part> {
        match &self.todo {
            Todo::Panel { part, .. } => Some(part),
            _ => None,
        }
    }

    /// Every text the learner gets to see.
    #[must_use]
    pub fn texts(&self) -> Vec<&str> {
        let mut all: Vec<&str> = vec![&self.title, &self.text, &self.after];
        match &self.todo {
            Todo::Read => {}
            Todo::Choose { ask, options } => {
                all.push(ask);
                all.extend(options.iter().flat_map(|o| [&*o.label, &*o.say]));
            }
            Todo::Command(e) => all.extend([&*e.task, &*e.hint, &*e.solution]),
            Todo::Panel { task, hint, part } => {
                all.extend([&**task, &**hint]);
                all.extend(part.texts());
            }
            Todo::Open { task, .. } => all.push(task),
            Todo::Look(look) => {
                all.extend([&*look.task, &*look.hint, &*look.otherwise]);
                all.extend(look.write.as_deref());
            }
        }
        all.extend(self.link.iter().map(|l| &*l.label));
        all
    }
}

impl TryFrom<StepFile> for Step {
    type Error = String;

    fn try_from(mut file: StepFile) -> Result<Self, String> {
        let look = file.look()?;
        let practice = file.practice()?;
        if look.is_some() && practice.is_some() {
            return Err(format!("“{}” mixes two kinds of steps.", file.title));
        }
        let practice = practice.or(look);
        let mut after = file.after;
        let command = (file.task, file.hint, file.solution, file.check);
        let todo = match (file.ask, file.options, command) {
            (None, None, (None, None, None, None)) => practice.unwrap_or(Todo::Read),
            _ if practice.is_some() => {
                return Err(format!("“{}” mixes two kinds of steps.", file.title));
            }
            (None, None, (Some(task), Some(hint), Some(solution), Some(check))) => {
                Todo::Command(Box::new(Exercise {
                    task,
                    hint,
                    solution,
                    check,
                }))
            }
            (Some(ask), Some(options), (None, None, None, None)) => {
                let mut right = options.iter().filter(|o| o.right);
                let (Some(answer), None, true) = (right.next(), right.next(), after.is_empty())
                else {
                    return Err(format!(
                        "“{}” needs one right answer, whose `say` is shown instead of `after`.",
                        file.title
                    ));
                };
                after.clone_from(&answer.say);
                Todo::Choose { ask, options }
            }
            _ => {
                return Err(format!(
                    "“{}” needs `task`, `hint`, `solution` and `check`, or `ask` and `options`, \
                     or none of them.",
                    file.title
                ));
            }
        };
        Ok(Self {
            title: file.title,
            text: file.text,
            picture: file.picture,
            words: file.words,
            link: file.link,
            panel: file.panel,
            todo,
            after,
        })
    }
}

/// What must be true after a command. Everything that is set must hold.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Check {
    /// The command must fail. Otherwise it must succeed.
    fails: bool,
    /// Patterns its output must hold.
    output: Vec<Pattern>,
    /// What was typed. Only for what lasts in the shell and shows nowhere else.
    typed: Option<Pattern>,
    /// Patterns its output must not hold.
    without: Vec<Pattern>,
    /// The shell is in this folder now.
    folder: Option<String>,
    files: Vec<String>,
    folders: Vec<String>,
    /// Links, wherever they point.
    links: Vec<String>,
    missing: Vec<String>,
    text: Option<TextCheck>,
    mode: Option<ModeCheck>,
    /// A program in the background does it, so it may take a moment.
    soon: bool,
}

/// How often and how far apart a check with `soon` looks: half a second at most.
const LOOKS: u32 = 10;
const BETWEEN: Duration = Duration::from_millis(50);

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct TextCheck {
    file: String,
    has: Pattern,
}

/// Permission bits in octal that must all be set, and that must all be off.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct ModeCheck {
    file: String,
    #[serde(default)]
    all: Bits,
    #[serde(default)]
    none: Bits,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(try_from = "String")]
struct Pattern(Regex);

impl TryFrom<String> for Pattern {
    type Error = regex::Error;
    fn try_from(text: String) -> Result<Self, regex::Error> {
        Regex::new(&text).map(Self)
    }
}

#[derive(Debug, Clone, Copy, Default, Deserialize)]
#[serde(try_from = "String")]
struct Bits(u32);

impl TryFrom<String> for Bits {
    type Error = std::num::ParseIntError;
    fn try_from(text: String) -> Result<Self, std::num::ParseIntError> {
        u32::from_str_radix(&text, 8).map(Self)
    }
}

/// A command that just ended.
#[derive(Debug, Clone, Copy)]
pub struct Outcome<'a> {
    /// The command line.
    pub command: &'a str,
    /// Its exit code.
    pub exit: Option<i32>,
    /// What it printed, as plain text.
    pub output: &'a str,
    /// The folder the shell is in now.
    pub cwd: Option<&'a Path>,
}

/// Why a step isn't done yet, in the order they are looked at.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Miss {
    /// The command failed.
    Failed,
    /// The command should have failed.
    Succeeded,
    /// It was another command.
    Other,
    /// It printed something else.
    Output,
    /// This file or folder isn't there.
    NotThere(String),
    /// This file or folder is still there.
    StillThere(String),
    /// This file holds something else.
    Text(String),
    /// This file has other permissions.
    Mode(String),
    /// The shell isn't in this folder.
    Folder(String),
}

impl Miss {
    /// One sentence for the learner; names are in backticks.
    #[must_use]
    pub fn describe(&self) -> String {
        match self {
            Self::Failed => {
                "That command reported an error. Read its message, then try again.".into()
            }
            Self::Succeeded => "That worked, but this step is about a command that fails.".into(),
            Self::Other => "That was another command than this step is about.".into(),
            Self::Output => "That printed something else than this step is looking for.".into(),
            Self::NotThere(name) => format!("There is no `{name}` yet."),
            Self::StillThere(name) => format!("`{name}` is still there."),
            Self::Text(name) => format!("`{name}` doesn't hold the right text yet."),
            Self::Mode(name) => format!("The permissions of `{name}` aren't right yet."),
            Self::Folder(name) => format!("You are not in the `{name}` folder yet."),
        }
    }
}

impl Check {
    /// Whether a step is done, now or for one with `soon` within half a second.
    ///
    /// # Errors
    /// The first thing that isn't right.
    pub fn test(&self, practice: &Path, outcome: &Outcome<'_>) -> Result<(), Miss> {
        let mut found = self.look(practice, outcome);
        for _ in 1..LOOKS {
            if !self.soon || found.is_ok() {
                break;
            }
            std::thread::sleep(BETWEEN);
            found = self.look(practice, outcome);
        }
        found
    }

    /// Looks once. Looks only inside `practice` and never follows links out of
    /// it. O(output + size of the checked file, at most 64 KB).
    fn look(&self, practice: &Path, outcome: &Outcome<'_>) -> Result<(), Miss> {
        match (self.fails, outcome.exit) {
            (false, Some(0)) => {}
            (false, _) => return Err(Miss::Failed),
            (true, Some(0) | None) => return Err(Miss::Succeeded),
            (true, Some(_)) => {}
        }
        if self
            .typed
            .as_ref()
            .is_some_and(|p| !p.0.is_match(outcome.command))
        {
            return Err(Miss::Other);
        }
        if self.output.iter().any(|p| !p.0.is_match(outcome.output))
            || self.without.iter().any(|p| p.0.is_match(outcome.output))
        {
            return Err(Miss::Output);
        }
        let there = |name: &str| inside(practice, name).and_then(|p| fs::symlink_metadata(p).ok());
        for name in &self.files {
            if !there(name).is_some_and(|m| m.is_file()) {
                return Err(Miss::NotThere(name.clone()));
            }
        }
        for name in &self.folders {
            if !there(name).is_some_and(|m| m.is_dir()) {
                return Err(Miss::NotThere(name.clone()));
            }
        }
        for name in &self.links {
            if !there(name).is_some_and(|m| m.is_symlink()) {
                return Err(Miss::NotThere(name.clone()));
            }
        }
        if let Some(name) = self.missing.iter().find(|n| there(n).is_some()) {
            return Err(Miss::StillThere(name.clone()));
        }
        if let Some(TextCheck { file, has }) = &self.text
            && !read(practice, file).is_some_and(|text| has.0.is_match(&text))
        {
            return Err(Miss::Text(file.clone()));
        }
        if let Some(ModeCheck { file, all, none }) = &self.mode {
            let mode = there(file).and_then(|m| permissions(&m));
            if !mode.is_some_and(|m| m & all.0 == all.0 && m & none.0 == 0) {
                return Err(Miss::Mode(file.clone()));
            }
        }
        if let Some(name) = &self.folder {
            let want = inside(practice, name).and_then(|p| p.canonicalize().ok());
            let now = outcome.cwd.and_then(|p| p.canonicalize().ok());
            if want.is_none() || want != now {
                return Err(Miss::Folder(name.clone()));
            }
        }
        Ok(())
    }
}

/// The start of a regular file in the practice folder. A pipe or device is never opened: it
/// could block.
fn read(practice: &Path, name: &str) -> Option<String> {
    let path = inside(practice, name)?;
    if !fs::symlink_metadata(&path).ok()?.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .ok()?
        .take(MAX_READ)
        .read_to_end(&mut bytes)
        .ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg(unix)]
#[allow(clippy::unnecessary_wraps)] // `None` elsewhere
fn permissions(meta: &fs::Metadata) -> Option<u32> {
    use std::os::unix::fs::PermissionsExt;
    Some(meta.permissions().mode())
}

#[cfg(not(unix))]
fn permissions(_: &fs::Metadata) -> Option<u32> {
    None
}

const SOURCES: [&str; 37] = [
    include_str!("../../../lessons/computer.yaml"),
    include_str!("../../../lessons/terminal.yaml"),
    include_str!("../../../lessons/claude.yaml"),
    include_str!("../../../lessons/page.yaml"),
    include_str!("../../../lessons/change.yaml"),
    include_str!("../../../lessons/trouble.yaml"),
    include_str!("../../../lessons/charge.yaml"),
    include_str!("../../../lessons/real.yaml"),
    include_str!("../../../lessons/inside.yaml"),
    include_str!("../../../lessons/system.yaml"),
    include_str!("../../../lessons/start.yaml"),
    include_str!("../../../lessons/processes.yaml"),
    include_str!("../../../lessons/many.yaml"),
    include_str!("../../../lessons/memory.yaml"),
    include_str!("../../../lessons/space.yaml"),
    include_str!("../../../lessons/kinds.yaml"),
    include_str!("../../../lessons/users.yaml"),
    include_str!("../../../lessons/hangs.yaml"),
    include_str!("../../../lessons/network.yaml"),
    include_str!("../../../lessons/safe.yaml"),
    include_str!("../../../lessons/navigation.yaml"),
    include_str!("../../../lessons/files.yaml"),
    include_str!("../../../lessons/shortcuts.yaml"),
    include_str!("../../../lessons/help.yaml"),
    include_str!("../../../lessons/pipes.yaml"),
    include_str!("../../../lessons/find.yaml"),
    include_str!("../../../lessons/text.yaml"),
    include_str!("../../../lessons/permissions.yaml"),
    include_str!("../../../lessons/variables.yaml"),
    include_str!("../../../lessons/packing.yaml"),
    include_str!("../../../lessons/script.yaml"),
    include_str!("../../../lessons/logic.yaml"),
    include_str!("../../../lessons/install.yaml"),
    include_str!("../../../lessons/ssh.yaml"),
    include_str!("../../../lessons/git.yaml"),
    include_str!("../../../lessons/together.yaml"),
    include_str!("../../../lessons/stuck.yaml"),
];

/// A broken lesson is left out here, and fails the tests.
static LESSONS: LazyLock<Vec<Lesson>> = LazyLock::new(|| {
    let read = |source: &&str| serde_saphyr::from_str(source).ok();
    SOURCES.iter().filter_map(read).collect()
});

/// Every lesson, in the order to take them.
#[must_use]
pub fn lessons() -> &'static [Lesson] {
    &LESSONS
}

impl Lesson {
    /// Whether it has commands to run, so it needs a terminal.
    #[must_use]
    pub fn uses_terminal(&self) -> bool {
        self.starts_over() || self.is_real()
    }

    /// Whether it begins at its first step each time, because the practice folder that the
    /// earlier commands changed is gone.
    #[must_use]
    pub fn starts_over(&self) -> bool {
        let command = |s: &Step| matches!(s.todo, Todo::Command(_));
        self.steps.iter().any(command)
    }

    /// Whether it changes things outside the practice folder, which Lumen looks for.
    #[must_use]
    pub fn is_real(&self) -> bool {
        self.steps.iter().any(|s| matches!(s.todo, Todo::Look(_)))
    }

    /// Whether it takes place in the Agent panel.
    #[must_use]
    pub fn uses_panel(&self) -> bool {
        self.steps.iter().any(|s| s.part().is_some())
    }

    /// The step to go on with after `done` steps, in a new session. That is where the agent's
    /// turn began, because it can't begin in the middle of one; and before a change that is
    /// undone later, because the new session has no undo points yet. A real lesson goes back to
    /// the first thing that a new pane doesn't have. O(steps²), a handful.
    #[must_use]
    pub fn resume_at(&self, done: usize) -> usize {
        let plays = |i: &usize| self.steps[*i].part().is_some_and(Part::plays);
        let mut at = done.min(self.steps.len());
        let passing = |s: &Step| matches!(&s.todo, Todo::Look(l) if !l.sight.lasts());
        if let Some(first) = self.steps.iter().position(passing) {
            return at.min(first);
        }
        for (later, step) in self.steps.iter().enumerate().skip(at) {
            if step.part().is_some_and(|p| p.goal == Goal::Undo) {
                at = at.min((0..later).rev().find(plays).unwrap_or(at));
            }
        }
        while at > 0 && at < self.steps.len() && plays(&at) {
            at -= 1;
        }
        at
    }

    /// Reads a lesson that didn't come with Lumen. Its practice files can't be hidden ones or
    /// make a Git project: a `.git/config` can name programs that Git then runs by itself, also
    /// from a shell's prompt.
    ///
    /// # Errors
    /// Says what is wrong with it.
    pub fn parse(text: &str) -> Result<Self, String> {
        let lesson: Self = serde_saphyr::from_str(text).map_err(|e| e.to_string())?;
        // The id becomes part of a folder's name.
        let plain = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-';
        if lesson.id.is_empty() || lesson.id.len() > 40 || !lesson.id.bytes().all(plain) {
            return Err("`id` must be small letters, digits and hyphens, at most 40.".to_owned());
        }
        if lesson.steps.is_empty() || lesson.shells.is_empty() {
            return Err("A lesson needs `steps` and `shells`.".to_owned());
        }
        if lesson.course.is_some() || lesson.steps.iter().any(|s| s.link.is_some()) {
            return Err("Only Lumen's own lessons can have `course` and `link`.".to_owned());
        }
        if let Some(step) = (lesson.steps.iter()).find(|s| !matches!(s.todo, Todo::Command(_))) {
            return Err(format!(
                "“{}” needs `task`, `hint`, `solution` and `check`.",
                step.title
            ));
        }
        let harmless = |part: &str| {
            !part.is_empty()
                && !part.starts_with(['.', '-', ' '])
                && !part.eq_ignore_ascii_case("HEAD") // with it, a folder can be a bare project
                && part.chars().all(|c| c.is_alphanumeric() || " .-_".contains(c))
        };
        let names = lesson
            .setup
            .iter()
            .flat_map(|i| [&i.file, &i.folder])
            .flatten();
        for name in names {
            if !name.split('/').all(harmless) {
                return Err(format!(
                    "`{name}`: practice files need plain names that don't start with a dot."
                ));
            }
        }
        Ok(lesson)
    }
}

/// The lesson called `id`.
#[must_use]
pub fn lesson(id: &str) -> Option<&'static Lesson> {
    LESSONS.iter().find(|l| l.id == id)
}
