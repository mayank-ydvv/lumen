//! Git integration: branch and status now; staging and edit checkpoints in later phases.
//!
//! Part of the Lumen core. See `CLAUDE.md` (section 6) for where this crate fits.
//! Uses libgit2, which never runs a repository's hooks, filters or configured programs, and
//! refuses repositories owned by another user (`safe.directory`).

mod branches;
mod status;

pub use branches::branches;
pub use status::{Changes, Head, StatusReader};
