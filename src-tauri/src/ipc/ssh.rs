//! SSH: saved hosts, opening a host in a pane (built-in client or the system `ssh`),
//! answering the connection's questions, and forgetting keys and secrets.
//!
//! Hosts and accepted host keys are JSON rows in the settings store. Passwords and key
//! passphrases are only ever in the OS keychain, and only when the user ticks "remember".

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};

use lumen_pty::{PaneId, PtyManager, ShellCommand, SpawnOptions};
use lumen_ssh::{Answer, AuthMethod, KnownHosts, Question, Secrets, Target};
use lumen_storage::Store;
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::ipc::{Channel, InvokeResponseBody, JavaScriptChannelId};
use tauri::{AppHandle, State, Webview};
use tauri_specta::Event;
use tokio::sync::oneshot;

use super::IpcError;
use super::pty::{ChannelSink, SpawnedPane};

const HOSTS_KEY: &str = "ssh.hosts";
const KNOWN_KEY: &str = "ssh.knownHosts";
/// Most saved hosts.
const MAX_HOSTS: usize = 500;
/// Most questions waiting for an answer at once.
const MAX_PENDING: usize = 64;

/// How a saved host logs in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SshAuth {
    /// Keys in the running ssh-agent.
    Agent,
    /// A private key file.
    Key {
        /// Path; `~` = home.
        path: String,
    },
    /// The account password (asked for, or from the keychain).
    Password,
}

/// A saved SSH host.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SshHost {
    /// Stable id.
    pub id: String,
    /// Name shown in menus and on the tab.
    pub name: String,
    /// Host name or address.
    pub host: String,
    /// Port (22 by default).
    pub port: u16,
    /// Remote user; empty = the system `ssh` default (the built-in client needs one).
    #[serde(default)]
    pub user: String,
    /// How to log in.
    pub auth: SshAuth,
    /// Run the system's `ssh` in a local terminal instead (honours `~/.ssh/config`).
    #[serde(default)]
    pub system_ssh: bool,
}

impl SshHost {
    fn target(&self) -> Target {
        Target {
            host_id: self.id.clone(),
            host: self.host.clone(),
            port: self.port,
            user: self.user.clone(),
            auth: match &self.auth {
                SshAuth::Agent => AuthMethod::Agent,
                SshAuth::Key { path } => AuthMethod::Key {
                    path: PathBuf::from(path),
                },
                SshAuth::Password => AuthMethod::Password,
            },
        }
    }
}

/// Saved hosts plus what this system supports.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SshHosts {
    /// The hosts, in the user's order.
    pub hosts: Vec<SshHost>,
    /// Whether a system `ssh` was found.
    pub system_ssh: bool,
}

/// A question from a connecting pane, for the UI to show as a dialog.
#[derive(Debug, Clone, Serialize, Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct SshPrompt {
    /// Answer with `ssh_answer(id, …)`.
    pub id: u32,
    /// The pane asking.
    pub pane: PaneId,
    /// What is asked.
    pub question: SshQuestion,
}

/// See [`lumen_ssh::Question`].
#[derive(Debug, Clone, Serialize, Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SshQuestion {
    /// First connection: trust this key?
    TrustHost {
        /// Host.
        host: String,
        /// Port.
        port: u16,
        /// Key type.
        algorithm: String,
        /// `SHA256:…`.
        fingerprint: String,
    },
    /// Password for `user@host`.
    Password {
        /// `user@host`.
        account: String,
        /// The last one was wrong.
        retry: bool,
    },
    /// Passphrase for a key file.
    Passphrase {
        /// The key file.
        key: String,
        /// The last one was wrong.
        retry: bool,
    },
}

impl From<Question> for SshQuestion {
    fn from(q: Question) -> Self {
        match q {
            Question::TrustHost {
                host,
                port,
                algorithm,
                fingerprint,
            } => Self::TrustHost {
                host,
                port,
                algorithm,
                fingerprint,
            },
            Question::Password { account, retry } => Self::Password { account, retry },
            Question::Passphrase { key, retry } => Self::Passphrase { key, retry },
        }
    }
}

/// The user's reply to an [`SshPrompt`].
#[derive(Clone, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SshAnswer {
    /// Trust / go ahead.
    Yes,
    /// Cancel.
    No,
    /// A password or passphrase. Never logged.
    Secret {
        /// The secret.
        value: String,
        /// Save it in the OS keychain once it works.
        remember: bool,
    },
}

