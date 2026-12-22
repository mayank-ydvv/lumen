//! Explains each part of a command in plain words, from data built into the app: the tldr
//! pages for programs and subcommands, the command data of `lumen-complete` for flags.

use crate::parse::{Command, MarkKind, Redirect, Script, Word, parse, program_name};
use lumen_complete::{Node, Role, Specs};
use rusqlite::{Connection, MAIN_DB, OptionalExtension, Result};
use std::ops::Range;
use std::sync::{Mutex, PoisonError};

static DATA: &[u8] = include_bytes!("../explain.db");

/// Longest line explained, in bytes.
const MAX_LENGTH: usize = 10 * 1024;

/// An example from a tldr page.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Example {
    /// What it does.
    pub about: String,
    /// The command, with `{{…}}` around the parts to fill in.
    pub command: String,
}

/// What a command is for.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Page {
    about: String,
    examples: Vec<Example>,
}

/// The tldr pages, read-only and in memory.
#[derive(Debug)]
pub struct Pages(Mutex<Connection>);

impl Pages {
    /// Opens the built-in pages.
    ///
    /// # Errors
    /// Fails if the built-in data is damaged.
    pub fn open() -> Result<Self> {
        let mut db = Connection::open_in_memory()?;
        db.deserialize_bytes(MAIN_DB, DATA)?;
        Ok(Self(Mutex::new(db)))
    }

    /// The page `name`: this system's own before the common one. `PowerShell` names ignore
    /// case. O(log n).
    fn get(&self, name: &str) -> Option<Page> {
        let own = match std::env::consts::OS {
            "macos" => 2,
            "windows" => 3,
            _ => 1,
        };
        let db = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let row: Option<(String, String)> = db
            .prepare_cached(
                "SELECT about, examples FROM page WHERE name = ?1 AND os IN (0, ?2)
                 ORDER BY examples = '', os DESC LIMIT 1",
            )
            .and_then(|mut q| {
                q.query_row((name, own), |r| Ok((r.get(0)?, r.get(1)?)))
                    .optional()
            })
            .ok()?;
        let (about, examples) = row?;
        let examples = examples
            .lines()
            .filter_map(|l| l.split_once('\t'))
            .map(|(about, command)| Example {
                about: about.to_owned(),
                command: command.to_owned(),
            })
            .collect();
        Some(Page { about, examples })
    }
}

/// What a [`Segment`] is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// The program that runs.
    Program,
    /// A subcommand, such as `commit`.
    Subcommand,
    /// One or more flags.
    Flag,
    /// The value of a flag.
    Value,
    /// Something the command works on.
    Argument,
    /// `|`
    Pipe,
    /// Output or input that goes somewhere else.
    Redirect,
    /// `&&`, `;` and the like.
    Operator,
    /// Brackets around commands.
    Group,
    /// `$NAME`
    Variable,
    /// `$(…)`
    Substitution,
    /// Part of a loop or condition.
    Keyword,
    /// `NAME=value`
    Setting,
    /// A note for people.
    Comment,
}

/// One explained part of a command line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Segment {
    /// Where it is, in UTF-16 units. Parts can lie inside each other; the smallest one at a
    /// position explains it best.
    pub range: Range<usize>,
    /// What it is.
    pub kind: Kind,
    /// What it is called, such as `-m, --message`.
    pub title: String,
    /// What it does, in plain words. May hold `code` in backticks.
    pub about: String,
    /// Lumen has data on it. If not, `about` says so.
    pub known: bool,
}

/// An explained command line.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Explanation {
    /// Its parts, in order.
    pub segments: Vec<Segment>,
    /// The name of the page the examples are from.
    pub page: Option<String>,
    /// Common uses of the first command.
    pub examples: Vec<Example>,
}

/// Explains `text`. Unknown parts are marked, never guessed. O(n) plus a few lookups per
/// word.
#[must_use]
pub fn explain(text: &str, powershell: bool, pages: &Pages, specs: &Specs) -> Explanation {
    if text.len() > MAX_LENGTH {
        return Explanation::default();
    }
    let script = parse(text, powershell);
    let mut out = Writer {
        pages,
        specs,
        out: Explanation::default(),
    };
    for command in &script.commands {
        out.command(command);
    }
    out.marks(text, &script);
    let mut done = out.out;
    done.segments
        .sort_by_key(|s| (s.range.start, usize::MAX - s.range.end));
    to_utf16(text, &mut done.segments);
    done
}

struct Writer<'a> {
    pages: &'a Pages,
    specs: &'a Specs,
    out: Explanation,
}

