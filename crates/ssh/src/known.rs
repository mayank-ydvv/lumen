//! Known hosts: trust on first use. A host whose key changed is never connected to.

use russh::keys::{HashAlg, PublicKey};

/// Where accepted host keys are kept (the app keeps them in its own database, not in
/// `~/.ssh/known_hosts`).
pub trait KnownHosts: Send + Sync {
    /// The key accepted for `host:port`, in OpenSSH format (`ssh-ed25519 AAAA…`).
    fn get(&self, host: &str, port: u16) -> Option<String>;
    /// Remembers the key the user accepted.
    fn remember(&self, host: &str, port: u16, key: &str);
}

/// What we know about a server's key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    /// The same key as last time.
    Trusted,
    /// Never seen: ask the user.
    New,
    /// A different key than last time. Possibly an attack; never connect.
    Changed {
        /// Fingerprint of the key accepted before.
        expected: String,
    },
}

/// `SHA256:…`, as `ssh` shows it.
#[must_use]
pub fn fingerprint(key: &PublicKey) -> String {
    key.fingerprint(HashAlg::Sha256).to_string()
}

/// The key in OpenSSH one-line format, without a comment.
#[must_use]
pub fn openssh_line(key: &PublicKey) -> String {
    PublicKey::new(key.key_data().clone(), "")
        .to_openssh()
        .unwrap_or_default()
}

/// Compares the server's key with the one accepted before.
#[must_use]
pub fn verdict(store: &dyn KnownHosts, host: &str, port: u16, key: &PublicKey) -> Verdict {
    let Some(saved) = store.get(host, port) else {
        return Verdict::New;
    };
    match PublicKey::from_openssh(&saved) {
        Ok(known) if known.key_data() == key.key_data() => Verdict::Trusted,
        Ok(known) => Verdict::Changed {
            expected: fingerprint(&known),
        },
        Err(_) => Verdict::Changed {
            expected: "(unreadable saved key)".to_owned(),
        },
    }
}
