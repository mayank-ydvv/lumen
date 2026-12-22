//! Subcommands, flags and descriptions of about 700 programs, from a read-only database built
//! into the app. See `data/build-specs.mjs`.

use rusqlite::{Connection, MAIN_DB, Result, params};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};

static DATA: &[u8] = include_bytes!("../specs.db");

/// Lists of children remembered; one line needs only a few.
const REMEMBERED: usize = 16;

/// What a [`Node`] is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NodeKind {
    /// A program or subcommand.
    Command,
    /// A flag.
    Option,
    /// A value an argument can have.
    Value,
}

/// A program, subcommand, flag or value.
#[derive(Debug, Clone)]
pub struct Node {
    /// What it is.
    pub kind: NodeKind,
    /// Its spellings, such as `-m` and `--message`.
    pub names: Vec<String>,
    /// One line on what it does; may be empty.
    pub about: String,
    args: u8,
    first: i64,
    count: i64,
}

impl Node {
    /// `name` is one of its spellings.
    #[must_use]
    pub fn is_named(&self, name: &str) -> bool {
        self.names.iter().any(|n| n == name)
    }
    /// Takes a value, or the command takes arguments.
    #[must_use]
    pub fn takes_value(&self) -> bool {
        self.args & 1 != 0
    }
    /// Takes a value that isn't optional.
    #[must_use]
    pub fn needs_value(&self) -> bool {
        self.args & 1 != 0 && self.args & 8 == 0
    }
    /// Its value, or the command's arguments, can be files.
    #[must_use]
    pub fn takes_files(&self) -> bool {
        self.args & 2 != 0
    }
    /// Its value, or the command's arguments, can be folders.
    #[must_use]
    pub fn takes_folders(&self) -> bool {
        self.args & 4 != 0
    }
    /// A flag that also works after a subcommand.
    fn is_persistent(&self) -> bool {
        self.args & 16 != 0
    }
}

type Children = Arc<Vec<Node>>;

/// The database.
#[derive(Debug)]
pub struct Specs {
    db: Mutex<Connection>,
    commands: HashMap<String, Node>,
    recent: Mutex<Vec<(i64, Children)>>,
}

/// What can come at the cursor, after the words before it.
#[derive(Debug, Default)]
#[allow(clippy::struct_excessive_bools)] // independent facts, not a state machine
pub struct Place {
    /// Subcommands, flags not given yet, and values.
    pub choices: Vec<Node>,
    /// The argument here can be a file.
    pub files: bool,
    /// The argument here can be a folder.
    pub folders: bool,
    /// The command takes arguments.
    pub takes_arguments: bool,
    /// It is the value of a flag.
    pub flag_value: bool,
    /// Plain arguments already given.
    pub given: usize,
    /// The subcommand, or the program's name when there is none.
    pub command: String,
}

/// What one word after the program is.
#[derive(Debug, Clone)]
pub enum Role {
    /// A subcommand.
    Subcommand(Node),
    /// A flag, or several in one word (`-xzf`), and where a value written in the same word
    /// starts (`--name=value`, `-n5`), as a byte offset.
    Flags(Vec<Node>, Option<usize>),
    /// The value of the flag before it.
    Value(Node),
    /// Plain text for the command.
    Argument,
    /// Looks like a flag, but isn't in the data.
    Unknown,
}

impl Specs {
    /// Opens the built-in database and lists its programs.
    ///
    /// # Errors
    /// Fails if the built-in data is damaged.
    pub fn open() -> Result<Self> {
        let mut db = Connection::open_in_memory()?;
        db.deserialize_bytes(MAIN_DB, DATA)?;
        let mut commands = HashMap::new();
        for node in read(&db, 0, 1)?
            .first()
            .map_or(Ok(Vec::new()), |root| read(&db, root.first, root.count))?
        {
            for name in &node.names {
                commands.entry(name.clone()).or_insert_with(|| node.clone());
            }
        }
        Ok(Self {
            db: Mutex::new(db),
            commands,
            recent: Mutex::default(),
        })
    }

