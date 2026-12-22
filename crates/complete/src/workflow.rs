//! Workflows: saved commands with fill-in-the-blank `{{name}}` slots. Here they are checked,
//! read from and written to YAML, and filled in. Nothing here runs anything.

use crate::quote::quoted;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use thiserror::Error;

/// Longest YAML file read, in bytes.
pub const MAX_YAML: usize = 256 * 1024;
/// Longest command, in bytes.
const MAX_COMMAND: usize = 8 * 1024;
/// Longest name, default, value or description, in bytes.
const MAX_TEXT: usize = 2 * 1024;
const MAX_STEPS: usize = 50;
const MAX_PARAMS: usize = 30;

/// What is wrong with a workflow or a value, in words for the user.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
#[error("{0}")]
pub struct WorkflowError(String);

type Result<T> = std::result::Result<T, WorkflowError>;

fn fail<T>(message: impl Into<String>) -> Result<T> {
    Err(WorkflowError(message.into()))
}

/// Saved commands with blanks to fill in.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Workflow {
    /// Shown in lists.
    pub name: String,
    /// What it is for.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
    /// The blanks.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub params: Vec<Param>,
    /// Run in order.
    pub steps: Vec<Step>,
}

/// A blank, written `{{name}}` in the commands.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Param {
    /// Letters, digits and `_`.
    pub name: String,
    /// Filled in at first.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub default: String,
    /// What to enter.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
    /// Put in as it is, not as one quoted argument: the shell acts on what it holds.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub raw: bool,
}

/// One command.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Step {
    /// The command line.
    pub command: String,
    /// What it does.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
}

/// Where a part of a final command comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PartKind {
    /// The workflow itself.
    Text,
    /// A value, quoted for the shell.
    Value,
    /// A value put in as it is.
    Raw,
}

/// A run of a final command. All of them together are the command.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Part {
    /// The text.
    pub text: String,
    /// Where it comes from.
    pub kind: PartKind,
}

/// Characters that are invisible or change the order text is shown in: a command holding one
/// could look different from what it does.
fn deceptive(c: char) -> bool {
    matches!(c, '\u{200b}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}'
        | '\u{2060}'..='\u{2069}' | '\u{feff}' | '\u{61c}' | '\u{ad}' | '\u{e0000}'..='\u{e007f}')
}

fn is_name(name: &str) -> bool {
    name.len() <= 64
        && name.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_')
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// Where the shell is after some text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Place {
    Plain,
    Quoted,
    Escaped,
    Backticks,
    HereDocument,
}

/// The place at the end of `text`. When in doubt it is not [`Place::Plain`]. O(n).
fn place(text: &str, powershell: bool) -> Place {
    let escape = if powershell { '`' } else { '\\' };
    let mut quote = None;
    let mut backticks = false;
    let mut word_start = true;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        let was_start = std::mem::replace(&mut word_start, false);
        // PowerShell takes typographic quotes for plain ones.
        let c = match c {
            '‘' | '’' | '‚' | '‛' if powershell => '\'',
            '“' | '”' | '„' if powershell => '"',
            c => c,
        };
        if c == escape && quote != Some('\'') {
            if chars.next().is_none() {
                return Place::Escaped;
            }
        } else if let Some(q) = quote {
            if c == q {
                quote = None;
            }
        } else {
            match c {
                '\'' | '"' => quote = Some(c),
                '`' => backticks = !backticks,
                '<' if !powershell && chars.peek() == Some(&'<') => {
                    chars.next();
                    if chars.next_if_eq(&'<').is_none() {
                        return Place::HereDocument;
                    }
                }
                '#' if was_start => while chars.next_if(|c| *c != '\n').is_some() {},
                c => word_start = c.is_whitespace() || matches!(c, ';' | '&' | '|' | '('),
            }
        }
    }
    if quote.is_some() {
        Place::Quoted
    } else if backticks {
        Place::Backticks
    } else {
        Place::Plain
    }
}

/// `command` cut at the slots of `params`: text before a slot and the slot's parameter, then
/// the rest. `{{…}}` with another name is ordinary text (`docker --format '{{.Names}}'`). O(n).
fn slots<'a>(command: &'a str, params: &'a [Param]) -> (Vec<(&'a str, &'a Param)>, &'a str) {
    let mut found = Vec::new();
    let mut from = 0;
    let mut search = 0;
    while let Some(open) = command[search..].find("{{").map(|i| search + i) {
        search = open + 2;
        let Some(close) = command[search..].find("}}").map(|i| search + i) else {
            break;
        };
        let name = command[search..close].trim();
        if let Some(param) = params.iter().find(|p| p.name == name) {
            found.push((&command[from..open], param));
            from = close + 2;
            search = from;
        }
    }
    (found, &command[from..])
}

