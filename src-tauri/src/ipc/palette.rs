//! Fuzzy ranking for the command palette.

// Tauri builds command arguments by value from the request, so they cannot be borrowed.
#![allow(clippy::needless_pass_by_value)]

use serde::Serialize;
use specta::Type;

/// Most entries ranked in one call.
const MAX_ITEMS: usize = 2_000;
/// Most results returned.
const MAX_RESULTS: usize = 50;
/// Longest query used; the rest is ignored.
const MAX_QUERY: usize = 200;

/// A palette entry that matched.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct PaletteMatch {
    /// Its position in the list that was sent.
    pub index: u32,
    /// Matched characters, as string offsets.
    pub hits: Vec<u32>,
}

/// Ranks palette entries against what was typed, best first.
#[tauri::command]
#[must_use]
pub fn palette_rank(query: String, items: Vec<String>) -> Vec<PaletteMatch> {
    let query: String = query.chars().take(MAX_QUERY).collect();
    let items = &items[..items.len().min(MAX_ITEMS)];
    lumen_complete::rank(&query, items, MAX_RESULTS)
        .into_iter()
        .filter_map(|m| {
            Some(PaletteMatch {
                index: u32::try_from(m.index).ok()?,
                hits: m.hits,
            })
        })
        .collect()
}