    /// The program called `name`.
    #[must_use]
    pub fn program(&self, name: &str) -> Option<&Node> {
        self.commands.get(name)
    }

    /// The values a flag can have, where they are known.
    #[must_use]
    pub fn values(&self, flag: &Node) -> Vec<String> {
        if flag.count == 0 {
            return Vec::new();
        }
        let values = self.children(flag);
        let names = values.iter().filter(|v| v.kind == NodeKind::Value);
        names.filter_map(|v| v.names.first().cloned()).collect()
    }

    fn children(&self, node: &Node) -> Children {
        let mut recent = self.recent.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(i) = recent.iter().position(|(first, _)| *first == node.first) {
            let entry = recent.remove(i);
            let found = Arc::clone(&entry.1);
            recent.push(entry);
            return found;
        }
        let db = self.db.lock().unwrap_or_else(PoisonError::into_inner);
        let list = Arc::new(read(&db, node.first, node.count).unwrap_or_default());
        if recent.len() >= REMEMBERED {
            recent.remove(0);
        }
        recent.push((node.first, Arc::clone(&list)));
        list
    }

    /// Follows `words` (the program first) to where the cursor is; `None` for a program that
    /// isn't in the data. O(words × choices at each level).
    #[must_use]
    pub fn place(&self, words: &[String]) -> Option<Place> {
        let (program, rest) = words.split_first()?;
        let mut node = self.program(program)?.clone();
        let mut children = self.children(&node);
        let mut inherited: Vec<Node> = Vec::new();
        let mut used: Vec<&str> = Vec::new();
        let mut place = Place {
            command: program.clone(),
            ..Place::default()
        };
        let mut waiting: Option<Node> = None;
        let mut flags_over = false;
        for word in rest {
            if waiting.take().is_some() {
                continue;
            }
            // `tar -x` is listed as a subcommand.
            let sub = children
                .iter()
                .find(|c| place.given == 0 && c.kind == NodeKind::Command && c.is_named(word))
                .filter(|_| !flags_over || !word.starts_with('-'));
            if word == "--" {
                flags_over = true;
            } else if sub.is_none() && word.starts_with('-') && !flags_over {
                let name = word.split_once('=').map_or(word.as_str(), |(n, _)| n);
                used.push(name);
                waiting = flag(&children, &inherited, name)
                    .filter(|o| o.needs_value() && !word.contains('='))
                    .cloned();
            } else if let Some(sub) = sub.cloned() {
                let kept = children
                    .iter()
                    .filter(|c| c.kind == NodeKind::Option && c.is_persistent());
                inherited.extend(kept.cloned());
                place.command.clone_from(word);
                children = self.children(&sub);
                node = sub;
            } else {
                place.given += 1;
            }
        }
        if let Some(option) = waiting {
            self.value_of(&option, &mut place);
            return Some(place);
        }
        place.takes_arguments = node.takes_value();
        place.files = node.takes_files();
        place.folders = node.takes_folders();
        place.choices = children
            .iter()
            .chain(&inherited)
            .filter(|c| match c.kind {
                NodeKind::Command => place.given == 0,
                NodeKind::Option => !flags_over && !used.iter().any(|u| c.is_named(u)),
                NodeKind::Value => true,
            })
            .cloned()
            .collect();
        Some(place)
    }

