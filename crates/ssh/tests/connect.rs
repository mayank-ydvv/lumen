//! SSH panes against an in-process `russh` server on 127.0.0.1, with an in-memory keychain:
//! no real hosts, no `~/.ssh`, no system keychain, no ssh-agent.
#![allow(
    missing_docs,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::unused_async_trait_impl,
    clippy::field_reassign_with_default,
    clippy::too_many_arguments
)]

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use lumen_pty::{Output, OutputSink, PaneId, PtyManager, Trust};
use lumen_ssh::{Answer, AuthMethod, Deps, KnownHosts, Question, SecretKind, Secrets, Target};
use russh::keys::{Algorithm, PrivateKey, PublicKey};
use russh::server::{self, Auth, Msg, Session};
use russh::{Channel, ChannelId};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};

const PASSWORD: &str = "hunter2";
const WAIT: Duration = Duration::from_secs(10);

fn random_key() -> PrivateKey {
    PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap()
}

// ---------- the test server ----------

#[derive(Clone)]
struct TestServer {
    allowed_key: Option<PublicKey>,
    sizes: Arc<Mutex<Vec<(u32, u32)>>>,
}

impl server::Handler for TestServer {
    type Error = russh::Error;

    async fn auth_password(&mut self, user: &str, password: &str) -> Result<Auth, Self::Error> {
        Ok(if user == "alice" && password == PASSWORD {
            Auth::Accept
        } else {
            Auth::reject()
        })
    }

    async fn auth_publickey(
        &mut self,
        user: &str,
        key: server::VerifiedPublicKey<'_>,
    ) -> Result<Auth, Self::Error> {
        let ok = user == "alice"
            && self
                .allowed_key
                .as_ref()
                .is_some_and(|k| k.key_data() == key.public_key.key_data());
        Ok(if ok { Auth::Accept } else { Auth::reject() })
    }

    async fn channel_open_session(
        &mut self,
        _channel: Channel<Msg>,
        reply: server::ChannelOpenHandle,
        _session: &mut Session,
    ) -> Result<(), Self::Error> {
        reply.accept().await;
        Ok(())
    }

    async fn pty_request(
        &mut self,
        _channel: ChannelId,
        _term: &str,
        cols: u32,
        rows: u32,
        _pw: u32,
        _ph: u32,
        _modes: &[(russh::Pty, u32)],
        _session: &mut Session,
    ) -> Result<(), Self::Error> {
        self.sizes.lock().unwrap().push((cols, rows));
        Ok(())
    }

    async fn shell_request(
        &mut self,
        channel: ChannelId,
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        session.data(channel, b"welcome to the test server\r\n".to_vec())?;
        Ok(())
    }

    async fn window_change_request(
        &mut self,
        _channel: ChannelId,
        cols: u32,
        rows: u32,
        _pw: u32,
        _ph: u32,
        _session: &mut Session,
    ) -> Result<(), Self::Error> {
        self.sizes.lock().unwrap().push((cols, rows));
        Ok(())
    }

    async fn data(
        &mut self,
        channel: ChannelId,
        data: &[u8],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        if data == b"exit\r" {
            session.exit_status_request(channel, 7)?;
            session.eof(channel)?;
            session.close(channel)?;
        } else {
            session.data(channel, data.to_vec())?;
        }
        Ok(())
    }
}

/// Starts a server on a free port; returns the port.
async fn serve(host_key: PrivateKey, handler: TestServer) -> u16 {
    let mut config = server::Config::default();
    config.inactivity_timeout = None;
    config.auth_rejection_time = Duration::ZERO;
    config.auth_rejection_time_initial = Some(Duration::ZERO);
    config.keys.push(host_key);
    let config = Arc::new(config);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        while let Ok((socket, _)) = listener.accept().await {
            let config = Arc::clone(&config);
            let handler = handler.clone();
            tokio::spawn(async move {
                if let Ok(session) = server::run_stream(config, socket, handler).await {
                    let _ = session.await;
                }
            });
        }
    });
    port
}

// ---------- the client side ----------

#[derive(Default)]
struct MemKnown(Mutex<HashMap<(String, u16), String>>);

impl KnownHosts for MemKnown {
    fn get(&self, host: &str, port: u16) -> Option<String> {
        self.0
            .lock()
            .unwrap()
            .get(&(host.to_owned(), port))
            .cloned()
    }
    fn remember(&self, host: &str, port: u16, key: &str) {
        self.0
            .lock()
            .unwrap()
            .insert((host.to_owned(), port), key.to_owned());
    }
}

enum Event {
    Out(Vec<u8>),
    Exit(Option<u32>),
}

struct Collector(UnboundedSender<Event>);

impl OutputSink for Collector {
    fn on_output(&self, out: Output) {
        let _ = self.0.send(Event::Out(out.data));
    }
    fn on_exit(&self, code: Option<u32>) {
        let _ = self.0.send(Event::Exit(code));
    }
}

