//! Changes the person asks for in the Git panel, made by their own `git`.
//!
//! The panel names one of the [`Action`]s, never a command. Paths and names go to `git` as
//! separate arguments or through its input, and are never read as patterns or options.

use crate::conflict::{self, PartChoice, Side};
use crate::diff::sides;
use crate::overview::{open, root};
use git2::{Branch, FileMode};
use lumen_diff::hidden::visible;
use lumen_tools::{Answer, Keep, Tool, ToolError};
use serde::Deserialize;
use specta::Type;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Hooks may run a whole test suite.
const COMMIT_LIMIT: Duration = Duration::from_mins(10);
const LIMIT: Duration = Duration::from_mins(1);
/// The most of an answer that is shown.
const MAX_OUTPUT: usize = 16 * 1024;
/// Most paths in one action.
const MAX_PATHS: usize = 10_000;
/// Longest commit message, in bytes.
const MAX_MESSAGE: usize = 64 * 1024;

/// Variables that would point `git` at another repository than the one on screen.
const OTHER_REPOSITORY: [&str; 9] = [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_NAMESPACE",
    "GIT_PREFIX",
    "GIT_CEILING_DIRECTORIES",
];

/// Something the Git panel can do.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Type)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[serde(rename = "GitAction")]
pub enum Action {
    /// Puts files into the next commit.
    Stage {
        /// Their paths.
        paths: Vec<String>,
    },
    /// Puts everything into the next commit.
    StageAll,
    /// Takes files out of the next commit. The files themselves stay as they are.
    Unstage {
        /// Their paths.
        paths: Vec<String>,
    },
    /// Takes everything out of the next commit.
    UnstageAll,
    /// Puts some parts of a file into the next commit.
    StageParts {
        /// The file.
        path: String,
        /// Its state when the parts were shown.
        version: String,
        /// The parts.
        parts: Vec<u32>,
    },
    /// Takes some parts of a file out of the next commit.
    UnstageParts {
        /// The file.
        path: String,
        /// Its state when the parts were shown.
        version: String,
        /// The parts.
        parts: Vec<u32>,
    },
    /// Makes a commit of what is staged.
    Commit {
        /// Its message.
        message: String,
        /// Replace the last commit.
        amend: bool,
    },
    /// Goes to another branch.
    Switch {
        /// Its name.
        branch: String,
    },
    /// Makes a branch here and goes to it.
    CreateBranch {
        /// Its name.
        name: String,
    },
    /// Writes a file with a choice for each of its conflicts and marks it as resolved.
    Resolve {
        /// The file.
        path: String,
        /// Its state when the conflicts were shown.
        version: String,
        /// One for each part, from top to bottom.
        choices: Vec<PartChoice>,
    },
    /// Keeps one side of a file as a whole and marks it as resolved.
    TakeSide {
        /// The file.
        path: String,
        /// The side.
        side: Side,
    },
}