    /// What each word after the program is; without data for the program, every flag is
    /// [`Role::Unknown`]. O(words × choices at each level).
    #[must_use]
    pub fn roles(&self, words: &[&str]) -> Vec<Role> {
        let Some((program, rest)) = words.split_first() else {
            return Vec::new();
        };
        let node = self.program(program);
        let mut children = node.map(|n| self.children(n)).unwrap_or_default();
        let mut inherited: Vec<Node> = Vec::new();
        let mut waiting: Option<Node> = None;
        let (mut flags_over, mut given) = (false, false);
        rest.iter()
            .enumerate()
            .map(|(i, &word)| {
                if let Some(flag) = waiting.take() {
                    return Role::Value(flag);
                }
                if word == "--" && !flags_over {
                    flags_over = true;
                    return Role::Flags(Vec::new(), None);
                }
                // `tar xzf`: the first word is flags without a dash.
                let bare = *program == "tar" && i == 0;
                if !flags_over && ((word.starts_with('-') && word.len() > 1) || bare) {
                    let (found, value) = self.flags(&mut children, &inherited, word);
                    if let (Some(last), None) = (found.last(), value) {
                        waiting = wants_value(last).then(|| last.clone());
                    }
                    if !found.is_empty() {
                        return Role::Flags(found, value);
                    }
                    if !bare {
                        return Role::Unknown;
                    }
                }
                let sub = children
                    .iter()
                    .find(|c| !given && c.kind == NodeKind::Command && c.is_named(word))
                    .cloned();
                let Some(sub) = sub else {
                    given = true;
                    return Role::Argument;
                };
                let kept = children
                    .iter()
                    .filter(|c| c.kind == NodeKind::Option && c.is_persistent());
                inherited.extend(kept.cloned());
                children = self.children(&sub);
                Role::Subcommand(sub)
            })
            .collect()
    }

    /// The flags in `word`, and where a value in the same word starts. Empty unless all of
    /// them are known. A flag with flags of its own adds them to `children`.
    fn flags(
        &self,
        children: &mut Children,
        inherited: &[Node],
        word: &str,
    ) -> (Vec<Node>, Option<usize>) {
        let mut find = |name: &str| {
            let found = flag(children, inherited, name).cloned()?;
            if found.kind == NodeKind::Command {
                let own = self.children(&found);
                *children = Arc::new(children.iter().chain(own.iter()).cloned().collect());
            }
            Some(found)
        };
        if let Some(whole) = find(word) {
            return (vec![whole], None);
        }
        if let Some((name, _)) = word.split_once('=')
            && let Some(node) = find(name)
        {
            return (vec![node], Some(name.len() + 1));
        }
        if word.starts_with("--") {
            return (Vec::new(), None);
        }
        // Several one-letter flags; the first that needs a value takes the rest of the word.
        let mut found = Vec::new();
        for (at, c) in word.char_indices().filter(|(at, c)| (*at, *c) != (0, '-')) {
            let Some(node) = find(&format!("-{c}")).or_else(|| find(&c.to_string())) else {
                return (Vec::new(), None);
            };
            let end = at + c.len_utf8();
            let takes_rest = wants_value(&node) && end < word.len();
            found.push(node);
            if takes_rest {
                return (found, Some(end));
            }
        }
        (found, None)
    }

    /// The value of `--name=`, typed as one word.
    pub fn flag_value(&self, words: &[String], name: &str) -> Option<Place> {
        let mut place = self.place(words)?;
        let option = flag(&place.choices, &[], name)?.clone();
        self.value_of(&option, &mut place);
        Some(place)
    }

    fn value_of(&self, option: &Node, place: &mut Place) {
        place.choices = self.children(option).to_vec();
        place.files = option.takes_files();
        place.folders = option.takes_folders();
        place.flag_value = true;
    }
}

/// Whether the next word is this flag's value.
fn wants_value(flag: &Node) -> bool {
    flag.kind == NodeKind::Option && flag.needs_value()
}

fn flag<'a>(children: &'a [Node], inherited: &'a [Node], name: &str) -> Option<&'a Node> {
    children.iter().chain(inherited).find(|c| {
        // `tar -x` is listed as a subcommand, with the flags it takes.
        c.is_named(name) && (c.kind == NodeKind::Option || name.starts_with('-'))
    })
}

