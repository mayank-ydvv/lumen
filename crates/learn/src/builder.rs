//! The command builder: a form for a command's flags and arguments, and the command line made
//! from it. The result is only ever put at the prompt.

use std::collections::HashSet;

use crate::parse::{parse, program_name};
use lumen_complete::{Node, NodeKind, Role, Specs, quoted};

/// Something that can be typed in: a flag's value or an argument.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Field {
    /// It can't be left out.
    pub required: bool,
    /// It can be a file.
    pub files: bool,
    /// It can be a folder.
    pub folders: bool,
    /// The values it can have, where they are known.
    pub choices: Vec<String>,
}

/// A flag or subcommand to choose.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Choice {
    /// Its spellings; the first one is used in the command.
    pub names: Vec<String>,
    /// What it does; may be empty.
    pub about: String,
    /// The value it takes.
    pub value: Option<Field>,
}

/// A chosen flag.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Chosen {
    /// The first of its names.
    pub name: String,
    /// Its value; may be empty.
    pub value: String,
}

/// The form for one command.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Form {
    /// What stands before the program and stays there, such as `sudo `.
    pub prefix: String,
    /// Everything typed so far is in the form. If not, the form has only the program and its
    /// subcommands.
    pub whole: bool,
    /// The program and its subcommands so far.
    pub words: Vec<String>,
    /// What can follow them.
    pub subcommands: Vec<Choice>,
    /// The flags.
    pub flags: Vec<Choice>,
    /// Its arguments, if it takes any.
    pub argument: Option<Field>,
    /// Flags that the command already has.
    pub chosen: Vec<Chosen>,
    /// Arguments that it already has.
    pub arguments: Vec<String>,
}

/// The form for the first program in `command`; `None` when Lumen has no data on it. Flags
/// and arguments are filled in only if all of them can be. O(words × flags).
#[must_use]
pub fn form(command: &str, powershell: bool, specs: &Specs) -> Option<Form> {
    let script = parse(command, powershell);
    let first = script.commands.first()?;
    let layer = *first.layers().last()?;
    let (program, rest) = layer.split_first()?;
    let name = program_name(&program.text);
    let mut texts = vec![name];
    texts.extend(rest.iter().map(|w| w.text.as_str()));

    let mut words = vec![name.to_owned()];
    let mut chosen: Vec<Chosen> = Vec::new();
    let mut arguments = Vec::new();
    // Pipes, redirections and variables have no place in the form.
    let mut whole = script.commands.len() == 1 && first.redirects.is_empty();
    for (word, role) in rest.iter().zip(specs.roles(&texts)) {
        whole &= !word.dynamic && !word.pattern && word.home == is_home(&word.text);
        match role {
            Role::Subcommand(node) => words.push(first_name(&node)),
            Role::Flags(nodes, value) => {
                for node in nodes {
                    // `tar -x` leads to more flags, like a subcommand.
                    if node.kind == NodeKind::Command {
                        words.push(first_name(&node));
                    } else {
                        chosen.push(Chosen {
                            name: first_name(&node),
                            value: String::new(),
                        });
                    }
                }
                if let (Some(last), Some(at)) = (chosen.last_mut(), value) {
                    word.text
                        .get(at..)
                        .unwrap_or_default()
                        .clone_into(&mut last.value);
                }
            }
            Role::Value(_) => {
                if let Some(last) = chosen.last_mut() {
                    last.value.clone_from(&word.text);
                }
            }
            Role::Argument => arguments.push(word.text.clone()),
            Role::Unknown => whole = false,
        }
    }
    if !whole {
        chosen.clear();
        arguments.clear();
    }

    let prefix = command.get(..program.range.start).unwrap_or_default();
    let (subcommands, flags, argument) = choices(&words, specs)?;
    Some(Form {
        prefix: if whole { prefix.trim_start() } else { "" }.to_owned(),
        whole,
        words,
        subcommands,
        flags,
        argument,
        chosen,
        arguments,
    })
}

type Choices = (Vec<Choice>, Vec<Choice>, Option<Field>);

