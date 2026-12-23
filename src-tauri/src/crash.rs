//! Notes on Lumen's own errors, as small text files on this computer. They say where in the
//! code something went wrong, never what the user was doing: an error's message is left out
//! unless it is a fixed text from the source, because it may quote a command or a folder.
//! Nothing is sent anywhere.

use regex::Regex;
use std::fmt::Write as _;
use std::panic::PanicHookInfo;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{LazyLock, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

/// Files kept, newest first.
const KEPT: usize = 10;
/// Files written in one run, so that an error in a loop can't fill the disk or push out the
/// first and most telling one.
const MOST_PER_RUN: usize = 5;
/// Lines kept of where a window error came from.
const FRAMES: usize = 20;

static FOLDER: OnceLock<PathBuf> = OnceLock::new();
static WRITTEN: AtomicUsize = AtomicUsize::new(0);

/// Starts writing a note for every panic, into `folder`.
pub fn watch(folder: PathBuf) {
    if FOLDER.set(folder).is_err() {
        return;
    }
    let before = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        note(&panic_text(info));
        before(info);
    }));
}

/// The folder the notes are in, once [`watch`] was called.
#[must_use]
pub fn folder() -> Option<&'static Path> {
    FOLDER.get().map(PathBuf::as_path)
}

/// How many notes there are.
#[must_use]
pub fn count(folder: &Path) -> usize {
    notes(folder).len()
}

/// Notes an error in the window: its kind (`TypeError`) and the places in Lumen's own code it
/// came through. Everything else in `stack` is dropped, the message first of all.
pub fn window_error(kind: &str, stack: &str) {
    note(&window_text(kind, stack));
}

fn window_text(kind: &str, stack: &str) -> String {
    static NAME: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r"^[A-Za-z]{1,40}$").ok());
    // `name@address/file.js:1:2` in WebKit, `at name (address/file.js:1:2)` in Chromium.
    static FRAME: LazyLock<Option<Regex>> = LazyLock::new(|| {
        Regex::new(
            r"^\s*(?:at )?(?:([\w$.]{1,60})?(?:@| \())?(?:tauri|https?)://[^\s?]*?/([\w.-]{1,80}\.(?:js|tsx?))(?:\?[\w=&.]*)?:(\d{1,9}):(\d{1,9})\)?$",
        )
        .ok()
    });
    let known = NAME.as_ref().is_some_and(|n| n.is_match(kind));
    let mut text = format!("Window error: {}\n", if known { kind } else { "unknown" });
    let frames = FRAME.iter().flat_map(|frame| {
        let lines = stack.lines().take(200);
        lines.filter_map(move |line| frame.captures(line))
    });
    for c in frames.take(FRAMES) {
        let name = c.get(1).map_or("?", |m| m.as_str());
        let _ = writeln!(text, "  {name} {}:{}:{}", &c[2], &c[3], &c[4]);
    }
    text
}

fn panic_text(info: &PanicHookInfo<'_>) -> String {
    // A `&str` is written in the source; a `String` was put together from data.
    let message = info.payload().downcast_ref::<&str>().copied();
    let place = info.location().map_or_else(
        || "unknown".to_owned(),
        |at| format!("{}:{}", source(at.file()), at.line()),
    );
    let thread = std::thread::current();
    format!(
        "Core error at {place}\nThread: {}\nMessage: {}\n",
        thread.name().unwrap_or("unnamed"),
        message.unwrap_or("left out, because it may hold private text"),
    )
}

/// A source file without the folders of the computer it was built on.
fn source(file: &str) -> String {
    let parts: Vec<&str> = file.split(['/', '\\']).collect();
    parts[parts.len().saturating_sub(4)..].join("/")
}

fn note(what: &str) {
    let Some(folder) = folder() else { return };
    if WRITTEN.fetch_add(1, Ordering::Relaxed) < MOST_PER_RUN {
        // There is nobody left to tell if this fails too.
        let _ = write(folder, what);
    }
}

