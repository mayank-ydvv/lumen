//! Learn mode: explains commands and warns about dangerous ones. Nothing leaves this
//! computer.

use super::IpcError;
use super::complete::SpecState;
use lumen_learn::{Kind, Pages, Rule, Severity};
use lumen_pty::{PaneId, PtyManager};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::sync::{Arc, OnceLock};
use tauri::State;

/// What commands do, opened at the first use.
#[derive(Debug, Clone, Default)]
pub struct PageState(Arc<OnceLock<Option<Pages>>>);

impl PageState {
    /// The data; `None` if it is damaged. Slow the first time.
    #[must_use]
    pub fn get(&self) -> Option<&Pages> {
        self.0
            .get_or_init(|| {
                Pages::open()
                    .inspect_err(|err| eprintln!("lumen: no explanations: {err}"))
                    .ok()
            })
            .as_ref()
    }
}

/// What a part of a command is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum PartKind {
    /// The program that runs.
    Program,
    /// A subcommand, such as `commit`.
    Subcommand,
    /// One or more flags.
    Flag,
    /// The value of a flag.
    Value,
    /// Something the command works on.
    Argument,
    /// A sign, variable, keyword or note of the shell itself.
    Shell,
}

/// One explained part of a command.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct ExplainedPart {
    /// Where it starts, in UTF-16 units. Parts can lie inside each other.
    pub start: u32,
    /// Where it ends.
    pub end: u32,
    /// What it is.
    pub kind: PartKind,
    /// What it is called, such as `-m, --message`.
    pub title: String,
    /// What it does. May hold `code` in backticks and line breaks.
    pub about: String,
    /// `false` when Lumen has no data on it; `about` says so.
    pub known: bool,
}

/// A common use of a command, from the tldr pages.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct CommandExample {
    /// What it does.
    pub about: String,
    /// The command, with `{{…}}` around the parts to fill in.
    pub command: String,
}

/// An explained command line.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct CommandExplanation {
    /// Its parts, in order.
    pub parts: Vec<ExplainedPart>,
    /// The command the examples are for.
    pub page: Option<String>,
    /// Common uses of it.
    pub examples: Vec<CommandExample>,
}

/// Whether a pane's commands are for `PowerShell`; `None` without Lumen's hooks. A practice
/// session of the Agent panel stands for a pane too: its lessons use Unix commands.
fn is_powershell(manager: &PtyManager, pane: PaneId) -> Option<bool> {
    if super::practice::is_practice(pane) {
        return Some(false);
    }
    manager.environment(pane).map(|env| env.powershell)
}

/// Explains every part of a command, or `null` for panes without Lumen's hooks (SSH panes
/// too).
///
/// # Errors
/// Fails if the background job could not run.
#[tauri::command]
pub async fn command_explain(
    manager: State<'_, PtyManager>,
    pages: State<'_, PageState>,
    specs: State<'_, SpecState>,
    pane: PaneId,
    command: String,
) -> Result<Option<CommandExplanation>, IpcError> {
    let Some(powershell) = is_powershell(&manager, pane) else {
        return Ok(None);
    };
    let (pages, specs) = (pages.inner().clone(), specs.inner().clone());
    blocking(move || {
        let found = lumen_learn::explain(&command, powershell, pages.get()?, specs.get()?);
        let at = |offset: usize| u32::try_from(offset).unwrap_or(u32::MAX);
        Some(CommandExplanation {
            parts: found
                .segments
                .into_iter()
                .map(|s| ExplainedPart {
                    start: at(s.range.start),
                    end: at(s.range.end),
                    kind: part_kind(s.kind),
                    title: s.title,
                    about: s.about,
                    known: s.known,
                })
                .collect(),
            page: found.page,
            examples: found
                .examples
                .into_iter()
                .map(|e| CommandExample {
                    about: e.about,
                    command: e.command,
                })
                .collect(),
        })
    })
    .await
}

/// Something to type into the command builder: a flag's value or an argument.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct BuilderField {
    /// It can't be left out.
    pub required: bool,
    /// It can be a file.
    pub files: bool,
    /// It can be a folder.
    pub folders: bool,
    /// The values it can have, where they are known.
    pub choices: Vec<String>,
}

/// A flag or subcommand in the command builder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct BuilderChoice {
    /// Its spellings; the first one is used in the command.
    pub names: Vec<String>,
    /// What it does; may be empty.
    pub about: String,
    /// The value it takes.
    pub value: Option<BuilderField>,
}

/// A flag chosen in the command builder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct BuilderChosen {
    /// The first of its names.
    pub name: String,
    /// Its value; may be empty.
    pub value: String,
}

/// The form of the command builder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct BuilderForm {
    /// What stands before the program and stays there, such as `sudo `.
    pub prefix: String,
    /// Everything typed so far is in the form.
    pub whole: bool,
    /// The program and its subcommands so far.
    pub words: Vec<String>,
    /// What can follow them.
    pub subcommands: Vec<BuilderChoice>,
    /// The flags.
    pub flags: Vec<BuilderChoice>,
    /// Its arguments, if it takes any.
    pub argument: Option<BuilderField>,
    /// Flags that the command already has.
    pub chosen: Vec<BuilderChosen>,
    /// Arguments that it already has.
    pub arguments: Vec<String>,
}

