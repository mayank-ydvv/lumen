//! Reading a plugin's folder and copying it in. The files are read once and kept, so what is
//! installed is exactly what was checked and shown.

use crate::manifest::{is_file_name, shows_all};
use crate::{MANIFEST, Manifest, PluginError, Result, Theme};
use lumen_learn::Lesson;
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::Path;

/// Most files in a plugin.
pub const MAX_FILES: usize = 300;
/// Most bytes in a plugin.
pub const MAX_BYTES: u64 = 5_000_000;
/// Folders inside folders.
const MAX_DEPTH: usize = 8;

/// A plugin's folder, read and checked, not yet installed.
#[derive(Debug)]
pub struct Folder {
    /// What it says about itself.
    pub manifest: Manifest,
    files: BTreeMap<String, Vec<u8>>,
}

/// The parts of a plugin that are data.
#[derive(Debug)]
pub struct Contents {
    /// What it says about itself.
    pub manifest: Manifest,
    /// Its themes.
    pub themes: Vec<Theme>,
    /// Its lessons.
    pub lessons: Vec<Lesson>,
}

fn lesson_texts(lesson: &Lesson) -> impl Iterator<Item = &String> {
    let steps = lesson
        .steps
        .iter()
        .flat_map(|s| [&s.title, &s.text, &s.task, &s.hint, &s.solution, &s.after]);
    steps.chain([&lesson.title, &lesson.about])
}

/// Checks a plugin's data, reading files with `read`.
fn check(manifest: Manifest, read: impl Fn(&str) -> Result<String>) -> Result<Contents> {
    let mut themes = Vec::new();
    for file in &manifest.themes {
        themes.push(Theme::parse(file, &read(file)?)?);
    }
    let mut lessons: Vec<Lesson> = Vec::new();
    for file in &manifest.lessons {
        let lesson = Lesson::parse(&read(file)?).map_err(|e| PluginError::invalid(file, e))?;
        if !lesson_texts(&lesson).all(|t| shows_all(t)) {
            return Err(PluginError::invalid(file, "It holds invisible characters."));
        }
        lessons.push(lesson);
    }
    let mut ids = HashSet::new();
    let theme_ids = themes.iter().map(|t| ("theme", t.id.as_str()));
    let lesson_ids = lessons.iter().map(|l| ("lesson", l.id.as_str()));
    let commands = manifest.commands.iter().map(|c| ("command", c.id.as_str()));
    for (kind, id) in theme_ids.chain(lesson_ids).chain(commands) {
        if !ids.insert((kind, id)) {
            return Err(PluginError::invalid(
                MANIFEST,
                format!("Two {kind}s have the id `{id}`."),
            ));
        }
    }
    Ok(Contents {
        manifest,
        themes,
        lessons,
    })
}

fn missing(name: &str) -> PluginError {
    PluginError::invalid(name, "This file is missing or isn't text.")
}

fn text(files: &BTreeMap<String, Vec<u8>>, name: &str) -> Result<String> {
    let bytes = files.get(name).ok_or_else(|| missing(name))?;
    String::from_utf8(bytes.clone()).map_err(|_| missing(name))
}

impl Folder {
    /// Reads and checks the plugin in `dir`. Hidden files and `node_modules` are left out, and
    /// links are refused: they could bring in anything on this computer.
    ///
    /// # Errors
    /// Says what is wrong with it.
    pub fn read(dir: &Path) -> Result<Self> {
        if !dir.join(MANIFEST).is_file() {
            return Err(PluginError::NoManifest);
        }
        let mut files = BTreeMap::new();
        let mut left = MAX_BYTES;
        gather(dir, "", 0, &mut left, &mut files)?;
        let manifest = Manifest::parse(&text(&files, MANIFEST)?)?;
        let folder = Self { manifest, files };
        let manifest = folder.contents()?.manifest;
        let code = [
            manifest.main.as_ref(),
            manifest.panel.as_ref().map(|p| &p.page),
        ];
        for name in code.into_iter().flatten() {
            text(&folder.files, name)?;
        }
        Ok(folder)
    }

    /// Its data.
    ///
    /// # Errors
    /// Never for a folder that could be read.
    pub fn contents(&self) -> Result<Contents> {
        check(self.manifest.clone(), |name| text(&self.files, name))
    }

    /// Copies the plugin into `root`, in place of an earlier version.
    ///
    /// # Errors
    /// Fails if the files can't be written; an earlier version then stays.
    pub fn install(&self, root: &Path) -> Result<()> {
        let id = &self.manifest.id;
        let (new, old) = (
            root.join(format!(".new-{id}")),
            root.join(format!(".old-{id}")),
        );
        for left_over in [&new, &old] {
            if left_over.exists() {
                fs::remove_dir_all(left_over)?;
            }
        }
        for (name, bytes) in &self.files {
            let path = new.join(name);
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::write(path, bytes)?;
        }
        let place = root.join(id);
        if place.exists() {
            fs::rename(&place, &old)?;
        }
        if let Err(err) = fs::rename(&new, &place) {
            if old.exists() {
                fs::rename(&old, &place)?;
            }
            return Err(err.into());
        }
        if old.exists() {
            fs::remove_dir_all(&old)?;
        }
        Ok(())
    }
}