impl Workflow {
    /// Reads one from YAML. Checked like [`Workflow::check`].
    ///
    /// # Errors
    /// Says what is wrong with the file.
    pub fn from_yaml(text: &str) -> Result<Self> {
        if text.len() > MAX_YAML {
            return fail("This file is too large to be a workflow.");
        }
        let workflow: Self = serde_saphyr::from_str(text).map_err(|e| {
            let message = e.to_string();
            let first = message.lines().next().unwrap_or_default();
            WorkflowError(format!("This isn’t a workflow Lumen can read: {first}"))
        })?;
        workflow.check()?;
        Ok(workflow)
    }

    /// Writes it as YAML.
    ///
    /// # Errors
    /// Fails if it can't be written.
    pub fn to_yaml(&self) -> Result<String> {
        serde_saphyr::to_string(self).map_err(|e| WorkflowError(e.to_string()))
    }

    /// Whether it can be saved: names, sizes, and no characters that hide what a command does.
    ///
    /// # Errors
    /// Says what to change.
    pub fn check(&self) -> Result<()> {
        if self.name.trim().is_empty() {
            return fail("Give the workflow a name.");
        }
        if self.steps.is_empty() || self.steps.len() > MAX_STEPS {
            return fail(format!("A workflow has 1 to {MAX_STEPS} steps."));
        }
        if self.params.len() > MAX_PARAMS {
            return fail(format!("A workflow has at most {MAX_PARAMS} blanks."));
        }
        let mut names = HashSet::new();
        for p in &self.params {
            if !is_name(&p.name) {
                return fail(format!(
                    "“{}” can’t name a blank: use letters, digits and _.",
                    p.name
                ));
            }
            if !names.insert(&p.name) {
                return fail(format!("Two blanks are named “{}”.", p.name));
            }
        }
        let texts = self
            .params
            .iter()
            .flat_map(|p| [&p.default, &p.description])
            .chain(self.steps.iter().map(|s| &s.description))
            .chain([&self.name, &self.description]);
        for text in texts {
            if text.len() > MAX_TEXT || text.chars().any(|c| c.is_control() && c != '\n') {
                return fail("A name or description is too long or holds control characters.");
            }
            if text.chars().any(deceptive) {
                return fail("A name or description holds invisible characters.");
            }
        }
        for (i, step) in self.steps.iter().enumerate() {
            let n = i + 1;
            if step.command.trim().is_empty() {
                return fail(format!("Step {n} has no command."));
            }
            if step.command.len() > MAX_COMMAND {
                return fail(format!("Step {n} is too long."));
            }
            let control = |c: char| c.is_control() && !matches!(c, '\n' | '\t');
            if step.command.chars().any(|c| control(c) || deceptive(c)) {
                return fail(format!(
                    "Step {n} holds invisible characters, so it could do something else than it shows."
                ));
            }
        }
        Ok(())
    }

    /// The final commands, one per step, with `values` in the slots. A value stays one
    /// argument whatever it holds, unless its parameter is `raw`. O(total length · slots).
    ///
    /// # Errors
    /// Says which value is missing or can't be used, or which slot is in a place where a
    /// value can't be kept apart from the command.
    #[allow(clippy::implicit_hasher)]
    pub fn fill(
        &self,
        values: &HashMap<String, String>,
        powershell: bool,
    ) -> Result<Vec<Vec<Part>>> {
        self.check()?;
        let mut out = Vec::with_capacity(self.steps.len());
        for (i, step) in self.steps.iter().enumerate() {
            let (found, rest) = slots(&step.command, &self.params);
            let mut parts = Vec::with_capacity(found.len() * 2 + 1);
            for (before, param) in found {
                push_text(&mut parts, before);
                let value = values.get(&param.name).map_or("", String::as_str);
                parts.push(if param.raw {
                    raw(param, value)?
                } else {
                    // Everything of the template up to here; the slots before are plain words.
                    let at = before.as_ptr() as usize - step.command.as_ptr() as usize;
                    let end = at + before.len();
                    argument(param, value, &step.command[..end], i + 1, powershell)?
                });
            }
            push_text(&mut parts, rest);
            out.push(parts);
        }
        Ok(out)
    }
}

