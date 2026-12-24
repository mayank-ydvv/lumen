//! Claude, through Anthropic's SDK.

use crate::answer::{Answer, Reply, schema};
use crate::prompt::{Prompt, readable};
use crate::service::Company;
use crate::{AiError, use_ring};
use anthropic::types::beta::messages::{
    BetaEffortLevel, BetaFallbacksParam, BetaJsonOutputFormat, BetaMessage, BetaMessageParam,
    BetaOutputConfig, BetaStopReason, MessageCreateParams,
};
use anthropic::types::models::ModelListParams;
use anthropic::{ApiErrorKind, CallError, Client};
use std::time::Duration;

/// Room for thinking and the answer.
const MAX_TOKENS: i64 = 16_000;
const FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";

/// The models on offer.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum ClaudeModel {
    /// Claude Opus 5.6.
    #[default]
    Opus,
    /// Claude Sonnet 5.6.
    Sonnet,
    /// Claude Haiku 5.5.
    Haiku,
}

impl ClaudeModel {
    /// Its name in the API.
    #[must_use]
    pub const fn id(self) -> &'static str {
        match self {
            Self::Opus => "claude-opus-5-6",
            Self::Sonnet => "claude-sonnet-5-6",
            Self::Haiku => "claude-haiku-5-5",
        }
    }

    /// Its name for people.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Opus => "Claude Opus 5.6",
            Self::Sonnet => "Claude Sonnet 5.6",
            Self::Haiku => "Claude Haiku 5.5",
        }
    }

    /// Whether another Claude model may answer what a safety filter declined.
    #[must_use]
    pub const fn falls_back(self) -> bool {
        !matches!(self, Self::Haiku)
    }
}

/// A client with the person's own key. Nothing is read from the environment, so a key or an
/// address set there for another tool is never used.
///
/// # Errors
/// Fails if the key can't be sent or the system's certificates can't be read.
pub fn client(key: &str) -> Result<Client, AiError> {
    use_ring();
    Client::builder()
        .api_key(key)
        // The key goes to Anthropic and nowhere else.
        .max_redirects(0)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(180))
        .max_retries(1)
        .max_response_bytes(1024 * 1024)
        .build()
        .map_err(|_| AiError::Setup)
}

fn params(model: ClaudeModel, prompt: &Prompt) -> MessageCreateParams {
    let message = BetaMessageParam::user(prompt.message.as_str());
    let params = MessageCreateParams::new(model.id(), [message], MAX_TOKENS)
        .system(prompt.system)
        .output_config(
            BetaOutputConfig::new()
                .effort(BetaEffortLevel::Medium)
                .format(BetaJsonOutputFormat::new(schema())),
        );
    if model.falls_back() {
        params
            .add_beta(FALLBACK_BETA)
            .fallbacks(BetaFallbacksParam::Default)
    } else {
        params
    }
}

/// Whether the key works. Asking for the list of models costs nothing.
///
/// # Errors
/// Fails if Claude can't be reached or doesn't accept the key.
pub async fn check(client: &Client) -> Result<(), AiError> {
    let list = client.models().list(ModelListParams::new()).await;
    list.map(|_| ()).map_err(|e| problem(&e))
}

/// Sends the prompt. Dropping the future stops the request.
///
/// # Errors
/// Fails if Claude can't be reached, refuses, or gives no usable answer.
pub async fn ask(client: &Client, model: ClaudeModel, prompt: &Prompt) -> Result<Answer, AiError> {
    let message = client
        .beta()
        .messages()
        .create(params(model, prompt))
        .await
        .map_err(|e| problem(&e))?;
    read(&message)
}

fn read(message: &BetaMessage) -> Result<Answer, AiError> {
    match &message.stop_reason {
        Some(BetaStopReason::EndTurn | BetaStopReason::StopSequence) => {}
        Some(BetaStopReason::Refusal) => return Err(AiError::Declined),
        Some(BetaStopReason::MaxTokens | BetaStopReason::ModelContextWindowExceeded) => {
            return Err(AiError::CutOff);
        }
        _ => return Err(AiError::Unusable),
    }
    let reply: Reply = message.parse_output().map_err(|_| AiError::Unusable)?;
    let id = message.model.to_string();
    let name = [ClaudeModel::Opus, ClaudeModel::Sonnet, ClaudeModel::Haiku]
        .into_iter()
        .find(|m| m.id() == id)
        .map_or_else(|| readable(&id, 80), |m| m.name().to_owned());
    reply.check(name)
}

