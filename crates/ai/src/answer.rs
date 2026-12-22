//! What comes back, checked before anyone sees it.

use crate::AiError;
use crate::prompt::readable;
use crate::redact::is_invisible;
use serde::Deserialize;
use serde_json::{Value, json};

const MAX_COMMAND: usize = 2_000;
const MAX_EXPLANATION: usize = 3_000;

/// An answer to show. The command is only ever put at the prompt, never run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Answer {
    /// One command line, if one helps.
    pub command: Option<String>,
    /// What it does, or why the command failed.
    pub explanation: String,
    /// The model that answered.
    pub model: String,
}

/// The answer as the model writes it.
#[derive(Debug, Deserialize)]
pub(crate) struct Reply {
    command: String,
    explanation: String,
}

/// The JSON schema of [`Reply`].
pub(crate) fn schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "command": { "type": "string" },
            "explanation": { "type": "string" },
        },
        "required": ["command", "explanation"],
        "additionalProperties": false,
    })
}

impl Reply {
    /// Refuses a command that isn't what it looks like: several lines, control characters, or
    /// characters nobody can see.
    pub(crate) fn check(self, model: String) -> Result<Answer, AiError> {
        let command = self.command.trim();
        if command.len() > MAX_COMMAND || command.chars().any(|c| c.is_control() || is_invisible(c))
        {
            return Err(AiError::Unusable);
        }
        let explanation = readable(&self.explanation, MAX_EXPLANATION);
        if command.is_empty() && explanation.is_empty() {
            return Err(AiError::Unusable);
        }
        Ok(Answer {
            command: (!command.is_empty()).then(|| command.to_owned()),
            explanation,
            model,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check(command: &str, explanation: &str) -> Result<Answer, AiError> {
        let reply = Reply {
            command: command.into(),
            explanation: explanation.into(),
        };
        reply.check("m".into())
    }

    #[test]
    fn only_plain_single_lines_pass() {
        assert_eq!(check(" ls \n", "x").unwrap().command.as_deref(), Some("ls"));
        assert_eq!(check("", "Not needed.").unwrap().command, None);
        for bad in [
            "ls\nrm x",
            "ls\rx",
            "ls \u{1b}[8m; rm x",
            "ls \u{202e}x",
            "l\u{200b}s",
        ] {
            assert_eq!(check(bad, "x"), Err(AiError::Unusable), "{bad:?}");
        }
        assert_eq!(check(&"x".repeat(3_000), "x"), Err(AiError::Unusable));
        assert_eq!(check("", " "), Err(AiError::Unusable));
        assert_eq!(check("ls", "a\u{1b}[31mb").unwrap().explanation, "ab");
    }
}