fn write(folder: &Path, what: &str) -> std::io::Result<()> {
    std::fs::create_dir_all(folder)?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    let text = format!(
        "Lumen {} on {} ({})\nTime: {} seconds since 1970\n\n{what}\n\
         This file never leaves your computer by itself. It holds no commands, output or folders.\n",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS,
        std::env::consts::ARCH,
        now / 1000,
    );
    std::fs::write(folder.join(format!("error-{now}.txt")), text)?;
    for old in notes(folder).into_iter().rev().skip(KEPT) {
        let _ = std::fs::remove_file(old);
    }
    Ok(())
}

/// Lumen's own files in the folder, oldest first.
fn notes(folder: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(folder) else {
        return Vec::new();
    };
    let mut files: Vec<_> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            let name = p.file_name().and_then(|n| n.to_str()).unwrap_or_default();
            let number = name
                .strip_prefix("error-")
                .and_then(|n| n.strip_suffix(".txt"));
            number.is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
        })
        .collect();
    // Numbers of the same length until the year 2286.
    files.sort();
    files
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[test]
    fn a_window_error_keeps_places_and_drops_words() {
        let webkit = "render@tauri://localhost/assets/index-Bx9_a.js:12:3456\n\
                      /Users/me/secret plan\n\
                      @tauri://localhost/assets/App-1.js:1:2";
        assert_eq!(
            window_text("TypeError", webkit),
            "Window error: TypeError\n  render index-Bx9_a.js:12:3456\n  ? App-1.js:1:2\n"
        );
        let chromium = "TypeError: can't read rm -rf /Users/me\n    \
                        at Tab.draw (http://tauri.localhost/assets/index.js:3:4)\n    \
                        at http://tauri.localhost/assets/index.js:5:6";
        assert_eq!(
            window_text("password hunter2", chromium),
            "Window error: unknown\n  Tab.draw index.js:3:4\n  ? index.js:5:6\n"
        );
    }

    #[test]
    fn a_panic_with_data_in_it_leaves_the_data_out() {
        let seen: &'static Mutex<Vec<String>> = Box::leak(Box::default());
        let before = std::panic::take_hook();
        std::panic::set_hook(Box::new(|info| {
            seen.lock().unwrap().push(panic_text(info));
        }));
        let secret = String::from("/Users/me/secret");
        let _ = std::thread::Builder::new()
            .name("crash-test-data".into())
            .spawn(move || panic!("no such folder: {secret}"))
            .unwrap()
            .join();
        let _ = std::thread::Builder::new()
            .name("crash-test-fixed".into())
            .spawn(|| panic!("a fixed text"))
            .unwrap()
            .join();
        std::panic::set_hook(before);
        // Other tests may panic on purpose at the same time.
        let seen = seen.lock().unwrap();
        let of = |name: &str| seen.iter().find(|t| t.contains(name)).unwrap();
        assert!(!of("crash-test-data").contains("secret"));
        assert!(of("crash-test-data").contains("src/crash.rs:"));
        assert!(of("crash-test-fixed").contains("Message: a fixed text"));
    }

    #[test]
    fn sources_lose_the_folders_of_the_build_computer() {
        assert_eq!(
            source("/Users/b/.cargo/registry/src/index-1/vte-0.15.0/src/lib.rs"),
            "index-1/vte-0.15.0/src/lib.rs"
        );
        assert_eq!(source(r"C:\b\x\src\a.rs"), "b/x/src/a.rs");
        assert_eq!(source("src/a.rs"), "src/a.rs");
    }

    #[test]
    fn only_the_newest_notes_are_kept_and_other_files_are_left_alone() {
        let name = format!("lumen-crash-{}", lumen_shell_integration::new_nonce());
        let folder = std::env::temp_dir().join(name);
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("error-mine.txt"), "").unwrap();
        for i in 0..KEPT + 3 {
            let old = folder.join(format!("error-{}.txt", 1_000_000_000_000 + i));
            std::fs::write(old, "").unwrap();
        }
        write(&folder, "Core error at src/a.rs:1\n").unwrap();
        assert_eq!(count(&folder), KEPT);
        assert!(folder.join("error-mine.txt").exists());
        let newest = notes(&folder).pop().unwrap();
        let text = std::fs::read_to_string(newest).unwrap();
        assert!(text.contains("src/a.rs:1") && text.starts_with("Lumen "));
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
