//! Pseudo-terminal management: spawn shells, resize, read/write, and batch output for the UI.
//!
//! Part of the Lumen core. See `CLAUDE.md` (section 6) for where this crate fits.

/// Name of this crate as published in `Cargo.toml`, used in logs and diagnostics.
pub const CRATE_NAME: &str = env!("CARGO_PKG_NAME");

#[cfg(test)]
mod tests {
    #[test]
    fn crate_name_matches_package() {
        assert_eq!(super::CRATE_NAME, "lumen-pty");
    }
}
