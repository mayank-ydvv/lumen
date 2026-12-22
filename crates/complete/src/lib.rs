//! What Lumen knows about commands: fuzzy ranking for the palette and autocomplete, and the
//! programs on the user's `PATH`.

mod programs;
mod rank;

pub use programs::{find_program, is_program};
pub use rank::{Ranked, rank};
