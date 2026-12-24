//! Themes the person made, and what became of the bundled ones that are gone.

use std::collections::BTreeSet;

use lumen_plugins::{is_color, is_label};
use serde::{Deserialize, Serialize};
use specta::Type;

/// Most themes of one's own that are kept.
const MOST: usize = 50;

/// A theme made in the settings: three colours, from which the UI works out all others.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct OwnTheme {
    /// `own-` and a number.
    pub id: String,
    /// Name in the gallery.
    pub name: String,
    /// `#rrggbb`, behind everything.
    pub background: String,
    /// `#rrggbb`, what commands print.
    pub text: String,
    /// `#rrggbb`, the prompt, the cursor and what can be clicked.
    pub accent: String,
    /// The bundled theme it began with, which gives the other program colours and the logo.
    pub base: String,
}

impl OwnTheme {
    fn is_usable(&self) -> bool {
        let number = self.id.strip_prefix("own-").unwrap_or_default();
        (1..=9).contains(&number.len())
            && number.bytes().all(|b| b.is_ascii_digit())
            && is_label(&self.name, 40)
            && [&self.background, &self.text, &self.accent]
                .into_iter()
                .all(|c| is_color(c))
            && self.base.len() <= 40
    }
}

/// Leaves out what the UI could not have made, second ones with the same id, and what is over
/// the limit. O(n log n).
pub fn keep_usable(themes: &mut Vec<OwnTheme>) {
    let mut seen = BTreeSet::new();
    themes.retain(|t| t.is_usable() && seen.insert(t.id.clone()));
    themes.truncate(MOST);
}

/// The bundled theme closest to one that is gone; `None` for every other id.
#[must_use]
pub fn successor(id: &str) -> Option<&'static str> {
    Some(match id {
        "notebook" | "lumen-light" | "solarized-light" | "high-contrast-light" => "minimal-light",
        "notebook-night" | "nord" | "dracula" | "catppuccin-mocha" => "midnight",
        "lumen-dark" | "gruvbox-dark" | "solarized-dark" | "high-contrast-dark" | "forest"
        | "amber" | "phosphor" => "minimal",
        _ => return None,
    })
}

/// Whether a theme that is gone was one of the two with high contrast, which is a switch now.
#[must_use]
pub fn had_high_contrast(id: &str) -> bool {
    matches!(id, "high-contrast-dark" | "high-contrast-light")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn theme(id: &str) -> OwnTheme {
        OwnTheme {
            id: id.into(),
            name: "Moss".into(),
            background: "#10201a".into(),
            text: "#e8e0cc".into(),
            accent: "#ff9040".into(),
            base: "minimal".into(),
        }
    }

    #[test]
    fn only_usable_themes_are_kept() {
        let with = |change: fn(&mut OwnTheme)| {
            let mut t = theme("own-2");
            change(&mut t);
            t
        };
        let mut themes = vec![
            theme("own-1"),
            theme("own-1"),
            theme("minimal"),
            theme("own-"),
            theme("own-x"),
            with(|t| t.name = " ".into()),
            with(|t| t.name = "a\u{202e}b".into()),
            with(|t| t.background = "url(https://x.y)".into()),
            with(|t| t.text = "red".into()),
            with(|t| t.accent = "#12345".into()),
            with(|t| t.base = "x".repeat(41)),
            theme("own-3"),
        ];
        keep_usable(&mut themes);
        assert_eq!(themes, [theme("own-1"), theme("own-3")]);

        let mut many: Vec<_> = (0..80).map(|n| theme(&format!("own-{n}"))).collect();
        keep_usable(&mut many);
        assert_eq!(many.len(), MOST);
    }

    #[test]
    fn successors_are_bundled_themes_and_stay() {
        for id in ["notebook", "nord", "forest"] {
            let next = successor(id).unwrap();
            assert_eq!(successor(next), None, "{id}");
        }
        assert_eq!(successor("own-1"), None);
        assert_eq!(successor("hello-lumen/dusk"), None);
    }
}
