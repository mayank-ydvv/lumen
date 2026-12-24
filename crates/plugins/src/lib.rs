//! Plugins: what they say about themselves, copying them in, and handing their files to the
//! sandbox they run in.
//!
//! A plugin is a folder with a `lumen-plugin.json`. Its themes and lessons are data and are read
//! here. Its code only ever runs in a sandboxed frame of the web view, which gets files through
//! [`serve`] together with rules on what it may load and whom it may talk to.

mod install;
mod manifest;
mod serve;

pub use install::{Contents, Folder, MAX_BYTES, MAX_FILES, contents, remove};
pub use manifest::{Command, Manifest, Panel, Permission, Theme, ThemeKind, is_color, is_label};
pub use serve::{Running, Served, origin, serve};

/// The file every plugin has.
pub const MANIFEST: &str = "lumen-plugin.json";

/// Why a plugin can't be read, installed or shown. The text is for the person installing it.
#[derive(Debug, thiserror::Error)]
pub enum PluginError {
    /// There is no manifest in the folder.
    #[error("There is no {MANIFEST} in that folder.")]
    NoManifest,
    /// The manifest, or a file it names, is not right.
    #[error("{file}: {why}")]
    Invalid {
        /// The file, as the manifest names it.
        file: String,
        /// What is wrong with it.
        why: String,
    },
    /// Too many or too large files.
    #[error("The plugin is too large: at most {MAX_FILES} files and {} MB.", MAX_BYTES / 1_000_000)]
    TooLarge,
    /// Reading or writing failed.
    #[error("{0}")]
    Io(#[from] std::io::Error),
}

impl PluginError {
    pub(crate) fn invalid(file: &str, why: impl Into<String>) -> Self {
        Self::Invalid {
            file: file.to_owned(),
            why: why.into(),
        }
    }
}

/// A result of this crate.
pub type Result<T> = std::result::Result<T, PluginError>;

#[cfg(test)]
mod testing {
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU32, Ordering};

    /// An empty folder that is deleted at the end of the test.
    pub struct TempDir(PathBuf);

    impl TempDir {
        pub fn new() -> Self {
            static NEXT: AtomicU32 = AtomicU32::new(0);
            let name = format!(
                "lumen-plugins-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            );
            let dir = std::env::temp_dir().join(name);
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        pub fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
}
