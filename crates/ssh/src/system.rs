//! "Use system ssh": the arguments for running the system's `ssh` in a local PTY, which
//! honours `~/.ssh/config`. Built only from a saved host, and checked so a host or user
//! value can never be read as an `ssh` option (`-oProxyCommand=…` would run a command).

use crate::{AuthMethod, Target};

/// Why a saved host can't be passed to `ssh`.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ArgError {
    /// The host name is empty or not a plain host name / address.
    #[error("“{0}” isn't a valid host name")]
    Host(String),
    /// The user name could be read as an option or contains odd characters.
    #[error("“{0}” isn't a valid user name")]
    User(String),
    /// The key path contains control characters.
    #[error("the key path contains control characters")]
    KeyPath,
}

fn plain(value: &str) -> bool {
    !value.starts_with('-') && !value.chars().any(|c| c.is_whitespace() || c.is_control())
}

/// Checks a host name or address (IPv6 in brackets or bare, with an optional `%zone`).
#[must_use]
pub fn valid_host(host: &str) -> bool {
    !host.is_empty()
        && host.len() <= 255
        && plain(host)
        && host
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '.' | '-' | '_' | ':' | '[' | ']' | '%'))
}

/// Checks a user name (empty = `ssh`'s default).
#[must_use]
pub fn valid_user(user: &str) -> bool {
    user.len() <= 128 && plain(user) && !user.contains('@')
}

/// `ssh` arguments for a saved host: `-p PORT [-l USER] [-i KEY] -- HOST`.
///
/// # Errors
/// When the host, user or key path fails the checks above.
pub fn ssh_args(target: &Target) -> Result<Vec<String>, ArgError> {
    if !valid_host(&target.host) {
        return Err(ArgError::Host(target.host.clone()));
    }
    if !valid_user(&target.user) {
        return Err(ArgError::User(target.user.clone()));
    }
    let mut args = vec!["-p".to_owned(), target.port.to_string()];
    if !target.user.is_empty() {
        args.extend(["-l".to_owned(), target.user.clone()]);
    }
    if let AuthMethod::Key { path } = &target.auth {
        let path = path.to_string_lossy();
        if path.chars().any(char::is_control) {
            return Err(ArgError::KeyPath);
        }
        // Passed as -i's own argument, so a leading '-' is still just a path.
        args.extend(["-i".to_owned(), path.into_owned()]);
    }
    args.extend(["--".to_owned(), target.host.clone()]);
    Ok(args)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target(host: &str, user: &str, auth: AuthMethod) -> Target {
        Target {
            host_id: "h".to_owned(),
            host: host.to_owned(),
            port: 2222,
            user: user.to_owned(),
            auth,
        }
    }

    #[test]
    fn builds_arguments_with_a_separator_before_the_host() {
        let args = ssh_args(&target("example.com", "alice", AuthMethod::Agent)).unwrap();
        assert_eq!(args, ["-p", "2222", "-l", "alice", "--", "example.com"]);
        let args = ssh_args(&target(
            "::1",
            "",
            AuthMethod::Key {
                path: "-weird/id_ed25519".into(),
            },
        ))
        .unwrap();
        assert_eq!(args, ["-p", "2222", "-i", "-weird/id_ed25519", "--", "::1"]);
    }

    #[test]
    fn refuses_values_that_could_be_options_or_commands() {
        for host in ["-oProxyCommand=touch x", "a b", "a;b", "", "a\nb", "$(x)"] {
            assert!(
                ssh_args(&target(host, "u", AuthMethod::Agent)).is_err(),
                "{host:?}"
            );
        }
        for user in ["-oX=y", "a b", "a@b", "a\tb"] {
            assert!(
                ssh_args(&target("h", user, AuthMethod::Agent)).is_err(),
                "{user:?}"
            );
        }
        assert!(
            ssh_args(&target(
                "h",
                "u",
                AuthMethod::Key {
                    path: "a\u{7}b".into()
                }
            ))
            .is_err()
        );
    }
}