/// The OS keychain, or none (e.g. Linux without a Secret Service). May block briefly.
pub(crate) fn credential_store() -> Option<Arc<keyring_core::CredentialStore>> {
    let available = keyring::Entry::store_status().is_ok();
    available.then(keyring_core::get_default_store).flatten()
}

/// Open questions, and the keychain (opened on first use, off the main thread).
#[derive(Default)]
pub struct SshState {
    next: AtomicU32,
    pending: Mutex<HashMap<u32, oneshot::Sender<Answer>>>,
    secrets: OnceLock<Secrets>,
}

impl SshState {
    fn pending(&self) -> std::sync::MutexGuard<'_, HashMap<u32, oneshot::Sender<Answer>>> {
        self.pending.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The OS keychain, or none (e.g. Linux without a Secret Service). May block briefly.
    fn secrets(&self) -> Secrets {
        self.secrets
            .get_or_init(|| Secrets::new(credential_store()))
            .clone()
    }
}

/// Accepted host keys, in the settings store.
struct StoreKnown(Arc<Store>);

impl StoreKnown {
    fn all(&self) -> HashMap<String, String> {
        self.0.get(KNOWN_KEY).ok().flatten().unwrap_or_default()
    }
}

impl KnownHosts for StoreKnown {
    fn get(&self, host: &str, port: u16) -> Option<String> {
        self.all().remove(&format!("{host}:{port}"))
    }

    fn remember(&self, host: &str, port: u16, key: &str) {
        let mut all = self.all();
        all.insert(format!("{host}:{port}"), key.to_owned());
        let _ = self.0.put(KNOWN_KEY, &all);
    }
}

fn bad(code: &str, message: impl Into<String>) -> IpcError {
    IpcError {
        code: code.to_owned(),
        message: message.into(),
    }
}

fn load_hosts(store: &Store) -> Vec<SshHost> {
    store.get(HOSTS_KEY).ok().flatten().unwrap_or_default()
}

/// The system `ssh` program, if installed.
fn system_ssh() -> Option<PathBuf> {
    let exe = if cfg!(windows) { "ssh.exe" } else { "ssh" };
    let on_path = std::env::var_os("PATH")
        .into_iter()
        .flat_map(|p| std::env::split_paths(&p).collect::<Vec<_>>())
        .map(|dir| dir.join(exe))
        .find(|p| p.is_file());
    let fallback = if cfg!(windows) {
        std::env::var_os("SystemRoot")
            .map(|root| PathBuf::from(root).join(r"System32\OpenSSH\ssh.exe"))
    } else {
        Some(PathBuf::from("/usr/bin/ssh"))
    };
    on_path.or_else(|| fallback.filter(|p| p.is_file()))
}

fn validate(hosts: &[SshHost]) -> Result<(), IpcError> {
    if hosts.len() > MAX_HOSTS {
        return Err(bad("bad_host", format!("at most {MAX_HOSTS} hosts")));
    }
    let mut ids = std::collections::HashSet::new();
    for h in hosts {
        if h.id.is_empty() || !ids.insert(h.id.as_str()) {
            return Err(bad("bad_host", "host ids must be unique and non-empty"));
        }
        if !lumen_ssh::valid_host(&h.host) {
            return Err(bad(
                "bad_host",
                format!("“{}” isn't a valid host name", h.host),
            ));
        }
        if !lumen_ssh::valid_user(&h.user) || (!h.system_ssh && h.user.is_empty()) {
            return Err(bad(
                "bad_host",
                format!("{}: enter a valid user name", h.name),
            ));
        }
        if h.port == 0 {
            return Err(bad("bad_host", format!("{}: the port can't be 0", h.name)));
        }
    }
    Ok(())
}

/// The saved hosts.
///
/// # Errors
/// Never; a damaged row reads as no hosts.
#[tauri::command]
pub async fn ssh_hosts_get(store: State<'_, Arc<Store>>) -> Result<SshHosts, IpcError> {
    let hosts = load_hosts(&store);
    let system_ssh = tauri::async_runtime::spawn_blocking(|| system_ssh().is_some())
        .await
        .unwrap_or(false);
    Ok(SshHosts { hosts, system_ssh })
}

