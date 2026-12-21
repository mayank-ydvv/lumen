//! Search across tabs: matching lines from every pane's plain-text mirror.

use lumen_pty::mirror::matcher;
use lumen_pty::{MatchOptions, PaneId, PtyManager};
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::State;

use super::IpcError;

/// Most matching lines returned per pane, and in all.
const PER_PANE: usize = 50;
const LIMIT: usize = 300;
/// Longest query accepted.
const MAX_QUERY: usize = 1000;

/// How to match, as in the find bar.
#[derive(Debug, Clone, Copy, Default, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SearchOptions {
    /// Match case exactly.
    pub case_sensitive: bool,
    /// Whole words only.
    pub whole_word: bool,
    /// The query is a regular expression.
    pub regex: bool,
}

/// One matching line.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    /// The pane (PTY id) it was printed in.
    pub pane: PaneId,
    /// The line, without colours.
    pub line: String,
    /// Lines above the newest one (0 = the last line printed).
    pub lines_ago: u32,
}

/// Matching lines, newest first within each pane.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SearchResults {
    /// The matches.
    pub hits: Vec<SearchHit>,
    /// More lines matched than were returned.
    pub truncated: bool,
}

/// Searches the recent output (last 2 MB of text) of every open pane. Full-screen programs
/// (vim, less) aren't included. Runs off the IPC thread.
///
/// # Errors
/// `bad_query` for an invalid or oversized regex; `io` if the search thread fails.
#[tauri::command]
pub async fn search_panes(
    manager: State<'_, PtyManager>,
    query: String,
    options: SearchOptions,
) -> Result<SearchResults, IpcError> {
    if query.is_empty() || query.len() > MAX_QUERY {
        return Ok(SearchResults {
            hits: Vec::new(),
            truncated: false,
        });
    }
    let re = matcher(
        &query,
        MatchOptions {
            case_sensitive: options.case_sensitive,
            whole_word: options.whole_word,
            regex: options.regex,
        },
    )
    .map_err(|e| IpcError {
        code: "bad_query".to_owned(),
        message: e.to_string(),
    })?;
    let mirrors = manager.mirrors().clone();
    let hits =
        tauri::async_runtime::spawn_blocking(move || mirrors.search(&re, PER_PANE, LIMIT + 1))
            .await
            .map_err(|e| IpcError {
                code: "io".to_owned(),
                message: e.to_string(),
            })?;
    let truncated = hits.len() > LIMIT;
    Ok(SearchResults {
        hits: hits
            .into_iter()
            .take(LIMIT)
            .map(|h| SearchHit {
                pane: h.pane,
                line: h.line,
                lines_ago: u32::try_from(h.lines_ago).unwrap_or(u32::MAX),
            })
            .collect(),
        truncated,
    })
}