/// The form for the program in `command`; `null` when Lumen has no data on it, and in panes
/// without Lumen's hooks (SSH panes too).
///
/// # Errors
/// Fails if the background job could not run.
#[tauri::command]
pub async fn builder_form(
    manager: State<'_, PtyManager>,
    specs: State<'_, SpecState>,
    pane: PaneId,
    command: String,
) -> Result<Option<BuilderForm>, IpcError> {
    let Some(env) = manager.environment(pane) else {
        return Ok(None);
    };
    let specs = specs.inner().clone();
    blocking(move || {
        let form = lumen_learn::form(&command, env.powershell, specs.get()?)?;
        let field = |f: lumen_learn::Field| BuilderField {
            required: f.required,
            files: f.files,
            folders: f.folders,
            choices: f.choices,
        };
        let choices = |list: Vec<lumen_learn::Choice>| {
            list.into_iter()
                .map(|c| BuilderChoice {
                    names: c.names,
                    about: c.about,
                    value: c.value.map(field),
                })
                .collect()
        };
        Some(BuilderForm {
            prefix: form.prefix,
            whole: form.whole,
            words: form.words,
            subcommands: choices(form.subcommands),
            flags: choices(form.flags),
            argument: form.argument.map(field),
            chosen: form
                .chosen
                .into_iter()
                .map(|c| BuilderChosen {
                    name: c.name,
                    value: c.value,
                })
                .collect(),
            arguments: form.arguments,
        })
    })
    .await
}

/// The command line for a filled-in form, every value quoted; `null` when a value can't be
/// written safely. Nothing is run or typed.
///
/// # Errors
/// Fails if the background job could not run.
#[tauri::command]
pub async fn builder_line(
    manager: State<'_, PtyManager>,
    specs: State<'_, SpecState>,
    pane: PaneId,
    words: Vec<String>,
    chosen: Vec<BuilderChosen>,
    arguments: Vec<String>,
) -> Result<Option<String>, IpcError> {
    let Some(env) = manager.environment(pane) else {
        return Ok(None);
    };
    let specs = specs.inner().clone();
    blocking(move || {
        let chosen: Vec<_> = chosen
            .into_iter()
            .map(|c| lumen_learn::Chosen {
                name: c.name,
                value: c.value,
            })
            .collect();
        lumen_learn::build(&words, &chosen, &arguments, env.powershell, specs.get()?)
    })
    .await
}

fn part_kind(kind: Kind) -> PartKind {
    match kind {
        Kind::Program => PartKind::Program,
        Kind::Subcommand => PartKind::Subcommand,
        Kind::Flag => PartKind::Flag,
        Kind::Value => PartKind::Value,
        Kind::Argument => PartKind::Argument,
        Kind::Pipe
        | Kind::Redirect
        | Kind::Operator
        | Kind::Group
        | Kind::Variable
        | Kind::Substitution
        | Kind::Keyword
        | Kind::Setting
        | Kind::Comment => PartKind::Shell,
    }
}

/// A dangerous kind of command. Texts may hold `code` in backticks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct DangerRule {
    /// Stable name, kept in the settings when the rule is switched off.
    pub id: String,
    /// It can destroy a system or everything someone owns; otherwise it is hard to undo.
    pub severe: bool,
    /// What happens.
    pub title: String,
    /// What that means.
    pub why: String,
    /// Something safer.
    pub instead: String,
    /// It is about `PowerShell` commands.
    pub powershell: bool,
}

impl From<&Rule> for DangerRule {
    fn from(rule: &Rule) -> Self {
        Self {
            id: rule.id.clone(),
            severe: rule.severity == Severity::Danger,
            title: rule.title.clone(),
            why: rule.why.clone(),
            instead: rule.instead.clone(),
            powershell: rule.powershell,
        }
    }
}

/// The dangers in a command about to run, worst first. Always empty for panes without Lumen's
/// hooks (SSH panes too). The command is only looked at, never stored.
///
/// # Errors
/// Fails if the background job could not run.
#[tauri::command]
pub async fn danger_check(
    manager: State<'_, PtyManager>,
    pane: PaneId,
    command: String,
) -> Result<Vec<DangerRule>, IpcError> {
    let Some(powershell) = is_powershell(&manager, pane) else {
        return Ok(Vec::new());
    };
    blocking(move || {
        lumen_learn::check(&command, powershell)
            .into_iter()
            .map(DangerRule::from)
            .collect()
    })
    .await
}

/// Everything the shield warns about, for the settings.
///
/// # Errors
/// Fails if the background job could not run.
#[tauri::command]
pub async fn danger_rules() -> Result<Vec<DangerRule>, IpcError> {
    blocking(|| lumen_learn::rules().map(DangerRule::from).collect()).await
}

pub(crate) async fn blocking<T: Send + 'static>(
    job: impl FnOnce() -> T + Send + 'static,
) -> Result<T, IpcError> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|e| IpcError {
            code: "learn".to_owned(),
            message: e.to_string(),
        })
}
