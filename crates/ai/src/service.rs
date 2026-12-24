//! The companies whose AI can be used with one's own key, and how to tell whose key it is.
//!
//! Addresses and forms were read in each company's own documents on 2026-12-24.

/// A company that answers over the internet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Company {
    /// Claude.
    Anthropic,
    /// Gemini.
    Google,
    /// The makers of `ChatGPT`.
    OpenAi,
    /// Groq (not Grok).
    Groq,
    /// Passes questions on to many other companies.
    OpenRouter,
    /// Mistral.
    Mistral,
    /// `DeepSeek`.
    DeepSeek,
    /// Grok.
    Xai,
}

/// How a model is told to answer in Lumen's form. What comes back is checked either way.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Form {
    /// The service holds the model to the exact form.
    Exact,
    /// The service only promises some JSON; the instructions describe the form.
    Json,
    /// Only the instructions ask for it.
    Asked,
}

/// Groq holds only these models to an exact form.
const GROQ_EXACT: [&str; 3] = [
    "openai/gpt-oss-20b",
    "openai/gpt-oss-120b",
    "qwen/qwen3.8-27b",
];

impl Company {
    /// All of them.
    pub const ALL: [Self; 8] = [
        Self::Anthropic,
        Self::Google,
        Self::OpenAi,
        Self::Groq,
        Self::OpenRouter,
        Self::Mistral,
        Self::DeepSeek,
        Self::Xai,
    ];

    /// Its name for people.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Anthropic => "Claude",
            Self::Google => "Google Gemini",
            Self::OpenAi => "OpenAI",
            Self::Groq => "Groq",
            Self::OpenRouter => "OpenRouter",
            Self::Mistral => "Mistral",
            Self::DeepSeek => "DeepSeek",
            Self::Xai => "xAI (Grok)",
        }
    }

    /// Names its key in the keychain. Never change one: the key would be lost.
    pub(crate) const fn account(self) -> &'static str {
        match self {
            Self::Anthropic => "anthropic",
            Self::Google => "google",
            Self::OpenAi => "openai",
            Self::Groq => "groq",
            Self::OpenRouter => "openrouter",
            Self::Mistral => "mistral",
            Self::DeepSeek => "deepseek",
            Self::Xai => "xai",
        }
    }

    /// Where it answers in the form that `OpenAI` made common; `None` for Claude, which has
    /// its own.
    pub(crate) const fn address(self) -> Option<&'static str> {
        Some(match self {
            Self::Anthropic => return None,
            Self::Google => "https://generativelanguage.googleapis.com/v1beta/openai",
            Self::OpenAi => "https://api.openai.com/v1",
            Self::Groq => "https://api.groq.com/openai/v1",
            Self::OpenRouter => "https://openrouter.ai/api/v1",
            Self::Mistral => "https://api.mistral.ai/v1",
            Self::DeepSeek => "https://api.deepseek.com",
            Self::Xai => "https://api.grok.com/v1",
        })
    }

    /// Models that do well and cost little, the best choice first.
    pub(crate) const fn preferred(self) -> &'static [&'static str] {
        match self {
            Self::Anthropic => &[],
            Self::Google => &["gemini-3.5-flash-lite", "gemini-helium"],
            Self::OpenAi => &["gpt-6-luna", "gpt-6.2-sol"],
            Self::Groq => &["openai/gpt-oss-120b", "openai/gpt-oss-20b"],
            Self::OpenRouter => &["openai/gpt-oss-120b", "openrouter/free"],
            Self::Mistral => &["mistral-small-latest", "ministral-8b-latest"],
            Self::DeepSeek => &["deepseek-flash"],
            Self::Xai => &["grok-4.3", "grok-4.7"],
        }
    }

    pub(crate) fn form(self, model: &str) -> Form {
        match self {
            Self::Groq if GROQ_EXACT.contains(&model) => Form::Exact,
            Self::Groq | Self::DeepSeek => Form::Json,
            Self::Xai => Form::Asked,
            _ => Form::Exact,
        }
    }

    /// Whose key starts like this. Only what no other company uses: a bare `sk-` is given out
    /// by several.
    fn of_key(key: &str) -> Option<Self> {
        const STARTS: [(&str, Company); 9] = [
            ("sk-ant-", Company::Anthropic),
            ("AQ.", Company::Google),
            ("AIza", Company::Google),
            ("sk-proj-", Company::OpenAi),
            ("sk-svcacct-", Company::OpenAi),
            ("sk-admin-", Company::OpenAi),
            ("sk-or-", Company::OpenRouter),
            ("gsk_", Company::Groq),
            ("xai-", Company::Xai),
        ];
        let found = STARTS.iter().find(|(start, _)| key.starts_with(start));
        found.map(|(_, company)| *company)
    }

    /// Whose key a setting with this name holds, such as `MISTRAL_API_KEY`.
    fn of_name(name: &str) -> Option<Self> {
        const NAMES: [(&str, Company); 12] = [
            ("ANTHROPIC", Company::Anthropic),
            ("CLAUDE", Company::Anthropic),
            ("GEMINI", Company::Google),
            ("GOOGLE", Company::Google),
            // Before OpenAI, whose name is often part of a longer one.
            ("OPENROUTER", Company::OpenRouter),
            ("OPEN_ROUTER", Company::OpenRouter),
            ("GROQ", Company::Groq),
            ("MISTRAL", Company::Mistral),
            ("DEEPSEEK", Company::DeepSeek),
            ("XAI", Company::Xai),
            ("GROK", Company::Xai),
            ("OPENAI", Company::OpenAi),
        ];
        let name = name.to_ascii_uppercase();
        let found = NAMES.iter().find(|(part, _)| name.contains(part));
        found.map(|(_, company)| *company)
    }
}

