//! Files that both sides changed: their parts, and the text that a choice for each part gives.

use crate::overview::{open, root};
use crate::{GitError, fingerprint};
use lumen_diff::hidden::visible;
use lumen_diff::{CONTEXT, MAX_LINE, MAX_LINES, head};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::path::{Path, PathBuf};

/// A side of a conflict.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum Side {
    /// The branch one is on. In a rebase: the branch the commits move to.
    Ours,
    /// What comes in.
    Theirs,
}

/// What to keep of one part.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum PartChoice {
    /// Only our lines.
    Ours,
    /// Only their lines.
    Theirs,
    /// Our lines, then theirs.
    Both,
}

/// A file with conflicts, for the screen.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ConflictView {
    /// Names exactly this state of the file.
    pub version: String,
    /// What Git calls our side, e.g. `HEAD`.
    pub ours: String,
    /// What Git calls their side, e.g. a branch.
    pub theirs: String,
    /// How many parts wait for a choice.
    pub parts: u32,
    /// From top to bottom.
    pub chunks: Vec<ConflictChunk>,
    /// Why there are no parts to choose from.
    pub note: Option<String>,
}

/// A stretch of a file with conflicts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ConflictChunk {
    /// Lines on which both sides agree.
    Same {
        /// The lines.
        lines: Vec<String>,
    },
    /// Such lines that aren't shown.
    Skipped {
        /// How many.
        lines: u32,
    },
    /// Lines on which they don't.
    Part {
        /// Our lines.
        ours: Vec<String>,
        /// Their lines.
        theirs: Vec<String>,
    },
}

/// A piece of the file, with its line ends.
#[derive(Debug, PartialEq, Eq)]
enum Piece<'a> {
    Same(Vec<&'a str>),
    Part {
        ours: Vec<&'a str>,
        theirs: Vec<&'a str>,
    },
}

#[derive(Debug, Default)]
struct Parsed<'a> {
    pieces: Vec<Piece<'a>>,
    ours: &'a str,
    theirs: &'a str,
}

/// The text after a conflict mark of seven `mark`s, if `line` is one.
fn marked(line: &str, mark: char) -> Option<&str> {
    let line = line.trim_end_matches(['\n', '\r']);
    let rest = line.strip_prefix(&*mark.to_string().repeat(7))?;
    match rest.chars().next() {
        None => Some(""),
        Some(' ') => Some(rest.trim()),
        Some(_) => None,
    }
}

/// Cuts a file at Git's conflict marks. `None` if they don't fit together. O(length).
fn parse(text: &str) -> Option<Parsed<'_>> {
    enum At {
        Same,
        Ours,
        Before,
        Theirs,
    }
    let mut parsed = Parsed::default();
    let mut at = At::Same;
    let (mut same, mut ours, mut theirs) = (Vec::new(), Vec::new(), Vec::new());
    for line in text.split_inclusive('\n') {
        let begins = marked(line, '<');
        let ends = marked(line, '>');
        match at {
            At::Same => {
                if let Some(label) = begins {
                    parsed.ours = label;
                    if !same.is_empty() {
                        parsed.pieces.push(Piece::Same(std::mem::take(&mut same)));
                    }
                    at = At::Ours;
                } else if ends.is_some() {
                    return None;
                } else {
                    same.push(line);
                }
            }
            _ if begins.is_some() => return None,
            At::Ours | At::Before if ends.is_some() => return None,
            At::Ours | At::Before if marked(line, '=') == Some("") => at = At::Theirs,
            At::Ours if marked(line, '|').is_some() => at = At::Before,
            At::Ours => ours.push(line),
            At::Before => {}
            At::Theirs => {
                if let Some(label) = ends {
                    parsed.theirs = label;
                    parsed.pieces.push(Piece::Part {
                        ours: std::mem::take(&mut ours),
                        theirs: std::mem::take(&mut theirs),
                    });
                    at = At::Same;
                } else {
                    theirs.push(line);
                }
            }
        }
    }
    if !matches!(at, At::Same) {
        return None;
    }
    if !same.is_empty() {
        parsed.pieces.push(Piece::Same(same));
    }
    Some(parsed)
}

