//! Autocomplete for the input box.

use super::IpcError;
use super::diagnose::ProgramState;
use lumen_complete::{Kind, Request, Specs, complete};
use lumen_pty::{PaneId, PtyManager};
use serde::Serialize;
use specta::Type;
use std::path::Path;
use std::sync::{Arc, OnceLock};
use tauri::State;

/// Longest line completed, in bytes.
const MAX_LINE: usize = 16 * 1024;

/// What Lumen knows about commands, opened at the first use.
#[derive(Debug, Clone, Default)]
pub struct SpecState(Arc<OnceLock<Option<Specs>>>);

impl SpecState {
    /// The data; `None` if it is damaged. Slow the first time.
    #[must_use]
    pub fn get(&self) -> Option<&Specs> {
        self.0
            .get_or_init(|| {
                Specs::open()
                    .inspect_err(|err| eprintln!("lumen: no command data: {err}"))
                    .ok()
            })
            .as_ref()
    }
}

/// What a suggestion is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum SuggestionKind {
    /// A program, alias, function or built-in.
    Program,
    /// A subcommand.
    Subcommand,
    /// A flag.
    Flag,
    /// A value of a flag or argument.
    Value,
    /// A file.
    File,
    /// A folder.
    Folder,
    /// A git branch.
    Branch,
    /// A script from `package.json`.
    Script,
}

/// One thing that can be typed next.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct LineSuggestion {
    /// What it is called.
    pub label: String,
    /// The text to put in place of the replaced part, already quoted for the shell.
    pub insert: String,
    /// One line on what it does; may be empty.
    pub about: String,
    /// What it is.
    pub kind: SuggestionKind,
    /// Matched characters of `label`, as UTF-16 offsets.
    pub hits: Vec<u32>,
}

/// Suggestions, best first.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Type)]
pub struct LineCompletion {
    /// UTF-16 units before the cursor that a suggestion replaces.
    pub replace: u32,
    /// At most 50.
    pub items: Vec<LineSuggestion>,
}

fn kind(kind: Kind) -> SuggestionKind {
    match kind {
        Kind::Program => SuggestionKind::Program,
        Kind::Subcommand => SuggestionKind::Subcommand,
        Kind::Flag => SuggestionKind::Flag,
        Kind::Value => SuggestionKind::Value,
        Kind::File => SuggestionKind::File,
        Kind::Folder => SuggestionKind::Folder,
        Kind::Branch => SuggestionKind::Branch,
        Kind::Script => SuggestionKind::Script,
    }
}

/// Suggests what can come after `before` (the text up to the cursor); `asked` when the user
/// pressed Tab. Empty for panes without Lumen's hooks (SSH panes too). Reads names only and
/// runs nothing; nothing leaves this computer.
///
/// # Errors
/// Fails if the line is too long or the background job could not run.
#[tauri::command]
pub async fn complete_line(
    manager: State<'_, PtyManager>,
    programs: State<'_, ProgramState>,
    specs: State<'_, SpecState>,
    pane: PaneId,
    before: String,
    asked: bool,
) -> Result<LineCompletion, IpcError> {
    if before.len() > MAX_LINE {
        return Err(IpcError {
            code: "line_too_long".to_owned(),
            message: "the line is too long to complete".to_owned(),
        });
    }
    let Some(env) = manager.environment(pane) else {
        return Ok(LineCompletion::default());
    };
    let cache = Arc::clone(&programs.0);
    let specs = specs.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(specs) = specs.get() else {
            return LineCompletion::default();
        };
        let programs = cache.get(env.path.as_deref().unwrap_or_default(), &env.names);
        let cwd = env.cwd.as_deref().map(Path::new);
        let home = std::env::home_dir();
        let found = complete(
            &Request {
                line: &before,
                asked,
                powershell: env.powershell,
                cwd,
                home: home.as_deref(),
                programs: &programs,
                branches: &|| cwd.map(lumen_git::branches).unwrap_or_default(),
            },
            specs,
        );
        LineCompletion {
            replace: u32::try_from(found.replace).unwrap_or(0),
            items: found
                .items
                .into_iter()
                .map(|s| LineSuggestion {
                    label: s.label,
                    insert: s.insert,
                    about: s.about,
                    kind: kind(s.kind),
                    hits: s.hits,
                })
                .collect(),
        }
    })
    .await
    .map_err(|e| IpcError {
        code: "complete".to_owned(),
        message: e.to_string(),
    })
}
