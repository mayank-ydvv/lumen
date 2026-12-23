//! Lessons: short courses in a practice folder, checked by what a command did rather than how
//! it was written, so any correct command counts. The lessons are built into the app.

use crate::practice::inside;
use regex::Regex;
use serde::Deserialize;
use std::fs;
use std::io::Read;
use std::path::Path;
use std::sync::LazyLock;

/// Most of a file that is read for a check.
const MAX_READ: u64 = 64 * 1024;

/// A kind of shell a lesson works in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Shell {
    /// bash or zsh.
    Posix,
    /// fish.
    Fish,
    /// `PowerShell`.
    Powershell,
}

/// A course.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Lesson {
    /// Lowercase letters and dashes; names its practice folders and its progress.
    pub id: String,
    /// Shown in lists.
    pub title: String,
    /// One line on what it teaches.
    pub about: String,
    /// About how long it takes.
    pub minutes: u32,
    /// The shells its commands work in.
    pub shells: Vec<Shell>,
    /// It works on Windows, given one of its shells.
    #[serde(default = "yes")]
    pub windows: bool,
    /// What is in the practice folder at the start.
    #[serde(default)]
    pub(crate) setup: Vec<Item>,
    /// In order.
    pub steps: Vec<Step>,
}

fn yes() -> bool {
    true
}

/// A folder, or a file with its text.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Item {
    pub folder: Option<String>,
    pub file: Option<String>,
    #[serde(default)]
    pub text: String,
}

/// One thing to do. The texts may hold `code` in backticks.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Step {
    /// A few words.
    pub title: String,
    /// What there is to learn.
    pub text: String,
    /// What to do.
    pub task: String,
    /// Shown when asked for.
    pub hint: String,
    /// A command that does it.
    pub solution: String,
    /// Shown once it is done; may be empty.
    #[serde(default)]
    pub after: String,
    /// When it is done.
    pub check: Check,
}

/// What must be true after a command. Everything that is set must hold.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Check {
    /// The command must fail. Otherwise it must succeed.
    fails: bool,
    /// Patterns its output must hold.
    output: Vec<Pattern>,
    /// Patterns its output must not hold.
    without: Vec<Pattern>,
    /// The shell is in this folder now.
    folder: Option<String>,
    files: Vec<String>,
    folders: Vec<String>,
    missing: Vec<String>,
    text: Option<TextCheck>,
    mode: Option<ModeCheck>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct TextCheck {
    file: String,
    has: Pattern,
}

/// Permission bits in octal that must all be set, and that must all be off.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct ModeCheck {
    file: String,
    #[serde(default)]
    all: Bits,
    #[serde(default)]
    none: Bits,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(try_from = "String")]
struct Pattern(Regex);

impl TryFrom<String> for Pattern {
    type Error = regex::Error;
    fn try_from(text: String) -> Result<Self, regex::Error> {
        Regex::new(&text).map(Self)
    }
}

#[derive(Debug, Clone, Copy, Default, Deserialize)]
#[serde(try_from = "String")]
struct Bits(u32);

impl TryFrom<String> for Bits {
    type Error = std::num::ParseIntError;
    fn try_from(text: String) -> Result<Self, std::num::ParseIntError> {
        u32::from_str_radix(&text, 8).map(Self)
    }
}

/// A command that just ended.
#[derive(Debug, Clone, Copy)]
pub struct Outcome<'a> {
    /// Its exit code.
    pub exit: Option<i32>,
    /// What it printed, as plain text.
    pub output: &'a str,
    /// The folder the shell is in now.
    pub cwd: Option<&'a Path>,
}

/// Why a step isn't done yet, in the order they are looked at.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Miss {
    /// The command failed.
    Failed,
    /// The command should have failed.
    Succeeded,
    /// It printed something else.
    Output,
    /// This file or folder isn't there.
    NotThere(String),
    /// This file or folder is still there.
    StillThere(String),
    /// This file holds something else.
    Text(String),
    /// This file has other permissions.
    Mode(String),
    /// The shell isn't in this folder.
    Folder(String),
}

impl Miss {
    /// One sentence for the learner; names are in backticks.
    #[must_use]
    pub fn describe(&self) -> String {
        match self {
            Self::Failed => {
                "That command reported an error. Read its message, then try again.".into()
            }
            Self::Succeeded => "That worked, but this step is about a command that fails.".into(),
            Self::Output => "That printed something else than this step is looking for.".into(),
            Self::NotThere(name) => format!("There is no `{name}` yet."),
            Self::StillThere(name) => format!("`{name}` is still there."),
            Self::Text(name) => format!("`{name}` doesn't hold the right text yet."),
            Self::Mode(name) => format!("The permissions of `{name}` aren't right yet."),
            Self::Folder(name) => format!("You are not in the `{name}` folder yet."),
        }
    }
}

