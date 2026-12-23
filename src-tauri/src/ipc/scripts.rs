//! The buttons for what a project can run. The UI gets whole commands and runs them in the
//! pane, where they can be seen, like any typed command.

use super::IpcError;
use super::agent::no_pane;
use super::learn::blocking;
use lumen_complete::project_scripts;
use lumen_diff::hidden::visible;
use lumen_pty::{PaneId, PtyManager};
use serde::Serialize;
use specta::Type;
use std::path::Path;
use tauri::State;

/// The scripts of one file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFile {
    /// Its path.
    pub file: String,
    /// The tool that runs them.
    pub tool: String,
    /// What can be run.
    pub scripts: Vec<ProjectScript>,
    /// How many were left out because their names could mean something to a shell.
    pub left_out: u32,
}

/// Something a project can run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct ProjectScript {
    /// Its name.
    pub name: String,
    /// What it does.
    pub about: String,
    /// The command to run.
    pub command: String,
}

/// What can be run in a pane's folder.
///
/// # Errors
/// Fails for panes without Lumen's hooks.
#[tauri::command]
pub async fn scripts_list(
    manager: State<'_, PtyManager>,
    pane: PaneId,
) -> Result<Vec<ProjectFile>, IpcError> {
    let env = manager.environment(pane);
    blocking(move || {
        let folder = env.and_then(|e| e.cwd).ok_or_else(no_pane)?;
        let files = project_scripts(Path::new(&folder)).into_iter();
        let files = files.map(|found| ProjectFile {
            file: visible(&found.file.display().to_string()).into_owned(),
            tool: found.tool,
            left_out: u32::try_from(found.left_out).unwrap_or(u32::MAX),
            scripts: found
                .scripts
                .into_iter()
                .map(|s| ProjectScript {
                    name: s.name,
                    about: visible(&s.about).into_owned(),
                    command: s.command,
                })
                .collect(),
        });
        Ok(files.collect())
    })
    .await?
}
