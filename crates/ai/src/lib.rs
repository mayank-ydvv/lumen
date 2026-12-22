//! AI help: Claude or a model on this computer. The only part of Lumen that sends what
//! someone typed or saw to a model.
//!
//! A question becomes a [`Prompt`] once, with secrets taken out. The person sees that text and
//! sends it, or doesn't. An [`Answer`] is text to read and a command to put at the prompt;
//! nothing here can run anything.

mod answer;
mod claude;
mod key;
mod ollama;
mod prompt;
mod redact;

pub use answer::Answer;
pub use claude::{ClaudeModel, ask as ask_claude, client as claude};
pub use key::KeyStore;
pub use ollama::{Ollama, PORT};
pub use prompt::{MAX_OUTPUT, Place, Prompt, Question, prompt};
pub use redact::{MARK, Redacted, redact};

/// Why there is no answer, for the person who asked.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum AiError {
    /// 401.
    #[error("Claude didn’t accept the API key. Check it in Settings → AI.")]
    WrongKey,
    /// 402.
    #[error("Your Anthropic account has no credit left. You can add some in the Claude Console.")]
    NoCredit,
    /// 429.
    #[error("Too many questions in a short time. Wait a minute, then send it again.")]
    TooMany,
    /// The service is overloaded or broken.
    #[error("Claude is busy right now. Try again in a moment.")]
    Busy,
    /// No connection.
    #[error("Can’t reach Claude. Check your internet connection.")]
    Offline,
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