impl Writer<'_> {
    fn add(&mut self, range: Range<usize>, kind: Kind, title: &str, about: &str, known: bool) {
        self.out.segments.push(Segment {
            range,
            kind,
            title: title.to_owned(),
            about: about.to_owned(),
            known,
        });
    }

    fn command(&mut self, command: &Command) {
        let layers = command.layers();
        for (i, words) in layers.iter().enumerate() {
            self.layer(words, i + 1 == layers.len());
        }
        for redirect in &command.redirects {
            let about = redirect_about(redirect);
            self.add(
                redirect.range.clone(),
                Kind::Redirect,
                &redirect.sign,
                &about,
                true,
            );
        }
    }

    /// A program and its words. `last`: not a wrapper such as `sudo`.
    fn layer(&mut self, words: &[Word], last: bool) {
        let Some((program, rest)) = words.split_first() else {
            return;
        };
        let name = program_name(&program.text);
        let mut path = name.to_owned();
        let mut page = self.pages.get(name);
        let spec = self.specs.program(name);
        match (&page, spec) {
            _ if program.dynamic => {
                let about = "Runs the program this turns out to be. Lumen can’t tell which.";
                self.add(program.range.clone(), Kind::Program, name, about, false);
            }
            (Some(page), _) => {
                let about = page.about.clone();
                self.add(program.range.clone(), Kind::Program, name, &about, true);
            }
            (None, Some(node)) if !node.about.is_empty() => {
                self.add(
                    program.range.clone(),
                    Kind::Program,
                    name,
                    &node.about,
                    true,
                );
            }
            _ => {
                let about = "The program to run. Lumen has no description of it.";
                self.add(program.range.clone(), Kind::Program, name, about, false);
            }
        }
        let mut texts = vec![name];
        texts.extend(rest.iter().map(|w| w.text.as_str()));
        let mut files = spec.is_some_and(Node::takes_files);
        let mut folders = spec.is_some_and(Node::takes_folders);
        for (word, role) in rest.iter().zip(self.specs.roles(&texts)) {
            let at = word.range.clone();
            match role {
                Role::Subcommand(node) => {
                    path = format!("{path} {}", node.names.first().unwrap_or(&word.text));
                    (files, folders) = (node.takes_files(), node.takes_folders());
                    let found = self.pages.get(&path);
                    let about = found.as_ref().map_or(&node.about, |p| &p.about).clone();
                    let known = !about.is_empty();
                    let about = if known {
                        about
                    } else {
                        format!("A part of `{name}`.")
                    };
                    self.add(at, Kind::Subcommand, &path, &about, known);
                    page = found.or(page);
                }
                Role::Flags(nodes, value) => self.flags(word, &nodes, value),
                Role::Value(flag) => {
                    let about = format!("The value for `{}`.", flag.names.join(", "));
                    self.add(at, Kind::Value, &word.text, &about, true);
                }
                Role::Argument => {
                    let about = argument_about(word, &path, files, folders);
                    self.add(at, Kind::Argument, &word.text, &about, true);
                }
                Role::Unknown => {
                    let about = format!("Lumen doesn’t know this option of `{path}`.");
                    self.add(at, Kind::Flag, &word.text, &about, false);
                }
            }
        }
        if last
            && self.out.page.is_none()
            && let Some(page) = page
        {
            self.out.page = Some(path);
            self.out.examples = page.examples;
        }
    }

    fn flags(&mut self, word: &Word, nodes: &[Node], value: Option<usize>) {
        let title = match nodes {
            [] => "--".to_owned(),
            [one] => one.names.join(", "),
            // `-xzf`: only the spelling used.
            many => many
                .iter()
                .filter_map(|n| n.names.first().map(String::as_str))
                .collect::<Vec<_>>()
                .join(" "),
        };
        let mut about = match nodes {
            [] => "Ends the options: what follows is plain text, even with a dash.".to_owned(),
            [one] if one.about.is_empty() => "Lumen has no description of this option.".to_owned(),
            [one] => one.about.clone(),
            many => many
                .iter()
                .map(|n| format!("`{}`: {}", n.names.first().map_or("", |n| n), n.about))
                .collect::<Vec<_>>()
                .join("\n"),
        };
        if let Some(value) = value.and_then(|at| word.text.get(at..)) {
            about = format!("{about}\nSet to `{value}`.");
        }
        let known = nodes.iter().all(|n| !n.about.is_empty());
        self.add(word.range.clone(), Kind::Flag, &title, &about, known);
    }

    fn marks(&mut self, text: &str, script: &Script) {
        for mark in &script.marks {
            let source = text.get(mark.range.clone()).unwrap_or_default();
            let (kind, about) = match mark.kind {
                MarkKind::Pipe => (
                    Kind::Pipe,
                    "Hands the output of the command on the left to the one on the right.".into(),
                ),
                MarkKind::Operator => (Kind::Operator, operator_about(source).into()),
                MarkKind::Group => (Kind::Group, "Keeps the commands inside together.".into()),
                MarkKind::Variable => (Kind::Variable, variable_about(source)),
                MarkKind::Substitution => (
                    Kind::Substitution,
                    "Runs the command inside first and puts its output here.".into(),
                ),
                MarkKind::Keyword => (
                    Kind::Keyword,
                    "Part of a loop or condition: decides which commands run, and how often."
                        .into(),
                ),
                MarkKind::Setting => (Kind::Setting, setting_about(source)),
                MarkKind::Comment => (
                    Kind::Comment,
                    "A note for people. The shell ignores it.".into(),
                ),
            };
            self.add(mark.range.clone(), kind, source, &about, true);
        }
    }
}