/// The subcommands, flags and arguments that can follow `words`.
fn choices(words: &[String], specs: &Specs) -> Option<Choices> {
    let place = specs.place(words)?;
    let (mut subcommands, mut flags) = (Vec::new(), Vec::new());
    let mut seen = HashSet::new();
    let mut values = Vec::new();
    for node in place.choices {
        let list = match node.kind {
            NodeKind::Command => &mut subcommands,
            NodeKind::Option => &mut flags,
            NodeKind::Value => {
                values.push(first_name(&node));
                continue;
            }
        };
        let value = (node.kind == NodeKind::Option && node.takes_value()).then(|| Field {
            required: node.needs_value(),
            files: node.takes_files(),
            folders: node.takes_folders(),
            choices: specs.values(&node),
        });
        // `--` ends the flags: the builder adds it where it is needed.
        let names = spellings(&node);
        if names != ["--"] && seen.insert(names.first().cloned()) {
            list.push(Choice {
                names,
                about: node.about,
                value,
            });
        }
    }
    let takes = place.takes_arguments || !values.is_empty();
    let argument = takes.then_some(Field {
        required: false,
        files: place.files,
        folders: place.folders,
        choices: values,
    });
    Some((subcommands, flags, argument))
}

/// Its names, without `x` where there is a `-x` (`tar x` and `tar -x` are the same).
fn spellings(node: &Node) -> Vec<String> {
    let dashed = |name: &String| node.is_named(&format!("-{name}"));
    node.names.iter().filter(|n| !dashed(n)).cloned().collect()
}

fn first_name(node: &Node) -> String {
    spellings(node).into_iter().next().unwrap_or_default()
}

/// The shell reads it as a path in the home folder.
fn is_home(text: &str) -> bool {
    text == "~" || text.starts_with("~/")
}

