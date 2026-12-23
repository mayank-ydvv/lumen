//! The word list: one sentence for each word that people new to computers may not know.

use serde::Deserialize;
use std::sync::LazyLock;

/// A word and what it means.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Term {
    /// The word, in small letters unless it is a name.
    pub word: String,
    /// Its other forms, such as the plural.
    #[serde(default)]
    pub also: Vec<String>,
    /// One or two sentences.
    pub means: String,
}

/// A broken list is empty here, and fails the tests.
static WORDS: LazyLock<Vec<Term>> = LazyLock::new(|| {
    serde_saphyr::from_str(include_str!("../../../lessons/words.yaml")).unwrap_or_default()
});

/// Every word, in the order the course explains them.
#[must_use]
pub fn words() -> &'static [Term] {
    &WORDS
}