/// The file with a choice made for every part.
fn chosen(parsed: &Parsed<'_>, choices: &[PartChoice]) -> Option<String> {
    let mut choices = choices.iter();
    let mut text = String::new();
    let mut add = |lines: &[&str]| {
        for line in lines {
            // The last line of a side may have no line end.
            if !text.is_empty() && !text.ends_with('\n') {
                text.push('\n');
            }
            text.push_str(line);
        }
    };
    for piece in &parsed.pieces {
        match piece {
            Piece::Same(lines) => add(lines),
            Piece::Part { ours, theirs } => match choices.next()? {
                PartChoice::Ours => add(ours),
                PartChoice::Theirs => add(theirs),
                PartChoice::Both => {
                    add(ours);
                    add(theirs);
                }
            },
        }
    }
    choices.next().is_none().then_some(text)
}

/// The file of a conflict: a plain file inside the project, never one behind a link.
fn file(dir: &Path, path: &str) -> Result<PathBuf, GitError> {
    let repo = open(dir)?;
    let index = repo.index()?;
    let mut known = index.conflicts()?.filter_map(Result::ok);
    let same = |e: &Option<git2::IndexEntry>| e.as_ref().is_some_and(|e| e.path == path.as_bytes());
    if !known.any(|c| same(&c.our) || same(&c.their) || same(&c.ancestor)) {
        return Err(GitError::Changed);
    }
    let top = PathBuf::from(root(&repo)).canonicalize()?;
    // Name by name: the full form of a Windows path, `\\?\C:\…`, takes no forward slashes.
    let mut file = top;
    file.extend(path.split('/'));
    let folder = file.parent().ok_or(GitError::Changed)?;
    match folder.canonicalize() {
        Ok(real) if real == folder => Ok(file),
        Ok(_) => Err(GitError::Refused(
            "This file is behind a link. Resolve it in the terminal.".to_owned(),
        )),
        // The other side deleted the whole folder.
        Err(_) => Ok(file),
    }
}

/// The text of a conflicted file, or why it can't be shown.
fn read(file: &Path) -> Result<Result<String, String>, GitError> {
    let Ok(meta) = file.symlink_metadata() else {
        return Ok(Err(
            "The file is not in the project folder. Keep one side as a whole.".to_owned(),
        ));
    };
    if !meta.is_file() || meta.len() > crate::diff::MAX_FILE.into() {
        return Ok(Err(
            "This is not a plain file, or it is larger than 4 MB. Keep one side as a whole."
                .to_owned(),
        ));
    }
    Ok(String::from_utf8(std::fs::read(file)?)
        .map_err(|_| "This file isn’t text. Keep one side as a whole.".to_owned()))
}

/// The parts of a conflicted file. O(file), bounded.
///
/// # Errors
/// Fails if the file has no conflict any more.
pub fn conflict_view(dir: &Path, path: &str) -> Result<ConflictView, GitError> {
    let text = match read(&file(dir, path)?)? {
        Ok(text) => text,
        Err(note) => {
            return Ok(ConflictView {
                note: Some(note),
                ..ConflictView::default()
            });
        }
    };
    let mut view = ConflictView {
        version: fingerprint(text.as_bytes())?,
        ..ConflictView::default()
    };
    let Some(parsed) = parse(&text) else {
        view.note = Some(
            "The conflict marks in this file don’t fit together. Edit it by hand, or keep one \
             side as a whole."
                .to_owned(),
        );
        return Ok(view);
    };
    view.ours = visible(parsed.ours).into_owned();
    view.theirs = visible(parsed.theirs).into_owned();
    show(&parsed, &mut view);
    if view.note.is_none() && view.parts == 0 {
        view.note = Some(
            "No conflict marks are left in this file. If it is as it should be, mark it as \
             resolved."
                .to_owned(),
        );
    }
    Ok(view)
}

