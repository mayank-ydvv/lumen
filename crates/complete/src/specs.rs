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
    pub fn is_named(&self, name: &str) -> bool {
        self.names.iter().any(|n| n == name)
    }
    /// Takes a value that isn't optional.
    fn needs_value(&self) -> bool {
        self.args & 1 != 0 && self.args & 8 == 0
    }
    pub fn takes_files(&self) -> bool {
        self.args & 2 != 0
    }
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
pub struct Place {
    /// Subcommands, flags not given yet, and values.
    pub choices: Vec<Node>,
    /// The argument here can be a file.
    pub files: bool,
    /// The argument here can be a folder.
    pub folders: bool,
    /// It is the value of a flag.
    pub flag_value: bool,
    /// Plain arguments already given.
    pub given: usize,
    /// The subcommand, or the program's name when there is none.
    pub command: String,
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
    pub fn program(&self, name: &str) -> Option<&Node> {
        self.commands.get(name)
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
            if word == "--" {
                flags_over = true;
            } else if word.starts_with('-') && !flags_over {
                let name = word.split_once('=').map_or(word.as_str(), |(n, _)| n);
                used.push(name);
                waiting = flag(&children, &inherited, name)
                    .filter(|o| o.needs_value() && !word.contains('='))
                    .cloned();
            } else if let Some(sub) = children
                .iter()
                .find(|c| place.given == 0 && c.kind == NodeKind::Command && c.is_named(word))
            {
                let sub = sub.clone();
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

fn flag<'a>(children: &'a [Node], inherited: &'a [Node], name: &str) -> Option<&'a Node> {
    children
        .iter()
        .chain(inherited)
        .find(|c| c.kind == NodeKind::Option && c.is_named(name))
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
        assert!(place("cd").folders && !place("cd").files);
        assert!(Specs::open().unwrap().place(&["nosuch".into()]).is_none());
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
