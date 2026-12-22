//! Autocomplete: what can come next on a half-typed command line.

use crate::files;
use crate::line::{Line, parse};
use crate::quote::quoted;
use crate::specs::{Node, NodeKind, Place, Specs};
use crate::{Programs, rank};
use std::path::Path;

/// Most suggestions returned.
const LIMIT: usize = 50;
/// Longest description, in characters.
const ABOUT: usize = 90;

/// What a suggestion is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// A program, alias, function or built-in.
    Program,
    /// A subcommand.
    Subcommand,
    /// A flag.
    Flag,
    /// A value of a flag or argument.
    Value,
    /// A file.
    File,
    /// A folder.
    Folder,
    /// A git branch.
    Branch,
    /// A script from `package.json`.
    Script,
}

/// One thing that can be typed next.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Suggestion {
    /// What it is called.
    pub label: String,
    /// The text to put in place of the replaced part, quoted for the shell.
    pub insert: String,
    /// One line on what it does; may be empty.
    pub about: String,
    /// What it is.
    pub kind: Kind,
    /// Matched characters of `label`, as UTF-16 offsets.
    pub hits: Vec<u32>,
}

/// Suggestions, best first, and the text before the cursor they replace.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Completion {
    /// UTF-16 units before the cursor.
    pub replace: usize,
    /// At most 50.
    pub items: Vec<Suggestion>,
}

/// A half-typed command line and where it is typed.
#[derive(Clone, Copy)]
pub struct Request<'a> {
    /// The text before the cursor.
    pub line: &'a str,
    /// The user asked (Tab): also list files where nothing was typed yet.
    pub asked: bool,
    /// The shell is `PowerShell`.
    pub powershell: bool,
    /// The folder the shell is in.
    pub cwd: Option<&'a Path>,
    /// The home folder.
    pub home: Option<&'a Path>,
    /// What the shell can run.
    pub programs: &'a Programs,
    /// Lists the branches of the repository the shell is in. Called only when needed.
    pub branches: &'a dyn Fn() -> Vec<String>,
}

/// Candidates of one kind, before ranking.
struct Candidate {
    label: String,
    about: String,
    kind: Kind,
}

/// Suggests what can come at the end of `request.line`. Reads at most one folder, one
/// `package.json` and the branch list; never runs anything.
#[must_use]
pub fn complete(request: &Request, specs: &Specs) -> Completion {
    let Some(line) = parse(request.line, request.powershell) else {
        return Completion::default();
    };
    if line.redirect {
        return paths(request, &line, false);
    }
    if line.words.is_empty() {
        let path_like = line.word.contains(is_separator(request)) || line.word.starts_with('~');
        return if path_like {
            paths(request, &line, false)
        } else if line.word.is_empty() {
            Completion::default()
        } else {
            programs(request, &line, specs)
        };
    }
    // `--flag=value`: complete the value.
    if let Some((flag, value)) = line.word.split_once('=')
        && flag.starts_with('-')
        && !line.mixed_word
        && line.quote.is_none()
        && let Some(place) = specs.flag_value(&line.words, flag)
    {
        let line = Line {
            start: line.start + flag.len() + 1,
            name_start: line.name_start.max(line.start + flag.len() + 1),
            word: value.to_owned(),
            words: line.words.clone(),
            ..line
        };
        return arguments(request, &line, &place);
    }
    match specs.place(&line.words) {
        Some(place) => arguments(request, &line, &place),
        // Not a program Lumen knows: files are the best guess.
        None if line.word.starts_with('-') => Completion::default(),
        None => paths(request, &line, false),
    }
}

fn is_separator(request: &Request) -> impl Fn(char) -> bool + use<> {
    let powershell = request.powershell;
    move |c| c == '/' || (powershell && c == '\\')
}

fn programs(request: &Request, line: &Line, specs: &Specs) -> Completion {
    let ranked = rank(&line.word, &request.programs.names, LIMIT);
    let items: Vec<Candidate> = ranked
        .into_iter()
        .map(|r| {
            let name = &request.programs.names[r.index];
            Candidate {
                label: name.clone(),
                about: specs
                    .program(name)
                    .map(|n| n.about.clone())
                    .unwrap_or_default(),
                kind: Kind::Program,
            }
        })
        .collect();
    finish(request, line, &items)
}

