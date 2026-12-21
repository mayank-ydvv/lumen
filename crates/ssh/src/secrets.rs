//! Passwords and key passphrases the user chose to remember, in the OS keychain only.

use std::sync::Arc;

use keyring_core::{CredentialStore, Entry};

/// Keychain service name for Lumen's SSH secrets.
pub const SERVICE: &str = "dev.lumen.terminal.ssh";

/// Which secret of a saved host.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SecretKind {
    /// The account password.
    Password,
    /// The key file's passphrase.
    Passphrase,
}

/// Access to the keychain; `None` when this system has none (e.g. Linux without a
/// Secret Service), in which case nothing is remembered.
#[derive(Clone, Default)]
pub struct Secrets {
    store: Option<Arc<CredentialStore>>,
}

impl std::fmt::Debug for Secrets {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Secrets")
            .field("available", &self.store.is_some())
            .finish()
    }
}

impl Secrets {
    /// Secrets kept in `store`.
    #[must_use]
    pub fn new(store: Option<Arc<CredentialStore>>) -> Self {
        Self { store }
    }

    /// Whether secrets can be remembered at all.
    #[must_use]
    pub fn available(&self) -> bool {
        self.store.is_some()
    }

    fn entry(&self, host_id: &str, kind: SecretKind) -> Option<Entry> {
        let account = match kind {
            SecretKind::Password => format!("{host_id}/password"),
            SecretKind::Passphrase => format!("{host_id}/passphrase"),
        };
        Entry::new_in_store(self.store.as_ref()?, SERVICE, &account).ok()
    }

    /// The remembered secret, if any.
    #[must_use]
    pub fn get(&self, host_id: &str, kind: SecretKind) -> Option<String> {
        self.entry(host_id, kind)?.get_password().ok()
    }

    /// Remembers a secret; `false` if the keychain refused.
    #[must_use]
    pub fn set(&self, host_id: &str, kind: SecretKind, value: &str) -> bool {
        self.entry(host_id, kind)
            .is_some_and(|e| e.set_password(value).is_ok())
    }

    /// Forgets one secret (e.g. after it stopped working).
    pub fn forget(&self, host_id: &str, kind: SecretKind) {
        if let Some(e) = self.entry(host_id, kind) {
            let _ = e.delete_credential();
        }
    }

    /// Forgets everything remembered for a host (when the host is deleted).
    pub fn forget_all(&self, host_id: &str) {
        self.forget(host_id, SecretKind::Password);
        self.forget(host_id, SecretKind::Passphrase);
    }
}
