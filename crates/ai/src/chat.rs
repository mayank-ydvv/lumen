//! Every company but Anthropic answers in the form that `OpenAI` made common, so one small
//! client speaks to all of them. The key goes to the address of its own company only.

use crate::answer::{Answer, Reply, schema};
use crate::prompt::{Prompt, readable};
use crate::redact::redact;
use crate::service::{Company, Form};
use crate::{AiError, use_ring};
use reqwest::header::{AUTHORIZATION, HeaderMap, HeaderValue};
use reqwest::{Client, RequestBuilder, StatusCode, redirect::Policy};
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::Duration;

/// Room for thinking and the answer.
const MAX_TOKENS: u32 = 8_000;
/// Most of an answer that is read. `OpenRouter` describes hundreds of models at length.
const MAX_RESPONSE: usize = 8 * 1024 * 1024;
/// Most models that are offered.
const MAX_MODELS: usize = 1_000;

/// One company's service, with the person's own key.
#[derive(Clone)]
pub struct Chat {
    client: Client,
    company: Company,
    base: String,
}

impl std::fmt::Debug for Chat {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_tuple("Chat").field(&self.company).finish()
    }
}

#[derive(Deserialize)]
struct Models {
    data: Vec<Model>,
}

#[derive(Deserialize)]
struct Model {
    id: String,
    /// `OpenRouter`: what a request to it may hold.
    supported_parameters: Option<Vec<String>>,
    /// Mistral: what it can do.
    capabilities: Option<Capabilities>,
}

#[derive(Deserialize)]
struct Capabilities {
    #[serde(default = "yes")]
    completion_chat: bool,
}

fn yes() -> bool {
    true
}

impl Model {
    /// Whether it can answer a question in words. The lists also hold models that draw, speak
    /// or sort, and say so only in their names.
    fn answers(&self) -> bool {
        const OTHERS: [&str; 24] = [
            "embed",
            "tts",
            "audio",
            "whisper",
            "image",
            "imagen",
            "imagine",
            "veo",
            "lyria",
            "moderation",
            "realtime",
            "transcribe",
            "dall-e",
            "sora",
            "guard",
            "ocr",
            "rerank",
            "-live",
            "video",
            "voice",
            "davinci",
            "babbage",
            "robotics",
            "computer-use",
        ];
        let name = self.id.to_ascii_lowercase();
        let exact = |p: &Vec<String>| p.iter().any(|p| p == "structured_outputs");
        !OTHERS.iter().any(|other| name.contains(other))
            && self.supported_parameters.as_ref().is_none_or(exact)
            && self.capabilities.as_ref().is_none_or(|c| c.completion_chat)
            && self.id.len() <= 200
            && self.id.chars().all(|c| c.is_ascii_graphic())
    }
}

#[derive(Deserialize)]
struct Completion {
    #[serde(default)]
    model: String,
    choices: Vec<Choice>,
}

#[derive(Deserialize)]
struct Choice {
    message: Message,
    finish_reason: Option<String>,
}

#[derive(Deserialize)]
struct Message {
    content: Option<String>,
    refusal: Option<String>,
}

impl Chat {
    /// `company`'s service; `None` for Anthropic, which has its own client. Proxies and
    /// redirects are off, so nothing can lead the key elsewhere.
    ///
    /// # Errors
    /// Fails if the key can't be sent or the network library can't start.
    pub fn new(company: Company, key: &str) -> Result<Option<Self>, AiError> {
        let Some(base) = company.address() else {
            return Ok(None);
        };
        #[cfg(feature = "stand-in")]
        let base = &std::env::var("LUMEN_AI_STAND_IN").unwrap_or_else(|_| base.to_owned());
        Self::at(company, key, base).map(Some)
    }

