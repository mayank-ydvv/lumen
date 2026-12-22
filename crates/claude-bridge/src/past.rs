//! Earlier conversations, read from Claude Code's own files. Nothing is copied or changed.
//!
//! The format is internal to Claude Code (one JSON object per line, one file per conversation).
//! A line that can't be read is skipped, and a file without a readable message is listed by its
//! date alone.

use crate::claude::card;
use crate::event::ToolCard;
use crate::head;
use crate::markdown::{self, Block};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use specta::Type;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// The newest conversations of a project that are listed and searched.
const MAX_LISTED: usize = 200;
/// How much of a file is read to name it: from its start, and from its end.
const START: u64 = 256 * 1024;
const END: u64 = 64 * 1024;
/// Longer lines hold pictures or whole files, not talk.
const MAX_LINE: u64 = 4 * 1024 * 1024;
/// The newest entries shown of a conversation.
const MAX_ENTRIES: usize = 200;
/// Longest title and piece of text around a match, in bytes.
const MAX_TITLE: usize = 160;
const AROUND: usize = 60;
/// Claude Code shortens longer folder names and adds a hash.
const MAX_FOLDER: usize = 200;

/// An earlier conversation.
#[derive(Debug, Clone, PartialEq, Serialize, Type)]
pub struct Past {
    /// Its id.
    pub conversation: String,
    /// Its name or first message; `None` if the file can't be read.
    pub title: Option<String>,
    /// When it was last changed, in milliseconds since 1970.
    pub at: f64,
}

/// A conversation that contains the text searched for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct Hit {
    /// Its id.
    pub conversation: String,
    /// The text around the newest match.
    pub around: String,
}

/// An entry of an earlier conversation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum PastEntry {
    /// What the person wrote.
    You {
        /// The message.
        text: String,
    },
    /// What the agent wrote.
    Text {
        /// The text.
        blocks: Vec<Block>,
    },
    /// What the agent did.
    Tool {
        /// What to show.
        card: ToolCard,
    },
}

/// The few fields that are looked at. The rest of a line is skipped, not stored.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Line {
    #[serde(rename = "type")]
    kind: String,
    cwd: Option<String>,
    #[serde(default)]
    is_sidechain: bool,
    #[serde(default)]
    is_meta: bool,
    message: Option<Message>,
    custom_title: Option<String>,
    ai_title: Option<String>,
}

#[derive(Deserialize)]
struct Message {
    content: Value,
}

impl Line {
    /// Parses a line of the talk, or one that names it. Others, often the longest, are told
    /// apart without parsing them.
    fn talk(line: &[u8]) -> Option<Self> {
        let holds = |what: &str| memmem(line, what.as_bytes());
        if !(holds(r#""type":"user""#) || holds(r#""type":"assistant""#) || holds("-title\"")) {
            return None;
        }
        serde_json::from_slice(line).ok()
    }

    /// What the person wrote, without what Claude Code adds by itself.
    fn said(&self) -> Option<String> {
        if self.kind != "user" || self.is_meta || self.is_sidechain {
            return None;
        }
        let content = &self.message.as_ref()?.content;
        let text = match content {
            Value::String(text) => text.clone(),
            Value::Array(parts) => texts(parts).collect::<Vec<_>>().join("\n"),
            _ => return None,
        };
        let text = text.trim();
        // Notes and results of its own commands come in tags.
        (!text.is_empty() && !text.starts_with('<')).then(|| text.to_owned())
    }

    /// The parts of what the agent wrote and did.
    fn answered(&self) -> &[Value] {
        if self.kind != "assistant" || self.is_sidechain {
            return &[];
        }
        self.message
            .as_ref()
            .and_then(|m| m.content.as_array())
            .map_or(&[], Vec::as_slice)
    }
}

fn texts(parts: &[Value]) -> impl Iterator<Item = &str> {
    parts
        .iter()
        .filter(|p| p.get("type").and_then(Value::as_str) == Some("text"))
        .filter_map(|p| p.get("text")?.as_str())
}

/// Whether `needle` is in `text`. O(text) for the short needles used here.
fn memmem(text: &[u8], needle: &[u8]) -> bool {
    text.windows(needle.len()).any(|w| w == needle)
}

/// The name of a project's folder in Claude Code's settings folder.
fn folder_name(cwd: &str) -> String {
    let mut name = String::with_capacity(cwd.len());
    for c in cwd.chars() {
        if c.is_ascii_alphanumeric() {
            name.push(c);
        } else {
            // It counts the way JavaScript does.
            name.extend(std::iter::repeat_n('-', c.len_utf16()));
        }
    }
    name
}

/// The folders that can hold the conversations of `cwd`.
fn folders(config: &Path, cwd: &Path) -> Vec<PathBuf> {
    let projects = config.join("projects");
    let name = folder_name(&cwd.to_string_lossy());
    let Some(start) = name.get(..MAX_FOLDER).filter(|s| s.len() < name.len()) else {
        return vec![projects.join(name)];
    };
    fs::read_dir(projects)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with(start))
        .map(|e| e.path())
        .collect()
}

