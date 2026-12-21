//! SSH client panes: connect with host-key checking (trust on first use), log in with the
//! ssh-agent, a key file or a password, and run a remote shell as a normal terminal pane.
//! Remembered passwords and passphrases live only in the OS keychain.
//!
//! Part of the Lumen core. See `CLAUDE.md` (section 6) for where this crate fits.

mod known;
mod prompt;
mod secrets;
mod session;
mod system;

pub use known::{KnownHosts, Verdict, fingerprint, openssh_line, verdict};
pub use prompt::{ANSWER_TIMEOUT, Answer, Ask, Question};
pub use secrets::{SERVICE, SecretKind, Secrets};
pub use session::{AuthMethod, Deps, SshError, Target, open};
pub use system::{ArgError, ssh_args, valid_host, valid_user};