    fn at(company: Company, key: &str, base: &str) -> Result<Self, AiError> {
        use_ring();
        let mut key =
            HeaderValue::from_str(&format!("Bearer {key}")).map_err(|_| AiError::Setup)?;
        key.set_sensitive(true);
        let client = Client::builder()
            .no_proxy()
            .redirect(Policy::none())
            .https_only(base.starts_with("https://"))
            .default_headers(HeaderMap::from_iter([(AUTHORIZATION, key)]))
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(180))
            .build()
            .map_err(|_| AiError::Setup)?;
        let base = base.to_owned();
        Ok(Self {
            client,
            company,
            base,
        })
    }

    /// The models this key may use, good and cheap ones first, then by name. Asking for them
    /// costs nothing and checks the key.
    ///
    /// O(n log n) in the models.
    ///
    /// # Errors
    /// Fails if the key isn't accepted or the service can't be reached.
    pub async fn models(&self) -> Result<Vec<String>, AiError> {
        if self.company == Company::OpenRouter {
            // Its list is open to everyone and says nothing about the key.
            self.fetch(self.get("/key")).await?;
        }
        let list = self.fetch(self.get("/models")).await?;
        let list: Models = serde_json::from_value(list).map_err(|_| AiError::Unusable)?;
        let models = list.data.into_iter().map(|mut m| {
            if let Some(short) = m.id.strip_prefix("models/") {
                m.id = short.to_owned();
            }
            m
        });
        let mut names: Vec<_> = models.filter(Model::answers).map(|m| m.id).collect();
        let preferred = self.company.preferred();
        let place = |name: &str| preferred.iter().position(|p| *p == name);
        names.sort_by_cached_key(|name| (place(name).unwrap_or(usize::MAX), name.clone()));
        names.dedup();
        names.truncate(MAX_MODELS);
        if names.is_empty() {
            return Err(AiError::NoModels(self.company));
        }
        Ok(names)
    }

    fn body(&self, model: &str, prompt: &Prompt) -> Value {
        let mut body = json!({
            "model": model,
            "messages": [
                { "role": "system", "content": prompt.system },
                { "role": "user", "content": prompt.message },
            ],
        });
        let limit = if self.company == Company::OpenAi {
            "max_completion_tokens"
        } else {
            "max_tokens"
        };
        body[limit] = MAX_TOKENS.into();
        match self.company.form(model) {
            Form::Exact => {
                let exact = json!({ "name": "answer", "strict": true, "schema": schema() });
                body["response_format"] = json!({ "type": "json_schema", "json_schema": exact });
            }
            Form::Json => body["response_format"] = json!({ "type": "json_object" }),
            Form::Asked => {}
        }
        if self.company == Company::OpenRouter {
            let mut provider = json!({ "require_parameters": true });
            // The free ones are often paid for with the text, and would not answer at all.
            if !(model.ends_with(":free") || model == "openrouter/free") {
                provider["data_collection"] = "deny".into();
            }
            body["provider"] = provider;
        }
        body
    }

    /// Sends the prompt. Dropping the future stops the request.
    ///
    /// # Errors
    /// Fails if the service can't be reached, refuses, or gives no usable answer.
    pub async fn ask(&self, model: &str, prompt: &Prompt) -> Result<Answer, AiError> {
        let request = self
            .client
            .post(format!("{}/chat/completions", self.base))
            .header("content-type", "application/json")
            .body(self.body(model, prompt).to_string());
        let reply = self.fetch(request).await?;
        let reply: Completion = serde_json::from_value(reply).map_err(|_| AiError::Unusable)?;
        let choice = reply.choices.into_iter().next().ok_or(AiError::Unusable)?;
        match choice.finish_reason.as_deref() {
            Some("length") => return Err(AiError::CutOff),
            Some("content_filter") => return Err(AiError::Declined),
            _ if choice.message.refusal.is_some_and(|r| !r.is_empty()) => {
                return Err(AiError::Declined);
            }
            _ => {}
        }
        let text = choice.message.content.unwrap_or_default();
        let answer: Reply = serde_json::from_str(unfenced(&text)).map_err(|_| AiError::Unusable)?;
        let by = if reply.model.is_empty() {
            model
        } else {
            &reply.model
        };
        answer.check(readable(by.strip_prefix("models/").unwrap_or(by), 80))
    }

    fn get(&self, path: &str) -> RequestBuilder {
        self.client.get(format!("{}{path}", self.base))
    }

    async fn fetch(&self, request: RequestBuilder) -> Result<Value, AiError> {
        let problem = |e: &reqwest::Error| {
            if e.is_timeout() {
                AiError::Timeout
            } else {
                AiError::Offline(self.company)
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
        let read = serde_json::from_slice(&body);
        if response.status() == StatusCode::OK {
            return read.map_err(|_| AiError::Unusable);
        }
        Err(self.refusal(response.status(), &read.unwrap_or_default()))
    }

    /// What a refused request means.
    fn refusal(&self, status: StatusCode, body: &Value) -> AiError {
        let said = message(body);
        let lower = said.to_lowercase();
        let code = body["error"]["code"].as_str().unwrap_or_default();
        match status.as_u16() {
            401 => AiError::WrongKey(self.company),
            // Google and xAI call a wrong key a bad request.
            400 if lower.contains("api key") => AiError::WrongKey(self.company),
            402 => AiError::NoCredit(self.company),
            429 if code == "insufficient_quota" => AiError::NoCredit(self.company),
            404 if lower.contains("model") => AiError::GoneModel(self.company),
            429 => AiError::TooMany,
            500..=599 => AiError::Busy(self.company),
            _ if said.is_empty() => AiError::Unusable,
            // Some repeat a part of what was sent.
            _ => AiError::Service(readable(&redact(said, None).text, 400)),
        }
    }
}

/// The sentence in an error, in the forms the companies use. Google puts it in a list.
fn message(body: &Value) -> &str {
    let body = body.get(0).unwrap_or(body);
    let error = &body["error"];
    [&error["message"], error, &body["message"], &body["detail"]]
        .into_iter()
        .find_map(Value::as_str)
        .unwrap_or_default()
}

/// The text without the three backticks that some models put around JSON.
fn unfenced(text: &str) -> &str {
    let text = text.trim();
    let inner = text
        .strip_prefix("```json")
        .or_else(|| text.strip_prefix("```"))
        .and_then(|t| t.strip_suffix("```"));
    inner.unwrap_or(text).trim()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::prompt::{Place, Question, prompt};
    use crate::testing::serve;
    use tokio::task::JoinHandle;

    const KEY: &str = "not-a-real-key";
    const GOOD: &str = r#"{"command":"ls","explanation":"Lists files."}"#;

    async fn server(
        company: Company,
        replies: Vec<(u16, String)>,
    ) -> (Chat, JoinHandle<Vec<String>>) {
        let (port, task) = serve(replies).await;
        let base = format!("http://127.0.0.1:{port}/v1");
        (Chat::at(company, KEY, &base).unwrap(), task)
    }

    fn wish() -> Prompt {
        let wish = "list files".to_owned();
        prompt(&Question::Command { wish }, &Place::default())
    }

    fn reply(content: &str, reason: &str) -> (u16, String) {
        let body = json!({ "model": "m-1", "choices": [
            { "message": { "role": "assistant", "content": content }, "finish_reason": reason } ]});
        (200, body.to_string())
    }

    fn others() -> impl Iterator<Item = Company> {
        Company::ALL.into_iter().filter(|c| c.address().is_some())
    }

    #[test]
    fn claude_has_its_own_client_and_the_others_their_own_address() {
        assert!(Chat::new(Company::Anthropic, KEY).unwrap().is_none());
        for company in others() {
            let chat = Chat::new(company, KEY).unwrap().unwrap();
            assert_eq!(Some(chat.base.as_str()), company.address());
            assert!(!format!("{chat:?}{:?}", chat.client).contains(KEY));
        }
        assert_eq!(
            Chat::new(Company::Google, "bad\nkey").err(),
            Some(AiError::Setup)
        );
    }

    #[tokio::test]
    async fn sends_exactly_what_was_shown() {
        let shown = wish();
        for company in others() {
            let model = company.preferred()[0];
            let (chat, task) = server(company, vec![reply(GOOD, "stop")]).await;
            let got = chat.ask(model, &shown).await.unwrap();
            assert_eq!(got.command.as_deref(), Some("ls"));
            assert_eq!(got.model, "m-1");

            let asked = task.await.unwrap();
            let (head, body) = asked[0].split_once("\r\n\r\n").unwrap();
            assert!(head.starts_with("POST /v1/chat/completions "));
            assert!(head.contains(&format!("authorization: Bearer {KEY}")));
            let mut body: Value = serde_json::from_str(body).unwrap();
            let fields = body.as_object_mut().unwrap();
            assert_eq!(fields.remove("model").unwrap(), model);
            let messages = fields.remove("messages").unwrap();
            assert_eq!(messages.as_array().unwrap().len(), 2);
            assert_eq!(messages[0]["content"], shown.system);
            assert_eq!(messages[1]["content"], shown.message);
            let limit = if company == Company::OpenAi {
                "max_completion_tokens"
            } else {
                "max_tokens"
            };
            assert_eq!(fields.remove(limit).unwrap(), MAX_TOKENS);
            let form = fields.remove("response_format").unwrap_or_default();
            let expected = match company {
                Company::DeepSeek => json!("json_object"),
                Company::Xai => Value::Null,
                _ => json!("json_schema"),
            };
            assert_eq!(form["type"], expected, "{company:?}");
            let provider = fields.remove("provider");
            assert_eq!(provider.is_some(), company == Company::OpenRouter);
            // Nothing else goes along that the person didn't see.
            assert!(fields.is_empty(), "{company:?}: {fields:?}");
        }
    }

    #[test]
    fn openrouter_may_not_keep_the_text_unless_the_model_is_free() {
        let chat = Chat::at(Company::OpenRouter, KEY, "http://127.0.0.1:1").unwrap();
        let rule = |model| chat.body(model, &wish())["provider"]["data_collection"].clone();
        assert_eq!(rule("openai/gpt-oss-120b"), "deny");
        assert_eq!(rule("some/model:free"), Value::Null);
        assert_eq!(rule("openrouter/free"), Value::Null);
    }

    #[test]
    fn the_instructions_describe_the_form_for_services_that_need_it() {
        let system = wish().system;
        for word in ["JSON", "command", "explanation"] {
            assert!(system.contains(word), "{word}");
        }
    }

    #[tokio::test]
    async fn offers_models_that_can_answer_the_good_ones_first() {
        let list = json!({ "data": [
            { "id": "models/gemini-embedding-2" }, { "id": "models/a-first" },
            { "id": "models/gemini-helium" }, { "id": "models/gemini-3.5-flash-lite" },
            { "id": "gemini-2.5-flash-image" }, { "id": "bad id" },
        ]});
        let (chat, _) = server(Company::Google, vec![(200, list.to_string())]).await;
        assert_eq!(
            chat.models().await.unwrap(),
            ["gemini-3.5-flash-lite", "gemini-helium", "a-first"]
        );

        let list = json!({ "data": [
            { "id": "plain", "supported_parameters": ["max_tokens"] },
            { "id": "exact", "supported_parameters": ["structured_outputs"] },
        ]});
        let replies = vec![(200, "{}".into()), (200, list.to_string())];
        let (chat, task) = server(Company::OpenRouter, replies).await;
        assert_eq!(chat.models().await.unwrap(), ["exact"]);
        assert!(task.await.unwrap()[0].starts_with("GET /v1/key "));

        let list = json!({ "data": [
            { "id": "sorts", "capabilities": { "completion_chat": false } },
            { "id": "talks", "capabilities": { "completion_chat": true } },
        ]});
        let (chat, _) = server(Company::Mistral, vec![(200, list.to_string())]).await;
        assert_eq!(chat.models().await.unwrap(), ["talks"]);

        let (chat, _) = server(Company::Groq, vec![(200, r#"{"data":[]}"#.into())]).await;
        assert_eq!(chat.models().await, Err(AiError::NoModels(Company::Groq)));
    }

    /// The bodies are what each company really sent for a made-up key.
    #[tokio::test]
    async fn a_wrong_key_is_recognised_at_every_company() {
        for (company, status, body) in [
            (
                Company::Google,
                400,
                r#"[{"error":{"code":400,"message":"Please pass a valid API key","status":"INVALID_ARGUMENT"}}]"#,
            ),
            (
                Company::OpenAi,
                401,
                r#"{"error":{"message":"Incorrect API key provided","code":"invalid_api_key"}}"#,
            ),
            (
                Company::Groq,
                401,
                r#"{"error":{"message":"Invalid API Key"}}"#,
            ),
            (
                Company::OpenRouter,
                401,
                r#"{"error":{"message":"Missing Authentication header","code":401}}"#,
            ),
            (Company::Mistral, 401, r#"{"detail":"Invalid API Key"}"#),
            (
                Company::DeepSeek,
                401,
                r#"{"error":{"message":"Authentication Fails"}}"#,
            ),
            (
                Company::Xai,
                400,
                r#"{"code":"invalid-argument","error":"Incorrect API key provided."}"#,
            ),
        ] {
            let (chat, _) = server(company, vec![(status, body.into()); 2]).await;
            let wrong = AiError::WrongKey(company);
            assert_eq!(chat.models().await, Err(wrong.clone()));
            assert_eq!(chat.ask("m", &wish()).await, Err(wrong.clone()));
            assert!(wrong.to_string().contains(company.name()));
        }
    }

    #[tokio::test]
    async fn problems_are_told_apart() {
        let company = Company::OpenAi;
        let error = |message: &str, code: &str| {
            json!({ "error": { "message": message, "code": code } }).to_string()
        };
        let secret = format!("no access for sk-proj-{}", "FAKEfake12345678");
        for (reply, expected) in [
            (reply(GOOD, "length"), AiError::CutOff),
            (reply(GOOD, "content_filter"), AiError::Declined),
            (reply("not json", "stop"), AiError::Unusable),
            (reply("", "stop"), AiError::Unusable),
            ((200, r#"{"choices":[]}"#.into()), AiError::Unusable),
            ((302, String::new()), AiError::Unusable),
            ((402, String::new()), AiError::NoCredit(company)),
            ((429, error("slow down", "rate")), AiError::TooMany),
            (
                (429, error("no money", "insufficient_quota")),
                AiError::NoCredit(company),
            ),
            (
                (404, error("The model x does not exist", "")),
                AiError::GoneModel(company),
            ),
            ((503, String::new()), AiError::Busy(company)),
            (
                (403, error(&secret, "")),
                AiError::Service("no access for [removed]".into()),
            ),
        ] {
            let (chat, _) = server(company, vec![reply]).await;
            assert_eq!(chat.ask("m", &wish()).await, Err(expected));
        }
        let nobody = Chat::at(company, KEY, "http://127.0.0.1:1").unwrap();
        assert_eq!(nobody.models().await, Err(AiError::Offline(company)));
    }

    #[test]
    fn marks_around_json_are_taken_off() {
        for text in ["{}", " {} \n", "```json\n{}\n```", "```\n{}\n```"] {
            assert_eq!(unfenced(text), "{}");
        }
    }
}