/// Replaces the saved hosts. Secrets of removed hosts are deleted from the keychain.
///
/// # Errors
/// `bad_host` for an invalid host name, user, port or duplicate id.
#[tauri::command]
pub async fn ssh_hosts_set(
    app: AppHandle,
    store: State<'_, Arc<Store>>,
    hosts: Vec<SshHost>,
) -> Result<(), IpcError> {
    validate(&hosts)?;
    let removed: Vec<String> = load_hosts(&store)
        .into_iter()
        .filter(|old| !hosts.iter().any(|h| h.id == old.id))
        .map(|h| h.id)
        .collect();
    store
        .put(HOSTS_KEY, &hosts)
        .map_err(|e| bad("storage", e.to_string()))?;
    if !removed.is_empty() {
        let secrets = keychain(&app).await;
        tauri::async_runtime::spawn_blocking(move || {
            for id in removed {
                secrets.forget_all(&id);
            }
        });
    }
    Ok(())
}

/// Opening a saved host in a new pane.
#[derive(Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SshOpenRequest {
    /// The saved host.
    pub host_id: String,
    /// Width in cells.
    pub cols: u16,
    /// Height in cells.
    pub rows: u16,
    /// Channel for the pane's output (`channel.toJSON()`).
    #[specta(type = String)]
    pub output: JavaScriptChannelId,
}

/// Opens a saved host in a new pane and returns at once; connecting, questions and errors
/// show in the pane. Uses the system `ssh` in a local terminal when the host says so.
///
/// # Errors
/// `unknown_host`, `no_system_ssh`, `bad_host`, or a pane that can't start.
#[tauri::command]
pub async fn ssh_open(
    app: AppHandle,
    webview: Webview,
    manager: State<'_, PtyManager>,
    store: State<'_, Arc<Store>>,
    request: SshOpenRequest,
) -> Result<SpawnedPane, IpcError> {
    let host = load_hosts(&store)
        .into_iter()
        .find(|h| h.id == request.host_id)
        .ok_or_else(|| bad("unknown_host", "that SSH host no longer exists"))?;
    let output: Channel<InvokeResponseBody> = request.output.channel_on(webview);
    let target = host.target();

    if host.system_ssh {
        let program = tauri::async_runtime::spawn_blocking(system_ssh)
            .await
            .ok()
            .flatten()
            .ok_or_else(|| bad("no_system_ssh", "no ssh program was found on this system"))?;
        let args = lumen_ssh::ssh_args(&target).map_err(|e| bad("bad_host", e.to_string()))?;
        let mut opts = SpawnOptions::default_shell(request.cols, request.rows);
        opts.command = args
            .into_iter()
            .fold(ShellCommand::new(program), ShellCommand::arg);
        let pane = manager.spawn(&opts, |pane| Arc::new(ChannelSink::new(pane, output, app)))?;
        return Ok(SpawnedPane {
            pane,
            shell: "ssh".to_owned(),
            integration: false,
        });
    }

    let secrets = keychain(&app).await;
    let runtime = tokio::runtime::Handle::current();
    let known: Arc<dyn KnownHosts> = Arc::new(StoreKnown(Arc::clone(&store)));
    let prompt_app = app.clone();
    // A remote shell may ship its own integration: standard OSC 133 / OSC 7 are accepted.
    let pane = manager.attach(
        lumen_pty::Trust::Plain,
        |pane, sink| {
            let ask = asker(prompt_app, pane);
            let deps = lumen_ssh::Deps {
                runtime,
                known,
                ask,
                secrets,
            };
            lumen_ssh::open(pane, sink, target, request.cols, request.rows, &deps)
        },
        |pane| Arc::new(ChannelSink::new(pane, output, app)),
    )?;
    Ok(SpawnedPane {
        pane,
        shell: "ssh".to_owned(),
        integration: false,
    })
}