/// What was pasted, looked at without asking anyone.
#[derive(Clone, PartialEq, Eq)]
pub struct Pasted {
    /// The key itself.
    pub key: String,
    /// Whose it is; `None` if that can't be told for sure.
    pub company: Option<Company>,
}

impl std::fmt::Debug for Pasted {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let mut shown = f.debug_struct("Pasted");
        shown
            .field("company", &self.company)
            .finish_non_exhaustive()
    }
}

/// Longest key that is taken.
pub(crate) const MAX_KEY: usize = 512;

/// Whether this can be a key: one word of visible characters.
pub(crate) fn is_key(text: &str) -> bool {
    !text.is_empty() && text.len() <= MAX_KEY && text.chars().all(|c| c.is_ascii_graphic())
}

/// Reads a key, or a line of an `.env` file that sets one. `None` if there is no key in it.
/// The key's own start counts more than the name of the setting.
///
/// O(n) in the text.
#[must_use]
pub fn read_key(text: &str) -> Option<Pasted> {
    let text = text.trim();
    let text = text.strip_prefix("$env:").unwrap_or(text);
    let (name, value) = match text.split_once(['=', ':']) {
        // A key can hold `=`, so what stands before it has to look like a name.
        Some((name, value)) if Company::of_key(text).is_none() => match setting(name) {
            Some(name) => (Some(name), value),
            None => (None, text),
        },
        _ => (None, text),
    };
    let key = unquoted(value);
    // Shorter than any real one: more likely something half typed.
    if key.len() < 16 || !is_key(key) || key.contains(['"', '\'']) {
        return None;
    }
    Some(Pasted {
        key: key.to_owned(),
        company: Company::of_key(key).or_else(|| Company::of_name(name?)),
    })
}

/// The name in front of a value: `export NAME`, `set NAME`, `$env:NAME` or `"NAME"`.
fn setting(text: &str) -> Option<&str> {
    let mut name = text.trim();
    for word in ["export ", "set ", "setx "] {
        name = name.strip_prefix(word).unwrap_or(name).trim_start();
    }
    let name = name.trim_matches(['"', '\'']);
    let plain = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-';
    (!name.is_empty() && name.len() <= 64 && name.chars().all(plain)).then_some(name)
}

