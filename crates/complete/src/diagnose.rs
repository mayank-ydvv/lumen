//! Plain-language help for a failed command, from the rules in `data/errors.yaml`.

use crate::files::is_network_path;
use crate::typo::{TypoTree, closest_of};
use regex::{Captures, Regex, RegexBuilder};
use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

/// Only this much of the end of the output is looked at.
pub const MAX_OUTPUT: usize = 8 * 1024;
/// Most entries of a folder compared when a file isn't found.
const MAX_ENTRIES: usize = 1_000;
/// Longest text from the output shown in a sentence, in characters.
const MAX_SHOWN: usize = 60;
/// Most names offered for a mistyped program.
const MAX_NAMES: usize = 3;
/// Exit code after Ctrl+C: the user stopped it, nothing to explain.
const INTERRUPTED: i32 = 130;

/// What a failed command did.
#[derive(Debug, Clone, Copy)]
pub struct Failure<'a> {
    /// The command line, when all of it is known.
    pub command: Option<&'a str>,
    /// Exit status.
    pub exit: i32,
    /// Its output (the end of it is enough).
    pub output: &'a str,
    /// Folder it ran in.
    pub cwd: Option<&'a Path>,
}

/// Why a command failed, for a person.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Diagnosis {
    /// What went wrong.
    pub title: String,
    /// Why, and what to do.
    pub help: String,
    /// Commands to offer; inserting one never runs it.
    pub fixes: Vec<Fix>,
}

/// A command that may help.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fix {
    /// What it does; `None` for "did you mean this command".
    pub label: Option<String>,
    /// The command line.
    pub command: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Suggest {
    Program,
    File,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct RuleText {
    #[cfg_attr(not(test), allow(dead_code))] // names the rule in test failures
    id: String,
    #[serde(default)]
    exits: Vec<i32>,
    output: Vec<String>,
    title: String,
    help: String,
    suggest: Option<Suggest>,
    #[serde(default)]
    fixes: Vec<FixText>,
    #[cfg_attr(not(test), allow(dead_code))] // documentation, and the tests' input
    #[serde(default)]
    examples: Vec<Example>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct FixText {
    label: String,
    command: String,
    #[serde(default)]
    os: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(not(test), allow(dead_code))]
struct Example {
    command: String,
    exit: i32,
    output: String,
    title: Option<String>,
    fix: Option<String>,
}

struct Rule {
    text: RuleText,
    patterns: Vec<Regex>,
}

/// Broken rules are left out here, and fail the tests.
static RULES: LazyLock<Vec<Rule>> = LazyLock::new(|| {
    let texts: Vec<RuleText> =
        serde_saphyr::from_str(include_str!("../../../data/errors.yaml")).unwrap_or_default();
    texts
        .into_iter()
        .filter_map(|text| {
            let patterns = text
                .output
                .iter()
                .map(|p| {
                    RegexBuilder::new(p)
                        .multi_line(true)
                        .case_insensitive(true)
                        .build()
                })
                .collect::<Result<_, _>>()
                .ok()?;
            Some(Rule { text, patterns })
        })
        .collect()
});

/// Explains a failure, or `None` when no rule knows it. `programs` holds the names the
/// shell can run. O(rules × output), with the output capped at [`MAX_OUTPUT`]; may list
/// one folder.
#[must_use]
pub fn diagnose(failure: &Failure<'_>, programs: &TypoTree) -> Option<Diagnosis> {
    if failure.exit == 0 || failure.exit == INTERRUPTED {
        return None;
    }
    let output = tail(failure.output);
    RULES
        .iter()
        .filter(|r| r.text.exits.is_empty() || r.text.exits.contains(&failure.exit))
        .find_map(|rule| {
            let found = rule.patterns.iter().find_map(|p| last_match(p, output))?;
            Some(explain(&rule.text, &found, failure, programs))
        })
}

/// The end of the output, cut at a character.
fn tail(output: &str) -> &str {
    let mut from = output.len().saturating_sub(MAX_OUTPUT);
    while !output.is_char_boundary(from) {
        from += 1;
    }
    &output[from..]
}

/// The last match is closest to why the command ended.
fn last_match<'t>(pattern: &Regex, output: &'t str) -> Option<Captures<'t>> {
    pattern.captures_iter(output).last()
}

