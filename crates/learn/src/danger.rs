//! The danger shield: spots commands that can do a lot of harm, so Lumen can explain them and
//! ask first. The rules are in `data/danger-rules.yaml`. It is a help, not a security
//! boundary: it can't see into scripts, aliases or the values of variables.

use crate::parse::{Command, Script, Word, parse, program_name};
use regex::{Regex, RegexBuilder};
use serde::Deserialize;
use std::sync::LazyLock;

/// Longest text checked, in bytes.
const MAX_LENGTH: usize = 10 * 1024;
/// How deep `sh -c "…"` is followed.
const MAX_DEPTH: usize = 3;

/// How bad it can get.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    /// Often meant, but hard to undo.
    Caution,
    /// Can destroy a system, or everything someone owns.
    Danger,
}

/// A rule, in words for a person. Texts may hold `code` in backticks.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Rule {
    /// Stable name, kept in the settings when the rule is switched off.
    pub id: String,
    /// How bad it can get.
    pub severity: Severity,
    /// What happens.
    pub title: String,
    /// What that means.
    pub why: String,
    /// Something safer.
    pub instead: String,
    /// It is about `PowerShell` commands.
    #[serde(default, rename = "shell", deserialize_with = "is_powershell")]
    pub powershell: bool,
}

fn is_powershell<'de, D: serde::Deserializer<'de>>(from: D) -> Result<bool, D::Error> {
    Ok(String::deserialize(from)? == "powershell")
}

/// The rest of a rule in the file.
#[derive(Debug, Deserialize)]
struct Test {
    #[serde(default)]
    when: Option<When>,
    #[serde(default)]
    text: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct When {
    program: Option<String>,
    subcommand: Option<String>,
    #[serde(default)]
    flags: Vec<String>,
    without: Option<String>,
    argument: Option<String>,
    unless: Option<String>,
    redirect: Option<String>,
    runs: Option<String>,
}

/// A rule ready to use.
#[derive(Debug)]
struct Ready {
    rule: Rule,
    text: Option<Regex>,
    program: Option<Regex>,
    subcommand: Option<Regex>,
    flags: Vec<Regex>,
    without: Option<Regex>,
    argument: Option<Regex>,
    unless: Option<Regex>,
    redirect: Option<Regex>,
    runs: Option<Regex>,
}

static SOURCE: &str = include_str!("../../../data/danger-rules.yaml");

/// Broken rules are left out here, and fail the tests.
static RULES: LazyLock<Vec<Ready>> = LazyLock::new(|| {
    let rules: Vec<Rule> = serde_saphyr::from_str(SOURCE).unwrap_or_default();
    let tests: Vec<Test> = serde_saphyr::from_str(SOURCE).unwrap_or_default();
    rules
        .into_iter()
        .zip(tests)
        .filter_map(|(rule, test)| ready(rule, test).ok())
        .collect()
});

fn ready(rule: Rule, test: Test) -> Result<Ready, regex::Error> {
    let powershell = rule.powershell;
    let whole = |pattern: Option<String>| {
        pattern
            .map(|p| {
                RegexBuilder::new(&format!("^(?:{p})$"))
                    .case_insensitive(powershell)
                    .build()
            })
            .transpose()
    };
    let when = test.when.unwrap_or_default();
    Ok(Ready {
        text: test.text.map(|t| Regex::new(&t)).transpose()?,
        program: whole(when.program)?,
        subcommand: whole(when.subcommand)?,
        flags: when
            .flags
            .into_iter()
            .filter_map(|f| whole(Some(f)).transpose())
            .collect::<Result<_, _>>()?,
        without: whole(when.without)?,
        argument: whole(when.argument)?,
        unless: whole(when.unless)?,
        redirect: whole(when.redirect)?,
        runs: whole(when.runs)?,
        rule,
    })
}

/// Every rule, for the settings.
pub fn rules() -> impl Iterator<Item = &'static Rule> {
    RULES.iter().map(|r| &r.rule)
}

/// The rules `text` breaks, worst first. O(rules × words).
#[must_use]
pub fn check(text: &str, powershell: bool) -> Vec<&'static Rule> {
    let mut found = Vec::new();
    if text.len() <= MAX_LENGTH {
        look(text, powershell, 0, &mut found);
    }
    found.sort_by_key(|r| std::cmp::Reverse(r.severity));
    found
}