fn operator_about(sign: &str) -> &'static str {
    match sign {
        "&&" => "Runs the next command only if this one works.",
        "||" => "Runs the next command only if this one fails.",
        "&" => "Runs the command before it in the background, so you can go on typing.",
        _ => "Ends this command; the next one runs either way.",
    }
}

fn setting_about(source: &str) -> String {
    let name = source.split('=').next().unwrap_or(source);
    format!("Sets the variable `{name}`. In front of a command, only for that command.")
}

fn variable_about(source: &str) -> String {
    let name = source.trim_start_matches(['$', '{']).trim_end_matches('}');
    match name {
        "HOME" => "Your home folder.".into(),
        "PWD" => "The folder you are in.".into(),
        "PATH" => "The folders where the shell looks for programs.".into(),
        "USER" => "Your user name.".into(),
        "?" => "The exit code of the last command: 0 means it worked.".into(),
        "@" | "*" => "All arguments given to the script.".into(),
        "#" => "How many arguments the script got.".into(),
        "!" => "The process number of the last background command.".into(),
        "$" => "The process number of the shell.".into(),
        _ if name.bytes().all(|b| b.is_ascii_digit()) => {
            format!("Argument number {name} of the script.")
        }
        _ => {
            let end = name.find(|c: char| !(c.is_alphanumeric() || c == '_'));
            let name = &name[..end.unwrap_or(name.len())];
            format!("Replaced by the value of the variable `{name}`; by nothing if it isn’t set.")
        }
    }
}

fn redirect_about(redirect: &Redirect) -> String {
    let file = redirect
        .target
        .as_ref()
        .map_or_else(|| "a file".to_owned(), |t| format!("`{}`", t.text));
    let sign = redirect.sign.as_str();
    let digits = sign.trim_start_matches(|c: char| c.is_ascii_digit());
    let from = &sign[..sign.len() - digits.len()];
    let what = match from {
        "2" => "error messages",
        _ if digits.starts_with('&') || digits.starts_with('*') => "output and error messages",
        _ => "output",
    };
    match digits.trim_start_matches(['&', '*']) {
        "<<<" => format!("Gives the text {file} to the command as its input."),
        "<<" => "Gives the lines that follow to the command as its input.".into(),
        s if s.starts_with('<') => format!("Reads the command’s input from {file}."),
        s if s.starts_with(">&") => {
            if from == "2" {
                "Sends error messages to the same place as the output.".into()
            } else {
                "Sends the output to the same place as the error messages.".into()
            }
        }
        _ if file == "`/dev/null`" => format!("Throws the {what} away."),
        ">>" => format!("Adds the {what} to the end of {file}."),
        _ => format!("Writes the {what} to {file}, replacing what was in it."),
    }
}

fn argument_about(word: &Word, command: &str, files: bool, folders: bool) -> String {
    let what = match word.text.as_str() {
        "." => return "The folder you are in.".into(),
        ".." => return "The folder above the one you are in.".into(),
        "~" if word.home => return "Your home folder.".into(),
        "/" => return "The top folder of the whole system.".into(),
        _ => match (files, folders) {
            (true, true) => "The file or folder",
            (true, false) => "The file",
            (false, true) => "The folder",
            _ => "The text",
        },
    };
    if word.pattern {
        return format!(
            "A pattern: the shell replaces it with every matching name, and `{command}` gets them all."
        );
    }
    format!("{what} given to `{command}`.")
}