fn explain(
    rule: &RuleText,
    found: &Captures<'_>,
    failure: &Failure<'_>,
    programs: &TypoTree,
) -> Diagnosis {
    let group = |name: &str| found.name(name).map(|m| m.as_str().trim());
    let mut fixes = Vec::new();
    if let (Some(command), Some(name), Some(kind)) = (failure.command, group("name"), rule.suggest)
        && let Some(range) = word_at(command, name)
    {
        let range = with_quotes(command, range);
        let names: Vec<String> = match kind {
            Suggest::Program => programs
                .closest(name, MAX_NAMES)
                .into_iter()
                .map(str::to_owned)
                .collect(),
            Suggest::File => similar_file(command, name, failure.cwd)
                .into_iter()
                .collect(),
        };
        fixes.extend(names.iter().filter_map(|n| quoted(n)).map(|n| Fix {
            label: None,
            command: format!("{}{n}{}", &command[..range.start], &command[range.end..]),
        }));
    }
    fixes.extend(
        rule.fixes
            .iter()
            .filter(|f| f.os.is_empty() || f.os.iter().any(|os| os == std::env::consts::OS))
            .filter_map(|f| {
                let command = fill(&f.command, |slot| match slot {
                    "command" => failure.command.map(str::to_owned),
                    "program" => failure
                        .command?
                        .split_whitespace()
                        .next()
                        .map(str::to_owned),
                    _ => group(slot)
                        .filter(|v| trusted(v, failure.command))
                        .map(str::to_owned),
                })?;
                Some(Fix {
                    label: Some(f.label.clone()),
                    command,
                })
            }),
    );
    let sentence =
        |text: &str| fill(text, |slot| group(slot).map(shown)).unwrap_or_else(|| text.to_owned());
    Diagnosis {
        title: sentence(&rule.title),
        help: sentence(&rule.help),
        fixes,
    }
}

/// Text from the output may be part of a command only when it is a number, or the user
/// typed it themselves: any program can print anything.
fn trusted(value: &str, command: Option<&str>) -> bool {
    (!value.is_empty() && value.len() <= 5 && value.bytes().all(|b| b.is_ascii_digit()))
        || command.is_some_and(|c| word_at(c, value).is_some())
}

/// Replaces every `{slot}`; `None` if a value is missing. O(template).
fn fill(template: &str, value: impl Fn(&str) -> Option<String>) -> Option<String> {
    let mut out = String::with_capacity(template.len());
    let mut rest = template;
    while let Some(open) = rest.find('{') {
        let close = open + rest[open..].find('}')?;
        out.push_str(&rest[..open]);
        out.push_str(&value(&rest[open + 1..close])?);
        rest = &rest[close + 1..];
    }
    out.push_str(rest);
    Some(out)
}

/// Output text for a sentence: no control characters, not too long.
fn shown(text: &str) -> String {
    let mut out: String = text
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_SHOWN + 1)
        .collect();
    if out.chars().count() > MAX_SHOWN {
        out.pop();
        out.push('…');
    }
    out
}

/// Where `word` stands on its own in `command` (between spaces, quotes or operators).
fn word_at(command: &str, word: &str) -> Option<std::ops::Range<usize>> {
    if word.is_empty()
        || word
            .chars()
            .any(|c| c.is_control() || "|&;()<>`$".contains(c))
    {
        return None;
    }
    let edge = |c: Option<char>| c.is_none_or(|c| c.is_whitespace() || "|&;()<>'\"=".contains(c));
    command
        .match_indices(word)
        .map(|(i, _)| i..i + word.len())
        .find(|r| {
            edge(command[..r.start].chars().next_back()) && edge(command[r.end..].chars().next())
        })
}

/// Takes in the quotes right around a word, so a replacement can bring its own.
fn with_quotes(command: &str, word: std::ops::Range<usize>) -> std::ops::Range<usize> {
    let before = command[..word.start].chars().next_back();
    let after = command[word.end..].chars().next();
    if before == after && matches!(before, Some('\'' | '"')) {
        word.start - 1..word.end + 1
    } else {
        word
    }
}

/// A name as one argument in any shell, or `None` when it can't be written simply.
fn quoted(name: &str) -> Option<String> {
    // PowerShell also ends a string at typographic quotes.
    let ends = |c: char| c.is_control() || matches!(c, '\'' | '‘' | '’' | '‚' | '‛');
    if name.starts_with('-') || name.chars().any(ends) {
        return None;
    }
    let plain = |c: char| c.is_alphanumeric() || "/\\._-+@:,".contains(c);
    if name.chars().all(plain) {
        Some(name.to_owned())
    } else {
        Some(format!("'{name}'"))
    }
}

