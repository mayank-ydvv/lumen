//! An SSH connection running as a pane: connect, check the host key, log in, then a remote
//! shell in a PTY channel whose output goes through the pane's normal batcher.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use lumen_pty::flow::FlowGate;
use lumen_pty::{Fed, OutputFeed, OutputSink, PaneBackend, PaneId, PtyError, start_output};
use russh::client::{self, Handle};
use russh::keys::agent::client::AgentClient;
use russh::keys::{PrivateKeyWithHashAlg, PublicKeyOrCertificate, load_secret_key};
use russh::{ChannelMsg, Disconnect};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};
use tokio::sync::watch;
use tokio::task::AbortHandle;
use tokio::time::Instant;

use crate::known::{KnownHosts, Verdict, fingerprint, openssh_line, verdict};
use crate::prompt::{Answer, Ask, Question, ask};
use crate::secrets::{SecretKind, Secrets};

/// Give up connecting after this long.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// How often to retry queueing output while the UI is behind.
const BACKOFF: Duration = Duration::from_millis(2);
/// Password / passphrase attempts before giving up, as `ssh` does.
const ATTEMPTS: usize = 3;
/// Exit code reported when the connection failed (as `ssh` does).
const FAILED: u32 = 255;

/// How to log in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AuthMethod {
    /// Keys held by the running ssh-agent (`SSH_AUTH_SOCK`, or the Windows OpenSSH agent).
    Agent,
    /// A private key file (asks for its passphrase if it is encrypted).
    Key {
        /// Path to the key; `~` means the home folder.
        path: PathBuf,
    },
    /// The account password.
    Password,
}

/// Where to connect.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    /// The saved host's id (names keychain entries).
    pub host_id: String,
    /// Host name or address.
    pub host: String,
    /// Port.
    pub port: u16,
    /// Remote user.
    pub user: String,
    /// How to log in.
    pub auth: AuthMethod,
}

/// What an SSH pane needs from the app.
#[derive(Clone)]
pub struct Deps {
    /// The Tokio runtime the connection runs on.
    pub runtime: tokio::runtime::Handle,
    /// Accepted host keys.
    pub known: Arc<dyn KnownHosts>,
    /// Puts questions to the user.
    pub ask: Ask,
    /// The keychain.
    pub secrets: Secrets,
}

/// Why a connection ended early. Shown in the pane; never contains a secret.
#[derive(Debug, thiserror::Error)]
pub enum SshError {
    /// TCP or protocol failure.
    #[error("{0}")]
    Protocol(String),
    /// No answer from the server in time.
    #[error("timed out connecting to {0}")]
    Timeout(String),
    /// The server's key differs from the one accepted before.
    #[error(
        "the host key for {host} has CHANGED.\r\n  expected {expected}\r\n  received {received}\r\n\
         Someone may be intercepting the connection, or the server was reinstalled. Lumen will not \
         connect. If you know the key changed legitimately, forget the old key in Settings → SSH."
    )]
    HostKeyChanged {
        /// `host:port`.
        host: String,
        /// Fingerprint accepted before.
        expected: String,
        /// Fingerprint offered now.
        received: String,
    },
    /// The user didn't trust a new host key.
    #[error("host key not trusted, so not connected")]
    HostKeyRejected,
    /// The server refused every credential tried.
    #[error("authentication failed")]
    AuthFailed,
    /// Agent login chosen but no agent reachable.
    #[error("no ssh-agent is running ({0})")]
    NoAgent(String),
    /// The key file couldn't be used.
    #[error("can't use the key {path}: {reason}")]
    Key {
        /// The key file.
        path: String,
        /// Why.
        reason: String,
    },
    /// The user cancelled a prompt.
    #[error("cancelled")]
    Cancelled,
}

impl From<russh::Error> for SshError {
    fn from(e: russh::Error) -> Self {
        Self::Protocol(e.to_string())
    }
}

enum Cmd {
    Write(Vec<u8>),
    Resize(u16, u16),
    Close,
}