/// `451bce11-c878-4711-bdaa-e16e0bc1bb63`; anything else could be a path.
fn is_conversation(id: &str) -> bool {
    id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
}

/// The conversation files of `cwd`, newest first. O(files · log files).
fn files(config: &Path, cwd: &Path) -> Vec<(String, PathBuf, f64)> {
    let mut found: Vec<_> = folders(config, cwd)
        .into_iter()
        .filter_map(|folder| fs::read_dir(folder).ok())
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            let id = path.file_stem()?.to_str()?.to_owned();
            if path.extension()? != "jsonl" || !is_conversation(&id) {
                return None;
            }
            let meta = entry.metadata().ok().filter(fs::Metadata::is_file)?;
            let at = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
            Some((id, path, at.as_secs_f64() * 1000.0))
        })
        .collect();
    found.sort_by(|a, b| b.2.total_cmp(&a.2));
    found.truncate(MAX_LISTED);
    found
}

/// Calls `each` with every line until it says stop. Lines that are too long are left out.
fn lines(from: impl Read, mut each: impl FnMut(&[u8]) -> bool) {
    let mut reader = BufReader::with_capacity(256 * 1024, from);
    let mut line = Vec::new();
    loop {
        line.clear();
        match reader.by_ref().take(MAX_LINE).read_until(b'\n', &mut line) {
            Ok(0) | Err(_) => return,
            Ok(_) if line.ends_with(b"\n") || (line.len() as u64) < MAX_LINE => {
                if !each(&line) {
                    return;
                }
            }
            Ok(_) => {
                if skip_line(&mut reader).is_none() {
                    return;
                }
            }
        }
    }
}

fn skip_line(reader: &mut impl BufRead) -> Option<()> {
    loop {
        let held = reader.fill_buf().ok()?;
        if held.is_empty() {
            return None;
        }
        let end = held.iter().position(|b| *b == b'\n');
        let used = end.map_or(held.len(), |at| at + 1);
        reader.consume(used);
        if end.is_some() {
            return Some(());
        }
    }
}

/// Names a conversation. `Err` if it belongs to another folder whose name looks the same.
fn title(path: &Path, cwd: &Path) -> Result<Option<String>, ()> {
    let Ok(mut file) = File::open(path) else {
        return Ok(None);
    };
    let (mut first, mut other, mut named) = (None, false, None);
    lines((&mut file).take(START), |line| {
        let Some(line) = Line::talk(line) else {
            return true;
        };
        if let Some(at) = &line.cwd {
            other = Path::new(at) != cwd;
        }
        first = line.said();
        !other && first.is_none()
    });
    if other {
        return Err(());
    }
    // Names are added at the end; the first line there is cut, so it can't be read.
    let end = file.metadata().map_or(0, |m| m.len()).saturating_sub(END);
    if file.seek(SeekFrom::Start(end)).is_ok() {
        let mut given = None;
        lines(file, |line| {
            if let Some(line) = Line::talk(line) {
                given = line.custom_title.or(given.take());
                named = line.ai_title.or(named.take());
            }
            true
        });
        named = given.or(named);
    }
    Ok(named.or(first).map(|t| one_line(&t, MAX_TITLE)))
}

fn one_line(text: &str, max: usize) -> String {
    let words: Vec<_> = head(text, max * 4).0.split_whitespace().collect();
    let line = words.join(" ").replace(char::is_control, "");
    let (short, cut) = head(&line, max);
    if cut { format!("{short}…") } else { line }
}