fn look(text: &str, powershell: bool, depth: usize, found: &mut Vec<&'static Rule>) {
    let script = parse(text, powershell);
    let calls: Vec<Call> = script
        .commands
        .iter()
        .flat_map(|c| c.layers().into_iter().map(move |words| Call::new(c, words)))
        .collect();
    for ready in RULES.iter().filter(|r| r.rule.powershell == powershell) {
        let hit = ready.text.as_ref().is_some_and(|t| t.is_match(text))
            || (ready.text.is_none() && calls.iter().any(|c| ready.matches(c, &script)));
        if hit && !found.contains(&&ready.rule) {
            found.push(&ready.rule);
        }
    }
    if depth < MAX_DEPTH {
        for code in calls.iter().filter_map(Call::code) {
            look(&code, powershell, depth + 1, found);
        }
    }
}

/// One program with its words, sorted into flags and arguments.
struct Call<'a> {
    command: &'a Command,
    name: &'a str,
    /// Everything after the program.
    rest: &'a [Word],
    /// `-rf` is here as `-rf`, `-r` and `-f`.
    flags: Vec<String>,
    arguments: Vec<&'a Word>,
}

impl<'a> Call<'a> {
    fn new(command: &'a Command, words: &'a [Word]) -> Self {
        let (name, rest) = words
            .split_first()
            .map_or(("", words), |(p, rest)| (program_name(&p.text), rest));
        let (mut flags, mut arguments) = (Vec::new(), Vec::new());
        let mut flags_over = false;
        for word in rest {
            let text = word.text.as_str();
            if flags_over || !text.starts_with('-') || text == "-" {
                arguments.push(word);
            } else if text == "--" {
                flags_over = true;
            } else {
                flags.push(text.split('=').next().unwrap_or(text).to_owned());
                if !text.starts_with("--") {
                    flags.extend(text.chars().skip(1).map(|c| format!("-{c}")));
                }
            }
        }
        Self {
            command,
            name,
            rest,
            flags,
            arguments,
        }
    }

    fn has_flag(&self, flag: &Regex) -> bool {
        self.flags.iter().any(|f| flag.is_match(f))
    }

