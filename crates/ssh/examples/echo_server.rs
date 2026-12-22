//! A throwaway SSH server on 127.0.0.1 for trying Lumen's SSH panes by hand, without a real
//! server, Remote Login or your `~/.ssh`. User `alice`, password `hunter2` or any key.
//! It echoes what you type and ends the session (exit status 0) on `exit`. A new host key is made on every
//! start, so restarting it is also how to see Lumen's "host key CHANGED" stop.
//!
//! `cargo run -p lumen-ssh --example echo_server -- 2222`
#![allow(
    missing_docs,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::unused_async_trait_impl
)]

use std::sync::Arc;

use russh::keys::{Algorithm, HashAlg, PrivateKey};
use russh::server::{self, Auth, Msg, Session, VerifiedPublicKey};
use russh::{Channel, ChannelId};

const PROMPT: &[u8] = b"\x1b[32malice@echo\x1b[0m:~$ ";

#[derive(Clone, Default)]
struct Echo {
    line: Vec<u8>,
}

impl server::Handler for Echo {
    type Error = russh::Error;

    async fn auth_password(&mut self, user: &str, password: &str) -> Result<Auth, Self::Error> {
        Ok(if user == "alice" && password == "hunter2" {
            Auth::Accept
        } else {
            Auth::reject()
        })
    }

    async fn auth_publickey(
        &mut self,
        user: &str,
        _key: VerifiedPublicKey<'_>,
    ) -> Result<Auth, Self::Error> {
        Ok(if user == "alice" {
            Auth::Accept
        } else {
            Auth::reject()
        })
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

    async fn shell_request(
        &mut self,
        channel: ChannelId,
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        let mut hello =
            b"Lumen echo server: whatever you type comes back. `exit` ends it.\r\n".to_vec();
        hello.extend_from_slice(PROMPT);
        session.data(channel, hello)?;
        Ok(())
    }

    async fn data(
        &mut self,
        channel: ChannelId,
        data: &[u8],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        for &byte in data {
            match byte {
                b'\r' => {
                    let line = String::from_utf8_lossy(&self.line).trim().to_owned();
                    self.line.clear();
                    if line == "exit" {
                        session.data(channel, b"\r\nlogout\r\n".to_vec())?;
                        session.exit_status_request(channel, 0)?;
                        session.eof(channel)?;
                        session.close(channel)?;
                        return Ok(());
                    }
                    let mut out = b"\r\n".to_vec();
                    if !line.is_empty() {
                        out.extend_from_slice(format!("echo: {line}\r\n").as_bytes());
                    }
                    out.extend_from_slice(PROMPT);
                    session.data(channel, out)?;
                }
                0x7f => {
                    if self.line.pop().is_some() {
                        session.data(channel, b"\x08 \x08".to_vec())?;
                    }
                }
                _ => {
                    self.line.push(byte);
                    session.data(channel, vec![byte])?;
                }
            }
        }
        Ok(())
    }
}

#[tokio::main(flavor = "multi_thread")]
async fn main() {
    let port: u16 = std::env::args()
        .nth(1)
        .map_or(2222, |p| p.parse().expect("port number"));
    let key = PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap();
    println!(
        "listening on 127.0.0.1:{port} (user alice, password hunter2 or any key)\nhost key {}",
        key.public_key().fingerprint(HashAlg::Sha256)
    );
    let mut config = server::Config::default();
    config.keys.push(key);
    let config = Arc::new(config);
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port))
        .await
        .expect("port free");
    while let Ok((socket, _)) = listener.accept().await {
        let config = Arc::clone(&config);
        tokio::spawn(async move {
            if let Ok(session) = server::run_stream(config, socket, Echo::default()).await {
                let _ = session.await;
            }
        });
    }
}