/// A user who gives scripted answers and remembers what was asked.
struct User {
    asked: Arc<Mutex<Vec<Question>>>,
    script: Arc<Mutex<VecDeque<Answer>>>,
}

impl User {
    fn new(script: Vec<Answer>) -> Self {
        Self {
            asked: Arc::default(),
            script: Arc::new(Mutex::new(script.into())),
        }
    }

    fn ask(&self) -> lumen_ssh::Ask {
        let asked = Arc::clone(&self.asked);
        let script = Arc::clone(&self.script);
        Arc::new(move |q| {
            asked.lock().unwrap().push(q);
            let (tx, rx) = tokio::sync::oneshot::channel();
            let _ = tx.send(script.lock().unwrap().pop_front().unwrap_or(Answer::No));
            rx
        })
    }

    fn asked(&self) -> Vec<Question> {
        self.asked.lock().unwrap().clone()
    }
}

struct Pane {
    manager: PtyManager,
    id: PaneId,
    rx: UnboundedReceiver<Event>,
    text: String,
}

impl Pane {
    fn open(target: Target, deps: &Deps) -> Self {
        let manager = PtyManager::new();
        let (tx, rx) = unbounded_channel();
        let id = manager
            .attach(
                Trust::Plain,
                |id, sink| lumen_ssh::open(id, sink, target, 80, 24, deps),
                |_| Arc::new(Collector(tx)),
            )
            .unwrap();
        Self {
            manager,
            id,
            rx,
            text: String::new(),
        }
    }

    /// Waits until the output contains `needle`.
    async fn expect(&mut self, needle: &str) {
        let found = tokio::time::timeout(WAIT, async {
            while !self.text.contains(needle) {
                match self.rx.recv().await {
                    Some(Event::Out(bytes)) => {
                        self.manager.ack(self.id, bytes.len()).ok();
                        self.text.push_str(&String::from_utf8_lossy(&bytes));
                    }
                    Some(Event::Exit(_)) | None => return false,
                }
            }
            true
        })
        .await;
        assert_eq!(
            found,
            Ok(true),
            "never saw {needle:?}; output: {:?}",
            self.text
        );
    }

    /// Waits for the exit code.
    async fn exit(&mut self) -> Option<u32> {
        tokio::time::timeout(WAIT, async {
            loop {
                match self.rx.recv().await {
                    Some(Event::Out(bytes)) => {
                        self.text.push_str(&String::from_utf8_lossy(&bytes));
                    }
                    Some(Event::Exit(code)) => return code,
                    None => return None,
                }
            }
        })
        .await
        .expect("pane never exited")
    }
}

struct Setup {
    port: u16,
    sizes: Arc<Mutex<Vec<(u32, u32)>>>,
    known: Arc<MemKnown>,
    secrets: Secrets,
}

impl Setup {
    async fn new(allowed_key: Option<PublicKey>) -> Self {
        let sizes = Arc::default();
        let port = serve(
            random_key(),
            TestServer {
                allowed_key,
                sizes: Arc::clone(&sizes),
            },
        )
        .await;
        let store = keyring_core::sample::Store::new().unwrap();
        Self {
            port,
            sizes,
            known: Arc::default(),
            secrets: Secrets::new(Some(store)),
        }
    }

    fn target(&self, auth: AuthMethod) -> Target {
        Target {
            host_id: "test-host".to_owned(),
            host: "127.0.0.1".to_owned(),
            port: self.port,
            user: "alice".to_owned(),
            auth,
        }
    }

    fn deps(&self, user: &User) -> Deps {
        Deps {
            runtime: tokio::runtime::Handle::current(),
            known: Arc::clone(&self.known) as Arc<dyn KnownHosts>,
            ask: user.ask(),
            secrets: self.secrets.clone(),
        }
    }
}

