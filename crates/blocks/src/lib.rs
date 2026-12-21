//! Command blocks: turns a pane's shell events into finished commands (command, folder,
//! times, exit code, output) and records them in the searchable history.
//!
//! Part of the Lumen core. See `CLAUDE.md` (section 6) for where this crate fits.

pub mod capture;
pub mod text;
pub mod tracker;
pub mod writer;

pub use tracker::{Finished, Tracker};
pub use writer::{HistoryWriter, Limits};
