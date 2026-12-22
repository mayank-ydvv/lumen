//! What a tool would change in a file, cut into parts that can be accepted one by one.
//!
//! An edit names a text and its replacement. The parts are the differences between the two, so
//! any choice of them is again an edit of the same text, and the file gets exactly the chosen
//! parts. Edits that replace every match can only be taken whole.

use crate::claude::file_of;
use crate::head;
use crate::hidden::visible;
use serde::Serialize;
use serde_json::{Value, json};
use similar::{DiffOp, TextDiff};
use specta::Type;
use std::fmt::Write as _;
use std::fs;
use std::path::Path;
use std::time::Duration;

/// Larger files are compared without looking at the rest of the file.
const MAX_FILE: u64 = 4 * 1024 * 1024;
/// Unchanged lines shown around a part.
const CONTEXT: usize = 3;
/// The most lines shown, and the longest line, in bytes.
const MAX_LINES: usize = 5_000;
const MAX_LINE: usize = 2_000;
/// After this, the comparison gets coarser instead of slower.
const TIME_LIMIT: Duration = Duration::from_millis(300);
/// The most text about refused parts sent to the agent.
const MAX_NOTE: usize = 4 * 1024;

/// A changed file.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    /// The file, from the project folder if it is in there.
    pub path: String,
    /// It doesn't exist yet.
    pub created: bool,
    /// Its parts can be accepted one by one.
    pub by_part: bool,
    /// Not everything is shown.
    pub cut: bool,
    /// Lines added.
    pub added: u32,
    /// Lines removed.
    pub removed: u32,
    /// Parts and what is between them, from top to bottom.
    pub chunks: Vec<Chunk>,
}

/// A stretch of a changed file. Line numbers start at 1; 0 means unknown.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Chunk {
    /// Unchanged lines around a part.
    Same {
        /// First line before the change.
        old: u32,
        /// First line after it.
        new: u32,
        /// The lines.
        lines: Vec<String>,
    },
    /// Unchanged lines that aren't shown.
    Skipped {
        /// How many.
        lines: u32,
    },
    /// Lines that change together.
    Part {
        /// Names it in the answer.
        part: u32,
        /// First line before the change.
        old: u32,
        /// First line after it.
        new: u32,
        /// Lines that go.
        removed: Vec<String>,
        /// Lines that come.
        added: Vec<String>,
    },
}

/// A change, with what is needed to accept only parts of it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Review {
    /// What to show.
    pub diff: FileDiff,
    old: String,
    new: String,
    /// In lines of `old` and `new`.
    ops: Vec<DiffOp>,
    /// What was added around the edited text to make whole lines.
    before: usize,
    after: usize,
    /// The input field that gets the accepted text.
    field: &'static str,
}

impl Review {
    /// The change a tool would make, or `None` if it isn't one that Lumen can show. Reads the
    /// file. O((old + new) · differences), bounded by a time limit.
    #[must_use]
    pub fn of(cwd: &Path, tool: &str, input: &Value) -> Option<Self> {
        let name = file_of(input)?;
        let path = cwd.join(name);
        let text = |key: &str| input.get(key).and_then(Value::as_str);
        let shown = path.strip_prefix(cwd).unwrap_or(&path);
        let mut diff = FileDiff {
            path: visible(&shown.display().to_string()).into_owned(),
            created: path.symlink_metadata().is_err(),
            ..FileDiff::default()
        };
        let file = read(&path);
        match tool {
            "Edit" => {
                let (old, new) = (text("old_string")?, text("new_string")?);
                let all = input.get("replace_all").and_then(Value::as_bool);
                let file = file.unwrap_or_default();
                let mut matches = file.match_indices(old).map(|(at, _)| at);
                let found = if old.is_empty() { None } else { matches.next() };
                let once = matches.next().is_none();
                diff.by_part = all != Some(true) || once;
                match found {
                    // The whole file, because the matches are all over it.
                    Some(_) if !diff.by_part => {
                        let after = file.replace(old, new);
                        Some(Self::between(diff, &file, &after, 1, (0, 0), "new_string"))
                    }
                    Some(at) => Some(Self::lines_around(diff, &file, at, old, new)),
                    None => Some(Self::between(diff, old, new, 0, (0, 0), "new_string")),
                }
            }
            "Write" => {
                let new = text("content")?;
                // A file that can't be read must not look like an empty one.
                diff.by_part = file.is_some() || diff.created;
                let old = file.unwrap_or_default();
                Some(Self::between(diff, &old, new, 1, (0, 0), "content"))
            }
            "NotebookEdit" => {
                let new = text("new_source").unwrap_or_default();
                Some(Self::between(diff, "", new, 0, (0, 0), "new_source"))
            }
            _ => None,
        }
    }

