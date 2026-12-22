//! Learn engine: command parsing, explanations, danger rules, and lessons. All of it works
//! offline.

mod builder;
mod danger;
mod explain;
mod lessons;
mod parse;
mod practice;
mod tokens;

pub use builder::{Choice, Chosen, Field, Form, build, form};
pub use danger::{Rule, Severity, check, rules};
pub use explain::{Example, Explanation, Kind, Pages, Segment, explain};
pub use lessons::{Check, Lesson, Miss, Outcome, Shell, Step, lesson, lessons};
pub use parse::{Command, Mark, MarkKind, Redirect, Script, Word, parse};
pub use practice::{Practice, lesson_of, prune};
