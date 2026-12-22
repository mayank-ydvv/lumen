//! Models that run on this computer, through Ollama.
//!
//! Ollama can also pass questions on to models on its own servers, under the same address.
//! Those are left out: "on this computer" has to be true.

use crate::answer::{Answer, Reply, schema};
use crate::prompt::{Prompt, readable};
use crate::{AiError, use_ring};
use reqwest::{Client, RequestBuilder, StatusCode, redirect::Policy};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::time::Duration;

/// Where Ollama listens unless told otherwise.
pub const PORT: u16 = 11_434;
const MAX_RESPONSE: usize = 1024 * 1024;

/// Ollama on this computer.
#[derive(Debug, Clone)]
pub struct Ollama {
    client: Client,
    port: u16,
}

#[derive(Deserialize)]
struct Tags {
    models: Vec<Tag>,
}

#[derive(Deserialize)]
struct Tag {
    name: String,
    #[serde(default)]
    remote_host: String,
    #[serde(default)]
    remote_model: String,
}

impl Tag {
    fn runs_here(&self) -> bool {
        self.remote_host.is_empty() && self.remote_model.is_empty() && !named_cloud(&self.name)
    }
}

/// Ollama names its hosted models `x:cloud` or `x:120b-cloud`.
fn named_cloud(name: &str) -> bool {
    name.rsplit([':', '-'])
        .next()
        .is_some_and(|last| last.eq_ignore_ascii_case("cloud"))
}

#[derive(Deserialize)]
struct Chat {
    message: ChatMessage,
    #[serde(default)]
    done_reason: String,
    #[serde(default)]
    remote_host: String,
}

#[derive(Deserialize)]
struct ChatMessage {
    content: String,
}

#[derive(Deserialize)]
struct Failure {
    error: String,
}

impl Ollama {
    /// Ollama at a port of this computer. Proxies and redirects are off, so nothing can lead
    /// a request elsewhere.
    ///
    /// # Errors
    /// Fails if the network library can't start.
    pub fn new(port: u16) -> Result<Self, AiError> {
        use_ring();
        let client = Client::builder()
            .no_proxy()
            .redirect(Policy::none())
            .connect_timeout(Duration::from_secs(3))
            // A large model may take long to load.
            .timeout(Duration::from_secs(300))
            .build()
            .map_err(|_| AiError::Setup)?;
        Ok(Self { client, port })
    }

    fn url(&self, path: &str) -> String {
        format!("http://127.0.0.1:{}{path}", self.port)
    }

    /// Names of the installed models that run on this computer.
    ///
    /// # Errors
    /// Fails if Ollama isn't running.
    pub async fn models(&self) -> Result<Vec<String>, AiError> {
        let tags: Tags = fetch(self.client.get(self.url("/api/tags"))).await?;
        let here = tags.models.into_iter().filter(Tag::runs_here);
        Ok(here.map(|t| t.name).collect())
    }

    fn body(model: &str, prompt: &Prompt) -> Value {
        json!({
            "model": model,
            "messages": [
                { "role": "system", "content": prompt.system },
                { "role": "user", "content": prompt.message },
            ],
            "stream": false,
            "format": schema(),
            // Ollama would silently drop the start of a prompt longer than its window.
            "options": { "num_ctx": 8192, "num_predict": 2048 },
        })
    }

    /// Sends the prompt. Dropping the future stops the request.
    ///
    /// # Errors
    /// Fails if Ollama isn't running, the model isn't installed on this computer, or it gives
    /// no usable answer.
    pub async fn ask(&self, model: &str, prompt: &Prompt) -> Result<Answer, AiError> {
        // Asked every time: a name may have become a hosted model since it was chosen.
        if !self.models().await?.iter().any(|name| name == model) {
            return Err(AiError::NoModel);
        }
        let request = self
            .client
            .post(self.url("/api/chat"))
            .header("content-type", "application/json")
            .body(Self::body(model, prompt).to_string());
        let chat: Chat = fetch(request).await?;
        if !chat.remote_host.is_empty() {
            return Err(AiError::NoModel);
        }
        if chat.done_reason == "length" {
            return Err(AiError::CutOff);
        }
        let reply: Reply =
            serde_json::from_str(&chat.message.content).map_err(|_| AiError::Unusable)?;
        reply.check(readable(model, 80))
    }
}

