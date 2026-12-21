//! Shell integration: streaming OSC 133/7 parser and hook-script injection.
//!
//! Part of the Lumen core. See `CLAUDE.md` (section 6) for where this crate fits.

pub mod parser;

pub use parser::{EventKind, Parsed, Parser, ShellEvent, Trust};
