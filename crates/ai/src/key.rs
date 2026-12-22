//! The API key, in the OS keychain only.

use keyring_core::{CredentialStore, Entry};
use std::sync::Arc;

const SERVICE: &str = "dev.lumen.terminal.ai";
const ACCOUNT: &str = "anthropic";
const MAX_KEY: usize = 512;

/// The place the key is kept. `None` inside when this system has no keychain.
#[derive(Clone, Default)]
pub struct KeyStore(Option<Arc<CredentialStore>>);

impl std::fmt::Debug for KeyStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_tuple("KeyStore").field(&self.0.is_some()).finish()
    }
}

impl KeyStore {
    /// A key kept in `store`.
    #[must_use]
    pub fn new(store: Option<Arc<CredentialStore>>) -> Self {
        Self(store)
    }

    /// Whether a key can be kept at all.
    #[must_use]
    pub fn available(&self) -> bool {
        self.0.is_some()
    }

    fn entry(&self) -> Option<Entry> {
        Entry::new_in_store(self.0.as_ref()?, SERVICE, ACCOUNT).ok()
    }

    /// The key, if one is saved. Never log it or hand it to the UI.
    #[must_use]
    pub fn get(&self) -> Option<String> {
        self.entry()?.get_password().ok()
    }

    /// Saves a key; `false` if it can't be one or the keychain refused.
    #[must_use]
    pub fn set(&self, key: &str) -> bool {
        let key = key.trim();
        !key.is_empty()
            && key.len() <= MAX_KEY
            && key.chars().all(|c| c.is_ascii_graphic())
            && self.entry().is_some_and(|e| e.set_password(key).is_ok())
    }

    /// Forgets the key; `false` if one is still there.
    #[must_use]
    pub fn clear(&self) -> bool {
        let Some(entry) = self.entry() else {
            return true;
        };
        let _ = entry.delete_credential();
        matches!(entry.get_password(), Err(keyring_core::Error::NoEntry))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_replaces_and_forgets_the_key() {
        let keys = KeyStore::new(Some(keyring_core::mock::Store::new().unwrap()));
        assert_eq!(keys.get(), None);
        assert!(keys.set(" sk-ant-one \n"));
        assert_eq!(keys.get().as_deref(), Some("sk-ant-one"));
        for bad in ["", "  ", "two words", "a\nb", "schlüssel", &"x".repeat(600)] {
            assert!(!keys.set(bad), "{bad:?}");
        }
        assert!(keys.set("sk-ant-two"));
        assert!(!format!("{keys:?}").contains("sk-ant"));
        assert!(keys.clear());
        assert_eq!(keys.get(), None);
        assert!(keys.clear(), "nothing to forget is fine");
    }

    #[test]
    fn works_without_a_keychain() {
        let keys = KeyStore::default();
        assert!(!keys.available() && !keys.set("sk-ant-x") && keys.get().is_none());
    }
}
