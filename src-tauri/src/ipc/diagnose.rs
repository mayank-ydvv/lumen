//! Plain-language help for failed commands.

use super::IpcError;
use lumen_complete::{Failure, MAX_OUTPUT, ProgramCache, diagnose};
use lumen_pty::{PaneId, PtyManager};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::path::Path;
use std::sync::Arc;
use tauri::State;

/// The program lists, shared by every pane.
#[derive(Debug, Default)]
pub struct ProgramState(pub Arc<ProgramCache>);

/// A command that failed.
#[derive(Debug, Clone, Deserialize, Type)]
pub struct FailedCommand {
    /// The command line; `null` when it isn't known, or not all of it.
    pub command: Option<String>,
    /// Exit status.
    pub exit: i32,
    /// The end of its output.
    pub output: String,
}

/// Why it failed, for a person.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct ErrorHelp {
    /// What went wrong.
    pub title: String,
    /// Why, and what to do.
    pub help: String,
    /// Commands to offer. They are inserted at the prompt, never run.
    pub fixes: Vec<ErrorFix>,
}

/// A command that may help.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct ErrorFix {
    /// What it does; `null` for "did you mean this command".
    pub label: Option<String>,
    /// The command line.
    pub command: String,
}

/// Explains a failed command, or `null` when Lumen has nothing useful to say, and always
/// for panes without Lumen's hooks (SSH panes too). Nothing leaves this computer.
///
/// # Errors
/// Fails if the output is too long or the background job could not run.
#[tauri::command]
pub async fn error_help(
    manager: State<'_, PtyManager>,
    programs: State<'_, ProgramState>,
    pane: PaneId,
    failed: FailedCommand,
) -> Result<Option<ErrorHelp>, IpcError> {
    // The UI sends 8 K UTF-16 units, at most three bytes each.
    if failed.output.len() > 3 * MAX_OUTPUT {
        return Err(IpcError {
            code: "output_too_long".to_owned(),
            message: "send only the end of the output".to_owned(),
        });
    }
    let Some(env) = manager.environment(pane) else {
        return Ok(None);
    };
    let cache = Arc::clone(&programs.0);
    tauri::async_runtime::spawn_blocking(move || {
        let programs = cache.get(env.path.as_deref().unwrap_or_default(), &env.names);
        let failure = Failure {
            command: failed.command.as_deref(),
            exit: failed.exit,
            output: &failed.output,
            cwd: env.cwd.as_deref().map(Path::new),
        };
        diagnose(&failure, &programs.typos).map(|d| ErrorHelp {
            title: d.title,
            help: d.help,
            fixes: d
                .fixes
                .into_iter()
                .map(|f| ErrorFix {
                    label: f.label,
                    command: f.command,
                })
                .collect(),
        })
    })
    .await
    .map_err(|e| IpcError {
        code: "error_help".to_owned(),
        message: e.to_string(),
    })
}