fn push_text(parts: &mut Vec<Part>, text: &str) {
    if !text.is_empty() {
        parts.push(Part {
            text: text.to_owned(),
            kind: PartKind::Text,
        });
    }
}

fn usable(param: &Param, value: &str) -> Result<()> {
    if value.len() > MAX_TEXT {
        return fail(format!("The value of “{}” is too long.", param.name));
    }
    if value.chars().any(|c| c.is_control() || deceptive(c)) {
        return fail(format!(
            "The value of “{}” holds a line break or invisible characters.",
            param.name
        ));
    }
    Ok(())
}

fn raw(param: &Param, value: &str) -> Result<Part> {
    usable(param, value)?;
    Ok(Part {
        text: value.to_owned(),
        kind: PartKind::Raw,
    })
}

/// `value` as one argument of the shell. `before`: the command up to the slot.
fn argument(
    param: &Param,
    value: &str,
    before: &str,
    step: usize,
    powershell: bool,
) -> Result<Part> {
    let slot = format!("{{{{{}}}}}", param.name);
    match place(before, powershell) {
        Place::Plain => {}
        Place::Quoted => {
            return fail(format!(
                "Step {step}: take {slot} out of the quotes. Lumen quotes values itself."
            ));
        }
        Place::Escaped => {
            return fail(format!("Step {step}: remove the character before {slot}."));
        }
        Place::Backticks => {
            return fail(format!(
                "Step {step}: {slot} can’t be inside `…`. Use $(…) instead."
            ));
        }
        Place::HereDocument => {
            return fail(format!(
                "Step {step}: {slot} can’t come after <<, where text isn’t read as arguments."
            ));
        }
    }
    usable(param, value)?;
    if value.is_empty() {
        return fail(format!("Fill in “{}”.", param.name));
    }
    // `~/x` at the start of a word means the home folder, as when typed.
    let home = before.is_empty() || before.ends_with([' ', '\t']);
    let (tilde, rest) = match value.strip_prefix("~/") {
        Some(rest) if home => ("~/", rest),
        _ => ("", value),
    };
    let rest = if rest.is_empty() {
        String::new()
    } else {
        quoted(rest, None, powershell)
            .ok_or_else(|| WorkflowError(format!("“{}” can’t be used here.", param.name)))?
    };
    Ok(Part {
        text: format!("{tilde}{rest}"),
        kind: PartKind::Value,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn workflow(command: &str, raw: bool) -> Workflow {
        Workflow {
            name: "Test".into(),
            params: vec![Param {
                name: "x".into(),
                raw,
                ..Param::default()
            }],
            steps: vec![Step {
                command: command.into(),
                ..Step::default()
            }],
            ..Workflow::default()
        }
    }

    fn fill_as(command: &str, value: &str, raw: bool, powershell: bool) -> Result<String> {
        let values = HashMap::from([("x".to_owned(), value.to_owned())]);
        let steps = workflow(command, raw).fill(&values, powershell)?;
        Ok(steps[0].iter().map(|p| p.text.as_str()).collect())
    }

    fn fill(command: &str, value: &str) -> Result<String> {
        fill_as(command, value, false, false)
    }

    #[test]
    fn puts_values_in_as_one_argument() {
        for (command, value, want) in [
            ("git switch {{x}}", "main", "git switch main"),
            (
                "git commit -m {{ x }}",
                "it's ok",
                "git commit -m it\\'s\\ ok",
            ),
            ("a --m={{x}} {{x}}", "b c", "a --m=b\\ c b\\ c"),
            ("ls {{x}}", "~/my dir", "ls ~/my\\ dir"),
            ("ls a{{x}}", "~/b", "ls a\\~/b"),
            ("ls {{x}}", "~root", "ls \\~root"),
            ("echo $(date) {{x}}", "a", "echo $(date) a"),
            ("# it's\nls {{x}}", "a", "# it's\nls a"),
            ("cat <<< {{x}}", "a", "cat <<< a"),
            (
                "docker ps --format '{{.Names}} {{y}}' {{x}}",
                "a",
                "docker ps --format '{{.Names}} {{y}}' a",
            ),
        ] {
            assert_eq!(fill(command, value).as_deref(), Ok(want), "{command}");
        }
    }

    #[test]
    fn refuses_slots_where_a_value_could_escape() {
        for (command, says) in [
            ("echo \"{{x}}\"", "quotes"),
            ("echo 'a {{x}}'", "quotes"),
            ("echo \"$(echo {{x}})\"", "quotes"),
            ("echo \\{{x}}", "character before"),
            ("echo `cat {{x}}`", "$(…)"),
            ("cat <<EOF\n{{x}}\nEOF", "<<"),
        ] {
            let err = fill(command, "a").unwrap_err().to_string();
            assert!(err.contains(says), "{command}: {err}");
        }
        assert!(fill_as("echo ‘{{x}}’", "a", false, true).is_err());
        assert!(fill_as("echo `{{x}}", "a", false, true).is_err());
        for value in ["", "a\nb", "a\x1b[A", "a\u{202e}b"] {
            assert!(fill("echo {{x}}", value).is_err(), "{value:?}");
        }
        assert!(fill_as("echo {{x}}", "a\nb", true, false).is_err());
    }

    #[test]
    fn raw_values_go_in_as_they_are_and_are_marked() {
        let values = HashMap::from([("x".to_owned(), "-v | wc".to_owned())]);
        let steps = workflow("ls \"{{x}}\"", true).fill(&values, false).unwrap();
        assert_eq!(steps[0][1].kind, PartKind::Raw);
        assert_eq!(steps[0][1].text, "-v | wc");
        assert_eq!(fill_as("ls {{x}}", "", true, false).as_deref(), Ok("ls "));
    }

    /// Whatever a value holds, the shell must see it as one argument and run nothing.
    #[cfg(unix)]
    #[test]
    fn hostile_values_stay_one_argument_in_real_shells() {
        let hostile = [
            "; echo pwned",
            "$(echo pwned)",
            "`echo pwned`",
            "' ; echo pwned ; '",
            "\" ; echo pwned ; \"",
            "a && echo pwned",
            "| echo pwned",
            "> /dev/null",
            "\\'; echo pwned",
            "$HOME ${PATH} *",
            "{a,b} [a-z]? !! ^a",
            "#x",
            "&",
        ];
        for shell in ["sh", "bash", "zsh", "fish"] {
            for command in [
                "printf '<%s>' {{x}}",
                "true; printf '<%s>' {{x}} && true",
                "printf '<%s>' $(printf %s {{x}}) # {{x}}",
            ] {
                // Command substitution splits its result into words.
                let splits = command.contains("$(");
                for value in hostile {
                    let script = fill(command, value).unwrap();
                    let run = std::process::Command::new(shell)
                        .args(["-c", &script])
                        .output();
                    let Ok(out) = run else {
                        continue; // not installed
                    };
                    let got = String::from_utf8_lossy(&out.stdout).into_owned();
                    if splits {
                        assert!(
                            !got.contains("<pwned>\n") && out.stderr.is_empty(),
                            "{shell}: {script}"
                        );
                    } else {
                        assert_eq!(got, format!("<{value}>"), "{shell}: {script}");
                    }
                }
            }
        }
    }

    #[test]
    fn yaml_round_trips_and_says_what_is_wrong() {
        let text = "name: Release\ndescription: Tag and push\nparams:\n  - name: tag\n    default: v1\nsteps:\n  - command: git tag {{tag}}\n  - command: git push --tags\n    description: Publishes it\n";
        let workflow = Workflow::from_yaml(text).unwrap();
        assert_eq!(workflow.params[0].default, "v1");
        assert!(!workflow.params[0].raw);
        assert_eq!(
            Workflow::from_yaml(&workflow.to_yaml().unwrap()),
            Ok(workflow)
        );
        for (text, says) in [
            ("name: x\nsteps: []", "steps"),
            ("name: ''\nsteps: [{command: a}]", "name"),
            ("name: x\nsteps: [{command: a, run: now}]", "run"),
            (
                "name: x\nparams: [{name: a b}]\nsteps: [{command: a}]",
                "a b",
            ),
            ("name: x\nsteps: [{command: \"a\\u202Eb\"}]", "invisible"),
            ("name: x\nsteps: [{command: \"a\\rb\"}]", "invisible"),
            (": : :", "read"),
        ] {
            let err = Workflow::from_yaml(text).unwrap_err().to_string();
            assert!(err.contains(says), "{text}: {err}");
        }
    }

    #[test]
    fn awkward_text_survives_yaml() {
        let mut w = workflow("echo '{{x}}: #' \"\\n\"\n\techo - yes", false);
        w.params[0].default = "no".into();
        w.name = "1.0".into();
        assert_eq!(Workflow::from_yaml(&w.to_yaml().unwrap()), Ok(w));
    }
}
