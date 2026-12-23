//! The Git panel's side of the core.
//!
//! The UI names a pane, the project it shows, and one of a fixed set of actions. The core takes
//! the folder and `PATH` from the pane, and does nothing if the pane is in another project by
//! now. Reading never runs a program; changes run the person's own `git`.

use super::IpcError;
use super::agent::{bad, no_pane, sentence};
use super::learn::blocking;
use lumen_git::change::{Action, Git, GitError};
use lumen_git::conflict::{ConflictView, conflict_view};
use lumen_git::diff::{Shown, file_diff};
use lumen_git::overview::{Overview, overview, top};
use lumen_git::{Branch, branch_list};
use lumen_pty::{PaneId, PtyManager, ShellEnv};
use std::path::PathBuf;
use tauri::State;

impl From<GitError> for IpcError {
    fn from(error: GitError) -> Self {
        let code = match error {
            GitError::NoRepository => "git_none",
            GitError::Changed => "git_changed",
            GitError::Refused(_) => return bad("git_refused", &error.to_string()),
            GitError::Run(_) => "git_run",
            GitError::File(_) => "git_file",
        };
        bad(code, &sentence(&error.to_string()))
    }
}

/// The pane's folder, if it is still in the project on screen.
fn folder(env: Option<&ShellEnv>, root: &str) -> Result<PathBuf, IpcError> {
    let folder = env.and_then(|e| e.cwd.as_ref()).ok_or_else(no_pane)?;
    let folder = PathBuf::from(folder);
    if top(&folder)? == root {
        Ok(folder)
    } else {
        Err(bad(
            "git_moved",
            "The terminal is in another project now. Nothing was done.",
        ))
    }
}

/// The state of the project around a pane's folder.
///
/// # Errors
/// Fails for panes without Lumen's hooks, and outside a Git project (`git_none`).
#[tauri::command]
pub async fn git_overview(
    manager: State<'_, PtyManager>,
    pane: PaneId,
) -> Result<Overview, IpcError> {
    let env = manager.environment(pane);
    blocking(move || {
        let folder = env.and_then(|e| e.cwd).ok_or_else(no_pane)?;
        Ok(overview(&PathBuf::from(folder))?)
    })
    .await?
}

/// What changed in one file.
///
/// # Errors
/// Fails if the file has no such change any more.
#[tauri::command]
pub async fn git_diff(
    manager: State<'_, PtyManager>,
    pane: PaneId,
    root: String,
    path: String,
    staged: bool,
) -> Result<Shown, IpcError> {
    let env = manager.environment(pane);
    blocking(move || Ok(file_diff(&folder(env.as_ref(), &root)?, &path, staged)?)).await?
}

/// The conflicts in one file.
///
/// # Errors
/// Fails if the file has none any more.
#[tauri::command]
pub async fn git_conflict(
    manager: State<'_, PtyManager>,
    pane: PaneId,
    root: String,
    path: String,
) -> Result<ConflictView, IpcError> {
    let env = manager.environment(pane);
    blocking(move || Ok(conflict_view(&folder(env.as_ref(), &root)?, &path)?)).await?
}

/// The branches of the project.
///
/// # Errors
/// Fails if the pane is in another project by now.
#[tauri::command]
pub async fn git_branches(
    manager: State<'_, PtyManager>,
    pane: PaneId,
    root: String,
) -> Result<Vec<Branch>, IpcError> {
    let env = manager.environment(pane);
    blocking(move || Ok(branch_list(&folder(env.as_ref(), &root)?)?)).await?
}

/// Changes something, with the person's own `git`, and gives what it said.
///
/// # Errors
/// Fails when Git refuses (`git_refused`, with its reason), and when what the person saw has
/// changed (`git_changed`).
#[tauri::command]
pub async fn git_act(
    manager: State<'_, PtyManager>,
    pane: PaneId,
    root: String,
    action: Action,
) -> Result<String, IpcError> {
    let env = manager.environment(pane);
    blocking(move || {
        let folder = folder(env.as_ref(), &root)?;
        let search_path = env.and_then(|e| e.path).ok_or_else(no_pane)?;
        let program = lumen_complete::find_program("git", &search_path).ok_or_else(|| {
            bad(
                "git_missing",
                "Git isn’t installed, or the terminal can’t find it.",
            )
        })?;
        Ok(Git::new(program, search_path, &folder)?.act(&action)?)
    })
    .await?
}
