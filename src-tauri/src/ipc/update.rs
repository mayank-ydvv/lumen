//! Updates. Only builds that carry a public key have them: `LUMEN_UPDATE_KEY` and
//! `LUMEN_UPDATE_URL` are set by the release workflow while compiling. Nothing is asked for or
//! installed without a click, and only what is signed with that key's other half is installed.

use super::IpcError;
use serde::Serialize;
use specta::Type;
use std::sync::{Mutex, PoisonError};
use std::time::Duration;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

const KEY: Option<&str> = option_env!("LUMEN_UPDATE_KEY");
/// Where the newest version is described, as the updater's `latest.json`.
const ADDRESS: Option<&str> = option_env!("LUMEN_UPDATE_URL");
/// Longer notes are cut.
const NOTES_CHARS: usize = 5000;

/// The key and the address, if this build has both. An unset secret arrives as an empty text.
fn source() -> Option<(&'static str, &'static str)> {
    let given = |value: Option<&'static str>| value.map(str::trim).filter(|v| !v.is_empty());
    Some((given(KEY)?, given(ADDRESS)?))
}

/// Whether this build can look for updates.
#[must_use]
pub fn offered() -> bool {
    source().is_some()
}

/// The update that was last shown: exactly that one is installed.
#[derive(Default)]
pub struct UpdateState(Mutex<Option<Update>>);

impl UpdateState {
    fn set(&self, update: Option<Update>) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = update;
    }

    fn get(&self) -> Option<Update> {
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
}

/// A newer version of Lumen.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct NewVersion {
    /// `1.2.3`.
    pub version: String,
    /// What changed, as plain text.
    pub notes: String,
}

fn failed(what: &str, err: impl std::fmt::Display) -> IpcError {
    IpcError {
        code: "update".to_owned(),
        message: format!("{what}: {err}"),
    }
}

/// The signature protects an update from being changed. This keeps others on the network from
/// seeing it, and applies unless the build itself was pointed at an address without `https`,
/// which only a debug build accepts.
fn same_protection(address: &str, download: &str) -> bool {
    download.starts_with("https://") || !address.starts_with("https://")
}

/// Asks for the newest version. `None` if this is it.
///
/// # Errors
/// `update` if this build has no updates, or the answer can't be had or read.
#[tauri::command]
pub async fn update_check(
    app: AppHandle,
    state: State<'_, UpdateState>,
) -> Result<Option<NewVersion>, IpcError> {
    let what = "Couldn’t look for a new version";
    state.set(None);
    let (key, address) = source().ok_or_else(|| failed(what, "this build has no updates"))?;
    let url = address.parse().map_err(|err| failed(what, err))?;
    let leaving = app.clone();
    let update = app
        .updater_builder()
        // Windows only: there the installer ends Lumen without its usual goodbye.
        .on_before_exit(move || {
            crate::end_programs(&leaving);
            leaving.cleanup_before_exit();
        })
        .pubkey(key)
        .endpoints(vec![url])
        .and_then(|b| b.timeout(Duration::from_secs(30)).build())
        .map_err(|err| failed(what, err))?
        .check()
        .await
        .map_err(|err| failed(what, err))?;
    let Some(mut update) = update else {
        return Ok(None);
    };
    if !same_protection(address, update.download_url.as_str()) {
        return Err(failed(what, "its download isn’t protected (https)"));
    }
    update.timeout = Some(Duration::from_secs(600)); // for the download itself
    let notes = update.body.as_deref().unwrap_or_default();
    let shown = NewVersion {
        version: update.version.clone(),
        notes: notes.chars().take(NOTES_CHARS).collect(),
    };
    state.set(Some(update));
    Ok(Some(shown))
}

/// Downloads the version last shown, checks its signature and puts it in place of this one. It
/// runs after the next start; on Windows the installer ends Lumen itself.
///
/// # Errors
/// `update` if nothing was shown, or the download, the signature or the installation fails.
/// Lumen then stays as it is.
#[tauri::command]
pub async fn update_install(state: State<'_, UpdateState>) -> Result<(), IpcError> {
    let what = "The update wasn’t installed";
    let update = state
        .get()
        .ok_or_else(|| failed(what, "look for a new version first"))?;
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|err| failed(what, err))?;
    state.set(None);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_protected_address_never_leads_to_an_unprotected_download() {
        assert!(same_protection("https://a/latest.json", "https://b/app"));
        assert!(!same_protection("https://a/latest.json", "http://b/app"));
        assert!(!same_protection("https://a/latest.json", "file:///app"));
        assert!(same_protection("http://127.0.0.1/l", "http://127.0.0.1/a"));
    }

    #[test]
    fn a_build_without_a_key_has_no_updates() {
        // The tests are never compiled with one.
        assert!(!offered());
    }
}
