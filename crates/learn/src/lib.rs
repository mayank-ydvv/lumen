//! Learn engine: command parsing, explanations, danger rules, and lessons. All of it works
//! offline.

mod danger;
mod explain;
mod parse;
mod tokens;

pub use danger::{Rule, Severity, check, rules};
pub use explain::{Example, Explanation, Kind, Pages, Segment, explain};
pub use parse::{Command, Mark, MarkKind, Redirect, Script, Word, parse};
