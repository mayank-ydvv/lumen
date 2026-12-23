//! IPC for the editors of Claude Code's own files. The window says which file it means and what
//! it saw, never a path to write to.

use super::IpcError;
use super::agent::{bad, files_place, place};
use super::learn::blocking;
use lumen_claude_bridge::config::{self, ConfigError, Edit, Form, Kind, Place, Scope};
use lumen_claude_bridge::markdown::{self, Block};
use lumen_claude_bridge::mcp;
use lumen_pty::{PaneId, PtyManager};
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::State;

/// A file as the editors show it.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AgentFile {
    /// Where it is, for the person and for [`AgentFileSeen`].
    pub path: String,
    /// Its text; `None` if there is no file, or if only the form can change it.
    pub text: Option<String>,
    /// Names exactly what was read; `None` if there was nothing.
    pub stamp: Option<String>,
    /// What the forms show; `None` for instructions and for a file that can't be read.
    pub form: Option<Form>,
    /// Why the forms can't read it.
    pub problem: Option<String>,
    /// Something in the text looks secret.
    pub secret: bool,
    /// Lumen can write its text. If not, Claude Code makes the changes.
    pub editable: bool,
}

/// The file a change is meant for, as the person saw it.
#[derive(Debug, Clone, Deserialize, Type)]
pub struct AgentFileSeen {
    /// What it is for.
    pub kind: Kind,
    /// For whom it counts.
    pub scope: Scope,
    /// Its path at the time.
    pub path: String,
    /// Its stamp at the time.
    pub stamp: Option<String>,
}

impl From<ConfigError> for IpcError {
    fn from(e: ConfigError) -> Self {
        let code = match &e {
            ConfigError::Changed => "agent_file_changed",
            _ => "agent_file",
        };
        bad(code, &e.to_string())
    }
}

fn looks_secret(text: &str) -> bool {
    lumen_ai::redact(text, None).removed > 0
}

fn stamp(text: Option<&str>) -> Result<Option<String>, IpcError> {
    Ok(text
        .map(|t| lumen_git::fingerprint(t.as_bytes()))
        .transpose()?)
}

fn view(place: &Place, kind: Kind, scope: Scope) -> Result<AgentFile, IpcError> {
    let text = place.read(kind, scope)?;
    let editable = Place::writes(kind, scope);
    let form = (kind != Kind::Instructions)
        .then(|| config::form(text.as_deref().unwrap_or_default(), &looks_secret));
    let (form, problem) = match form {
        None => (None, None),
        Some(Ok(form)) => (Some(form), None),
        Some(Err(e)) => (None, Some(e.to_string())),
    };
    Ok(AgentFile {
        path: place.path(kind, scope).display().to_string(),
        stamp: stamp(text.as_deref())?,
        form,
        problem,
        secret: text.as_deref().is_some_and(|t| {
            looks_secret(t) || (kind != Kind::Instructions && config::has_values(t))
        }),
        text: text.filter(|_| editable),
        editable,
    })
}

/// The text of the file now, if it is still the one that was seen.
fn seen_text(place: &Place, seen: &AgentFileSeen) -> Result<Option<String>, IpcError> {
    if place.path(seen.kind, seen.scope).display().to_string() != seen.path {
        return Err(bad(
            "agent_moved",
            "The terminal is in another folder now. Nothing was saved.",
        ));
    }
    let text = place.read(seen.kind, seen.scope)?;
    if stamp(text.as_deref())? != seen.stamp {
        return Err(ConfigError::Changed.into());
    }
    Ok(text)
}

/// Reads one of Claude Code's files, for a session in the pane's folder.
///
/// # Errors
/// Fails for panes without Lumen's hooks and for files that aren't text.
#[tauri::command]
pub async fn agent_file(
    app: tauri::AppHandle,
    manager: State<'_, PtyManager>,
    pane: PaneId,
    kind: Kind,
    scope: Scope,
) -> Result<AgentFile, IpcError> {
    let env = manager.environment(pane);
    blocking(move || view(&files_place(&app, env)?, kind, scope)).await?
}

/// Replaces the text of a file, and gives it as it is then.
///
/// # Errors
/// Fails if the file isn't the one that was seen any more, or if Claude Code couldn't read the
/// text.
#[tauri::command]
pub async fn agent_file_save(
    app: tauri::AppHandle,
    manager: State<'_, PtyManager>,
    pane: PaneId,
    seen: AgentFileSeen,
    text: String,
) -> Result<AgentFile, IpcError> {
    let env = manager.environment(pane);
    blocking(move || {
        let place = files_place(&app, env)?;
        let old = seen_text(&place, &seen)?;
        place.write(seen.kind, seen.scope, old.as_deref(), &text)?;
        view(&place, seen.kind, seen.scope)
    })
    .await?
}

/// Makes one change with a form, saves it, and gives the file as it is then.
///
/// # Errors
/// Fails like [`agent_file_save`], and with what Claude Code says if it makes the change.
#[tauri::command]
pub async fn agent_file_edit(
    app: tauri::AppHandle,
    manager: State<'_, PtyManager>,
    pane: PaneId,
    seen: AgentFileSeen,
    edit: Edit,
) -> Result<AgentFile, IpcError> {
    let env = manager.environment(pane);
    blocking(move || {
        let files = files_place(&app, env.clone())?;
        let old = seen_text(&files, &seen)?;
        let text = old.as_deref().unwrap_or_default();
        if Place::writes(seen.kind, seen.scope) {
            let new = config::edit(text, &edit)?;
            files.write(seen.kind, seen.scope, old.as_deref(), &new)?;
        } else {
            let found = place(env)?;
            let program = found
                .found
                .ok_or_else(|| bad("agent_missing", "Claude Code can’t be found right now."))?
                .program;
            let claude = mcp::Claude {
                program: &program,
                search_path: &found.search_path,
                cwd: &files.cwd,
            };
            let form = config::form(text, &|_| false)?;
            mcp::change(&claude, seen.scope, &form, text, &edit)?;
        }
        view(&files, seen.kind, seen.scope)
    })
    .await?
}

/// Reads Markdown for the preview.
///
/// # Errors
/// Fails only if the work was cut short.
#[tauri::command]
pub async fn agent_markdown(text: String) -> Result<Vec<Block>, IpcError> {
    blocking(move || markdown::parse(&text)).await
}