/// The command line for a filled-in form. Every value is quoted, so it stays one value, and
/// flags the command doesn't have are left out. `None` when a value can't be written safely
/// (control characters). O(flags × chosen).
#[must_use]
pub fn build(
    words: &[String],
    chosen: &[Chosen],
    arguments: &[String],
    powershell: bool,
    specs: &Specs,
) -> Option<String> {
    let (_, flags, _) = choices(words, specs)?;
    let word = |text: &str| -> Option<String> {
        // `~/` stays outside the quotes, or it would be a folder called `~`.
        match text.strip_prefix("~/") {
            Some("") => Some("~/".to_owned()),
            Some(rest) => Some(format!("~/{}", quoted(rest, None, powershell)?)),
            None if text == "~" => Some("~".to_owned()),
            None => quoted(text, None, powershell),
        }
    };
    let mut line = Vec::new();
    for name in words {
        line.push(word(name)?);
    }
    for flag in &flags {
        let Some(picked) = chosen.iter().find(|c| flag.names.first() == Some(&c.name)) else {
            continue;
        };
        let name = picked.name.clone();
        match &flag.value {
            Some(field) if !picked.value.is_empty() => {
                let value = word(&picked.value)?;
                if field.required {
                    line.push(name);
                    line.push(value);
                } else {
                    // An optional value after a space would be an argument.
                    let sign = if name.starts_with("--") { "=" } else { "" };
                    line.push(format!(
                        "{name}{sign}{}",
                        quoted(&picked.value, None, powershell)?
                    ));
                }
            }
            _ => line.push(name),
        }
    }
    let arguments: Vec<_> = arguments.iter().filter(|a| !a.is_empty()).collect();
    if arguments.iter().any(|a| a.starts_with('-')) && !powershell {
        line.push("--".to_owned());
    }
    for argument in arguments {
        line.push(word(argument)?);
    }
    Some(line.join(" "))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn open(command: &str) -> Form {
        form(command, false, &Specs::open().unwrap()).unwrap()
    }
    fn line(form: &Form, chosen: &[Chosen], arguments: &[String]) -> Option<String> {
        build(
            &form.words,
            chosen,
            arguments,
            false,
            &Specs::open().unwrap(),
        )
    }
    fn pick(name: &str, value: &str) -> Chosen {
        Chosen {
            name: name.to_owned(),
            value: value.to_owned(),
        }
    }

    #[test]
    fn makes_a_form_from_the_data() {
        let git = open("git");
        assert!(
            git.subcommands
                .iter()
                .any(|c| c.names == ["commit"] && !c.about.is_empty())
        );
        let commit = open("sudo git commit");
        assert_eq!((commit.prefix.as_str(), commit.whole), ("sudo ", true));
        assert_eq!(commit.words, ["git", "commit"]);
        let flag = |name: &str| {
            let found = commit
                .flags
                .iter()
                .find(|f| f.names.iter().any(|n| n == name));
            found.unwrap().value.clone()
        };
        assert!(flag("--message").unwrap().required);
        assert_eq!(flag("--amend"), None);
        assert!(open("rm").argument.unwrap().files);
        assert!(
            open("tar -x")
                .flags
                .iter()
                .any(|f| f.names.iter().any(|n| n == "--file"))
        );
        assert_eq!(form("nosuch", false, &Specs::open().unwrap()), None);
        assert_eq!(form("", false, &Specs::open().unwrap()), None);
    }

    #[test]
    fn takes_over_what_is_typed_and_gives_it_back() {
        for command in [
            "git commit -a -m 'it works'",
            "git",
            "rm -r a 'b c' ~/d",
            "tar -x -z -f a.tgz",
            "tar xzf a.tgz",
        ] {
            let form = open(command);
            assert!(form.whole, "{command}");
            let again = line(&form, &form.chosen, &form.arguments).unwrap();
            let same = open(&again);
            let sorted = |form: &Form| {
                let mut all: Vec<_> = form
                    .chosen
                    .iter()
                    .map(|c| (c.name.clone(), c.value.clone()))
                    .collect();
                all.sort();
                all
            };
            assert_eq!(sorted(&same), sorted(&form), "{command} → {again}");
            assert_eq!(
                (same.words, same.arguments),
                (form.words, form.arguments),
                "{command} → {again}"
            );
        }
        assert_eq!(open("A=1 sudo rm x").prefix, "A=1 sudo ");
        // What the form can't hold isn't half taken over.
        for command in [
            "rm -r $X",
            "rm -r *.o",
            "rm --nope a",
            "ls -l | wc",
            "rm '~/x'",
            "rm ~me/x",
            "ls > a",
        ] {
            let form = open(command);
            assert!(!form.whole && form.chosen.is_empty(), "{command}");
            assert_eq!(
                (form.arguments.len(), form.prefix.as_str()),
                (0, ""),
                "{command}"
            );
        }
    }

    #[test]
    fn values_stay_one_value() {
        let commit = open("git commit");
        let with = |value: &str| line(&commit, &[pick("-m", value)], &[]);
        for nasty in [
            "a; rm -rf /",
            "$(id)",
            "it's",
            "`id`",
            "a\"b",
            "x > y",
            "$HOME",
            "* ?",
            "-x",
        ] {
            let line = with(nasty).unwrap();
            let read = parse(&line, false);
            assert_eq!(read.commands.len(), 1, "{line}");
            let words: Vec<_> = read.commands[0]
                .words
                .iter()
                .map(|w| w.text.as_str())
                .collect();
            assert_eq!(words, ["git", "commit", "-m", nasty], "{line}");
        }
        assert_eq!(with("a\rb"), None);
        assert_eq!(with("").unwrap(), "git commit -m");
        let rm = open("rm");
        let line = line(
            &rm,
            &[pick("--nope", "")],
            &["-f".into(), "~/a b".into(), String::new()],
        );
        assert_eq!(line.unwrap(), "rm -- -f ~/a\\ b");
    }

    #[test]
    fn an_optional_value_is_joined_to_its_flag() {
        let tar = open("tar");
        let made = line(&tar, &[pick("--backup", "simple")], &["x".into()]).unwrap();
        assert_eq!(made, "tar --backup=simple x");
    }
}
