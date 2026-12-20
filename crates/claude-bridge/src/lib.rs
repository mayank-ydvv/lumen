//! Claude Code bridge: runs Claude Code sessions and turns their stream into typed events.
//!
//! Part of the Lumen core. See `CLAUDE.md` (section 6) for where this crate fits.

/// Name of this crate as published in `Cargo.toml`, used in logs and diagnostics.
pub const CRATE_NAME: &str = env!("CARGO_PKG_NAME");

#[cfg(test)]
mod tests {
    #[test]
    fn crate_name_matches_package() {
        assert_eq!(super::CRATE_NAME, "lumen-claude-bridge");
    }
}
