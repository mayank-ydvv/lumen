//! What Lumen knows about commands: fuzzy ranking for the palette and autocomplete, and the
//! programs on the user's `PATH`, typo help, and plain-language error rules.

mod diagnose;
mod programs;
mod rank;
mod typo;

pub use diagnose::{Diagnosis, Failure, Fix, MAX_OUTPUT, diagnose};
pub use programs::{ProgramCache, Programs, find_program};
pub use rank::{Ranked, rank};
pub use typo::TypoTree;