fn problem(error: &CallError) -> AiError {
    match error {
        CallError::Timeout(_) => AiError::Timeout,
        CallError::Connection(_) => AiError::Offline(Company::Anthropic),
        CallError::Decode(_) => AiError::Unusable,
        CallError::Api(e) => match e.kind() {
            ApiErrorKind::Authentication => AiError::WrongKey(Company::Anthropic),
            ApiErrorKind::PaymentRequired => AiError::NoCredit(Company::Anthropic),
            ApiErrorKind::RateLimit => AiError::TooMany,
            ApiErrorKind::Overloaded
            | ApiErrorKind::InternalServerError
            | ApiErrorKind::ServiceUnavailable
            | ApiErrorKind::GatewayTimeout => AiError::Busy(Company::Anthropic),
            // Such as too little credit, or an account that must not keep data for 30 days:
            // the API says it best.
            _ => e
                .message()
                .map_or(AiError::Unusable, |m| AiError::Service(readable(m, 400))),
        },
        _ => AiError::Setup,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::prompt::{Place, Question, prompt};
    use anthropic::transport::mock::MockHttpClient;
    use serde_json::{Value, json};

    fn wish() -> Prompt {
        let wish = "list files".to_owned();
        prompt(&Question::Command { wish }, &Place::default())
    }

    fn reply(stop: &str, model: &str, text: &str) -> Value {
        json!({
            "id": "msg_1", "type": "message", "role": "assistant", "model": model,
            "content": [{ "type": "text", "text": text }],
            "stop_reason": stop, "stop_sequence": null,
            "usage": { "input_tokens": 1, "output_tokens": 1 },
        })
    }

    const GOOD: &str = r#"{"command":"ls -l","explanation":"Lists files."}"#;

    async fn answer(status: u16, body: Value) -> Result<Answer, AiError> {
        let api = MockHttpClient::new();
        // Some errors are tried again, twice at most.
        for _ in 0..3 {
            api.push_json(status, body.clone());
        }
        ask(&api.client(), ClaudeModel::Opus, &wish()).await
    }

    #[tokio::test]
    async fn sends_exactly_what_was_shown() {
        let shown = wish();
        for model in [ClaudeModel::Opus, ClaudeModel::Sonnet, ClaudeModel::Haiku] {
            let api = MockHttpClient::new();
            api.push_json(200, reply("end_turn", model.id(), GOOD));
            let got = ask(&api.client(), model, &shown).await.unwrap();
            assert_eq!(got.model, model.name());
            assert_eq!(got.command.as_deref(), Some("ls -l"));

            assert_eq!(api.requests().len(), 1);
            let sent = api.last_request();
            let mut body = sent.json();
            let fields = body.as_object_mut().unwrap();
            assert_eq!(fields.remove("model").unwrap(), model.id());
            assert_eq!(fields.remove("system").unwrap(), shown.system);
            let messages = fields.remove("messages").unwrap();
            assert_eq!(messages.as_array().unwrap().len(), 1);
            let content = &messages[0]["content"];
            let text = content.as_str().or_else(|| content[0]["text"].as_str());
            assert_eq!(text, Some(shown.message.as_str()));
            fields.remove("max_tokens").unwrap();
            assert_eq!(fields.remove("output_config").unwrap()["effort"], "medium");
            let falls_back = fields.remove("fallbacks") == Some(json!("default"));
            assert_eq!(falls_back, model.falls_back());
            let beta = sent.header("anthropic-beta").unwrap_or_default();
            assert_eq!(beta.contains(FALLBACK_BETA), model.falls_back());
            // Nothing else goes along that the person didn't see.
            assert!(fields.is_empty(), "{fields:?}");
        }
    }

    #[tokio::test]
    async fn names_the_model_that_answered() {
        let got = answer(200, reply("end_turn", "claude-opus-4-8", GOOD)).await;
        assert_eq!(got.unwrap().model, "claude-opus-4-8");
    }

    #[tokio::test]
    async fn answers_without_a_result_say_why() {
        let model = ClaudeModel::Opus.id();
        for (stop, expected) in [
            ("refusal", AiError::Declined),
            ("max_tokens", AiError::CutOff),
            ("schema_enforcement_failed", AiError::Unusable),
            ("something_new", AiError::Unusable),
        ] {
            let got = answer(200, reply(stop, model, GOOD)).await;
            assert_eq!(got, Err(expected), "{stop}");
        }
        let got = answer(200, reply("end_turn", model, "not json")).await;
        assert_eq!(got, Err(AiError::Unusable));
    }

    #[tokio::test]
    async fn errors_say_what_to_do() {
        let error = |kind: &str, message: &str| json!({ "type": "error", "error": { "type": kind, "message": message } });
        for (status, expected) in [
            (401, AiError::WrongKey(Company::Anthropic)),
            (402, AiError::NoCredit(Company::Anthropic)),
            (429, AiError::TooMany),
            (529, AiError::Busy(Company::Anthropic)),
            (400, AiError::Service("Your credit is too low.".into())),
        ] {
            let body = error("x", "Your credit is too low.");
            let got = answer(status, body.clone()).await;
            assert_eq!(got, Err(expected.clone()), "{status}");
            let api = MockHttpClient::new();
            for _ in 0..3 {
                api.push_json(status, body.clone());
            }
            assert_eq!(check(&api.client()).await, Err(expected), "{status}");
        }
        let api = MockHttpClient::new();
        api.push_json(200, json!({ "data": [], "has_more": false }));
        assert_eq!(check(&api.client()).await, Ok(()));
    }

    #[test]
    fn the_client_ignores_the_environment_and_never_shows_the_key() {
        let client = client("sk-ant-fake").unwrap();
        assert_eq!(client.base_url(), "https://api.anthropic.com");
        assert!(!format!("{client:?}").contains("sk-ant-fake"));
        assert_eq!(super::client("bad\nkey").err(), Some(AiError::Setup));
    }
}