/// The earlier conversations of a project, newest first. O(files), each read in part.
#[must_use]
pub fn list(config: &Path, cwd: &Path) -> Vec<Past> {
    files(config, cwd)
        .into_iter()
        .filter_map(|(conversation, path, at)| {
            let title = title(&path, cwd).ok()?;
            Some(Past {
                conversation,
                title,
                at,
            })
        })
        .collect()
}

/// The conversations in which someone wrote `query`, whatever its case; newest first. Reads
/// all files, so `cancelled` is asked often. O(bytes).
#[must_use]
pub fn search(config: &Path, cwd: &Path, query: &str, cancelled: &dyn Fn() -> bool) -> Vec<Hit> {
    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return Vec::new();
    }
    let mut hits = Vec::new();
    for (conversation, path, _) in files(config, cwd) {
        let Ok(file) = File::open(&path) else {
            continue;
        };
        let (mut newest, mut other) = (None, false);
        lines(file, |line| {
            let Some(line) = Line::talk(line) else {
                return !cancelled();
            };
            other |= newest.is_none() && line.cwd.as_ref().is_some_and(|at| Path::new(at) != cwd);
            let found = line
                .said()
                .and_then(|text| around(&text, &query))
                .or_else(|| texts(line.answered()).find_map(|text| around(text, &query)));
            newest = found.or(newest.take());
            !cancelled()
        });
        if cancelled() {
            return Vec::new();
        }
        if let Some(around) = newest.filter(|_| !other) {
            hits.push(Hit {
                conversation,
                around,
            });
        }
    }
    hits
}

/// The text around the first match. `query` is in lower case.
fn around(text: &str, query: &str) -> Option<String> {
    let lower = text.to_lowercase();
    let at = lower.find(query)?;
    // Lower case can have another length; then the place is only about right.
    let mut start = at.min(text.len()).saturating_sub(AROUND);
    while !text.is_char_boundary(start) {
        start -= 1;
    }
    let piece = one_line(&text[start..], query.len() + 2 * AROUND);
    Some(if start > 0 {
        format!("…{piece}")
    } else {
        piece
    })
}