    /// An edit in the middle of a file, with its first and last line made whole and some lines
    /// around it.
    fn lines_around(diff: FileDiff, file: &str, at: usize, old: &str, new: &str) -> Self {
        let end = at + old.len();
        let start = back(file, at, CONTEXT);
        let stop = forward(file, end, CONTEXT);
        let (before, after) = (&file[start..at], &file[end..stop]);
        let first = file[..start].matches('\n').count() + 1;
        Self::between(
            diff,
            &format!("{before}{old}{after}"),
            &format!("{before}{new}{after}"),
            first,
            (before.len(), after.len()),
            "new_string",
        )
    }

    fn between(
        mut diff: FileDiff,
        old: &str,
        new: &str,
        first: usize,
        around: (usize, usize),
        field: &'static str,
    ) -> Self {
        let compared = TextDiff::configure()
            .timeout(TIME_LIMIT)
            .diff_lines(old, new);
        let ops = compared.ops().to_vec();
        let mut review = Self {
            diff: FileDiff::default(),
            old: old.to_owned(),
            new: new.to_owned(),
            ops,
            before: around.0,
            after: around.1,
            field,
        };
        review.show(&mut diff, first);
        review.diff = diff;
        review
    }

    /// Fills in the chunks. O(lines).
    fn show(&self, diff: &mut FileDiff, first: usize) {
        let old: Vec<&str> = self.old.split_inclusive('\n').collect();
        let new: Vec<&str> = self.new.split_inclusive('\n').collect();
        let number = |at: usize| {
            if first == 0 { 0 } else { small(at + first) }
        };
        let mut room = MAX_LINES;
        let mut long = false;
        let mut take = |lines: &[&str]| -> Vec<String> {
            let shown = lines.len().min(room);
            room -= shown;
            let lines = lines[..shown].iter().map(|text| {
                let (text, cut) = line(text);
                long |= cut;
                text
            });
            lines.collect()
        };
        let mut part = 0;
        for (index, op) in self.ops.iter().enumerate() {
            let (was, is) = (op.old_range(), op.new_range());
            if !matches!(op, DiffOp::Equal { .. }) {
                diff.removed = diff.removed.saturating_add(small(was.len()));
                diff.added = diff.added.saturating_add(small(is.len()));
                let (removed, added) = (take(&old[was.clone()]), take(&new[is.clone()]));
                diff.cut |= removed.len() < was.len() || added.len() < is.len();
                diff.chunks.push(Chunk::Part {
                    part,
                    old: number(was.start),
                    new: number(is.start),
                    removed,
                    added,
                });
                part += 1;
                continue;
            }
            // Lines near a part: at the end of this stretch, at its start, or both.
            let head = if index == 0 { 0 } else { CONTEXT };
            let tail = if index + 1 == self.ops.len() {
                0
            } else {
                CONTEXT
            };
            let mut same = |from: usize, to: usize| {
                if from < to {
                    diff.chunks.push(Chunk::Same {
                        old: number(from),
                        new: number(is.start + from - was.start),
                        lines: take(&old[from..to]),
                    });
                }
            };
            if was.len() <= head + tail {
                same(was.start, was.end);
            } else {
                same(was.start, was.start + head);
                let lines = small(was.len() - head - tail);
                diff.chunks.push(Chunk::Skipped { lines });
                let mut same = |from: usize, to: usize| {
                    if from < to {
                        diff.chunks.push(Chunk::Same {
                            old: number(from),
                            new: number(is.start + from - was.start),
                            lines: take(&old[from..to]),
                        });
                    }
                };
                same(was.end - tail, was.end);
            }
        }
        diff.cut |= long;
        diff.by_part &= part > 1 && !diff.cut;
    }