/// A value without its quotes, a comma after it, or a comment.
fn unquoted(value: &str) -> &str {
    let value = value.trim();
    for quote in ['"', '\''] {
        if let Some(rest) = value.strip_prefix(quote) {
            return rest.split(quote).next().unwrap_or(rest).trim();
        }
    }
    let value = value.split(" #").next().unwrap_or(value);
    value.trim().trim_end_matches([',', ';'])
}

#[cfg(test)]
mod tests {
    use super::*;

    const REST: &str = "FAKEfake1234567890abcdefFAKE";

    #[test]
    fn a_key_says_whose_it_is() {
        for (start, company) in [
            ("sk-ant-api03-", Company::Anthropic),
            ("AQ.", Company::Google),
            ("AIza", Company::Google),
            ("sk-proj-", Company::OpenAi),
            ("sk-svcacct-", Company::OpenAi),
            ("sk-or-v1-", Company::OpenRouter),
            ("gsk_", Company::Groq),
            ("xai-", Company::Xai),
        ] {
            let key = format!("{start}{REST}");
            let found = read_key(&format!("  {key}\n")).unwrap();
            assert_eq!((found.key.as_str(), found.company), (&*key, Some(company)));
        }
    }

    #[test]
    fn an_unclear_key_is_not_guessed() {
        for key in [format!("sk-{REST}"), REST.to_owned()] {
            for text in [key.clone(), format!("LLM_API_KEY={key}")] {
                let found = read_key(&text).unwrap();
                assert_eq!((found.key, found.company), (key.clone(), None));
            }
        }
    }

    #[test]
    fn the_name_of_a_setting_helps() {
        let key = format!("sk-{REST}");
        for (line, company) in [
            (format!("DEEPSEEK_API_KEY={key}"), Company::DeepSeek),
            (format!("export OPENAI_API_KEY=\"{key}\""), Company::OpenAi),
            (format!("MISTRAL_API_KEY='{REST}' # mine"), Company::Mistral),
            (format!("  \"mistralKey\": \"{REST}\","), Company::Mistral),
            (format!("OPENROUTER_OPENAI_KEY={key}"), Company::OpenRouter),
            // The key itself counts more than the name.
            (format!("OPENAI_API_KEY=gsk_{REST}"), Company::Groq),
            (format!("LLM_API_KEY = AQ.{REST}"), Company::Google),
            (format!("$env:GROQ_API_KEY = \"{key}\""), Company::Groq),
        ] {
            let found = read_key(&line).unwrap();
            assert_eq!(found.company, Some(company), "{line}");
            assert!(found.key.ends_with("FAKE"), "{line}: {}", found.key);
        }
        let odd = format!("curl(key=\"{key}\")");
        assert_eq!(read_key(&odd), None, "not understood, so not half taken");
    }

    #[test]
    fn a_key_may_hold_signs_that_separate_names() {
        let key = format!("AQ.{REST}=:x=");
        assert_eq!(read_key(&key).unwrap().key, key);
    }

    #[test]
    fn what_cannot_be_a_key_is_refused() {
        let long = "x".repeat(MAX_KEY + 1);
        for text in [
            "",
            " ",
            "sk-ant-",
            "two words that are long",
            "GEMINI_API_KEY=",
            &long,
        ] {
            assert_eq!(read_key(text), None, "{text:?}");
        }
        assert_eq!(read_key(&format!("schlüssel{REST}")), None);
    }

    #[test]
    fn a_key_never_shows_in_logs() {
        let shown = format!("{:?}", read_key(&format!("AQ.{REST}")));
        assert!(
            shown.contains("Google") && !shown.contains("FAKE"),
            "{shown}"
        );
    }

    #[test]
    fn every_address_is_encrypted_and_every_key_has_its_own_place() {
        let mut places = std::collections::HashSet::new();
        for company in Company::ALL {
            assert!(places.insert(company.account()));
            let address = company.address();
            assert!(address.is_none_or(|a| a.starts_with("https://") && !a.ends_with('/')));
            assert_eq!(address.is_none(), company == Company::Anthropic);
            assert_eq!(address.is_none(), company.preferred().is_empty());
        }
    }
}
