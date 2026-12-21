//! Lists the monospace font families installed on this machine, for the font picker.

use super::IpcError;
use std::collections::BTreeSet;
use std::sync::OnceLock;

/// Scanned once per run, on first use: the settings screen asks, startup never does.
static FAMILIES: OnceLock<Vec<String>> = OnceLock::new();

/// Monospace family names from a font database, sorted and without duplicates.
/// O(f log f) for f font faces.
fn monospace_families(db: &fontdb::Database) -> Vec<String> {
    db.faces()
        .filter(|face| face.monospaced)
        .filter_map(|face| face.families.first().map(|(name, _)| name.clone()))
        .filter(|name| !name.starts_with('.')) // macOS hides private system fonts behind a dot
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect()
}

/// Installed monospace font families, alphabetically. Takes tens of milliseconds the
/// first time (it reads every font file's header), so it runs off the IPC thread.
///
/// # Errors
/// Fails only if the background task cannot run.
#[tauri::command]
pub async fn fonts_list() -> Result<Vec<String>, IpcError> {
    if let Some(found) = FAMILIES.get() {
        return Ok(found.clone());
    }
    let found = tauri::async_runtime::spawn_blocking(|| {
        let mut db = fontdb::Database::new();
        db.load_system_fonts();
        monospace_families(&db)
    })
    .await
    .map_err(|e| IpcError {
        code: "fonts".to_owned(),
        message: e.to_string(),
    })?;
    Ok(FAMILIES.get_or_init(|| found).clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_empty_database_lists_nothing() {
        assert_eq!(
            monospace_families(&fontdb::Database::new()),
            Vec::<String>::new()
        );
    }

    #[test]
    fn system_scan_returns_sorted_unique_names() {
        let mut db = fontdb::Database::new();
        db.load_system_fonts();
        let names = monospace_families(&db);
        assert!(names.windows(2).all(|w| w[0] < w[1]), "sorted and unique");
        // Every desktop OS ships at least one monospace font; CI images may not have any.
        #[cfg(target_os = "macos")]
        assert!(names.iter().any(|n| n == "Menlo"), "{names:?}");
    }
}
