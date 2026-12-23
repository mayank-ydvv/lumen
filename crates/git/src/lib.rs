//! Git integration: branch, status, undo points, and what the Git panel shows and does.
//!
//! Part of the Lumen core. See `CLAUDE.md` (section 6) for where this crate fits.
//! Reading uses libgit2, which never runs a repository's hooks, filters or configured programs,
//! and refuses repositories owned by another user (`safe.directory`). Changes the person asks
//! for in the panel go through their own `git` (see [`change`]), so their hooks, signing and
//! large-file rules apply.

mod branches;
pub mod change;
mod checkpoint;
pub mod conflict;
pub mod diff;
pub mod overview;
mod status;

pub use branches::{Branch, branch_list, branches};
pub use change::{Action, Git, GitError};
pub use checkpoint::{Checkpoint, CheckpointError, Checkpoints, FileChange, fingerprint, sweep};
pub use status::{Changes, Head, StatusReader};