impl Check {
    /// Whether a step is done. Looks only inside `practice` and never follows links out of
    /// it. O(output + size of the checked file, at most 64 KB).
    ///
    /// # Errors
    /// The first thing that isn't right.
    pub fn test(&self, practice: &Path, outcome: &Outcome<'_>) -> Result<(), Miss> {
        match (self.fails, outcome.exit) {
            (false, Some(0)) => {}
            (false, _) => return Err(Miss::Failed),
            (true, Some(0) | None) => return Err(Miss::Succeeded),
            (true, Some(_)) => {}
        }
        if self.output.iter().any(|p| !p.0.is_match(outcome.output))
            || self.without.iter().any(|p| p.0.is_match(outcome.output))
        {
            return Err(Miss::Output);
        }
        let there = |name: &str| inside(practice, name).and_then(|p| fs::symlink_metadata(p).ok());
        for name in &self.files {
            if !there(name).is_some_and(|m| m.is_file()) {
                return Err(Miss::NotThere(name.clone()));
            }
        }
        for name in &self.folders {
            if !there(name).is_some_and(|m| m.is_dir()) {
                return Err(Miss::NotThere(name.clone()));
            }
        }
        if let Some(name) = self.missing.iter().find(|n| there(n).is_some()) {
            return Err(Miss::StillThere(name.clone()));
        }
        if let Some(TextCheck { file, has }) = &self.text
            && !read(practice, file).is_some_and(|text| has.0.is_match(&text))
        {
            return Err(Miss::Text(file.clone()));
        }
        if let Some(ModeCheck { file, all, none }) = &self.mode {
            let mode = there(file).and_then(|m| permissions(&m));
            if !mode.is_some_and(|m| m & all.0 == all.0 && m & none.0 == 0) {
                return Err(Miss::Mode(file.clone()));
            }
        }
        if let Some(name) = &self.folder {
            let want = inside(practice, name).and_then(|p| p.canonicalize().ok());
            let now = outcome.cwd.and_then(|p| p.canonicalize().ok());
            if want.is_none() || want != now {
                return Err(Miss::Folder(name.clone()));
            }
        }
        Ok(())
    }
}

/// The start of a regular file in the practice folder. A pipe or device is never opened: it
/// could block.
fn read(practice: &Path, name: &str) -> Option<String> {
    let path = inside(practice, name)?;
    if !fs::symlink_metadata(&path).ok()?.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .ok()?
        .take(MAX_READ)
        .read_to_end(&mut bytes)
        .ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg(unix)]
#[allow(clippy::unnecessary_wraps)] // `None` elsewhere
fn permissions(meta: &fs::Metadata) -> Option<u32> {
    use std::os::unix::fs::PermissionsExt;
    Some(meta.permissions().mode())
}

#[cfg(not(unix))]
fn permissions(_: &fs::Metadata) -> Option<u32> {
    None
}

const SOURCES: [&str; 5] = [
    include_str!("../../../lessons/navigation.yaml"),
    include_str!("../../../lessons/files.yaml"),
    include_str!("../../../lessons/pipes.yaml"),
    include_str!("../../../lessons/permissions.yaml"),
    include_str!("../../../lessons/git.yaml"),
];

/// A broken lesson is left out here, and fails the tests.
static LESSONS: LazyLock<Vec<Lesson>> = LazyLock::new(|| {
    let read = |source: &&str| serde_saphyr::from_str(source).ok();
    SOURCES.iter().filter_map(read).collect()
});

/// Every lesson, in the order to take them.
#[must_use]
pub fn lessons() -> &'static [Lesson] {
    &LESSONS
}

impl Lesson {
    /// Reads a lesson that didn't come with Lumen. Its practice files can't be hidden ones or
    /// make a Git project: a `.git/config` can name programs that Git then runs by itself, also
    /// from a shell's prompt.
    ///
    /// # Errors
    /// Says what is wrong with it.
    pub fn parse(text: &str) -> Result<Self, String> {
        let lesson: Self = serde_saphyr::from_str(text).map_err(|e| e.to_string())?;
        // The id becomes part of a folder's name.
        let plain = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-';
        if lesson.id.is_empty() || lesson.id.len() > 40 || !lesson.id.bytes().all(plain) {
            return Err("`id` must be small letters, digits and hyphens, at most 40.".to_owned());
        }
        if lesson.steps.is_empty() || lesson.shells.is_empty() {
            return Err("A lesson needs `steps` and `shells`.".to_owned());
        }
        let harmless = |part: &str| {
            !part.is_empty()
                && !part.starts_with(['.', '-', ' '])
                && !part.eq_ignore_ascii_case("HEAD") // with it, a folder can be a bare project
                && part.chars().all(|c| c.is_alphanumeric() || " .-_".contains(c))
        };
        let names = lesson
            .setup
            .iter()
            .flat_map(|i| [&i.file, &i.folder])
            .flatten();
        for name in names {
            if !name.split('/').all(harmless) {
                return Err(format!(
                    "`{name}`: practice files need plain names that don't start with a dot."
                ));
            }
        }
        Ok(lesson)
    }
}

/// The lesson called `id`.
#[must_use]
pub fn lesson(id: &str) -> Option<&'static Lesson> {
    LESSONS.iter().find(|l| l.id == id)
}