/// Turns byte offsets into UTF-16 ones. O(n + s log s) for s segments.
fn to_utf16(text: &str, segments: &mut [Segment]) {
    if text.is_ascii() {
        return;
    }
    let mut offsets: Vec<&mut usize> = segments
        .iter_mut()
        .flat_map(|s| [&mut s.range.start, &mut s.range.end])
        .collect();
    offsets.sort_unstable();
    let mut offsets = offsets.into_iter().peekable();
    let mut units = 0;
    for (at, c) in text.char_indices() {
        while let Some(offset) = offsets.next_if(|o| **o <= at) {
            *offset = units;
        }
        units += c.len_utf16();
    }
    for offset in offsets {
        *offset = units;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn explained(text: &str) -> Explanation {
        explain(
            text,
            false,
            &Pages::open().unwrap(),
            &Specs::open().unwrap(),
        )
    }
    /// `part|title|about|known` of every segment.
    fn show(text: &str) -> Vec<String> {
        let units: Vec<u16> = text.encode_utf16().collect();
        explained(text)
            .segments
            .iter()
            .map(|s| {
                let part = String::from_utf16(&units[s.range.clone()]).unwrap();
                format!("{part}|{}|{}|{}", s.title, s.about, s.known)
            })
            .collect()
    }
    #[track_caller]
    fn has(text: &str, want: &str) {
        let all = show(text);
        assert!(
            all.iter().any(|s| s.starts_with(want)),
            "{want} in {all:#?}"
        );
    }

    #[test]
    fn explains_every_part() {
        let text = "sudo git commit -qm 'ü x' --nope > log 2>&1";
        has(text, "sudo|sudo|");
        has(text, "git|git|");
        has(
            text,
            "commit|git commit|Commit files to the repository.|true",
        );
        has(text, "-qm|-q -m|`-q`: ");
        has(text, "'ü x'|ü x|The value for `-m, --message`.");
        has(
            text,
            "--nope|--nope|Lumen doesn’t know this option of `git commit`.|false",
        );
        has(text, "> log|>|Writes the output to `log`, replacing");
        has(text, "2>&1|2>&1|Sends error messages to the same place");
    }

    #[test]
    fn explains_signs_and_variables() {
        let text = "cat *.txt | grep $X && echo ${HOME} & A=1 ls .. 2>/dev/null";
        has(text, "*.txt|*.txt|A pattern");
        has(text, "||||Hands");
        has(text, "$X|$X|Replaced by the value of the variable `X`");
        has(text, "&&|&&|Runs the next command only if this one works.");
        has(text, "${HOME}|${HOME}|Your home folder.");
        has(text, "A=1|A=1|Sets the variable `A`");
        has(text, "..|..|The folder above");
        has(text, "2>/dev/null|2>|Throws the error messages away.");
    }

    #[test]
    fn unknown_programs_are_not_guessed() {
        has(
            "nosuchprog -x a",
            "nosuchprog|nosuchprog|The program to run. Lumen has no",
        );
        has(
            "$EDITOR x",
            "$EDITOR|$EDITOR|Runs the program this turns out to be",
        );
    }

    #[test]
    fn shows_examples_of_the_real_command() {
        let found = explained("sudo git commit");
        assert_eq!(found.page.as_deref(), Some("git commit"));
        assert!(
            found
                .examples
                .iter()
                .any(|e| e.command == "git commit --amend")
        );
        assert!(explained("ls").examples.len() > 3);
        assert_eq!(
            explained(&"a".repeat(MAX_LENGTH + 1)),
            Explanation::default()
        );
        assert_eq!(explained(""), Explanation::default());
    }

    #[test]
    fn half_typed_lines_work_too() {
        has("git commit -m \"wip", "\"wip|wip|The value for");
        has("ls |", "ls|ls|");
    }

    #[test]
    fn the_pages_are_clean() {
        let pages = Pages::open().unwrap();
        let db = pages.0.lock().unwrap();
        let (all, odd): (i64, i64) = db
            .query_row(
                "SELECT count(*), sum(name = '' OR about = '' OR examples GLOB
                 '*[' || char(1) || '-' || char(8) || char(11) || '-' || char(31) || ']*') FROM page",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert!(all > 7_000 && odd == 0, "{all} pages, {odd} odd");
        assert!(
            DATA.len() < 6 * 1024 * 1024,
            "the data grew: see data/build-explain.mjs"
        );
    }
}
