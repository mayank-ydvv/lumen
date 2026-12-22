//! Learn mode: warnings about dangerous commands. Nothing leaves this computer.

use super::IpcError;
use lumen_learn::{Rule, Severity};
use lumen_pty::{PaneId, PtyManager};
use serde::Serialize;
use specta::Type;
use tauri::State;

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
    let Some(env) = manager.environment(pane) else {
        return Ok(Vec::new());
    };
    blocking(move || {
        lumen_learn::check(&command, env.powershell)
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

async fn blocking<T: Send + 'static>(
    job: impl FnOnce() -> T + Send + 'static,
) -> Result<T, IpcError> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|e| IpcError {
            code: "learn".to_owned(),
            message: e.to_string(),
        })
}