/// Builds the question callback for one pane: registers the answer slot, then tells the UI.
fn asker(app: AppHandle, pane: PaneId) -> lumen_ssh::Ask {
    Arc::new(move |question: Question| {
        use tauri::Manager;
        let (tx, rx) = oneshot::channel();
        let state = app.state::<SshState>();
        let id = state.next.fetch_add(1, Ordering::Relaxed) + 1;
        {
            let mut pending = state.pending();
            // Answer slots whose question was abandoned (timed out) are dropped here.
            pending.retain(|_, sender| !sender.is_closed());
            if pending.len() >= MAX_PENDING {
                return rx; // dropping `tx` reads as "no answer"
            }
            pending.insert(id, tx);
        }
        let _ = SshPrompt {
            id,
            pane,
            question: question.into(),
        }
        .emit(&app);
        rx
    })
}

/// Answers a question shown by the UI. Unknown or already answered ids are ignored.
///
/// # Errors
/// Never.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn ssh_answer(ssh: State<'_, SshState>, id: u32, answer: SshAnswer) -> Result<(), IpcError> {
    if let Some(sender) = ssh.pending().remove(&id) {
        let _ = sender.send(match answer {
            SshAnswer::Yes => Answer::Yes,
            SshAnswer::No => Answer::No,
            SshAnswer::Secret { value, remember } => Answer::Secret { value, remember },
        });
    }
    Ok(())
}

/// Forgets the accepted key of `host:port`, so the next connection asks again.
///
/// # Errors
/// `storage` if the store can't be written.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn ssh_forget_host_key(
    store: State<'_, Arc<Store>>,
    host: String,
    port: u16,
) -> Result<(), IpcError> {
    let known = StoreKnown(Arc::clone(&store));
    let mut all = known.all();
    if all.remove(&format!("{host}:{port}")).is_some() {
        store
            .put(KNOWN_KEY, &all)
            .map_err(|e| bad("storage", e.to_string()))?;
    }
    Ok(())
}

/// Deletes a host's remembered password and passphrase from the keychain.
///
/// # Errors
/// Never.
#[tauri::command]
pub async fn ssh_forget_secrets(app: AppHandle, host_id: String) -> Result<(), IpcError> {
    let secrets = keychain(&app).await;
    let _ = tauri::async_runtime::spawn_blocking(move || secrets.forget_all(&host_id)).await;
    Ok(())
}

/// The keychain, opened off the async threads: the first access can block (on Linux it
/// opens a D-Bus connection).
async fn keychain(app: &AppHandle) -> Secrets {
    use tauri::Manager;
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || app.state::<SshState>().secrets())
        .await
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn host(id: &str, host_name: &str, user: &str) -> SshHost {
        SshHost {
            id: id.to_owned(),
            name: id.to_owned(),
            host: host_name.to_owned(),
            port: 22,
            user: user.to_owned(),
            auth: SshAuth::Agent,
            system_ssh: false,
        }
    }

    #[test]
    fn validation_rejects_option_like_and_duplicate_hosts() {
        assert!(validate(&[host("a", "example.com", "me")]).is_ok());
        assert!(validate(&[host("a", "-oProxyCommand=x", "me")]).is_err());
        assert!(validate(&[host("a", "example.com", "-l")]).is_err());
        assert!(validate(&[host("a", "example.com", "")]).is_err());
        assert!(validate(&[host("a", "x.com", "me"), host("a", "y.com", "me")]).is_err());
        let mut system = host("a", "example.com", "");
        system.system_ssh = true;
        assert!(
            validate(&[system]).is_ok(),
            "system ssh may use its default user"
        );
    }

    #[test]
    fn known_hosts_round_trip_through_the_store() {
        let store = Arc::new(Store::open_in_memory().unwrap());
        let known = StoreKnown(Arc::clone(&store));
        assert_eq!(known.get("h", 22), None);
        known.remember("h", 22, "ssh-ed25519 AAAA");
        assert_eq!(known.get("h", 22).as_deref(), Some("ssh-ed25519 AAAA"));
        assert_eq!(known.get("h", 2222), None);
    }

    #[test]
    fn hosts_parse_with_defaults() {
        let parsed: Vec<SshHost> = serde_json::from_str(
            r#"[{"id":"a","name":"A","host":"h","port":22,"auth":{"kind":"key","path":"~/.ssh/id"}}]"#,
        )
        .unwrap();
        assert_eq!(parsed[0].user, "");
        assert!(!parsed[0].system_ssh);
        assert_eq!(
            parsed[0].auth,
            SshAuth::Key {
                path: "~/.ssh/id".to_owned()
            }
        );
    }
}