async fn fetch<T: DeserializeOwned>(request: RequestBuilder) -> Result<T, AiError> {
    let problem = |e: &reqwest::Error| {
        if e.is_connect() {
            AiError::NoOllama
        } else if e.is_timeout() {
            AiError::Timeout
        } else {
            AiError::Unusable
        }
    };
    let mut response = request.send().await.map_err(|e| problem(&e))?;
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| problem(&e))? {
        body.extend_from_slice(&chunk);
        if body.len() > MAX_RESPONSE {
            return Err(AiError::Unusable);
        }
    }
    match response.status() {
        StatusCode::OK => serde_json::from_slice(&body).map_err(|_| AiError::Unusable),
        StatusCode::NOT_FOUND => Err(AiError::NoModel),
        _ => Err(
            serde_json::from_slice::<Failure>(&body).map_or(AiError::Unusable, |f| {
                AiError::Service(readable(&f.error, 400))
            }),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::prompt::{Place, Question, prompt};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;
    use tokio::task::JoinHandle;

    /// Answers one request after the other and returns what was asked.
    async fn server(replies: Vec<(u16, String)>) -> (Ollama, JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let task = tokio::spawn(async move {
            let mut asked = Vec::new();
            for (status, body) in replies {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut request = Vec::new();
                let mut buffer = [0; 4096];
                loop {
                    let n = socket.read(&mut buffer).await.unwrap();
                    request.extend_from_slice(&buffer[..n]);
                    let text = String::from_utf8_lossy(&request);
                    let Some((head, body)) = text.split_once("\r\n\r\n") else {
                        continue;
                    };
                    let length = head
                        .lines()
                        .find_map(|l| {
                            l.to_lowercase()
                                .strip_prefix("content-length: ")?
                                .parse()
                                .ok()
                        })
                        .unwrap_or(0);
                    if n == 0 || body.len() >= length {
                        break;
                    }
                }
                asked.push(String::from_utf8(request).unwrap());
                let head = format!(
                    "HTTP/1.1 {status} X\r\nlocation: http://127.0.0.1:1/\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                    body.len()
                );
                socket.write_all(head.as_bytes()).await.unwrap();
                socket.write_all(body.as_bytes()).await.unwrap();
            }
            asked
        });
        (Ollama::new(port).unwrap(), task)
    }

    fn wish() -> Prompt {
        let wish = "list files".to_owned();
        prompt(&Question::Command { wish }, &Place::default())
    }

    fn tags() -> (u16, String) {
        let models = json!({ "models": [
            { "name": "llama3.2:latest" },
            { "name": "gemma4:cloud" },
            { "name": "gpt-oss:120b-cloud" },
            { "name": "mine:latest", "remote_host": "https://ollama.com", "remote_model": "x" },
            { "name": "cloudy:7b", "remote_host": "" },
        ]});
        (200, models.to_string())
    }

    fn chat(content: &str, reason: &str) -> (u16, String) {
        let body = json!({ "model": "llama3.2:latest", "done": true, "done_reason": reason,
            "message": { "role": "assistant", "content": content } });
        (200, body.to_string())
    }

    const GOOD: &str = r#"{"command":"ls","explanation":"Lists files."}"#;

    #[tokio::test]
    async fn only_models_on_this_computer_are_offered() {
        let (ollama, _) = server(vec![tags()]).await;
        assert_eq!(
            ollama.models().await.unwrap(),
            ["llama3.2:latest", "cloudy:7b"]
        );
    }

    #[tokio::test]
    async fn sends_exactly_what_was_shown() {
        let shown = wish();
        let (ollama, task) = server(vec![tags(), chat(GOOD, "stop")]).await;
        let got = ollama.ask("llama3.2:latest", &shown).await.unwrap();
        assert_eq!(
            (got.command.as_deref(), got.model.as_str()),
            (Some("ls"), "llama3.2:latest")
        );
        let asked = task.await.unwrap();
        let sent: Value = serde_json::from_str(asked[1].split_once("\r\n\r\n").unwrap().1).unwrap();
        assert_eq!(sent, Ollama::body("llama3.2:latest", &shown));
        assert_eq!(sent["messages"][0]["content"], shown.system);
        assert_eq!(sent["messages"][1]["content"], shown.message);
    }

    #[tokio::test]
    async fn hosted_or_missing_models_get_no_question() {
        for model in ["gemma4:cloud", "mine:latest", "gone:latest", ""] {
            let (ollama, task) = server(vec![tags()]).await;
            assert_eq!(ollama.ask(model, &wish()).await, Err(AiError::NoModel));
            assert_eq!(task.await.unwrap().len(), 1, "only the list was asked for");
        }
    }

    #[tokio::test]
    async fn problems_are_told_apart() {
        let long = "x".repeat(MAX_RESPONSE + 1);
        for (reply, expected) in [
            (chat(GOOD, "length"), AiError::CutOff),
            (chat("not json", "stop"), AiError::Unusable),
            ((200, long), AiError::Unusable),
            ((302, String::new()), AiError::Unusable),
            ((404, "{}".into()), AiError::NoModel),
            (
                (500, r#"{"error":"no memory"}"#.into()),
                AiError::Service("no memory".into()),
            ),
        ] {
            let (ollama, _) = server(vec![tags(), reply]).await;
            assert_eq!(ollama.ask("llama3.2:latest", &wish()).await, Err(expected));
        }
        // Nothing listens on port 1.
        assert_eq!(
            Ollama::new(1).unwrap().models().await,
            Err(AiError::NoOllama)
        );
    }
}
