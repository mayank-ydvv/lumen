//! Git integration: branch, status and undo points.
//!
//! Part of the Lumen core. See `CLAUDE.md` (section 6) for where this crate fits.
//! Uses libgit2, which never runs a repository's hooks, filters or configured programs, and
//! refuses repositories owned by another user (`safe.directory`).

mod branches;
mod checkpoint;
mod status;

pub use branches::branches;
pub use checkpoint::{Checkpoint, CheckpointError, Checkpoints, FileChange, fingerprint, sweep};
pub use status::{Changes, Head, StatusReader};
