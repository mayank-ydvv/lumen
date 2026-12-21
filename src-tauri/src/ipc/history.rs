//! Command history: search finished commands and read one's saved output.

// Tauri builds command arguments by value from the request, so they cannot be borrowed.
#![allow(clippy::needless_pass_by_value)]

use super::IpcError;
use lumen_storage::{BlockRow, ExitFilter, HistoryQuery, Store};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::sync::Arc;
use tauri::State;

/// Largest page.
const MAX_PAGE: u32 = 200;
/// Longest search text accepted.
const MAX_QUERY: usize = 1000;

/// Which commands to include by exit status.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum ExitStatus {
    /// All of them.
    #[default]
    Any,
    /// Exit status 0.
    Succeeded,
    /// A known non-zero exit status.
    Failed,
}

/// A history search.
#[derive(Debug, Clone, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct HistoryRequest {
    /// Words to find in the command or its output (the last one as a prefix); empty for all.
    pub query: String,
    /// Only commands run in this folder.
    pub cwd: Option<String>,
    /// Only these exit statuses.
    pub exit: ExitStatus,
    /// The `next` of the previous page, to continue; `null` for the newest.
    pub before: Option<u32>,
    /// Page size, at most 200.
    pub limit: u32,
}

/// A finished command.
#[derive(Debug, Clone, PartialEq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct HistoryItem {
    /// Id for [`block_output`].
    pub id: u32,
    /// The command line.
    pub command: String,
    /// Only the start of the command line is known: never run or type it back as is.
    pub truncated: bool,
    /// The folder it ran in, when known.
    pub cwd: Option<String>,
    /// Start, in Unix milliseconds.
    pub started_at: f64,
    /// End, in Unix milliseconds.
    pub ended_at: f64,
    /// Exit status, when known.
    pub exit_code: Option<i32>,
    /// Bytes of output the command printed (only the first and last 16 KB are saved).
    pub output_size: f64,
}

/// One page of results, newest first.
#[derive(Debug, Clone, PartialEq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPage {
    /// The commands.
    pub items: Vec<HistoryItem>,
    /// Pass as `before` for the next page; `null` when this was the last.
    pub next: Option<u32>,
}

#[allow(clippy::cast_precision_loss)] // times and sizes are far below 2^53
fn item(row: BlockRow) -> Option<HistoryItem> {
    Some(HistoryItem {
        id: u32::try_from(row.id).ok()?,
        command: row.command,
        truncated: row.truncated,
        cwd: row.cwd,
        started_at: row.started_at as f64,
        ended_at: row.ended_at as f64,
        exit_code: row.exit_code,
        output_size: row.output_size as f64,
    })
}

fn too_long() -> IpcError {
    IpcError {
        code: "query_too_long".to_owned(),
        message: format!("search text is longer than {MAX_QUERY} characters"),
    }
}

/// Searches the command history; everything stays on this machine.
///
/// # Errors
/// Fails on an over-long query or a database error.
#[tauri::command]
pub fn history_search(
    store: State<'_, Arc<Store>>,
    request: HistoryRequest,
) -> Result<HistoryPage, IpcError> {
    if request.query.len() > MAX_QUERY {
        return Err(too_long());
    }
    let limit = request.limit.clamp(1, MAX_PAGE);
    let rows = store.search_blocks(&HistoryQuery {
        text: &request.query,
        cwd: request.cwd.as_deref(),
        exit: match request.exit {
            ExitStatus::Any => ExitFilter::Any,
            ExitStatus::Succeeded => ExitFilter::Succeeded,
            ExitStatus::Failed => ExitFilter::Failed,
        },
        before: request.before.map(i64::from),
        limit,
    })?;
    let full = rows.len() == limit as usize;
    let items: Vec<HistoryItem> = rows.into_iter().filter_map(item).collect();
    let next = if full {
        items.last().map(|i| i.id)
    } else {
        None
    };
    Ok(HistoryPage { items, next })
}

/// The saved output of a command: its plain text, with the middle left out when it was
/// longer than 32 KB. `null` once the command has been pruned from history.
///
/// # Errors
/// Fails on a database error.
#[tauri::command]
pub fn block_output(store: State<'_, Arc<Store>>, id: u32) -> Result<Option<String>, IpcError> {
    Ok(store.block_output(i64::from(id))?)
}
