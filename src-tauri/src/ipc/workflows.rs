//! Workflows: saved commands with blanks. The core stores, checks and fills them in; the UI
//! types the final commands into a pane, one by one, when the user presses Run.

// Tauri builds command arguments by value from the request, so they cannot be borrowed.
#![allow(clippy::needless_pass_by_value)]

use super::IpcError;
use lumen_complete::workflow::{Param, PartKind, Step, Workflow, WorkflowError};
use lumen_pty::{PaneId, PtyManager};
use lumen_storage::Store;
use serde::{Deserialize, Serialize};
use specta::Type;
use std::collections::HashMap;
use std::sync::Arc;
use tauri::State;

/// Most saved workflows.
const MAX_WORKFLOWS: usize = 1_000;

/// Saved commands with blanks to fill in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct WorkflowDoc {
    /// Shown in lists.
    pub name: String,
    /// What it is for; may be empty.
    pub description: String,
    /// The blanks, written `{{name}}` in the commands.
    pub params: Vec<WorkflowParam>,
    /// Run in order.
    pub steps: Vec<WorkflowStep>,
}

/// A blank.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct WorkflowParam {
    /// Letters, digits and `_`.
    pub name: String,
    /// Filled in at first; may be empty.
    pub default: String,
    /// What to enter; may be empty.
    pub description: String,
    /// Put in as it is, not as one quoted argument.
    pub raw: bool,
}

/// One command.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct WorkflowStep {
    /// The command line.
    pub command: String,
    /// What it does; may be empty.
    pub description: String,
}

/// A workflow in the store.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct SavedWorkflow {
    /// Its id.
    pub id: u32,
    /// The workflow.
    pub workflow: WorkflowDoc,
}

/// Where a part of a final command comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum CommandPartKind {
    /// The workflow itself.
    Text,
    /// A value, quoted for the shell.
    Value,
    /// A value put in as it is: the shell acts on what it holds.
    Raw,
}

/// A run of a final command; all of them together are the command.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct CommandPart {
    /// The text.
    pub text: String,
    /// Where it comes from.
    pub kind: CommandPartKind,
}

impl From<Workflow> for WorkflowDoc {
    fn from(w: Workflow) -> Self {
        Self {
            name: w.name,
            description: w.description,
            params: w
                .params
                .into_iter()
                .map(|p| WorkflowParam {
                    name: p.name,
                    default: p.default,
                    description: p.description,
                    raw: p.raw,
                })
                .collect(),
            steps: w
                .steps
                .into_iter()
                .map(|s| WorkflowStep {
                    command: s.command,
                    description: s.description,
                })
                .collect(),
        }
    }
}

impl From<WorkflowDoc> for Workflow {
    fn from(w: WorkflowDoc) -> Self {
        Self {
            name: w.name,
            description: w.description,
            params: w
                .params
                .into_iter()
                .map(|p| Param {
                    name: p.name,
                    default: p.default,
                    description: p.description,
                    raw: p.raw,
                })
                .collect(),
            steps: w
                .steps
                .into_iter()
                .map(|s| Step {
                    command: s.command,
                    description: s.description,
                })
                .collect(),
        }
    }
}

fn invalid(err: WorkflowError) -> IpcError {
    IpcError {
        code: "workflow".to_owned(),
        message: err.to_string(),
    }
}

fn storage(err: impl std::fmt::Display) -> IpcError {
    IpcError {
        code: "storage".to_owned(),
        message: err.to_string(),
    }
}

/// All saved workflows, by name.
///
/// # Errors
/// Fails on a database error.
#[tauri::command]
pub fn workflows_get(store: State<'_, Arc<Store>>) -> Result<Vec<SavedWorkflow>, IpcError> {
    let all = store.workflows::<WorkflowDoc>().map_err(storage)?;
    Ok(all
        .into_iter()
        .filter_map(|(id, workflow)| {
            Some(SavedWorkflow {
                id: u32::try_from(id).ok()?,
                workflow,
            })
        })
        .collect())
}

/// Saves a workflow over `id`, or as a new one. Returns its id.
///
/// # Errors
/// Says what is wrong with it, or fails on a database error.
#[tauri::command]
pub fn workflow_save(
    store: State<'_, Arc<Store>>,
    id: Option<u32>,
    workflow: WorkflowDoc,
) -> Result<u32, IpcError> {
    let checked = Workflow::from(workflow);
    checked.check().map_err(invalid)?;
    if id.is_none() && store.workflows::<WorkflowDoc>().map_err(storage)?.len() >= MAX_WORKFLOWS {
        return Err(storage("there are too many workflows; delete some first"));
    }
    let id = store
        .save_workflow(id.map(i64::from), &WorkflowDoc::from(checked))
        .map_err(storage)?;
    u32::try_from(id).map_err(storage)
}

/// Deletes a workflow.
///
/// # Errors
/// Fails on a database error.
#[tauri::command]
pub fn workflow_delete(store: State<'_, Arc<Store>>, id: u32) -> Result<(), IpcError> {
    store.delete_workflow(i64::from(id)).map_err(storage)
}

/// Reads a workflow from YAML. It is neither saved nor run.
///
/// # Errors
/// Says what is wrong with the text.
#[tauri::command]
pub fn workflow_import(yaml: String) -> Result<WorkflowDoc, IpcError> {
    Workflow::from_yaml(&yaml).map(Into::into).map_err(invalid)
}

/// Writes a workflow as YAML, to share it.
///
/// # Errors
/// Fails if it can't be written.
#[tauri::command]
pub fn workflow_export(workflow: WorkflowDoc) -> Result<String, IpcError> {
    Workflow::from(workflow).to_yaml().map_err(invalid)
}

/// The final command of each step, with the values quoted for the shell of `pane`.
///
/// # Errors
/// Says which value or slot is the problem.
#[tauri::command]
#[allow(clippy::implicit_hasher)] // the request is deserialized into it
pub fn workflow_fill(
    manager: State<'_, PtyManager>,
    pane: Option<PaneId>,
    workflow: WorkflowDoc,
    values: HashMap<String, String>,
) -> Result<Vec<Vec<CommandPart>>, IpcError> {
    let powershell = pane
        .and_then(|pane| manager.environment(pane))
        .is_some_and(|env| env.powershell);
    let steps = Workflow::from(workflow)
        .fill(&values, powershell)
        .map_err(invalid)?;
    Ok(steps
        .into_iter()
        .map(|parts| {
            parts
                .into_iter()
                .map(|p| CommandPart {
                    text: p.text,
                    kind: match p.kind {
                        PartKind::Text => CommandPartKind::Text,
                        PartKind::Value => CommandPartKind::Value,
                        PartKind::Raw => CommandPartKind::Raw,
                    },
                })
                .collect()
        })
        .collect())
}
