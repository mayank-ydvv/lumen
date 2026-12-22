//! Shell integration: streaming OSC 133/7 parser and hook-script injection.
//!
//! Part of the Lumen core. See `CLAUDE.md` (section 6) for where this crate fits.

pub mod inject;
pub mod parser;

pub use inject::{Injection, ShellKind, inject, install, new_nonce};
pub use parser::{EnvUpdate, EventKind, Parsed, Parser, ShellEvent, Trust};
