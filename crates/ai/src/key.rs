//! The API keys, in the OS keychain only: one for each company.

use crate::service::{Company, is_key};
use keyring_core::{CredentialStore, Entry};
use std::sync::Arc;

const SERVICE: &str = "dev.lumen.terminal.ai";

/// The place the keys are kept. `None` inside when this system has no keychain.
#[derive(Clone, Default)]
pub struct KeyStore(Option<Arc<CredentialStore>>);

impl std::fmt::Debug for KeyStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_tuple("KeyStore").field(&self.0.is_some()).finish()
    }
}

impl KeyStore {
    /// Keys kept in `store`.
    #[must_use]
    pub fn new(store: Option<Arc<CredentialStore>>) -> Self {
        Self(store)
    }

    /// Whether a key can be kept at all.
    #[must_use]
    pub fn available(&self) -> bool {
        self.0.is_some()
    }

    fn entry(&self, company: Company) -> Option<Entry> {
        Entry::new_in_store(self.0.as_ref()?, SERVICE, company.account()).ok()
    }

    /// The key for `company`, if one is saved. Never log it or hand it to the UI.
    #[must_use]
    pub fn get(&self, company: Company) -> Option<String> {
        self.entry(company)?.get_password().ok()
    }

    /// Saves a key; `false` if it can't be one or the keychain refused.
    #[must_use]
    pub fn set(&self, company: Company, key: &str) -> bool {
        let key = key.trim();
        is_key(key)
            && self
                .entry(company)
                .is_some_and(|e| e.set_password(key).is_ok())
    }

    /// Forgets the key for `company`; `false` if one is still there.
    #[must_use]
    pub fn clear(&self, company: Company) -> bool {
        let Some(entry) = self.entry(company) else {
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
    fn keeps_replaces_and_forgets_each_key() {
        let (claude, google) = (Company::Anthropic, Company::Google);
        let keys = KeyStore::new(Some(keyring_core::mock::Store::new().unwrap()));
        assert_eq!(keys.get(claude), None);
        assert!(keys.set(claude, " sk-ant-one \n"));
        assert_eq!(keys.get(claude).as_deref(), Some("sk-ant-one"));
        for bad in ["", "  ", "two words", "a\nb", "schlüssel", &"x".repeat(600)] {
            assert!(!keys.set(claude, bad), "{bad:?}");
        }
        assert_eq!(keys.get(google), None, "a key is only for its own company");
        assert!(keys.set(claude, "sk-ant-two") && keys.set(google, "AQ.one"));
        assert!(!format!("{keys:?}").contains("sk-ant"));
        assert!(keys.clear(claude));
        assert_eq!(keys.get(claude), None);
        assert_eq!(keys.get(google).as_deref(), Some("AQ.one"));
        assert!(keys.clear(claude), "nothing to forget is fine");
    }

    #[test]
    fn works_without_a_keychain() {
        let (keys, company) = (KeyStore::default(), Company::Google);
        assert!(!keys.available() && !keys.set(company, "AQ.x") && keys.get(company).is_none());
    }
}