/// The pane side of an SSH connection.
struct SshPane {
    cmd: UnboundedSender<Cmd>,
    flow: Arc<FlowGate>,
    ready: Arc<AtomicBool>,
    exited: Arc<AtomicBool>,
    task: AbortHandle,
}

impl PaneBackend for SshPane {
    fn write(&self, data: &[u8]) -> lumen_pty::Result<()> {
        // Typing before the remote shell is up (during prompts) is dropped, not replayed.
        if !self.ready.load(Ordering::Acquire) {
            return Ok(());
        }
        self.cmd
            .send(Cmd::Write(data.to_vec()))
            .map_err(|_| PtyError::Io(std::io::ErrorKind::BrokenPipe.into()))
    }

    fn resize(&self, cols: u16, rows: u16) -> lumen_pty::Result<()> {
        let _ = self.cmd.send(Cmd::Resize(cols, rows));
        Ok(())
    }

    fn ack(&self, bytes: usize) {
        self.flow.ack(bytes);
    }

    fn has_exited(&self) -> bool {
        self.exited.load(Ordering::Acquire)
    }

    fn hang_up(&self) {
        self.flow.close();
        let _ = self.cmd.send(Cmd::Close);
    }

    fn force_kill(&self) {
        self.task.abort();
        self.exited.store(true, Ordering::Release);
    }
}

impl Drop for SshPane {
    fn drop(&mut self) {
        self.flow.close();
    }
}

/// Starts an SSH pane: returns at once, connecting in the background. Progress, prompts'
/// outcomes and errors are printed in the pane.
///
/// # Errors
/// If the pane's batcher thread can't start.
pub fn open(
    id: PaneId,
    sink: Arc<dyn OutputSink>,
    target: Target,
    cols: u16,
    rows: u16,
    deps: &Deps,
) -> lumen_pty::Result<Arc<dyn PaneBackend>> {
    let (feed, flow) = start_output(id, sink)?;
    let (tx, rx) = unbounded_channel();
    let ready = Arc::new(AtomicBool::new(false));
    let exited = Arc::new(AtomicBool::new(false));
    let task = deps.runtime.spawn(run(
        target,
        deps.clone(),
        Out { feed },
        rx,
        (cols, rows),
        Arc::clone(&ready),
        Arc::clone(&exited),
    ));
    Ok(Arc::new(SshPane {
        cmd: tx,
        flow,
        ready,
        exited,
        task: task.abort_handle(),
    }))
}

/// Output with backpressure: waits (without blocking the runtime) while the UI is behind.
struct Out {
    feed: OutputFeed,
}

impl Out {
    /// `false` once the pane is gone.
    async fn send(&self, mut data: Vec<u8>) -> bool {
        loop {
            match self.feed.try_send(data) {
                Fed::Sent => return true,
                Fed::Closed => return false,
                Fed::Full(back) => {
                    data = back;
                    tokio::time::sleep(BACKOFF).await;
                }
            }
        }
    }

    async fn note(&self, text: &str) {
        self.send(format!("\x1b[2m{text}\x1b[0m\r\n").into_bytes())
            .await;
    }

    async fn error(&self, text: &str) {
        self.send(format!("\x1b[31m✖ {text}\x1b[0m\r\n").into_bytes())
            .await;
    }
}

async fn run(
    target: Target,
    deps: Deps,
    out: Out,
    rx: UnboundedReceiver<Cmd>,
    size: (u16, u16),
    ready: Arc<AtomicBool>,
    exited: Arc<AtomicBool>,
) {
    let who = account(&target);
    out.note(&format!("Connecting to {who}:{}…", target.port))
        .await;
    let code = match session(&target, &deps, &out, rx, size, &ready).await {
        Ok(code) => code,
        Err(e) => {
            out.error(&e.to_string()).await;
            Some(FAILED)
        }
    };
    exited.store(true, Ordering::Release);
    out.feed.finish(code);
}

fn account(target: &Target) -> String {
    if target.user.is_empty() {
        target.host.clone()
    } else {
        format!("{}@{}", target.user, target.host)
    }
}