    /// The subcommand, and the arguments after it. `git -C folder push` is `push`.
    fn subcommand(&self) -> Option<(&str, &[&'a Word])> {
        let skip = usize::from(self.flags.iter().any(|f| f == "-C" || f == "-c"));
        let at = if self.name == "git" { skip } else { 0 };
        let (sub, rest) = self.arguments.get(at..)?.split_first()?;
        Some((&sub.text, rest))
    }

    /// The command line this program is told to run: `sh -c "…"`, `eval …`.
    fn code(&self) -> Option<String> {
        let shell = matches!(
            self.name,
            "sh" | "bash" | "zsh" | "fish" | "dash" | "ksh" | "su"
        );
        if self.name == "eval" {
            let words: Vec<_> = self.rest.iter().map(|w| w.text.as_str()).collect();
            return Some(words.join(" "));
        }
        let asked = shell && self.flags.iter().any(|f| f == "-c");
        // `su -c "…" name` and `su name -c "…"`.
        let mut words = self
            .arguments
            .iter()
            .filter(|w| self.name != "su" || w.text.contains(' '));
        words.next().filter(|_| asked).map(|w| w.text.clone())
    }

    /// Whether it runs what `program` prints: through a pipe, or as `sh -c "$(program)"`.
    fn runs(&self, program: &Regex, script: &Script) -> bool {
        let is = |c: &Command| {
            c.layers().iter().any(|l| {
                l.first()
                    .is_some_and(|w| program.is_match(program_name(&w.text)))
            })
        };
        let has = |names: &[&str]| self.flags.iter().any(|f| names.contains(&f.as_str()));
        // `python3 -m json.tool` and `perl script.pl` read the pipe as data.
        let reads_code = has(&["-s"])
            || (!has(&["-c", "-e", "-m", "-n", "-p"])
                && self.arguments.iter().all(|w| w.text == "-"));
        if reads_code {
            let mut from = self.command.reads;
            // At most one step per command, so a loop can't hang it.
            for _ in 0..script.commands.len() {
                let Some(source) = from.and_then(|i| script.commands.get(i)) else {
                    break;
                };
                if is(source) {
                    return true;
                }
                from = source.reads;
            }
        }
        self.arguments.first().is_some_and(|word| {
            script.commands.iter().any(|c| {
                c.words.first().is_some_and(|w| {
                    word.range.start <= w.range.start && w.range.end <= word.range.end
                }) && is(c)
            })
        })
    }
}

impl Ready {
    fn matches(&self, call: &Call, script: &Script) -> bool {
        let optional =
            |rule: &Option<Regex>, holds: &dyn Fn(&Regex) -> bool| rule.as_ref().is_none_or(holds);
        let (sub, arguments) = match call.subcommand() {
            Some((sub, rest)) if self.subcommand.is_some() => (sub, rest),
            _ => ("", call.arguments.as_slice()),
        };
        let any = |r: &Regex| arguments.iter().any(|w| r.is_match(&as_typed(w)));
        optional(&self.program, &|r| r.is_match(call.name))
            && optional(&self.subcommand, &|r| r.is_match(sub))
            && self.flags.iter().all(|f| call.has_flag(f))
            && !self.without.as_ref().is_some_and(|f| call.has_flag(f))
            && optional(&self.argument, &any)
            && !self.unless.as_ref().is_some_and(any)
            && optional(&self.redirect, &|r| {
                call.command.redirects.iter().any(|to| {
                    let file = to.target.as_ref().map(as_typed).unwrap_or_default();
                    r.is_match(&format!("{} {file}", to.sign))
                })
            })
            && optional(&self.runs, &|r| call.runs(r, script))
    }
}

/// The word's text, with quoted `~`, `$` and `*` made unmatchable: there they are plain
/// characters.
fn as_typed(word: &Word) -> String {
    let mut text = word.text.clone();
    if !word.home && text.starts_with('~') {
        text.insert(0, '\0');
    }
    if !word.dynamic {
        text = text.replace('$', "\0");
    }
    if !word.pattern {
        text = text.replace('*', "\0");
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[derive(Deserialize)]
    struct Examples {
        warn: Vec<String>,
        ok: Vec<String>,
    }

    #[test]
    fn every_rule_warns_when_it_should() {
        let rules: Vec<Rule> = serde_saphyr::from_str(SOURCE).unwrap();
        let tests: Vec<Test> = serde_saphyr::from_str(SOURCE).unwrap();
        let examples: Vec<Examples> = serde_saphyr::from_str(SOURCE).unwrap();
        let mut wrong = Vec::new();
        let mut ids = HashSet::new();
        for ((rule, test), examples) in rules.into_iter().zip(tests).zip(examples) {
            assert!(ids.insert(rule.id.clone()), "{} is there twice", rule.id);
            assert!(test.when.is_some() != test.text.is_some(), "{}", rule.id);
            assert!(
                examples.warn.len().min(examples.ok.len()) > 0,
                "{}",
                rule.id
            );
            let (id, powershell) = (rule.id.clone(), rule.powershell);
            ready(rule, test).unwrap();
            for (lines, want) in [(examples.warn, true), (examples.ok, false)] {
                for line in lines {
                    let found: Vec<_> = check(&line, powershell).iter().map(|r| &r.id).collect();
                    // What must not warn breaks no rule at all.
                    if found.iter().any(|f| **f == id) != want || (!want && !found.is_empty()) {
                        wrong.push(format!("{id}: {line} → {found:?}"));
                    }
                }
            }
        }
        assert!(wrong.is_empty(), "{wrong:#?}");
        assert_eq!(RULES.len(), ids.len());
    }

    #[test]
    fn everyday_commands_are_fine() {
        for line in [
            "ls -la",
            "cd ~",
            "git push",
            "npm install",
            "rm old.txt",
            "rm -r build dist",
            "curl https://example.com | python3 -m json.tool",
            "curl https://example.com | perl -ne 'print'",
            "curl x | tee sh",
            "python3 fetch.py \"$(curl -s https://example.com)\"",
            "chmod 644 notes.txt",
            "dd if=a of=b",
            "echo ~ $HOME /",
            "find . -type f",
            "",
            "docker run --rm -v /:/host x",
            "du -sh /*",
            "tar -czf ~/a.tgz ~",
            "git reset",
        ] {
            assert_eq!(check(line, false), [] as [&Rule; 0], "{line}");
        }
    }

    #[test]
    fn looks_inside_and_sorts_by_harm() {
        let ids = |line: &str| -> Vec<_> { check(line, false).iter().map(|r| &r.id).collect() };
        assert_eq!(
            ids("git reset --hard; sudo rm -rf /"),
            ["delete-system", "git-reset-hard"]
        );
        assert_eq!(ids("sh -c 'bash -c \"rm -rf /\"'"), ["delete-system"]);
        assert_eq!(ids("eval rm -rf /"), ["delete-system"]);
        assert_eq!(ids("sudo su -c 'rm -rf /' root"), ["delete-system"]);
        assert_eq!(ids("for d in a b; do rm -rf ~; done"), ["delete-home"]);
        assert_eq!(ids("curl x | gunzip | sudo sh"), ["run-download"]);
        assert_eq!(ids("git -C ../x push -f origin main"), ["force-push-main"]);
        assert_eq!(ids("rm -rf '/"), ["delete-system"], "half-typed");
        assert_eq!(ids("/bin/rm -rf \\\n /"), ["delete-system"]);
    }

    #[test]
    fn long_text_is_left_alone() {
        assert_eq!(
            check(&format!("rm -rf / {}", "a".repeat(MAX_LENGTH)), false).len(),
            0
        );
    }
}
