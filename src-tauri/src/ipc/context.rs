//! What surrounds a pane's prompt: the git branch and the Node.js version of its folder.

use super::IpcError;
use crate::node::NodeVersions;
use lumen_git::StatusReader;
use lumen_pty::{PaneId, PtyManager};
use serde::Serialize;
use specta::Type;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tauri::State;

/// Longest wait for counting a repository's changes; past it only the branch is shown.
const GIT_LIMIT: Duration = Duration::from_millis(200);

/// Readers shared by every pane.
#[derive(Debug, Default)]
pub struct ContextState {
    pub(super) git: StatusReader,
    node: Arc<NodeVersions>,
}

/// The git state of a folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct GitContext {
    /// Branch name, or a short commit id when `detached`.
    pub name: String,
    /// No branch is checked out.
    pub detached: bool,
    /// Counts, or `null` when the repository is too large to count quickly.
    pub changes: Option<GitChanges>,
}

/// Differences from the last commit and the upstream branch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct GitChanges {
    /// Changed, staged and untracked files.
    pub files: u32,
    /// Commits not pushed.
    pub ahead: u32,
    /// Commits not pulled.
    pub behind: u32,
}

/// The context of a pane's folder.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Type)]
pub struct PaneContext {
    /// Its git repository, if it is in one.
    pub git: Option<GitContext>,
    /// Node.js version, in a Node project.
    pub node: Option<String>,
}

/// The git state of `dir`, within [`GIT_LIMIT`].
pub(super) fn git_context(git: &StatusReader, dir: &Path) -> Option<GitContext> {
    git.read(dir, GIT_LIMIT).map(|head| GitContext {
        name: head.name,
        detached: head.detached,
        changes: head.changes.map(|c| GitChanges {
            files: count(c.files),
            ahead: count(c.ahead),
            behind: count(c.behind),
        }),
    })
}

fn count(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

/// The context of the folder a pane's shell last reported; empty for panes without Lumen's
/// hooks (SSH panes too). Runs off the UI thread.
///
/// # Errors
/// Fails if the background job could not run.
#[tauri::command]
pub async fn pane_context(
    manager: State<'_, PtyManager>,
    state: State<'_, ContextState>,
    pane: PaneId,
) -> Result<PaneContext, IpcError> {
    let Some(env) = manager.environment(pane) else {
        return Ok(PaneContext::default());
    };
    let Some(cwd) = env.cwd else {
        return Ok(PaneContext::default());
    };
    let (git, node) = (state.git.clone(), Arc::clone(&state.node));
    tauri::async_runtime::spawn_blocking(move || {
        let dir = Path::new(&cwd);
        PaneContext {
            git: git_context(&git, dir),
            node: env.path.and_then(|path| node.version(dir, &path)),
        }
    })
    .await
    .map_err(|e| IpcError {
        code: "context".to_owned(),
        message: e.to_string(),
    })
}
