//! Learn engine: command parsing, explanations, danger rules, and lessons. All of it works
//! offline.

mod builder;
mod danger;
mod explain;
mod lessons;
mod parse;
mod practice;
mod tokens;
mod words;

pub use builder::{Choice, Chosen, Field, Form, build, form};
pub use danger::{Rule, Severity, check, rules};
pub use explain::{Example, Explanation, Kind, Pages, Segment, explain};
pub use lessons::{
    Check, Exercise, Lesson, Line, Link, Look, Miss, NEWEST_PAGE, Outcome, Reply, Shell, Sight,
    Step, Todo, lesson, lessons,
};
pub use parse::{Command, Mark, MarkKind, Redirect, Script, Word, parse};
pub use practice::{Practice, lesson_of, prune};
pub use words::{Term, words};