/// Subcommands, flags, values, branches and scripts; files when there are none of those.
fn arguments(request: &Request, line: &Line, place: &Place) -> Completion {
    let flag = line.word.starts_with('-') && !place.flag_value;
    let mut items: Vec<Candidate> = Vec::new();
    if !flag && !place.flag_value {
        if wants_branch(&line.words, place) {
            items.extend((request.branches)().into_iter().map(|label| Candidate {
                label,
                about: String::new(),
                kind: Kind::Branch,
            }));
        }
        if let Some(cwd) = request.cwd.filter(|_| wants_script(&line.words, place)) {
            items.extend(
                files::scripts(cwd)
                    .into_iter()
                    .map(|(label, runs)| Candidate {
                        label,
                        about: shorten(&runs),
                        kind: Kind::Script,
                    }),
            );
        }
    }
    let known = place
        .choices
        .iter()
        .filter(|c| (c.kind == NodeKind::Option) == flag)
        .map(|c| Candidate {
            label: spelling(c, &line.word).to_owned(),
            about: c.about.clone(),
            kind: match c.kind {
                NodeKind::Command => Kind::Subcommand,
                NodeKind::Option => Kind::Flag,
                NodeKind::Value => Kind::Value,
            },
        });
    items.extend(known);
    let folders_only = place.folders && !place.files;
    let has_folder = line.word.contains(is_separator(request));
    if !flag && !has_folder && (place.files || place.folders) {
        items.extend(names(request, line, "", &line.word, folders_only));
    }
    let found = finish(request, line, &items);
    if found.items.is_empty() && has_folder && !flag {
        return paths(request, line, folders_only);
    }
    found
}

fn wants_branch(words: &[String], place: &Place) -> bool {
    words.first().is_some_and(|w| w == "git")
        && match place.command.as_str() {
            "checkout" | "switch" | "merge" | "rebase" | "branch" | "log" | "diff" | "show"
            | "reset" | "cherry-pick" => true,
            // The first argument is the remote.
            "push" | "pull" | "fetch" => place.given > 0,
            _ => false,
        }
}

fn wants_script(words: &[String], place: &Place) -> bool {
    let Some(program) = words.first() else {
        return false;
    };
    place.given == 0
        && match program.as_str() {
            "npm" => matches!(place.command.as_str(), "run" | "run-script"),
            "pnpm" | "yarn" | "bun" => {
                place.command == "run" || (words.len() == 1 && place.command == *program)
            }
            _ => false,
        }
}

/// The spelling to offer: one that continues what is typed, else the longest.
fn spelling<'a>(node: &'a Node, typed: &str) -> &'a str {
    let names = &node.names;
    let fits = names
        .iter()
        .filter(|n| typed.len() > 1 && n.starts_with(typed))
        .min_by_key(|n| n.len());
    fits.or_else(|| names.iter().max_by_key(|n| n.len()))
        .map_or("", String::as_str)
}

fn shorten(text: &str) -> String {
    let line = text.replace(char::is_control, " ");
    match line.char_indices().nth(ABOUT) {
        Some((cut, _)) => format!("{}…", &line[..cut]),
        None => line,
    }
}

/// Ranks candidates against the word being typed: those starting with it first.
fn finish(request: &Request, line: &Line, items: &[Candidate]) -> Completion {
    if line.mixed_word || line.dynamic {
        return Completion::default();
    }
    ranked(request, line, items, &line.word, line.start)
}

fn ranked(
    request: &Request,
    line: &Line,
    items: &[Candidate],
    typed: &str,
    start: usize,
) -> Completion {
    let labels: Vec<&str> = items.iter().map(|c| c.label.as_str()).collect();
    let mut order = rank(typed, &labels, LIMIT);
    order.sort_by_key(|r| !labels[r.index].starts_with(typed));
    let items: Vec<Suggestion> = order
        .into_iter()
        .filter_map(|r| {
            let c = &items[r.index];
            let mut insert = quoted(&c.label, line.quote, request.powershell)?;
            if matches!(c.kind, Kind::File | Kind::Folder)
                && start == line.start
                && line.quote.is_none()
                && c.label.starts_with('-')
            {
                insert.insert_str(0, "./"); // a name, not a flag
            }
            if c.kind == Kind::Folder {
                insert.push('/');
            } else {
                insert.extend(line.quote);
                insert.push(' ');
            }
            Some(Suggestion {
                label: c.label.clone(),
                insert,
                about: c.about.clone(),
                kind: c.kind,
                hits: r.hits,
            })
        })
        .collect();
    // Nothing left to complete.
    if let [only] = items.as_slice()
        && only.label == typed
        && !request.asked
    {
        return Completion::default();
    }
    Completion {
        replace: request.line[start..].encode_utf16().count(),
        items,
    }
}

