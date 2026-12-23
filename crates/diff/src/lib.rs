//! Changes in text, cut into parts that can be chosen one by one.
//!
//! Any choice of parts gives exactly the old text with those parts from the new one. What a
//! person sees of it has hidden characters written out (see [`hidden`]).

pub mod hidden;

use hidden::visible;
use serde::Serialize;
use similar::{DiffOp, TextDiff};
use specta::Type;
use std::time::Duration;

/// Unchanged lines shown around a part.
pub const CONTEXT: usize = 3;
/// The most lines shown.
pub const MAX_LINES: usize = 5_000;
/// The longest line shown, in bytes.
pub const MAX_LINE: usize = 2_000;
/// After this, the comparison gets coarser instead of slower.
const TIME_LIMIT: Duration = Duration::from_millis(300);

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

/// Two texts and the parts in which they differ.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Compared {
    old: String,
    new: String,
    /// In lines of `old` and `new`.
    ops: Vec<DiffOp>,
}

impl Compared {
    /// Compares line by line. O((old + new) · differences), bounded by a time limit.
    #[must_use]
    pub fn new(old: &str, new: &str) -> Self {
        let compared = TextDiff::configure()
            .timeout(TIME_LIMIT)
            .diff_lines(old, new);
        Self {
            ops: compared.ops().to_vec(),
            old: old.to_owned(),
            new: new.to_owned(),
        }
    }

    /// The number of parts.
    #[must_use]
    pub fn parts(&self) -> u32 {
        small(self.changes().count())
    }

    fn changes(&self) -> impl Iterator<Item = &DiffOp> {
        self.ops
            .iter()
            .filter(|op| !matches!(op, DiffOp::Equal { .. }))
    }

    /// The text with only the `chosen` parts changed. O(lines · chosen).
    #[must_use]
    pub fn choose(&self, chosen: &[u32]) -> String {
        let (old, new) = (lines(&self.old), lines(&self.new));
        let mut text = String::with_capacity(self.new.len());
        let mut part = 0;
        for op in &self.ops {
            let changes = !matches!(op, DiffOp::Equal { .. });
            if changes && chosen.contains(&part) {
                text.extend(new[op.new_range()].iter().copied());
            } else {
                text.extend(old[op.old_range()].iter().copied());
            }
            part += u32::from(changes);
        }
        text
    }

    /// The lines that go and come with each part that isn't `chosen`. O(lines · chosen).
    #[must_use]
    pub fn others(&self, chosen: &[u32]) -> Vec<(Vec<&str>, Vec<&str>)> {
        let (old, new) = (lines(&self.old), lines(&self.new));
        (0..)
            .zip(self.changes())
            .filter(|(part, _)| !chosen.contains(part))
            .map(|(_, op)| (old[op.old_range()].to_vec(), new[op.new_range()].to_vec()))
            .collect()
    }

    /// Fills in the chunks and counts of `diff`, and clears `by_part` where there is nothing to
    /// choose. `first` is the number of the first line, or 0 if it isn't known. O(lines).
    pub fn show(&self, diff: &mut FileDiff, first: usize) {
        let (old, new) = (lines(&self.old), lines(&self.new));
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
}

fn lines(text: &str) -> Vec<&str> {
    text.split_inclusive('\n').collect()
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

/// The first `max` bytes of `text`, ending at a character boundary, and whether any were cut.
#[must_use]
pub fn head(text: &str, max: usize) -> (&str, bool) {
    if text.len() <= max {
        return (text, false);
    }
    let end = (0..=max)
        .rev()
        .find(|i| text.is_char_boundary(*i))
        .unwrap_or(0);
    (&text[..end], true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_choice_takes_exactly_those_parts() {
        let compared = Compared::new("a\nb\nc\nd\n", "A\nb\nc\nd\ne");
        assert_eq!(compared.parts(), 2);
        assert_eq!(compared.choose(&[]), "a\nb\nc\nd\n");
        assert_eq!(compared.choose(&[1]), "a\nb\nc\nd\ne");
        assert_eq!(compared.choose(&[0, 1]), "A\nb\nc\nd\ne");
        assert_eq!(compared.others(&[1]), [(vec!["a\n"], vec!["A\n"])]);
        let mut diff = FileDiff {
            by_part: true,
            ..FileDiff::default()
        };
        compared.show(&mut diff, 1);
        assert_eq!((diff.added, diff.removed, diff.by_part), (2, 1, true));
    }
}