fn read(db: &Connection, first: i64, count: i64) -> Result<Vec<Node>> {
    db.prepare_cached(
        "SELECT kind, names, about, args, first, count FROM node
         WHERE id >= ?1 AND id < ?1 + ?2 ORDER BY id",
    )?
    .query_map(params![first, count], |row| {
        let names: String = row.get(1)?;
        Ok(Node {
            kind: match row.get(0)? {
                0 => NodeKind::Command,
                1 => NodeKind::Option,
                _ => NodeKind::Value,
            },
            names: names.split(' ').map(str::to_owned).collect(),
            about: row.get(2)?,
            args: row.get(3)?,
            first: row.get(4)?,
            count: row.get(5)?,
        })
    })?
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn place(line: &str) -> Place {
        let words: Vec<_> = line.split(' ').map(str::to_owned).collect();
        Specs::open().unwrap().place(&words).unwrap()
    }
    fn has(place: &Place, name: &str) -> bool {
        place.choices.iter().any(|c| c.is_named(name))
    }

    #[test]
    fn follows_subcommands_and_flags() {
        let git = place("git");
        assert!(has(&git, "commit") && has(&git, "--version"));
        let commit = place("git commit");
        assert!(has(&commit, "--message") && has(&commit, "--amend") && !has(&commit, "push"));
        assert_eq!(commit.command, "commit");
        assert!(
            !has(&place("git commit --amend"), "--amend"),
            "given already"
        );
        let message = place("git commit -m");
        assert!(message.flag_value && !has(&message, "--amend"));
        assert!(has(&place("git commit -m x"), "--amend"));
        assert!(!has(&place("git commit --"), "--amend"));
        assert!(has(&place("tar -x"), "-f") && has(&place("tar -x"), "-v"));
        assert!(place("cd").folders && !place("cd").files);
        assert!(Specs::open().unwrap().place(&["nosuch".into()]).is_none());
    }

    #[test]
    fn names_the_role_of_every_word() {
        let specs = Specs::open().unwrap();
        let show = |line: &str| {
            let words: Vec<_> = line.split(' ').collect();
            let name = |n: &Node| n.names.join("/");
            specs
                .roles(&words)
                .iter()
                .map(|r| match r {
                    Role::Subcommand(n) => format!("sub {}", name(n)),
                    Role::Flags(f, at) => {
                        let f: Vec<_> = f.iter().map(name).collect();
                        at.map_or_else(|| f.join("+"), |at| format!("{} at {at}", f.join("+")))
                    }
                    Role::Value(n) => format!("value of {}", name(n)),
                    Role::Argument => "arg".to_owned(),
                    Role::Unknown => "?".to_owned(),
                })
                .collect::<Vec<_>>()
                .join(", ")
        };
        assert_eq!(
            show("git commit -qm msg file"),
            "sub commit, -q/--quiet+-m/--message, value of -m/--message, arg"
        );
        assert_eq!(
            show("git commit --message=x"),
            "sub commit, -m/--message at 10"
        );
        assert_eq!(show("git commit -mx"), "sub commit, -m/--message at 2");
        assert_eq!(show("git commit --nope push"), "sub commit, ?, arg");
        assert_eq!(show("rm -- -f"), ", arg");
        assert_eq!(show("nosuch -f x"), "?, arg");
        assert_eq!(
            show("tar xzf a.tgz b"),
            "x/-x/--extract/--get+z/-z/--gzip/--gunzip/--ungzip+f/-f/--file, value of f/-f/--file, arg"
        );
        assert_eq!(show("tar -x -f a"), show("tar x -f a"));
    }

    #[test]
    fn the_data_is_clean() {
        let db = Connection::open_in_memory().unwrap();
        let mut db = db;
        db.deserialize_bytes(MAIN_DB, DATA).unwrap();
        let odd: i64 = db
            .query_row(
                "SELECT count(*) FROM node WHERE id > 0 AND (names = '' OR length(about) > 90
                 OR names GLOB '*[' || char(1) || '-' || char(31) || ']*')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(odd, 0);
    }
}