fn paths(request: &Request, line: &Line, folders_only: bool) -> Completion {
    let cut = line.word.rfind(is_separator(request)).map_or(0, |i| i + 1);
    let (dir, name) = line.word.split_at(cut);
    let items = names(request, line, dir, name, folders_only);
    ranked(request, line, &items, name, line.name_start)
}

/// The names in the folder `dir` (as typed) that may match `name`.
fn names(
    request: &Request,
    line: &Line,
    dir: &str,
    name: &str,
    folders_only: bool,
) -> Vec<Candidate> {
    // `~` is only the home folder outside quotes. Files nobody typed a letter of are listed
    // only when asked for.
    if line.dynamic
        || line.mixed
        || (line.word.is_empty() && !request.asked)
        || (dir.starts_with('~') && line.quote.is_some())
    {
        return Vec::new();
    }
    // PowerShell reads `\` as a separator on every system.
    let slashes = (request.powershell && !cfg!(windows)).then(|| dir.replace('\\', "/"));
    let dir = slashes.as_deref().unwrap_or(dir);
    let Some(dir) = files::folder(dir, request.cwd, request.home) else {
        return Vec::new();
    };
    files::list(&dir, name, folders_only)
        .into_iter()
        .map(|e| Candidate {
            label: e.name,
            about: String::new(),
            kind: if e.is_dir { Kind::Folder } else { Kind::File },
        })
        .collect()
}

#[cfg(test)]
#[allow(clippy::assert_is_empty)] // the failing list isn't what a reader needs
mod tests {
    use super::*;
    use std::path::PathBuf;

    struct Setup {
        dir: PathBuf,
        programs: Programs,
        specs: Specs,
    }