/// O(files); stops as soon as a limit is passed.
fn gather(
    dir: &Path,
    prefix: &str,
    depth: usize,
    left: &mut u64,
    files: &mut BTreeMap<String, Vec<u8>>,
) -> Result<()> {
    if depth > MAX_DEPTH {
        return Err(PluginError::TooLarge);
    }
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let raw = entry.file_name();
        let part = raw.to_string_lossy();
        if part.starts_with('.') || part == "node_modules" {
            continue;
        }
        let name = format!("{prefix}{part}");
        let kind = entry.file_type()?;
        if kind.is_symlink() {
            return Err(PluginError::invalid(&name, "Links are not allowed."));
        }
        if !is_file_name(&name) {
            return Err(PluginError::invalid(
                &name,
                "File names may hold only letters, digits, `.`, `-` and `_`.",
            ));
        }
        if kind.is_dir() {
            gather(&entry.path(), &format!("{name}/"), depth + 1, left, files)?;
        } else if kind.is_file() {
            let mut bytes = Vec::new();
            fs::File::open(entry.path())?
                .take(*left + 1)
                .read_to_end(&mut bytes)?;
            let size = u64::try_from(bytes.len()).unwrap_or(u64::MAX);
            if size > *left || files.len() == MAX_FILES {
                return Err(PluginError::TooLarge);
            }
            *left -= size;
            files.insert(name, bytes);
        }
    }
    Ok(())
}

/// The data of the installed plugin `id`.
///
/// # Errors
/// Fails if its files are gone or no longer right.
pub fn contents(root: &Path, id: &str) -> Result<Contents> {
    let dir = root.join(id);
    let read = |name: &str| fs::read_to_string(dir.join(name)).map_err(|_| missing(name));
    let manifest = Manifest::parse(&read(MANIFEST)?)?;
    if manifest.id != id {
        return Err(PluginError::invalid(MANIFEST, "The `id` was changed."));
    }
    check(manifest, read)
}

/// Deletes the installed plugin `id`. Fine if it is already gone.
///
/// # Errors
/// Fails if its files can't be deleted.
pub fn remove(root: &Path, id: &str) -> Result<()> {
    match fs::remove_dir_all(root.join(id)) {
        Err(err) if err.kind() != std::io::ErrorKind::NotFound => Err(err.into()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::TempDir;

    fn plugin(dir: &Path, version: &str) {
        fs::create_dir_all(dir.join("lib")).unwrap();
        fs::write(
            dir.join(MANIFEST),
            format!(
                r#"{{"id":"hello","name":"Hello","version":"{version}","about":"Hi.","main":"main.js"}}"#
            ),
        )
        .unwrap();
        fs::write(dir.join("main.js"), format!("// {version}")).unwrap();
        fs::write(dir.join("lib/a.js"), "//").unwrap();
    }

    #[test]
    fn the_example_plugin_can_be_installed() {
        let example = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../plugin-sdk/example");
        let folder = Folder::read(&example).unwrap();
        let contents = folder.contents().unwrap();
        assert_eq!(contents.themes.len(), 1);
        assert_eq!(contents.lessons.len(), 1);
        folder.install(TempDir::new().path()).unwrap();
    }

    #[test]
    fn a_plugin_is_copied_replaced_and_removed() {
        let tmp = TempDir::new();
        let (from, root) = (tmp.path().join("from"), tmp.path().join("plugins"));
        plugin(&from, "1.0.0");
        fs::write(from.join(".env"), "SECRET=1").unwrap();
        fs::create_dir_all(from.join("node_modules/x")).unwrap();
        fs::write(from.join("old.js"), "//").unwrap();
        let folder = Folder::read(&from).unwrap();
        // What was read is what is installed, whatever happens to the folder meanwhile.
        fs::write(from.join("main.js"), "changed").unwrap();
        folder.install(&root).unwrap();
        assert_eq!(
            fs::read_to_string(root.join("hello/main.js")).unwrap(),
            "// 1.0.0"
        );
        assert!(root.join("hello/lib/a.js").is_file());
        assert!(!root.join("hello/.env").exists() && !root.join("hello/node_modules").exists());

        plugin(&from, "1.1.0");
        fs::remove_file(from.join("old.js")).unwrap();
        Folder::read(&from).unwrap().install(&root).unwrap();
        assert_eq!(contents(&root, "hello").unwrap().manifest.version, "1.1.0");
        assert!(!root.join("hello/old.js").exists());
        assert_eq!(fs::read_dir(&root).unwrap().count(), 1);

        remove(&root, "hello").unwrap();
        remove(&root, "hello").unwrap();
        assert!(contents(&root, "hello").is_err());
    }

    #[test]
    fn folders_that_are_not_right_are_refused() {
        let tmp = TempDir::new();
        let dir = tmp.path();
        assert!(matches!(Folder::read(dir), Err(PluginError::NoManifest)));
        plugin(dir, "1.0.0");
        assert!(Folder::read(dir).is_ok());

        fs::write(dir.join("big.bin"), vec![0; 5_000_000]).unwrap();
        assert!(matches!(Folder::read(dir), Err(PluginError::TooLarge)));
        fs::remove_file(dir.join("big.bin")).unwrap();

        fs::write(dir.join("a b.js"), "").unwrap();
        assert!(Folder::read(dir).is_err());
        fs::remove_file(dir.join("a b.js")).unwrap();

        fs::remove_file(dir.join("main.js")).unwrap();
        let err = Folder::read(dir).unwrap_err().to_string();
        assert!(err.starts_with("main.js:"), "{err}");
    }

    #[cfg(unix)]
    #[test]
    fn links_are_refused() {
        let tmp = TempDir::new();
        plugin(tmp.path(), "1.0.0");
        std::os::unix::fs::symlink("/etc/hosts", tmp.path().join("hosts.txt")).unwrap();
        let err = Folder::read(tmp.path()).unwrap_err().to_string();
        assert!(err.contains("Links"), "{err}");
    }
}