/// Checks the server's key against known hosts, asking the user about a new one.
struct HostCheck {
    host: String,
    port: u16,
    known: Arc<dyn KnownHosts>,
    ask: Ask,
    /// True while the user is reading the question.
    asking: Arc<watch::Sender<bool>>,
}

impl client::Handler for HostCheck {
    type Error = SshError;

    async fn check_server_key(&mut self, key: &PublicKeyOrCertificate) -> Result<bool, SshError> {
        let key = match key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key.clone(),
            PublicKeyOrCertificate::Certificate(cert) => cert.public_key().clone().into(),
        };
        match verdict(self.known.as_ref(), &self.host, self.port, &key) {
            Verdict::Trusted => Ok(true),
            Verdict::Changed { expected } => Err(SshError::HostKeyChanged {
                host: format!("{}:{}", self.host, self.port),
                expected,
                received: fingerprint(&key),
            }),
            Verdict::New => {
                let question = Question::TrustHost {
                    host: self.host.clone(),
                    port: self.port,
                    algorithm: key.algorithm().to_string(),
                    fingerprint: fingerprint(&key),
                };
                self.asking.send_replace(true);
                let answer = ask(&self.ask, question).await;
                self.asking.send_replace(false);
                if answer == Some(Answer::Yes) {
                    self.known
                        .remember(&self.host, self.port, &openssh_line(&key));
                    Ok(true)
                } else {
                    Err(SshError::HostKeyRejected)
                }
            }
        }
    }
}

/// Waits for `work`, at most `limit` without a question open: checking a fingerprint takes a
/// person longer than connecting may take. The clock starts again after an answer.
async fn in_time<T>(
    work: impl Future<Output = T>,
    asking: &watch::Sender<bool>,
    limit: Duration,
) -> Option<T> {
    let mut asking = asking.subscribe();
    let mut work = std::pin::pin!(work);
    let mut deadline = Instant::now() + limit;
    loop {
        let open = *asking.borrow_and_update();
        tokio::select! {
            done = &mut work => return Some(done),
            () = tokio::time::sleep_until(deadline), if !open => return None,
            _ = asking.changed() => deadline = Instant::now() + limit,
        }
    }
}

async fn session(
    target: &Target,
    deps: &Deps,
    out: &Out,
    mut rx: UnboundedReceiver<Cmd>,
    (cols, rows): (u16, u16),
    ready: &AtomicBool,
) -> Result<Option<u32>, SshError> {
    let config = Arc::new(client::Config {
        inactivity_timeout: None,
        keepalive_interval: Some(Duration::from_secs(30)),
        ..client::Config::default()
    });
    let asking = Arc::new(watch::Sender::new(false));
    let handler = HostCheck {
        host: target.host.clone(),
        port: target.port,
        known: Arc::clone(&deps.known),
        ask: Arc::clone(&deps.ask),
        asking: Arc::clone(&asking),
    };
    let address = (target.host.as_str(), target.port);
    let connect = client::connect(config, address, handler);
    let mut handle = in_time(connect, &asking, CONNECT_TIMEOUT)
        .await
        .ok_or_else(|| SshError::Timeout(format!("{}:{}", target.host, target.port)))??;

    authenticate(&mut handle, target, deps).await?;
    let channel = handle.channel_open_session().await?;
    channel
        .request_pty(false, "xterm-256color", cols.into(), rows.into(), 0, 0, &[])
        .await?;
    channel.request_shell(false).await?;
    ready.store(true, Ordering::Release);

    let mut channel = channel;
    let mut code = None;
    loop {
        tokio::select! {
            msg = channel.wait() => match msg {
                Some(ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. }) => {
                    if !out.send(data.to_vec()).await {
                        break;
                    }
                }
                Some(ChannelMsg::ExitStatus { exit_status }) => code = Some(exit_status),
                Some(ChannelMsg::Close) | None => break,
                Some(_) => {}
            },
            cmd = rx.recv() => match cmd {
                Some(Cmd::Write(bytes)) => channel.data_bytes(bytes).await?,
                Some(Cmd::Resize(c, r)) => channel.window_change(c.into(), r.into(), 0, 0).await?,
                Some(Cmd::Close) | None => {
                    let _ = channel.close().await;
                    break;
                }
            },
        }
    }
    let _ = handle.disconnect(Disconnect::ByApplication, "", "en").await;
    Ok(code)
}