    impl Setup {
        fn new(name: &str) -> Self {
            let dir =
                std::env::temp_dir().join(format!("lumen-suggest-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(dir.join("src/inner dir")).unwrap();
            std::fs::create_dir_all(dir.join(".hidden")).unwrap();
            for f in ["src/main.rs", "src/$(id).txt", "notes.txt", "-odd"] {
                std::fs::write(dir.join(f), "").unwrap();
            }
            std::fs::write(
                dir.join("package.json"),
                r#"{"scripts":{"dev":"vite","build:all":"tsc && vite build"}}"#,
            )
            .unwrap();
            let programs = Programs {
                names: ["cargo", "git", "gitk", "grep", "ls"]
                    .map(str::to_owned)
                    .into(),
                ..Programs::default()
            };
            Self {
                dir,
                programs,
                specs: Specs::open().unwrap(),
            }
        }

        fn ask(&self, line: &str, asked: bool, powershell: bool) -> Completion {
            let request = Request {
                line,
                asked,
                powershell,
                cwd: Some(&self.dir),
                home: Some(&self.dir),
                programs: &self.programs,
                branches: &|| vec!["main".into(), "feature/login".into(), "fix$(id)".into()],
            };
            complete(&request, &self.specs)
        }

        fn labels(&self, line: &str) -> Vec<String> {
            self.ask(line, false, false)
                .items
                .into_iter()
                .map(|i| i.label)
                .collect()
        }

        /// The line after accepting the first suggestion.
        fn accept(&self, line: &str) -> String {
            let c = self.ask(line, true, false);
            let first = c
                .items
                .first()
                .unwrap_or_else(|| panic!("nothing for {line:?}"));
            assert!(line.is_ascii());
            format!("{}{}", &line[..line.len() - c.replace], first.insert)
        }
    }

    impl Drop for Setup {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    #[test]
    fn programs_with_descriptions() {
        let s = Setup::new("programs");
        let c = s.ask("gi", false, false);
        assert_eq!(c.replace, 2);
        assert_eq!(c.items[0].label, "git");
        assert_eq!(c.items[0].hits, [0, 1]);
        assert!(!c.items[0].about.is_empty());
        assert!(s.labels("").is_empty());
        assert_eq!(s.accept("ls | gre"), "ls | grep ");
        assert_eq!(s.accept("sudo car"), "sudo cargo ");
    }

    #[test]
    fn subcommands_flags_and_values() {
        let s = Setup::new("flags");
        assert_eq!(s.accept("git comm"), "git commit ");
        assert_eq!(s.accept("git commit --ame"), "git commit --amend ");
        assert!(s.labels("git commit --").len() > 10);
        assert!(s.labels("git commit --").iter().all(|l| l.starts_with('-')));
        assert!(s.labels("git ").iter().all(|l| !l.starts_with('-')));
        assert!(s.labels("git commit -m ").is_empty());
        // A finished word needs no list.
        assert!(
            !s.labels("git commit --amend").contains(&"--amend".into())
                || s.labels("git commit --amend").len() > 1
        );
    }

    #[test]
    fn branches_and_scripts() {
        let s = Setup::new("branches");
        assert_eq!(
            s.accept("git checkout feature/l"),
            "git checkout feature/login "
        );
        assert_eq!(s.accept("git switch 'feat"), "git switch 'feature/login' ");
        assert_eq!(s.accept("git merge fix"), "git merge fix\\$\\(id\\) ");
        assert!(s.labels("git push ").iter().all(|l| l != "main"));
        assert!(s.labels("git push origin ").contains(&"main".into()));
        let c = s.ask("npm run ", false, false);
        let dev = c.items.iter().find(|i| i.label == "dev").unwrap();
        assert_eq!((dev.about.as_str(), dev.kind), ("vite", Kind::Script));
        assert_eq!(s.accept("pnpm bui"), "pnpm build:all ");
        assert!(!s.labels("npm d").contains(&"dev".into()));
    }

    #[test]
    fn paths() {
        let s = Setup::new("paths");
        assert_eq!(s.accept("cat src/ma"), "cat src/main.rs ");
        assert_eq!(s.accept("cat ~/src/ma"), "cat ~/src/main.rs ");
        assert_eq!(s.accept("cd sr"), "cd src/");
        assert_eq!(s.accept("cd src/in"), "cd src/inner\\ dir/");
        assert_eq!(s.accept("cat 'src/in"), "cat 'src/inner dir/");
        let odd = s.ask("cat src/", false, false);
        let odd = odd.items.iter().find(|i| i.label.starts_with('$')).unwrap();
        assert_eq!(odd.insert, "\\$\\(id\\).txt ");
    }

    #[test]
    fn files_only_where_they_belong() {
        let s = Setup::new("where");
        assert_eq!(s.labels("cd "), ["-", "~"], "nothing typed, not asked");
        let c = s.ask("cd ", true, false);
        assert!(c.items.iter().any(|i| i.label == "src"));
        assert!(c.items.iter().all(|i| i.kind != Kind::File));
        assert!(
            !s.labels("cat .").is_empty() && s.labels("cat .").iter().all(|l| l.starts_with('.'))
        );
        assert_eq!(s.accept("unknown-tool no"), "unknown-tool notes.txt ");
        assert_eq!(s.accept("echo x > no"), "echo x > notes.txt ");
        assert!(s.labels("cat $HOME/no").is_empty());
        assert!(s.labels("cat 'no'").is_empty());
        let odd = s.ask("rm ", true, false);
        let odd = odd.items.iter().find(|i| i.label == "-odd").unwrap();
        assert_eq!(odd.insert, "./-odd ");
    }

    #[test]
    fn powershell_and_wide_characters() {
        let s = Setup::new("pwsh");
        let c = s.ask("cat .\\src\\inn", false, true);
        assert_eq!((c.replace, c.items[0].insert.as_str()), (3, "inner` dir/"));
        let c = s.ask("echo 👋; gi", false, false);
        assert_eq!(c.replace, 2);
        let c = s.ask("cat 👋é", false, false);
        assert_eq!(c.replace, 3);
    }
}