/// Why something didn't work.
#[derive(Debug, thiserror::Error)]
pub enum GitError {
    /// The folder isn't in a repository with a project folder.
    #[error("this folder isn’t in a Git project")]
    NoRepository,
    /// What was shown is out of date.
    #[error("this changed in the meantime, so nothing was done; look at it again")]
    Changed,
    /// Git, or a check before it, said no.
    #[error("{0}")]
    Refused(String),
    /// Git could not be run.
    #[error("git: {0}")]
    Run(#[from] ToolError),
    /// A file could not be read or written.
    #[error("{0}")]
    File(#[from] std::io::Error),
}

impl From<git2::Error> for GitError {
    fn from(error: git2::Error) -> Self {
        Self::Refused(visible(error.message()).into_owned())
    }
}

impl From<crate::CheckpointError> for GitError {
    fn from(error: crate::CheckpointError) -> Self {
        Self::Refused(error.to_string())
    }
}

/// The person's `git`, in the top folder of a project.
#[derive(Debug, Clone)]
pub struct Git {
    tool: Tool,
}

impl Git {
    /// `program` for the project around `dir`.
    ///
    /// # Errors
    /// Fails outside a repository.
    pub fn new(program: PathBuf, search_path: String, dir: &Path) -> Result<Self, GitError> {
        let folder = PathBuf::from(root(&open(dir)?));
        Ok(Self {
            tool: Tool {
                program,
                search_path,
                folder,
            },
        })
    }

    /// Does what the person asked for and gives what Git said about it.
    ///
    /// # Errors
    /// Fails when Git refuses, with its reason, and when what the person saw has changed.
    pub fn act(&self, action: &Action) -> Result<String, GitError> {
        let here = &self.tool.folder;
        let from_input = ["--pathspec-from-file=-", "--pathspec-file-nul"];
        match action {
            Action::Stage { paths } => {
                self.run(&[&["add", "-A"][..], &from_input].concat(), &list(paths)?)
            }
            Action::StageAll => self.run(&["add", "-A"], b""),
            Action::Unstage { paths } => {
                self.run(&[&["reset", "-q"][..], &from_input].concat(), &list(paths)?)
            }
            // With a path, or it would also give up a merge.
            Action::UnstageAll => self.run(&["reset", "-q", "--", "."], b""),
            Action::StageParts {
                path,
                version,
                parts,
            } => self.parts(path, version, parts, false),
            Action::UnstageParts {
                path,
                version,
                parts,
            } => self.parts(path, version, parts, true),
            Action::Commit { message, amend } => {
                if message.trim().is_empty() || message.len() > MAX_MESSAGE {
                    return Err(GitError::Refused(
                        "A commit needs a message of at most 64 KB.".to_owned(),
                    ));
                }
                let mut args = vec!["commit", "-F", "-"];
                if *amend {
                    args.push("--amend");
                }
                self.run_for(&args, message.as_bytes(), COMMIT_LIMIT)
            }
            Action::Switch { branch } => self.run(&["switch", valid(branch)?], b""),
            Action::CreateBranch { name } => self.run(&["switch", "-c", valid(name)?], b""),
            Action::Resolve {
                path,
                version,
                choices,
            } => {
                conflict::write(here, path, version, choices)?;
                self.run(&["add", "--", path], b"")
            }
            Action::TakeSide { path, side } => self.take(path, *side),
        }
    }

    fn take(&self, path: &str, side: Side) -> Result<String, GitError> {
        let index = open(&self.tool.folder)?.index()?;
        let same =
            |e: &Option<git2::IndexEntry>| e.as_ref().is_some_and(|e| e.path == path.as_bytes());
        let conflict = index
            .conflicts()?
            .filter_map(Result::ok)
            .find(|c| same(&c.our) || same(&c.their) || same(&c.ancestor))
            .ok_or(GitError::Changed)?;
        let (exists, option) = match side {
            Side::Ours => (conflict.our.is_some(), "--ours"),
            Side::Theirs => (conflict.their.is_some(), "--theirs"),
        };
        if !exists {
            // That side deleted the file.
            return self.run(&["rm", "-q", "--", path], b"");
        }
        self.run(&["checkout", "-q", option, "--", path], b"")?;
        self.run(&["add", "--", path], b"")
    }

    /// Writes a new version of a file into the index only.
    fn parts(
        &self,
        path: &str,
        version: &str,
        parts: &[u32],
        staged: bool,
    ) -> Result<String, GitError> {
        let repo = open(&self.tool.folder)?;
        let sides = sides(&repo, path, staged)?.map_err(GitError::Refused)?;
        let compared = sides.compared();
        let known = !parts.is_empty() && parts.iter().all(|p| *p < compared.parts());
        if !known || sides.version()? != version {
            return Err(GitError::Changed);
        }
        let all = (0..compared.parts()).all(|p| parts.contains(&p));
        if all {
            // Also new, deleted and permissions.
            let paths = vec![path.to_owned()];
            return self.act(&if staged {
                Action::Unstage { paths }
            } else {
                Action::Stage { paths }
            });
        }
        let kept: Vec<u32> = (0..compared.parts())
            .filter(|p| parts.contains(p) != staged)
            .collect();
        let mode = match sides.mode(staged) {
            FileMode::BlobExecutable => "100755",
            FileMode::Blob | FileMode::BlobGroupWritable => "100644",
            _ => return Err(GitError::Changed),
        };
        let text = compared.choose(&kept);
        let id = self.run(&["hash-object", "-w", "--stdin"], text.as_bytes())?;
        let id = id.trim();
        if id.is_empty() || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(GitError::Refused(
                "Git gave an unexpected answer.".to_owned(),
            ));
        }
        let entry = format!("{mode} {id}\t{path}\0");
        self.run(&["update-index", "-z", "--index-info"], entry.as_bytes())
    }

    fn run(&self, args: &[&str], input: &[u8]) -> Result<String, GitError> {
        self.run_for(args, input, LIMIT)
    }

    fn run_for(&self, args: &[&str], input: &[u8], limit: Duration) -> Result<String, GitError> {
        let mut envs: Vec<(&str, Option<&str>)> =
            OTHER_REPOSITORY.iter().map(|name| (*name, None)).collect();
        envs.extend([
            // Paths mean exactly the file of that name, whatever characters it has.
            ("GIT_LITERAL_PATHSPECS", Some("1")),
            // Nobody could answer or type here.
            ("GIT_TERMINAL_PROMPT", Some("0")),
            ("GIT_EDITOR", Some(":")),
        ]);
        let answer = self
            .tool
            .run(args, &envs, input, Keep::End(MAX_OUTPUT), limit)?;
        let said = said(&answer);
        if answer.ok {
            Ok(said)
        } else if said.is_empty() {
            Err(GitError::Refused("Git failed without a reason.".to_owned()))
        } else {
            Err(GitError::Refused(said))
        }
    }
}

/// What Git and hooks printed, both ways, for the screen.
fn said(answer: &Answer) -> String {
    let output = String::from_utf8_lossy(&answer.output);
    let both = format!("{}\n{}", output.trim_end(), answer.errors.trim_end());
    visible(both.trim()).into_owned()
}

fn list(paths: &[String]) -> Result<Vec<u8>, GitError> {
    let bad = |p: &String| p.is_empty() || p.contains('\0');
    if paths.is_empty() || paths.len() > MAX_PATHS || paths.iter().any(bad) {
        return Err(GitError::Changed);
    }
    let mut bytes = Vec::new();
    for path in paths {
        bytes.extend_from_slice(path.as_bytes());
        bytes.push(0);
    }
    Ok(bytes)
}

/// Branch names can't start with `-`, so a valid one is never read as an option.
fn valid(name: &str) -> Result<&str, GitError> {
    if !name.starts_with('-') && name != "HEAD" && Branch::name_is_valid(name).unwrap_or(false) {
        Ok(name)
    } else {
        Err(GitError::Refused(format!(
            "“{}” can’t be the name of a branch. Use letters, digits, - and /, without spaces.",
            visible(name)
        )))
    }
}
