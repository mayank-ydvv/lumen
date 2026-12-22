//! Splits a line into words without a grammar: for `PowerShell`, for fish's own syntax, and
//! for half-typed lines.

use crate::parse::{Command, Mark, MarkKind, Redirect, Script, Word, is_setting};
use std::ops::Range;

/// Deepest nesting of `$(…)` read.
const MAX_DEPTH: usize = 8;

/// Words before a command that aren't part of it.
const BEFORE: [&str; 11] = [
    "if", "then", "elif", "else", "while", "until", "do", "not", "!", "begin", "and",
];
/// Words that end a block, or start a line that isn't a command.
const ALONE: [&str; 11] = [
    "fi", "done", "esac", "end", "for", "foreach", "case", "switch", "function", "or", "in",
];

/// Reads `text`; see [`crate::parse`]. O(n × nesting), nesting at most 8.
pub(crate) fn parse(text: &str, powershell: bool) -> Script {
    let mut reader = Reader {
        text,
        powershell,
        script: Script::default(),
    };
    reader.read(0..text.len(), 0);
    reader.script
}

struct Reader<'a> {
    text: &'a str,
    powershell: bool,
    script: Script,
}

/// The command being read.
#[derive(Default)]
struct Open {
    command: Command,
    /// A redirection sign that waits for its file.
    sign: Option<(Range<usize>, String)>,
}

impl Reader<'_> {
    fn escape(&self) -> char {
        if self.powershell { '`' } else { '\\' }
    }

    fn mark(&mut self, range: Range<usize>, kind: MarkKind) {
        self.script.marks.push(Mark { range, kind });
    }

    fn read(&mut self, range: Range<usize>, depth: usize) {
        let mut open = Open::default();
        let mut reads = None;
        let mut at = range.start;
        while at < range.end {
            let rest = &self.text[at..range.end];
            let Some(c) = rest.chars().next() else { break };
            let two = rest.get(..2).unwrap_or_default();
            let len = match c {
                ' ' | '\t' | '\r' => {
                    at += 1;
                    continue;
                }
                '#' => {
                    let len = rest.find('\n').unwrap_or(rest.len());
                    self.mark(at..at + len, MarkKind::Comment);
                    at += len;
                    continue;
                }
                '&' if two == "&>" => 0,
                '|' | ';' | '&' | '\n' => {
                    let double = matches!(two, "||" | "&&" | ";;" | "|&");
                    let len = 1 + usize::from(double);
                    let pipe = c == '|' && two != "||";
                    let last = self.close(&mut open, reads);
                    reads = if pipe { last } else { None };
                    if c != '\n' {
                        let kind = if pipe {
                            MarkKind::Pipe
                        } else {
                            MarkKind::Operator
                        };
                        self.mark(at..at + len, kind);
                    }
                    len
                }
                // After a word it is fish's and PowerShell's `$(…)`: part of the command.
                '(' if !open.command.words.is_empty() => 0,
                '(' | ')' | '{' | '}' => {
                    // A new command starts inside; what it reads stays the same.
                    self.close(&mut open, reads);
                    self.mark(at..at + 1, MarkKind::Group);
                    1
                }
                _ => 0,
            };
            if len > 0 {
                at += len;
                continue;
            }
            if let Some(sign) = sign_length(rest) {
                Self::flush_sign(&mut open);
                open.sign = Some((at..at + sign, rest[..sign].to_owned()));
                at += sign;
                // `2>&1` has no file.
                if rest[..sign].contains(">&") {
                    Self::flush_sign(&mut open);
                }
                continue;
            }
            let word = self.word(at..range.end, depth);
            at = word.range.end.max(at + c.len_utf8());
            self.add(&mut open, word);
        }
        self.close(&mut open, reads);
    }

    fn flush_sign(open: &mut Open) {
        if let Some((range, sign)) = open.sign.take() {
            let target = None;
            open.command.redirects.push(Redirect {
                range,
                sign,
                target,
            });
        }
    }

    fn add(&mut self, open: &mut Open, word: Word) {
        if let Some((range, sign)) = open.sign.take() {
            open.command.redirects.push(Redirect {
                range: range.start..word.range.end,
                sign,
                target: Some(word),
            });
            return;
        }
        if open.command.words.is_empty() {
            let text = word.text.as_str();
            if BEFORE.contains(&text) || ALONE.contains(&text) {
                self.mark(word.range, MarkKind::Keyword);
                return;
            }
            if is_setting(text) {
                self.mark(word.range, MarkKind::Setting);
                return;
            }
        }
        open.command.words.push(word);
    }

    /// Finishes the command. Returns its index, if there was one.
    fn close(&mut self, open: &mut Open, reads: Option<usize>) -> Option<usize> {
        Self::flush_sign(open);
        let mut command = std::mem::take(&mut open.command);
        if command.words.is_empty() && command.redirects.is_empty() {
            return None;
        }
        command.reads = reads;
        self.script.commands.push(command);
        Some(self.script.commands.len() - 1)
    }

    /// The word at the start of `range`.
    fn word(&mut self, range: Range<usize>, depth: usize) -> Word {
        let mut word = Word {
            range: range.start..range.start,
            home: self.text[range.start..].starts_with('~'),
            ..Word::default()
        };
        let mut quote = None;
        let mut at = range.start;
        while at < range.end {
            let rest = &self.text[at..range.end];
            let Some(c) = rest.chars().next() else { break };
            let next = at + c.len_utf8();
            let substitution = c == '$' && rest[1..].starts_with('(')
                || (!self.powershell && c == '`')
                // fish and PowerShell run `(…)` inside a command.
                || (c == '(' && quote.is_none());
            if quote != Some('\'') && substitution {
                let inner = at + rest.find(['(', '`']).unwrap_or(0) + 1;
                let end = closing(
                    self.text,
                    inner..range.end,
                    if c == '`' { '`' } else { ')' },
                );
                word.dynamic = true;
                word.text.push_str(&self.text[at..end]);
                self.mark(at..end, MarkKind::Substitution);
                if depth < MAX_DEPTH {
                    let stop = if self.text[inner..end].ends_with([')', '`']) {
                        end - 1
                    } else {
                        end
                    };
                    self.read(inner..stop, depth + 1);
                }
                at = end;
                continue;
            }
            if c == self.escape() && quote != Some('\'') {
                let Some(escaped) = self.text[next..range.end].chars().next() else {
                    at = next;
                    break;
                };
                if escaped != '\n' {
                    word.text.push(escaped);
                }
                at = next + escaped.len_utf8();
                continue;
            }
            if let Some(open) = quote {
                if c == open {
                    quote = None;
                } else {
                    word.text.push(c);
                }
            } else {
                match c {
                    '\'' | '"' => quote = Some(c),
                    ' ' | '\t' | '\r' | '\n' | '|' | ';' | '&' | ')' | '<' | '>' => break,
                    '{' | '}' if self.powershell && at == range.start => break,
                    _ => {
                        word.pattern |= matches!(c, '*' | '?' | '[' | '{');
                        word.text.push(c);
                    }
                }
            }
            if c == '$' && quote != Some('\'') {
                let name = rest[1..].bytes();
                let len = name
                    .take_while(|b| b.is_ascii_alphanumeric() || *b == b'_')
                    .count();
                if len > 0 || rest[1..].starts_with('{') {
                    word.dynamic = true;
                    self.mark(at..next + len, MarkKind::Variable);
                }
            }
            at = next;
        }
        word.range.end = at;
        word
    }
}

