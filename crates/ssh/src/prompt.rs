//! Questions the connection asks the user (through the UI) and their answers.

use std::sync::Arc;
use std::time::Duration;

use tokio::sync::oneshot;

/// How long a question waits before it counts as "no".
pub const ANSWER_TIMEOUT: Duration = Duration::from_secs(180);

/// Something only the user can decide or supply.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Question {
    /// First connection to this server: trust its key?
    TrustHost {
        /// Host name as typed.
        host: String,
        /// Port.
        port: u16,
        /// Key type, e.g. `ssh-ed25519`.
        algorithm: String,
        /// `SHA256:…`.
        fingerprint: String,
    },
    /// The account's password.
    Password {
        /// `user@host`.
        account: String,
        /// The previous attempt was wrong.
        retry: bool,
    },
    /// The passphrase of an encrypted key file.
    Passphrase {
        /// The key file, as configured.
        key: String,
        /// The previous attempt was wrong.
        retry: bool,
    },
}

/// The user's reply.
#[derive(Clone, PartialEq, Eq)]
pub enum Answer {
    /// Trust / go ahead.
    Yes,
    /// Don't (also: dialog closed).
    No,
    /// A password or passphrase.
    Secret {
        /// The secret itself. Never logged or shown.
        value: String,
        /// Save it in the OS keychain once it has worked.
        remember: bool,
    },
}

impl std::fmt::Debug for Answer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Yes => f.write_str("Yes"),
            Self::No => f.write_str("No"),
            Self::Secret { remember, .. } => write!(f, "Secret {{ remember: {remember} }}"),
        }
    }
}

/// Puts a question to the user; the answer arrives on the receiver.
pub type Ask = Arc<dyn Fn(Question) -> oneshot::Receiver<Answer> + Send + Sync>;

/// Asks and waits, up to [`ANSWER_TIMEOUT`]. `None` = no answer (closed or timed out).
pub(crate) async fn ask(ask: &Ask, question: Question) -> Option<Answer> {
    tokio::time::timeout(ANSWER_TIMEOUT, ask(question))
        .await
        .ok()?
        .ok()
}