async fn authenticate(
    handle: &mut Handle<HostCheck>,
    target: &Target,
    deps: &Deps,
) -> Result<(), SshError> {
    match &target.auth {
        AuthMethod::Agent => agent_login(handle, &target.user).await,
        AuthMethod::Key { path } => key_login(handle, target, path, deps).await,
        AuthMethod::Password => password_login(handle, target, deps).await,
    }
}

async fn agent_login(handle: &mut Handle<HostCheck>, user: &str) -> Result<(), SshError> {
    #[cfg(unix)]
    let mut agent = AgentClient::connect_env()
        .await
        .map_err(|e| SshError::NoAgent(e.to_string()))?;
    #[cfg(windows)]
    let mut agent = AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent")
        .await
        .map_err(|e| SshError::NoAgent(e.to_string()))?;
    let identities = agent
        .request_identities()
        .await
        .map_err(|e| SshError::NoAgent(e.to_string()))?;
    let hash = handle.best_supported_rsa_hash().await?.flatten();
    for identity in identities {
        let key = identity.public_key().into_owned();
        let result = handle
            .authenticate_publickey_with(user, key, hash, &mut agent)
            .await
            .map_err(|e| SshError::Protocol(e.to_string()))?;
        if result.success() {
            return Ok(());
        }
    }
    Err(SshError::AuthFailed)
}

fn expand_home(path: &Path) -> PathBuf {
    match path.strip_prefix("~") {
        Ok(rest) => std::env::home_dir().map_or_else(|| path.to_owned(), |home| home.join(rest)),
        Err(_) => path.to_owned(),
    }
}

/// Reads and (if needed) decrypts a key off the async threads: decryption is a slow KDF.
async fn load_key(
    path: PathBuf,
    passphrase: Option<String>,
) -> Result<russh::keys::PrivateKey, russh::keys::Error> {
    tokio::task::spawn_blocking(move || load_secret_key(path, passphrase.as_deref()))
        .await
        .unwrap_or(Err(russh::keys::Error::CouldNotReadKey))
}

async fn key_login(
    handle: &mut Handle<HostCheck>,
    target: &Target,
    path: &Path,
    deps: &Deps,
) -> Result<(), SshError> {
    let shown = path.display().to_string();
    let file = expand_home(path);
    let key_error = |reason: String| SshError::Key {
        path: shown.clone(),
        reason,
    };
    let mut key = match load_key(file.clone(), None).await {
        Ok(key) => Some(key),
        Err(russh::keys::Error::KeyIsEncrypted) => None,
        Err(e) => return Err(key_error(e.to_string())),
    };
    if key.is_none() {
        let saved = deps.secrets.get(&target.host_id, SecretKind::Passphrase);
        let mut retry = false;
        if let Some(saved) = saved {
            if let Ok(k) = load_key(file.clone(), Some(saved)).await {
                key = Some(k);
            } else {
                deps.secrets.forget(&target.host_id, SecretKind::Passphrase);
                retry = true;
            }
        }
        for _ in 0..ATTEMPTS {
            if key.is_some() {
                break;
            }
            let question = Question::Passphrase {
                key: shown.clone(),
                retry,
            };
            let Some(Answer::Secret { value, remember }) = ask(&deps.ask, question).await else {
                return Err(SshError::Cancelled);
            };
            match load_key(file.clone(), Some(value.clone())).await {
                Ok(k) => {
                    if remember {
                        let _ = deps
                            .secrets
                            .set(&target.host_id, SecretKind::Passphrase, &value);
                    }
                    key = Some(k);
                }
                Err(_) => retry = true,
            }
        }
    }
    let key = key.ok_or_else(|| key_error("wrong passphrase".to_owned()))?;
    let hash = handle.best_supported_rsa_hash().await?.flatten();
    let result = handle
        .authenticate_publickey(
            &target.user,
            PrivateKeyWithHashAlg::new(Arc::new(key), hash),
        )
        .await?;
    if result.success() {
        Ok(())
    } else {
        Err(SshError::AuthFailed)
    }
}