/// The newest entries of a conversation, oldest first; `None` if there is no such file.
/// O(bytes).
#[must_use]
pub fn read(config: &Path, cwd: &Path, conversation: &str) -> Option<Vec<PastEntry>> {
    if !is_conversation(conversation) {
        return None;
    }
    let file = folders(config, cwd)
        .into_iter()
        .find_map(|folder| File::open(folder.join(format!("{conversation}.jsonl"))).ok())?;
    let mut entries = std::collections::VecDeque::new();
    lines(file, |line| {
        let Some(line) = Line::talk(line) else {
            return true;
        };
        if let Some(text) = line.said() {
            entries.push_back(PastEntry::You { text });
        }
        for part in line.answered() {
            let text = |key: &str| part.get(key).and_then(Value::as_str);
            match text("type") {
                Some("text") => entries.push_back(PastEntry::Text {
                    blocks: markdown::parse(text("text").unwrap_or_default()),
                }),
                Some("tool_use") => entries.push_back(PastEntry::Tool {
                    card: card(
                        cwd,
                        text("name").unwrap_or("?"),
                        part.get("input").unwrap_or(&Value::Null),
                    ),
                }),
                _ => {}
            }
        }
        while entries.len() > MAX_ENTRIES {
            entries.pop_front();
        }
        true
    });
    Some(entries.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    const ONE: &str = "451bce11-c878-4711-bdaa-e16e0bc1bb63";
    const TWO: &str = "551bce11-c878-4711-bdaa-e16e0bc1bb63";

    struct Config(PathBuf);

    impl Config {
        fn new(name: &str) -> Self {
            let dir =
                std::env::temp_dir().join(format!("lumen-past-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            Self(dir)
        }
        fn write(&self, cwd: &str, id: &str, lines: &[&str]) {
            let folder = self.0.join("projects").join(folder_name(cwd));
            fs::create_dir_all(&folder).unwrap();
            fs::write(folder.join(format!("{id}.jsonl")), lines.join("\n")).unwrap();
        }
    }

    impl Drop for Config {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    const TALK: [&str; 7] = [
        r#"{"type":"api-request","params":{"messages":"Naïve secret plumbing"}}"#,
        r#"{"type":"user","isMeta":true,"cwd":"/w/a.b","message":{"content":"meta"}}"#,
        r#"{"type":"user","cwd":"/w/a.b","message":{"content":"<command-name>/clear</command-name>"}}"#,
        r#"{"type":"user","cwd":"/w/a.b","message":{"content":"Fix the\n  NAÏVE parser"}}"#,
        r#"{"type":"assistant","cwd":"/w/a.b","message":{"content":[{"type":"text","text":"I'll *look*."},{"type":"tool_use","name":"Read","input":{"file_path":"/w/a.b/x.rs"}}]}}"#,
        r#"{"type":"assistant","isSidechain":true,"message":{"content":[{"type":"text","text":"helper talk"}]}}"#,
        "not json",
    ];

    #[test]
    fn lists_names_and_leaves_out_other_folders() {
        let config = Config::new("list");
        let cwd = Path::new("/w/a.b");
        assert_eq!(list(&config.0, cwd), []);
        config.write("/w/a.b", ONE, &TALK);
        config.write("/w/a.b", TWO, &["garbage"]);
        config.write("/w/a.b", "not-an-id", &TALK);
        let titles = |cwd: &Path| {
            let mut all: Vec<_> = list(&config.0, cwd).into_iter().map(|p| p.title).collect();
            all.sort();
            all
        };
        assert_eq!(titles(cwd), [None, Some("Fix the NAÏVE parser".to_owned())]);
        // `/w/a-b` has the same folder name, and only the unreadable file could be its own.
        assert_eq!(titles(Path::new("/w/a-b")), [None]);
        let mut named = TALK.to_vec();
        named.push(r#"{"type":"ai-title","aiTitle":"Parser work"}"#);
        config.write("/w/a.b", ONE, &named);
        assert_eq!(titles(cwd), [None, Some("Parser work".to_owned())]);
        named.push(r#"{"type":"custom-title","customTitle":"Mine"}"#);
        named.push(r#"{"type":"ai-title","aiTitle":"Later"}"#);
        config.write("/w/a.b", ONE, &named);
        assert_eq!(titles(cwd), [None, Some("Mine".to_owned())]);
    }

    #[test]
    fn searches_only_what_was_said_and_can_be_cancelled() {
        let config = Config::new("search");
        let cwd = Path::new("/w/a.b");
        config.write("/w/a.b", ONE, &TALK);
        let find = |query: &str| {
            let hits = search(&config.0, cwd, query, &|| false);
            hits.into_iter().map(|h| h.around).collect::<Vec<_>>()
        };
        assert_eq!(find("naïve"), ["Fix the NAÏVE parser"]);
        assert_eq!(find("LOOK"), ["I'll *look*."]);
        for nothing in ["plumbing", "meta", "helper", "", "  "] {
            assert!(find(nothing).is_empty(), "{nothing}");
        }
        assert_eq!(search(&config.0, cwd, "naïve", &|| true), []);
        let other = Path::new("/w/a-b");
        assert_eq!(search(&config.0, other, "naïve", &|| false), []);
    }

    #[test]
    fn reads_a_conversation_back_and_refuses_paths() {
        let config = Config::new("read");
        let cwd = Path::new("/w/a.b");
        config.write("/w/a.b", ONE, &TALK);
        let entries = read(&config.0, cwd, ONE).unwrap();
        assert_eq!(entries.len(), 3);
        assert!(matches!(&entries[0], PastEntry::You { text } if text.contains("NAÏVE")));
        assert!(matches!(&entries[2], PastEntry::Tool { card } if card.title == "x.rs"));
        assert_eq!(read(&config.0, cwd, TWO), None);
        assert_eq!(
            read(&config.0, cwd, "../../../../../../../../../../../etc/h"),
            None
        );
    }

    #[test]
    fn long_lines_are_left_out_and_the_next_ones_read() {
        let long = "x".repeat(usize::try_from(MAX_LINE).unwrap() + 10);
        let text = format!("one\n{long}\ntwo");
        let mut seen = Vec::new();
        lines(text.as_bytes(), |line| {
            seen.push(String::from_utf8(line.to_vec()).unwrap());
            true
        });
        assert_eq!(seen, ["one\n", "two"]);
    }

    #[test]
    fn folder_names_are_made_as_claude_code_does() {
        assert_eq!(folder_name("/w/My App_é😀"), "-w-My-App----");
    }
}