    /// The tool's input with only the parts in `accepted`, and what to tell the agent about the
    /// others. `None` if nothing (known) is accepted. O(lines).
    #[must_use]
    pub fn accept(&self, input: &Value, accepted: &[u32]) -> Option<(Value, Option<String>)> {
        let parts = self
            .ops
            .iter()
            .filter(|op| !matches!(op, DiffOp::Equal { .. }))
            .count();
        let known = accepted.iter().all(|p| (*p as usize) < parts);
        if accepted.is_empty() || !known {
            return None;
        }
        let all = (0..small(parts)).all(|p| accepted.contains(&p));
        if all {
            return Some((input.clone(), None));
        }
        if !self.diff.by_part {
            return None;
        }
        let old: Vec<&str> = self.old.split_inclusive('\n').collect();
        let new: Vec<&str> = self.new.split_inclusive('\n').collect();
        let mut text = String::with_capacity(self.new.len());
        let mut note = String::from(
            "The user accepted only some parts of this change. These parts were refused and are \
             not in the file:\n",
        );
        let mut part = 0;
        for op in &self.ops {
            if matches!(op, DiffOp::Equal { .. }) {
                text.extend(old[op.old_range()].iter().copied());
                continue;
            }
            if accepted.contains(&part) {
                text.extend(new[op.new_range()].iter().copied());
            } else {
                text.extend(old[op.old_range()].iter().copied());
                note.push('\n');
                for line in &old[op.old_range()] {
                    let _ = writeln!(note, "- {}", line.trim_end_matches('\n'));
                }
                for line in &new[op.new_range()] {
                    let _ = writeln!(note, "+ {}", line.trim_end_matches('\n'));
                }
            }
            part += 1;
        }
        // The lines around the edited text were only for show. They are the same on both sides,
        // so they are there whatever was chosen.
        let end = text.len().checked_sub(self.after)?;
        let accepted = text.get(self.before..end)?;
        let mut input = input.clone();
        input[self.field] = json!(accepted);
        let (note, cut) = head(&note, MAX_NOTE);
        Some((
            input,
            Some(format!("{note}{}", if cut { "\n[…]" } else { "" })),
        ))
    }
}

fn small(number: usize) -> u32 {
    u32::try_from(number).unwrap_or(u32::MAX)
}

/// A line for the screen, and whether it was cut.
fn line(text: &str) -> (String, bool) {
    let text = text.strip_suffix('\n').unwrap_or(text);
    let text = text.strip_suffix('\r').unwrap_or(text);
    let (text, cut) = head(text, MAX_LINE);
    let text = visible(text);
    if cut {
        (format!("{text}…"), true)
    } else {
        (text.into_owned(), false)
    }
}

/// The file as the agent sees it: with `\n` line ends. `None` if it isn't readable text.
fn read(path: &Path) -> Option<String> {
    let meta = path.metadata().ok()?;
    if !meta.is_file() || meta.len() > MAX_FILE {
        return None;
    }
    let text = fs::read_to_string(path).ok()?;
    Some(if text.contains('\r') {
        text.replace("\r\n", "\n")
    } else {
        text
    })
}

/// The start of the line that is `lines` above the one with `at`.
fn back(text: &str, at: usize, lines: usize) -> usize {
    text[..at]
        .rmatch_indices('\n')
        .nth(lines)
        .map_or(0, |(end, _)| end + 1)
}

