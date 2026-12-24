//! AI help: a company's model with one's own key, or a model on this computer. The only part of Lumen that sends what
//! someone typed or saw to a model.
//!
//! A question becomes a [`Prompt`] once, with secrets taken out. The person sees that text and
//! sends it, or doesn't. An [`Answer`] is text to read and a command to put at the prompt;
//! nothing here can run anything.

mod answer;
mod chat;
mod claude;
mod key;
mod ollama;
mod prompt;
mod redact;
mod service;
#[cfg(test)]
mod testing;

pub use answer::Answer;
pub use chat::Chat;
pub use claude::{ClaudeModel, ask as ask_claude, check as check_claude, client as claude};
pub use key::KeyStore;
pub use ollama::{Ollama, PORT};
pub use prompt::{MAX_OUTPUT, Place, Prompt, Question, prompt};
pub use redact::{MARK, Redacted, redact};
pub use service::{Company, Pasted, read_key};

/// Why there is no answer, for the person who asked.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum AiError {
    /// 401.
    #[error("{} didn’t accept the API key. Check it in Settings → AI.", .0.name())]
    WrongKey(Company),
    /// 402.
    #[error("Your account at {} has no credit left. Add some there, or choose another model or company in Settings → AI.", .0.name())]
    NoCredit(Company),
    /// 429.
    #[error(
        "Too many questions for now. Wait a minute, then send it again. A free account may also have reached its limit for today."
    )]
    TooMany,
    /// The service is overloaded or broken.
    #[error("{} is busy right now. Try again in a moment.", .0.name())]
    Busy(Company),
    /// No connection.
    #[error("Can’t reach {}. Check your internet connection.", .0.name())]
    Offline(Company),
    /// The company doesn't have this model any more, or not for this key.
    #[error("{} doesn’t offer that model to you. Choose another one in Settings → AI.", .0.name())]
    GoneModel(Company),
    /// The key is good for no model that could answer.
    #[error("{} accepted the key but offers no model that can answer questions.", .0.name())]
    NoModels(Company),
    /// Nothing listens at Ollama's port.
    #[error("Ollama isn’t running on this computer. Start it, then try again.")]
    NoOllama,
    /// The model isn't installed here, or runs elsewhere.
    #[error("That model isn’t installed on this computer. Choose another one in Settings → AI.")]
    NoModel,
    /// It took too long.
    #[error("The answer took too long.")]
    Timeout,
    /// The model refused.
    #[error("The model declined to answer this. Try to put it another way.")]
    Declined,
    /// The answer reached its limit.
    #[error("The answer was cut off. Try a shorter question.")]
    CutOff,
    /// An answer Lumen can't show safely.
    #[error("The answer wasn’t usable. Sending it again can help.")]
    Unusable,
    /// The connection couldn't be set up.
    #[error("Lumen couldn’t set up the connection.")]
    Setup,
    /// What the service itself said.
    #[error("{0}")]
    Service(String),
}

/// `ring` for encryption, which Lumen already uses for SSH.
#[expect(
    deprecated,
    reason = "ring has no post-quantum key exchange; the alternative is a second crypto library (docs/QUESTIONS.md)"
)]
fn use_ring() {
    // An error means one is installed already.
    let _ = rustls::crypto::ring::default_provider().install_default();
}