/// Fills in the chunks. O(lines).
fn show(parsed: &Parsed<'_>, view: &mut ConflictView) {
    let mut room = MAX_LINES;
    let mut cut = false;
    let mut take = |lines: &[&str]| -> Vec<String> {
        let shown = lines.len().min(room);
        room -= shown;
        cut |= shown < lines.len();
        let lines = lines[..shown].iter().map(|line| {
            let (line, long) = head(line.trim_end_matches(['\n', '\r']), MAX_LINE);
            cut |= long;
            let end = if long { "…" } else { "" };
            format!("{}{end}", visible(line))
        });
        lines.collect()
    };
    let last = parsed.pieces.len().saturating_sub(1);
    for (index, piece) in parsed.pieces.iter().enumerate() {
        match piece {
            Piece::Part { ours, theirs } => {
                view.parts += 1;
                view.chunks.push(ConflictChunk::Part {
                    ours: take(ours),
                    theirs: take(theirs),
                });
            }
            Piece::Same(lines) => {
                let start = if index == 0 { 0 } else { CONTEXT };
                let end = if index == last { 0 } else { CONTEXT };
                if lines.len() <= start + end {
                    let lines = take(lines);
                    view.chunks.push(ConflictChunk::Same { lines });
                    continue;
                }
                let skipped = lines.len() - start - end;
                for (at, part) in [(0, &lines[..start]), (1, &lines[lines.len() - end..])] {
                    if at == 1 {
                        let lines = u32::try_from(skipped).unwrap_or(u32::MAX);
                        view.chunks.push(ConflictChunk::Skipped { lines });
                    }
                    if !part.is_empty() {
                        let lines = take(part);
                        view.chunks.push(ConflictChunk::Same { lines });
                    }
                }
            }
        }
    }
    if cut {
        // Nobody should choose what they can't see.
        view.parts = 0;
        view.note = Some(
            "This file is too long to be shown whole. Edit it by hand, or keep one side as a \
             whole."
                .to_owned(),
        );
    }
}

/// Writes a conflicted file with a choice for every part, unless it is no longer the one with
/// `version`. No choices and no parts leave it as it is.
pub(crate) fn write(
    dir: &Path,
    path: &str,
    version: &str,
    choices: &[PartChoice],
) -> Result<(), GitError> {
    let file = file(dir, path)?;
    let text = read(&file)?.map_err(GitError::Refused)?;
    if fingerprint(text.as_bytes())? != version {
        return Err(GitError::Changed);
    }
    let parsed = parse(&text).ok_or(GitError::Changed)?;
    let resolved = chosen(&parsed, choices).ok_or(GitError::Changed)?;
    if resolved != text {
        // In place, so that permissions and other names of the file stay. Git still has both
        // sides if this is interrupted.
        std::fs::write(&file, resolved)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEXT: &str = "a\r\n<<<<<<< HEAD\r\nours\r\n||||||| base\r\nold\r\n=======\r\ntheirs\r\n\
                        >>>>>>> topic/x\r\nb\r\n<<<<<<< HEAD\nx\n=======\n>>>>>>> topic/x\n";

    #[test]
    fn choices_give_exactly_those_lines_with_their_line_ends() {
        let parsed = parse(TEXT).unwrap();
        assert_eq!((parsed.ours, parsed.theirs), ("HEAD", "topic/x"));
        let get = |a, b| chosen(&parsed, &[a, b]).unwrap();
        assert_eq!(
            get(PartChoice::Ours, PartChoice::Ours),
            "a\r\nours\r\nb\r\nx\n"
        );
        assert_eq!(
            get(PartChoice::Theirs, PartChoice::Theirs),
            "a\r\ntheirs\r\nb\r\n"
        );
        assert_eq!(
            get(PartChoice::Both, PartChoice::Both),
            "a\r\nours\r\ntheirs\r\nb\r\nx\n"
        );
        assert_eq!(chosen(&parsed, &[PartChoice::Ours]), None);
        assert_eq!(chosen(&parsed, &[PartChoice::Ours; 3]), None);
    }

    #[test]
    fn marks_that_do_not_fit_are_left_alone() {
        for text in [
            "<<<<<<< a\nx\n",
            "<<<<<<< a\n<<<<<<< b\n=======\n>>>>>>> c\n",
            "x\n>>>>>>> c\n",
            "<<<<<<< a\nx\n>>>>>>> c\n",
        ] {
            assert!(parse(text).is_none(), "{text}");
        }
        // Not marks: a heading's underline, and longer rows.
        let plain = "Title\n=======\n<<<<<<<<< x\n";
        assert_eq!(chosen(&parse(plain).unwrap(), &[]).unwrap(), plain);
    }
}