async fn password_login(
    handle: &mut Handle<HostCheck>,
    target: &Target,
    deps: &Deps,
) -> Result<(), SshError> {
    let mut retry = false;
    if let Some(saved) = deps.secrets.get(&target.host_id, SecretKind::Password) {
        if handle
            .authenticate_password(&target.user, saved)
            .await?
            .success()
        {
            return Ok(());
        }
        deps.secrets.forget(&target.host_id, SecretKind::Password);
        retry = true;
    }
    for _ in 0..ATTEMPTS {
        let question = Question::Password {
            account: account(target),
            retry,
        };
        let Some(Answer::Secret { value, remember }) = ask(&deps.ask, question).await else {
            return Err(SshError::Cancelled);
        };
        if handle
            .authenticate_password(&target.user, value.clone())
            .await?
            .success()
        {
            if remember {
                let _ = deps
                    .secrets
                    .set(&target.host_id, SecretKind::Password, &value);
            }
            return Ok(());
        }
        retry = true;
    }
    Err(SshError::AuthFailed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::sync::oneshot;

    /// Remembers nothing, so every host is new.
    struct Nobody;
    impl KnownHosts for Nobody {
        fn get(&self, _: &str, _: u16) -> Option<String> {
            None
        }
        fn remember(&self, _: &str, _: u16, _: &str) {}
    }

    const SHORT: Duration = Duration::from_millis(60);

    #[tokio::test]
    async fn reading_a_question_does_not_use_up_the_time_to_connect() {
        let asking = watch::Sender::new(false);
        let slow_reader = async {
            asking.send_replace(true);
            tokio::time::sleep(SHORT * 5).await;
            asking.send_replace(false);
            "connected"
        };
        assert_eq!(
            in_time(slow_reader, &asking, SHORT).await,
            Some("connected")
        );

        let silent_server = std::future::pending::<()>();
        assert_eq!(in_time(silent_server, &asking, SHORT).await, None);

        let silent_after_the_answer = async {
            asking.send_replace(true);
            tokio::time::sleep(SHORT).await;
            asking.send_replace(false);
            std::future::pending::<()>().await;
        };
        assert_eq!(in_time(silent_after_the_answer, &asking, SHORT).await, None);
    }

    #[tokio::test]
    async fn the_host_key_question_counts_as_a_question() {
        use client::Handler as _;
        let asking = Arc::new(watch::Sender::new(false));
        let seen = Arc::clone(&asking);
        let mut check = HostCheck {
            host: "h".to_owned(),
            port: 22,
            known: Arc::new(Nobody),
            ask: Arc::new(move |_| {
                assert!(*seen.borrow());
                let (tx, rx) = oneshot::channel();
                tx.send(Answer::Yes).unwrap();
                rx
            }),
            asking: Arc::clone(&asking),
        };
        let key =
            "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJdD7y3aLq454yWBdwLWbieU1ebz9/cu7/QEXn9OIeZJ"
                .parse::<russh::keys::PublicKey>()
                .unwrap();
        assert!(check.check_server_key(&key.into()).await.unwrap());
        assert!(!*asking.borrow());
    }

    #[test]
    fn a_leading_tilde_means_the_home_folder() {
        let home = std::env::home_dir().unwrap();
        assert_eq!(
            expand_home(Path::new("~/.ssh/id_ed25519")),
            home.join(".ssh/id_ed25519")
        );
        assert_eq!(expand_home(Path::new("/keys/~id")), Path::new("/keys/~id"));
        assert_eq!(expand_home(Path::new("~user/id")), Path::new("~user/id"));
    }
}
