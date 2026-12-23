//! What changed in one file, cut into parts that can be staged one by one.

use crate::overview::open;
use crate::{GitError, fingerprint};
use git2::{AttrCheckFlags, AttrValue, DiffLineType, DiffOptions, FileMode, Patch, Repository};
use lumen_diff::hidden::visible;
use lumen_diff::{Compared, FileDiff};
use serde::Serialize;
use specta::Type;
use std::path::Path;

/// Larger files aren't compared.
pub(crate) const MAX_FILE: u32 = 4 * 1024 * 1024;
/// As many lines around a change as a file that small can have: all of them.
const WHOLE_FILE: u32 = MAX_FILE;

/// A changed file for the screen.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
#[serde(rename = "GitDiff")]
pub struct Shown {
    /// Its parts. Empty when there is only a note.
    pub diff: FileDiff,
    /// Names exactly this state of the file, so that a choice of parts can't meet another one.
    pub version: String,
    /// What the parts don't show, e.g. that the file isn't text.
    pub note: Option<String>,
}

/// Both sides of a changed file as text, the way Git stores them.
#[derive(Debug)]
pub(crate) struct Sides {
    old: String,
    new: String,
    old_mode: FileMode,
    new_mode: FileMode,
}

impl Sides {
    pub(crate) fn compared(&self) -> Compared {
        Compared::new(&self.old, &self.new)
    }

    /// The mode of the side that is in the index already.
    pub(crate) fn mode(&self, staged: bool) -> FileMode {
        if staged { self.new_mode } else { self.old_mode }
    }

    pub(crate) fn version(&self) -> Result<String, GitError> {
        let modes = format!(
            "{:?} {:?} {}\0",
            self.old_mode,
            self.new_mode,
            self.old.len()
        );
        let bytes = [modes.as_bytes(), self.old.as_bytes(), self.new.as_bytes()].concat();
        Ok(fingerprint(&bytes)?)
    }

    fn note(&self) -> Option<String> {
        let (old, new) = (self.old_mode, self.new_mode);
        if old == FileMode::Unreadable || new == FileMode::Unreadable {
            return None;
        }
        if self.old == self.new {
            return (old != new).then(|| {
                let not = if new == FileMode::BlobExecutable {
                    "now"
                } else {
                    "no longer"
                };
                format!("Only the permissions change: the file can {not} be run as a program.")
            });
        }
        let plain = |text: &str| text.replace("\r\n", "\n");
        (plain(&self.old) == plain(&self.new))
            .then(|| "Only the line ends change (Windows or Unix style).".to_owned())
    }
}

/// What changed in the file at `path`: between the index and the project folder, or, if
/// `staged`, between the last commit and the index. O(file), bounded.
///
/// # Errors
/// Fails if there is no such change.
pub fn file_diff(dir: &Path, path: &str, staged: bool) -> Result<Shown, GitError> {
    let repo = open(dir)?;
    let name = visible(path).into_owned();
    if path.ends_with('/') {
        return Ok(note(
            &name,
            "A new folder. Stage it to see its files one by one.",
        ));
    }
    let sides = match sides(&repo, path, staged)? {
        Ok(sides) => sides,
        Err(why) => return Ok(note(&name, &why)),
    };
    let mut diff = FileDiff {
        path: name,
        created: sides.old_mode == FileMode::Unreadable,
        by_part: true,
        ..FileDiff::default()
    };
    sides.compared().show(&mut diff, 1);
    Ok(Shown {
        diff,
        version: sides.version()?,
        note: sides.note(),
    })
}

fn note(path: &str, text: &str) -> Shown {
    Shown {
        diff: FileDiff {
            path: path.to_owned(),
            ..FileDiff::default()
        },
        note: Some(text.to_owned()),
        ..Shown::default()
    }
}

/// Both sides of a change, or why they can't be shown as text.
pub(crate) fn sides(
    repo: &Repository,
    path: &str,
    staged: bool,
) -> Result<Result<Sides, String>, GitError> {
    if let Some(why) = converted(repo, path)? {
        return Ok(Err(why));
    }
    let mut options = DiffOptions::new();
    options
        .pathspec(path)?
        .disable_pathspec_match(true)
        .context_lines(WHOLE_FILE)
        .max_size(MAX_FILE.into())
        .include_untracked(true)
        .recurse_untracked_dirs(true)
        .show_untracked_content(true)
        .include_typechange(true);
    let index = repo.index()?;
    let diff = if staged {
        let head = repo.head().ok().and_then(|h| h.peel_to_tree().ok());
        repo.diff_tree_to_index(head.as_ref(), Some(&index), Some(&mut options))?
    } else {
        repo.diff_index_to_workdir(Some(&index), Some(&mut options))?
    };
    // The path of a folder also matches everything in it.
    let at = diff.deltas().position(|delta| {
        let is = |file: git2::DiffFile<'_>| file.path_bytes() == Some(path.as_bytes());
        is(delta.new_file()) || is(delta.old_file())
    });
    let at = at.ok_or(GitError::Changed)?;
    let text = Patch::from_diff(&diff, at)?;
    let delta = diff.get_delta(at).ok_or(GitError::Changed)?;
    let (old_mode, new_mode) = (delta.old_file().mode(), delta.new_file().mode());
    let is_file = |mode| {
        matches!(
            mode,
            FileMode::Blob
                | FileMode::BlobGroupWritable
                | FileMode::BlobExecutable
                | FileMode::Unreadable
        )
    };
    if !is_file(old_mode) || !is_file(new_mode) {
        return Ok(Err(
            "This is a link or another repository, not a text file.".to_owned(),
        ));
    }
    let not_text = || "This file isn’t text, or it is larger than 4 MB.".to_owned();
    let Some(text) = text.filter(|p| !p.delta().flags().is_binary()) else {
        return Ok(Err(not_text()));
    };
    let (mut old, mut new) = (Vec::new(), Vec::new());
    for hunk in 0..text.num_hunks() {
        for line in 0..text.num_lines_in_hunk(hunk)? {
            let line = text.line_in_hunk(hunk, line)?;
            match line.origin_value() {
                DiffLineType::Context => {
                    old.extend_from_slice(line.content());
                    new.extend_from_slice(line.content());
                }
                DiffLineType::Addition => new.extend_from_slice(line.content()),
                DiffLineType::Deletion => old.extend_from_slice(line.content()),
                _ => {}
            }
        }
    }
    let (Ok(old), Ok(new)) = (String::from_utf8(old), String::from_utf8(new)) else {
        return Ok(Err(not_text()));
    };
    Ok(Ok(Sides {
        old,
        new,
        old_mode,
        new_mode,
    }))
}

/// Files that a program or Git turns into something else when they are staged, such as large
/// files (LFS). The library doesn't do that, so it would compare the wrong text.
fn converted(repo: &Repository, path: &str) -> Result<Option<String>, GitError> {
    let get = |name: &str| -> Result<Option<String>, GitError> {
        let value = repo.get_attr_bytes(Path::new(path), name, AttrCheckFlags::FILE_THEN_INDEX)?;
        Ok(match AttrValue::from_bytes(value) {
            AttrValue::String(text) => Some(visible(text).into_owned()),
            AttrValue::Bytes(_) => Some(name.to_owned()),
            _ => None,
        })
    };
    if let Some(filter) = get("filter")? {
        return Ok(Some(format!(
            "Git changes this file with the filter “{filter}” when it is staged, so it can only \
             be staged as a whole."
        )));
    }
    Ok(get("working-tree-encoding")?.map(|encoding| {
        format!("This file is stored in another encoding ({encoding}), so it isn’t shown.")
    }))
}