/// The end of the line that is `lines` below the one that `at` is in or just after.
fn forward(text: &str, at: usize, lines: usize) -> usize {
    text[at..]
        .match_indices('\n')
        .nth(lines)
        .map_or(text.len(), |(end, _)| at + end + 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct File(std::path::PathBuf);

    impl File {
        fn new(name: &str, text: &str) -> Self {
            let dir =
                std::env::temp_dir().join(format!("lumen-review-{name}-{}", std::process::id()));
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("a.txt"), text).unwrap();
            Self(dir)
        }
        fn edit(&self, old: &str, new: &str, all: bool) -> (Value, Review) {
            let file = self.0.join("a.txt");
            let input = json!({ "file_path": file, "old_string": old, "new_string": new, "replace_all": all });
            let review = Review::of(&self.0, "Edit", &input).unwrap();
            (input, review)
        }
    }

    impl Drop for File {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn parts(review: &Review) -> Vec<u32> {
        let part = |chunk: &Chunk| match chunk {
            Chunk::Part { part, .. } => Some(*part),
            _ => None,
        };
        review.diff.chunks.iter().filter_map(part).collect()
    }

    #[test]
    fn an_edit_in_the_middle_of_lines_shows_whole_lines_with_their_numbers() {
        let lines: Vec<_> = (1..=20).map(|n| format!("line {n}\n")).collect();
        let text = lines.concat();
        let file = File::new("middle", &text);
        let (input, review) = file.edit(
            "10\nline 11\nline 12\nline 1",
            "ten\nline 11\nline 12\nLINE 1",
            false,
        );
        assert_eq!(
            (review.diff.path.as_str(), review.diff.by_part),
            ("a.txt", true)
        );
        assert_eq!((review.diff.added, review.diff.removed), (2, 2));
        let Chunk::Same { old, lines, .. } = &review.diff.chunks[0] else {
            panic!()
        };
        assert_eq!((*old, lines[0].as_str()), (7, "line 7"));
        let Chunk::Part {
            old,
            removed,
            added,
            ..
        } = &review.diff.chunks[1]
        else {
            panic!()
        };
        assert_eq!(
            (*old, removed[0].as_str(), added[0].as_str()),
            (10, "line 10", "line ten")
        );
        let (only_second, note) = review.accept(&input, &[1]).unwrap();
        assert_eq!(only_second["new_string"], "10\nline 11\nline 12\nLINE 1");
        let note = note.unwrap();
        assert!(
            note.contains("- line 10\n+ line ten") && !note.contains("LINE"),
            "{note}"
        );
        assert_eq!(
            review.accept(&input, &[1, 0]).unwrap(),
            (input.clone(), None)
        );
        assert_eq!(review.accept(&input, &[]), None);
        assert_eq!(review.accept(&input, &[2]), None);
    }

    #[test]
    fn what_is_hidden_or_cut_is_said() {
        let input = json!({
            "file_path": "/none/new.sh",
            "content": format!("echo\u{202e} hi\r\n{}rm", " ".repeat(MAX_LINE)),
        });
        let diff = Review::of(Path::new("/none"), "Write", &input)
            .unwrap()
            .diff;
        let Chunk::Part { added, .. } = &diff.chunks[0] else {
            panic!("{diff:?}")
        };
        assert_eq!(added[0], "echo⟨U+202E⟩ hi");
        assert!(added[1].ends_with('…'));
        assert!(diff.cut);
    }

    #[test]
    fn replacing_every_match_is_all_or_nothing() {
        let file = File::new("all", "x\na\nb\nc\nd\ne\nf\ng\nh\nx\n");
        let (input, review) = file.edit("x", "y", true);
        assert_eq!((parts(&review).len(), review.diff.by_part), (2, false));
        assert_eq!(review.accept(&input, &[0]), None);
        assert_eq!(review.accept(&input, &[0, 1]).unwrap().0, input);
        let skipped = |c: &Chunk| matches!(c, Chunk::Skipped { lines: 2 });
        assert!(
            review.diff.chunks.iter().any(skipped),
            "{:?}",
            review.diff.chunks
        );
    }

    #[test]
    fn new_unreadable_and_windows_files() {
        let file = File::new("kinds", "a\r\nb\r\n");
        let write = |name: &str, content: &str| {
            let input = json!({ "file_path": file.0.join(name), "content": content });
            Review::of(&file.0, "Write", &input).unwrap().diff
        };
        let new = write("new.txt", "one\ntwo\n");
        assert_eq!((new.created, new.added, new.removed), (true, 2, 0));
        assert_eq!(
            write("a.txt", "a\nc\n").removed,
            1,
            "line ends are no change"
        );
        fs::write(file.0.join("binary"), [0xff, 0xfe, 0]).unwrap();
        let binary = write("binary", "a\nb\n");
        assert!(!binary.created && !binary.by_part);
        let (_, missing) = file.edit("not there", "x", false);
        assert!(matches!(missing.diff.chunks[0], Chunk::Part { old: 0, .. }));
        assert_eq!(
            Review::of(&file.0, "Bash", &json!({ "command": "ls" })),
            None
        );
        let long = "x\n".repeat(MAX_LINES + 10);
        assert!(write("long.txt", &long).cut);
    }

    /// Any choice of parts gives the file with exactly those parts, however the edit is cut.
    #[test]
    fn any_choice_of_parts_gives_exactly_that_file() {
        // A small generator with a fixed start, so a failure can be repeated.
        let mut state = 0x2545_f491_4f6c_dd1d_u64;
        let mut random = |below: usize| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            usize::try_from(state % below as u64).unwrap()
        };
        let file = File::new("any", "");
        for round in 0..400 {
            let words = ["a", "b", "", "é", "xx a", "b "];
            let mut some = |count: usize| -> Vec<String> {
                (0..count)
                    .map(|_| words[random(words.len())].to_owned())
                    .collect()
            };
            let (top, old, end) = (some(6), some(8), some(6));
            let mut new = old.clone();
            for _ in 0..3 {
                let at = random(new.len());
                match random(3) {
                    0 => new[at] = format!("new{round}"),
                    1 if new.len() > 1 => drop(new.remove(at)),
                    _ => new.insert(at, format!("in{round}")),
                }
            }
            // The edit starts and ends in the middle of a line.
            let old = format!("@{}", old.join("\n"));
            let new = format!("@{}", new.join("\n"));
            let text = format!("{}\nstart {old} stop\n{}", top.join("\n"), end.join("\n"));
            if old == new || text.matches(&old).count() != 1 {
                continue;
            }
            fs::write(file.0.join("a.txt"), &text).unwrap();
            let (input, review) = file.edit(&old, &new, false);
            let parts = parts(&review);
            for choice in 1..(1_u32 << parts.len()) {
                let chosen: Vec<u32> = parts
                    .iter()
                    .copied()
                    .filter(|p| choice >> p & 1 == 1)
                    .collect();
                if chosen.len() < parts.len() && !review.diff.by_part {
                    continue;
                }
                let (accepted, _) = review.accept(&input, &chosen).unwrap();
                let result = text.replacen(&old, accepted["new_string"].as_str().unwrap(), 1);
                // Built the slow way, from what the person saw.
                let lines: Vec<&str> = text.split('\n').collect();
                let mut expected: Vec<String> = Vec::new();
                let mut at = 0;
                for chunk in &review.diff.chunks {
                    if let Chunk::Part {
                        part,
                        old,
                        removed,
                        added,
                        ..
                    } = chunk
                    {
                        let start = *old as usize - 1;
                        expected.extend(lines[at..start].iter().map(|l| (*l).to_owned()));
                        expected.extend(
                            if chosen.contains(part) {
                                added
                            } else {
                                removed
                            }
                            .iter()
                            .cloned(),
                        );
                        at = start + removed.len();
                    }
                }
                expected.extend(lines[at..].iter().map(|l| (*l).to_owned()));
                assert_eq!(
                    result,
                    expected.join("\n"),
                    "round {round}, parts {chosen:?}"
                );
            }
        }
    }
}