/// The end of a substitution whose inside starts at `range.start`, after its closing `end`.
/// O(n).
fn closing(text: &str, range: Range<usize>, end: char) -> usize {
    let mut depth = 0;
    let mut quote = None;
    for (i, c) in text[range.clone()].char_indices() {
        match quote {
            Some(q) if c == q => quote = None,
            Some(_) => {}
            None if c == end && depth == 0 => return range.start + i + c.len_utf8(),
            None => match c {
                '\'' | '"' => quote = Some(c),
                '(' => depth += 1,
                ')' => depth -= 1,
                _ => {}
            },
        }
    }
    range.end
}

/// The length of a redirection sign at the start of `rest`: `>`, `2>>`, `&>`, `2>&1`, `<<<`.
fn sign_length(rest: &str) -> Option<usize> {
    let bytes = rest.as_bytes();
    let from = bytes
        .iter()
        .take_while(|b| b.is_ascii_digit())
        .count()
        .max(usize::from(rest.starts_with(['&', '*'])));
    let sign = *bytes.get(from).filter(|b| matches!(b, b'<' | b'>'))?;
    let same = bytes[from..]
        .iter()
        .take(3)
        .take_while(|b| **b == sign)
        .count();
    let mut len = from + same;
    if bytes.get(len) == Some(&b'&') {
        let digits = bytes[len + 1..]
            .iter()
            .take_while(|b| b.is_ascii_digit() || **b == b'-');
        len += 1 + digits.count();
    }
    Some(len)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn show(text: &str, powershell: bool) -> Vec<String> {
        crate::parse::tests::show(&parse(text, powershell))
    }

    #[test]
    fn reads_half_typed_and_fish_lines() {
        for (text, want) in [
            ("git commit -m \"ab c", &["git commit -m ab c"][..]),
            (
                "echo (date -u) x; and ls",
                &["date -u", "echo (date -u) x", "ls"],
            ),
            (
                "rm -rf \"$D\"/* 2>&1 >o | tee",
                &["rm -rf $D/* [2>&1 ] [> o]", "tee <0"],
            ),
            ("if test -f a; echo hi; end", &["test -f a", "echo hi"]),
            ("A=1 ls 'x y' z\\ z &> log", &["ls x y z z [&> log]"]),
            ("cat <", &["cat [< ]"]),
            ("echo \"$(rm -rf x", &["rm -rf x", "echo $(rm -rf x"]),
            ("", &[]),
        ] {
            assert_eq!(show(text, false), want, "{text}");
        }
    }

    #[test]
    fn reads_powershell() {
        for (text, want) in [
            (
                "ls C:\\Users | rm -Recurse",
                &["ls C:\\Users", "rm -Recurse <0"][..],
            ),
            (
                "gci | % { rm $_ -Force }",
                &["gci", "% <0", "rm $_ -Force <0"],
            ),
            ("echo 'a`b' a` b", &["echo a`b a b"]),
        ] {
            assert_eq!(show(text, true), want, "{text}");
        }
    }
}