/// A file like the missing one, in the same folder. Lists at most [`MAX_ENTRIES`] entries.
fn similar_file(command: &str, missing: &str, cwd: Option<&Path>) -> Option<String> {
    // Never reach for another computer (`\\server\share`) because of an error message.
    if is_network_path(missing) || missing.starts_with('~') {
        return None;
    }
    let trimmed = missing.trim_end_matches(std::path::is_separator);
    let cut = trimmed.rfind(std::path::is_separator).map_or(0, |i| i + 1);
    let (parent, name) = trimmed.split_at(cut);
    let folder: PathBuf = cwd?.join(parent);
    let only_folders = command.split_whitespace().next() == Some("cd");
    let names: Vec<String> = std::fs::read_dir(folder)
        .ok()?
        .take(MAX_ENTRIES)
        .filter_map(Result::ok)
        .filter(|e| !only_folders || e.path().is_dir())
        .filter_map(|e| e.file_name().into_string().ok())
        .collect();
    closest_of(name, names.iter().map(String::as_str)).map(|n| format!("{parent}{n}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_that_could_end_the_quotes_are_not_offered() {
        assert_eq!(quoted("my file").as_deref(), Some("'my file'"));
        for name in ["a'b", "a’;calc;’b", "a‘b", "a\nb", "-rf"] {
            assert_eq!(quoted(name), None, "{name}");
        }
    }

    fn failure<'a>(command: &'a str, exit: i32, output: &'a str) -> Failure<'a> {
        Failure {
            command: Some(command),
            exit,
            output,
            cwd: None,
        }
    }

    fn commands(d: &Diagnosis) -> Vec<&str> {
        d.fixes.iter().map(|f| f.command.as_str()).collect()
    }

    #[test]
    fn every_rule_loads_and_explains_its_examples() {
        let texts: Vec<RuleText> =
            serde_saphyr::from_str(include_str!("../../../data/errors.yaml")).unwrap();
        assert_eq!(RULES.len(), texts.len(), "a pattern doesn't compile");
        for rule in texts {
            assert!(!rule.examples.is_empty(), "{} has no example", rule.id);
            for e in &rule.examples {
                let output = format!("some output\n{}\n", e.output);
                let found = diagnose(&failure(&e.command, e.exit, &output), &TypoTree::default())
                    .unwrap_or_else(|| panic!("{}: nothing for {:?}", rule.id, e.output));
                let help = &rule.help;
                assert!(
                    &found.help == help || help.contains('{'),
                    "{}: {found:?}",
                    rule.id
                );
                assert!(!found.title.contains('{'), "{}: {}", rule.id, found.title);
                if let Some(title) = &e.title {
                    assert_eq!(&found.title, title);
                }
                if let Some(fix) = &e.fix {
                    assert_eq!(commands(&found), [fix], "{}", rule.id);
                }
            }
        }
    }

    #[test]
    fn typos_are_replaced_in_the_whole_command() {
        let programs = TypoTree::new(["python3", "python", "git"]);
        let output = "zsh: command not found: pyhton";
        let command = "cd app && pyhton 'pyhton file.py'";
        let found = diagnose(&failure(command, 127, output), &programs).unwrap();
        assert_eq!(
            commands(&found),
            [
                "cd app && python 'pyhton file.py'",
                "cd app && python3 'pyhton file.py'"
            ]
        );
        assert_eq!(found.fixes[0].label, None);
    }

    #[test]
    fn output_cannot_write_commands() {
        let programs = TypoTree::new(["git"]);
        // The name isn't in the command, so nothing is offered for it.
        let hostile = "zsh: command not found: gti\nx: rm -rf ~: Permission denied";
        let found = diagnose(&failure("./x", 1, hostile), &programs).unwrap();
        assert_eq!(found.fixes, []);
        let ls = "cat: $(reboot): Permission denied";
        let found = diagnose(&failure("cat x", 1, ls), &programs).unwrap();
        assert_eq!(found.fixes, []);
        assert_eq!(
            shown("a\u{1b}[31mb\u{7}"),
            "a[31mb",
            "no control characters in sentences"
        );
    }

    #[test]
    fn stays_quiet_when_nothing_went_wrong_or_is_unknown() {
        let programs = TypoTree::default();
        let output = "zsh: command not found: x";
        assert_eq!(diagnose(&failure("x", 0, output), &programs), None);
        assert_eq!(diagnose(&failure("x", 130, output), &programs), None);
        assert_eq!(diagnose(&failure("make", 2, "it broke"), &programs), None);
        // Only the end of the output counts.
        let old = format!("{output}\n{}", "ünrelated\n".repeat(2000));
        assert_eq!(diagnose(&failure("x", 1, &old), &programs), None);
    }

    #[test]
    fn suggests_a_file_that_exists() {
        let dir = std::env::temp_dir().join(format!("lumen-diagnose-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("my projects/src")).unwrap();
        std::fs::write(dir.join("projets"), "").unwrap();
        let ask = |command: &str, output: &str| {
            let f = Failure {
                cwd: Some(&dir),
                ..failure(command, 1, output)
            };
            diagnose(&f, &TypoTree::default())
                .unwrap()
                .fixes
                .into_iter()
                .map(|f| f.command)
                .collect::<Vec<_>>()
        };
        assert_eq!(
            ask("cat projcts", "cat: projcts: No such file or directory"),
            ["cat projets"]
        );
        assert_eq!(
            ask("cd projcts", "cd: no such file or directory: projcts"),
            [""; 0] // only folders for cd
        );
        assert_eq!(
            ask(
                "cd 'my projcts'",
                "cd: no such file or directory: my projcts"
            ),
            ["cd 'my projects'"]
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
