//! Characters that can't be seen, or that change the order in which others are drawn. In a text
//! that a person is asked to approve they are written out, so nothing can hide behind them.

use serde_json::Value;
use std::borrow::Cow;
use std::fmt::Write as _;

/// Whether `c`, after `before`, can't be seen. Joiners and variant marks belong to emoji and to
/// some scripts, so they count only after plain letters.
fn is_hidden(before: Option<char>, c: char) -> bool {
    match c {
        '\n' | '\t' => false,
        '\u{200c}' | '\u{200d}' | '\u{fe00}'..='\u{fe0f}' => {
            before.is_none_or(|before| before.is_ascii())
        }
        '\u{ad}'
        | '\u{34f}'
        | '\u{61c}'
        | '\u{115f}'
        | '\u{1160}'
        | '\u{17b4}'
        | '\u{17b5}'
        | '\u{180b}'..='\u{180f}'
        | '\u{200b}'
        | '\u{200e}'
        | '\u{200f}'
        | '\u{2028}'..='\u{202e}'
        | '\u{2060}'..='\u{206f}'
        | '\u{3164}'
        | '\u{feff}'
        | '\u{ffa0}'
        | '\u{fff0}'..='\u{fffb}'
        | '\u{e0000}'..='\u{e0fff}' => true,
        c => c.is_control(),
    }
}

/// `text` with hidden characters written as `⟨U+202E⟩`. Windows line ends become plain ones.
/// O(length).
#[must_use]
pub fn visible(text: &str) -> Cow<'_, str> {
    if !text.contains('\r') && !is_in_text(text) {
        return Cow::Borrowed(text);
    }
    let mut out = String::with_capacity(text.len() + 16);
    let mut before = None;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\r' && chars.peek() == Some(&'\n') {
            continue;
        }
        if is_hidden(before, c) {
            let _ = write!(out, "⟨U+{:04X}⟩", u32::from(c));
        } else {
            out.push(c);
        }
        before = Some(c);
    }
    Cow::Owned(out)
}

fn is_in_text(text: &str) -> bool {
    let mut before = None;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        let line_end = c == '\r' && chars.peek() == Some(&'\n');
        if !line_end && is_hidden(before, c) {
            return true;
        }
        before = Some(c);
    }
    false
}

/// Whether any text in `value` holds hidden characters. O(size).
#[must_use]
pub fn is_in(value: &Value) -> bool {
    match value {
        Value::String(text) => is_in_text(text),
        Value::Array(items) => items.iter().any(is_in),
        Value::Object(fields) => fields.iter().any(|(key, v)| is_in_text(key) || is_in(v)),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn hidden_characters_are_written_out() {
        for (text, shown) in [
            ("ls\u{202e}cod.txt", "ls⟨U+202E⟩cod.txt"),
            ("r\u{200b}m\u{200d}x", "r⟨U+200B⟩m⟨U+200D⟩x"),
            ("echo ok\rrm -rf x", "echo ok⟨U+000D⟩rm -rf x"),
            ("\u{1b}[8mrm", "⟨U+001B⟩[8mrm"),
            ("a\u{e0041}", "a⟨U+E0041⟩"),
            ("one\r\ntwo\r", "one\ntwo⟨U+000D⟩"),
        ] {
            assert_eq!(visible(text), shown);
            assert!(is_in(&json!({ "a": [text] })), "{text:?}");
        }
        assert!(is_in(&json!({ "a\u{200b}": 1 })));
    }

    #[test]
    fn ordinary_text_stays() {
        for text in [
            "a\n\tb",
            "👩\u{200d}💻 ❤\u{fe0f}",
            "می\u{200c}خواهم",
            "naïve 日本",
        ] {
            assert!(matches!(visible(text), Cow::Borrowed(_)), "{text}");
        }
        assert!(!is_in(&json!("one\r\ntwo")));
    }
}