fn secret(value: &str, remember: bool) -> Answer {
    Answer::Secret {
        value: value.to_owned(),
        remember,
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn password_login_trusts_a_new_host_then_runs_a_remote_shell() {
    let setup = Setup::new(None).await;
    let user = User::new(vec![Answer::Yes, secret(PASSWORD, true)]);
    let mut pane = Pane::open(setup.target(AuthMethod::Password), &setup.deps(&user));
    pane.expect("welcome to the test server").await;

    let asked = user.asked();
    assert!(
        matches!(&asked[0], Question::TrustHost { fingerprint, .. } if fingerprint.starts_with("SHA256:"))
    );
    assert!(matches!(&asked[1], Question::Password { retry: false, .. }));
    assert!(
        setup.known.get("127.0.0.1", setup.port).is_some(),
        "key remembered"
    );
    assert_eq!(
        setup
            .secrets
            .get("test-host", SecretKind::Password)
            .as_deref(),
        Some(PASSWORD)
    );

    pane.manager.write(pane.id, b"echo me").unwrap();
    pane.expect("echo me").await;
    pane.manager.resize(pane.id, 100, 30).unwrap();
    pane.manager.write(pane.id, b"exit\r").unwrap();
    assert_eq!(pane.exit().await, Some(7));
    let sizes = setup.sizes.lock().unwrap().clone();
    assert_eq!(sizes, [(80, 24), (100, 30)]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_known_host_and_remembered_password_ask_nothing() {
    let setup = Setup::new(None).await;
    let first = User::new(vec![Answer::Yes, secret(PASSWORD, true)]);
    let mut pane = Pane::open(setup.target(AuthMethod::Password), &setup.deps(&first));
    pane.expect("welcome").await;

    let again = User::new(vec![]);
    let mut pane = Pane::open(setup.target(AuthMethod::Password), &setup.deps(&again));
    pane.expect("welcome").await;
    assert!(again.asked().is_empty(), "asked {:?}", again.asked());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_changed_host_key_is_a_hard_stop() {
    let setup = Setup::new(None).await;
    let other = random_key();
    setup.known.remember(
        "127.0.0.1",
        setup.port,
        &lumen_ssh::openssh_line(other.public_key()),
    );
    let user = User::new(vec![Answer::Yes, secret(PASSWORD, false)]);
    let mut pane = Pane::open(setup.target(AuthMethod::Password), &setup.deps(&user));
    assert_eq!(pane.exit().await, Some(255));
    assert!(pane.text.contains("CHANGED"), "{}", pane.text);
    assert!(
        user.asked().is_empty(),
        "nothing may be asked: {:?}",
        user.asked()
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn declining_a_new_host_does_not_connect() {
    let setup = Setup::new(None).await;
    let user = User::new(vec![Answer::No]);
    let mut pane = Pane::open(setup.target(AuthMethod::Password), &setup.deps(&user));
    assert_eq!(pane.exit().await, Some(255));
    assert!(pane.text.contains("not trusted"), "{}", pane.text);
    assert_eq!(user.asked().len(), 1);
    assert!(setup.known.get("127.0.0.1", setup.port).is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn a_wrong_password_is_asked_again_and_not_remembered() {
    let setup = Setup::new(None).await;
    let user = User::new(vec![
        Answer::Yes,
        secret("nope", true),
        secret(PASSWORD, false),
    ]);
    let mut pane = Pane::open(setup.target(AuthMethod::Password), &setup.deps(&user));
    pane.expect("welcome").await;
    let asked = user.asked();
    assert!(matches!(asked[1], Question::Password { retry: false, .. }));
    assert!(matches!(asked[2], Question::Password { retry: true, .. }));
    assert_eq!(setup.secrets.get("test-host", SecretKind::Password), None);
}

#[tokio::test(flavor = "multi_thread")]
async fn an_encrypted_key_file_asks_for_its_passphrase() {
    let client_key = random_key();
    let setup = Setup::new(Some(client_key.public_key().clone())).await;
    let encrypted = client_key.encrypt(&mut rand::rng(), "open sesame").unwrap();
    let dir = std::env::temp_dir().join(format!("lumen-ssh-test-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("id_ed25519");
    std::fs::write(
        &path,
        encrypted
            .to_openssh(russh::keys::ssh_key::LineEnding::LF)
            .unwrap()
            .as_bytes(),
    )
    .unwrap();

    let user = User::new(vec![
        Answer::Yes,
        secret("wrong", false),
        secret("open sesame", true),
    ]);
    let mut pane = Pane::open(
        setup.target(AuthMethod::Key { path: path.clone() }),
        &setup.deps(&user),
    );
    pane.expect("welcome").await;
    let asked = user.asked();
    assert!(matches!(
        asked[1],
        Question::Passphrase { retry: false, .. }
    ));
    assert!(matches!(asked[2], Question::Passphrase { retry: true, .. }));
    assert_eq!(
        setup
            .secrets
            .get("test-host", SecretKind::Passphrase)
            .as_deref(),
        Some("open sesame")
    );
    std::fs::remove_dir_all(dir).ok();
}

#[tokio::test(flavor = "multi_thread")]
async fn typing_before_the_shell_is_up_is_dropped_and_closing_ends_the_pane() {
    let setup = Setup::new(None).await;
    let user = User::new(vec![Answer::Yes, secret(PASSWORD, false)]);
    let mut pane = Pane::open(setup.target(AuthMethod::Password), &setup.deps(&user));
    pane.manager.write(pane.id, b"too early").unwrap();
    pane.expect("welcome").await;
    pane.manager.write(pane.id, b"later").unwrap();
    pane.expect("later").await;
    assert!(!pane.text.contains("too early"));
    pane.manager.kill(pane.id).unwrap();
    assert_eq!(pane.exit().await, None);
}
