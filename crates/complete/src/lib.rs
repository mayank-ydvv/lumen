//! What Lumen knows about commands: autocomplete, fuzzy ranking, the programs on the user's
//! `PATH`, typo help, and plain-language error rules.

mod diagnose;
mod files;
mod line;
mod programs;
mod quote;
mod rank;
mod scripts;
mod specs;
mod suggest;
mod typo;
pub mod workflow;

pub use diagnose::{Diagnosis, Failure, Fix, MAX_OUTPUT, diagnose};
pub use line::program_name;
pub use programs::{ProgramCache, Programs, find_program};
pub use quote::quoted;
pub use rank::{Ranked, rank};
pub use scripts::{Script, ScriptFile, project_scripts};
pub use specs::{Node, NodeKind, Place, Role, Specs};
pub use suggest::{Completion, Kind, Request, Suggestion, complete};
pub use typo::TypoTree;
