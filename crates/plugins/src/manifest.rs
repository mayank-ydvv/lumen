//! `lumen-plugin.json`. Unknown fields are refused, so that a typo in a permission is an error
//! and not a silent "no".

use crate::{MANIFEST, PluginError, Result};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::collections::BTreeMap;

const MAX_ITEMS: usize = 50;
const MAX_HOSTS: usize = 10;

/// What a plugin says about itself.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Manifest {
    /// Its name on disk and in ids: small letters, digits and hyphens.
    pub id: String,
    /// The name people see.
    pub name: String,
    /// `major.minor.patch`.
    pub version: String,
    /// One line on what it does.
    pub about: String,
    /// The script that answers its commands.
    #[serde(default)]
    pub main: Option<String>,
    /// What it adds to the command palette; needs `main`.
    #[serde(default)]
    pub commands: Vec<Command>,
    /// A page beside the terminal.
    #[serde(default)]
    pub panel: Option<Panel>,
    /// Theme files (JSON).
    #[serde(default)]
    pub themes: Vec<String>,
    /// Lesson files (YAML).
    #[serde(default)]
    pub lessons: Vec<String>,
    /// What it may do with the terminal.
    #[serde(default)]
    pub permissions: Vec<Permission>,
    /// The servers it may talk to, by name, always over `https`.
    #[serde(default)]
    pub network: Vec<String>,
}

/// One entry in the command palette.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Command {
    /// What the plugin's code calls it.
    pub id: String,
    /// What people see.
    pub title: String,
}

/// A page beside the terminal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Panel {
    /// What people see.
    pub title: String,
    /// An HTML file.
    pub page: String,
}

/// Something a plugin may do with the terminal.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Permission {
    /// Read the last command and what it printed.
    #[serde(rename = "pty.read")]
    Read,
    /// Put text at the prompt. Never runs it.
    #[serde(rename = "pty.write")]
    Write,
}

/// Dark or light.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThemeKind {
    /// Light text on dark.
    Dark,
    /// Dark text on light.
    Light,
}

/// A theme file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Theme {
    /// Unique within the plugin.
    pub id: String,
    /// What people see.
    pub name: String,
    /// Dark or light.
    pub kind: ThemeKind,
    /// Focus, activity and the cursor; `#rrggbb`.
    pub accent: String,
    /// The terminal's colours by xterm.js name; `#rrggbb`.
    pub terminal: BTreeMap<String, String>,
}

const REQUIRED: [&str; 2] = ["background", "foreground"];
const COLORS: [&str; 19] = [
    "cursor",
    "cursorAccent",
    "selectionBackground",
    "black",
    "red",
    "green",
    "yellow",
    "blue",
    "magenta",
    "cyan",
    "white",
    "brightBlack",
    "brightRed",
    "brightGreen",
    "brightYellow",
    "brightBlue",
    "brightMagenta",
    "brightCyan",
    "brightWhite",
];

/// Small letters, digits and single hyphens between them, up to 40.
fn is_id(text: &str) -> bool {
    text.len() <= 40
        && text.split('-').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        })
}

/// Nothing in `text` is invisible or changes the order in which it is read.
pub(crate) fn shows_all(text: &str) -> bool {
    matches!(lumen_diff::hidden::visible(text), Cow::Borrowed(_))
}

/// `#rrggbb`.
#[must_use]
pub fn is_color(text: &str) -> bool {
    text.len() == 7 && text.starts_with('#') && text[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

/// Text for people: one line, not empty, not endless, and nothing that hides or turns it.
#[must_use]
pub fn is_label(text: &str, most: usize) -> bool {
    let odd = |c: char| matches!(c, '\n' | '\r' | '\t');
    !text.trim().is_empty()
        && text.chars().count() <= most
        && !text.contains(odd)
        && shows_all(text)
}

fn is_version(text: &str) -> bool {
    let parts: Vec<_> = text.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|p| (1..=6).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()))
}

/// A server's name: `api.example.com`. No address, no port, no wildcard, and at least one dot,
/// so that nothing on this computer or in the local network can be named.
fn is_host(text: &str) -> bool {
    let labels: Vec<_> = text.split('.').collect();
    let label = |l: &&str| {
        (1..=63).contains(&l.len())
            && !l.starts_with('-')
            && !l.ends_with('-')
            && l.bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    };
    let top = labels.last().copied().unwrap_or_default();
    let local = matches!(
        top,
        "localhost" | "local" | "internal" | "lan" | "home" | "test" | "arpa"
    );
    text.len() <= 253
        && labels.len() >= 2
        && labels.iter().all(label)
        && top.bytes().any(|b| b.is_ascii_lowercase())
        && !local
}

/// A file inside the plugin: plain names with `/` between them.
pub(crate) fn is_file_name(text: &str) -> bool {
    text.len() <= 200
        && text.split('/').all(|part| {
            !part.is_empty()
                && !part.starts_with(['.', '-']) // `-` is Lumen's own folder (`serve`)
                && !part.ends_with('.')
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
        })
}

pub(crate) fn has_extension(name: &str, wanted: &[&str]) -> bool {
    name.rsplit_once('.')
        .is_some_and(|(_, ext)| wanted.contains(&ext))
}

impl Manifest {
    /// Reads and checks a manifest.
    ///
    /// # Errors
    /// Says what is wrong with it.
    pub fn parse(text: &str) -> Result<Self> {
        let bad = |why: &str| PluginError::invalid(MANIFEST, why);
        let mut manifest: Self = serde_json::from_str(text)
            .map_err(|e| PluginError::invalid(MANIFEST, e.to_string()))?;
        let m = &manifest;
        if !is_id(&m.id) {
            return Err(bad(
                "`id` must be small letters, digits and hyphens, at most 40.",
            ));
        }
        if !is_label(&m.name, 40) || !is_label(&m.about, 200) {
            return Err(bad(
                "`name` (up to 40 characters) and `about` (up to 200) must be one line of plain text.",
            ));
        }
        if !is_version(&m.version) {
            return Err(bad("`version` must look like 1.2.3."));
        }
        if m.commands.len().max(m.themes.len()).max(m.lessons.len()) > MAX_ITEMS {
            return Err(bad("At most 50 commands, themes and lessons each."));
        }
        if m.commands
            .iter()
            .any(|c| !is_id(&c.id) || !is_label(&c.title, 60))
        {
            return Err(bad(
                "Every command needs an `id` like the plugin's and a `title` of up to 60 characters.",
            ));
        }
        if !m.commands.is_empty() && m.main.is_none() {
            return Err(bad("Commands need a `main` script to answer them."));
        }
        if m.panel.as_ref().is_some_and(|p| !is_label(&p.title, 40)) {
            return Err(bad("The panel needs a `title` of up to 40 characters."));
        }
        if m.network.len() > MAX_HOSTS || !m.network.iter().all(|h| is_host(h)) {
            return Err(bad(
                "`network` lists up to 10 servers by name, such as api.example.com.",
            ));
        }
        let files: [(Option<&String>, &[&str]); 2] = [
            (m.main.as_ref(), &["js"]),
            (m.panel.as_ref().map(|p| &p.page), &["html"]),
        ];
        let listed = m.themes.iter().map(|f| (Some(f), &["json"][..]));
        let lessons = m.lessons.iter().map(|f| (Some(f), &["yaml", "yml"][..]));
        for (file, kinds) in files.into_iter().chain(listed).chain(lessons) {
            if let Some(file) = file
                && !(is_file_name(file) && has_extension(file, kinds))
            {
                return Err(PluginError::invalid(
                    MANIFEST,
                    format!("`{file}` must be the path of a .{} file.", kinds[0]),
                ));
            }
        }
        manifest.permissions.sort_unstable();
        manifest.permissions.dedup();
        manifest.network.sort_unstable();
        manifest.network.dedup();
        Ok(manifest)
    }

    /// Whether it brings code, not only themes and lessons.
    #[must_use]
    pub fn has_code(&self) -> bool {
        self.main.is_some() || self.panel.is_some()
    }
}

impl Theme {
    /// Reads and checks a theme file.
    ///
    /// # Errors
    /// Says what is wrong with it.
    pub fn parse(file: &str, text: &str) -> Result<Self> {
        let bad = |why: String| PluginError::invalid(file, why);
        let theme: Self = serde_json::from_str(text).map_err(|e| bad(e.to_string()))?;
        if !is_id(&theme.id) || !is_label(&theme.name, 40) {
            return Err(bad(
                "A theme needs an `id` like the plugin's and a `name` of up to 40 characters."
                    .into(),
            ));
        }
        if let Some(name) = theme
            .terminal
            .keys()
            .find(|k| !REQUIRED.contains(&k.as_str()) && !COLORS.contains(&k.as_str()))
        {
            return Err(bad(format!("`{name}` is not a colour of the terminal.")));
        }
        if let Some(name) = REQUIRED.iter().find(|k| !theme.terminal.contains_key(**k)) {
            return Err(bad(format!("`{name}` is missing.")));
        }
        if !is_color(&theme.accent) || !theme.terminal.values().all(|c| is_color(c)) {
            return Err(bad("Colours must look like #1a2b3c.".into()));
        }
        Ok(theme)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn full() -> Value {
        json!({
            "id": "hello-lumen", "name": "Hello", "version": "1.0.0", "about": "Says hello.",
            "main": "main.js", "commands": [{ "id": "greet", "title": "Say hello" }],
            "panel": { "title": "Hello", "page": "panel/index.html" },
            "themes": ["dusk.json"], "lessons": ["lessons/hello.yaml"],
            "permissions": ["pty.write", "pty.read", "pty.read"], "network": ["api.example.com"]
        })
    }

    fn with(key: &str, value: Value) -> Result<Manifest> {
        let mut m = full();
        m[key] = value;
        Manifest::parse(&m.to_string())
    }

    #[test]
    fn a_full_manifest_is_read_and_put_in_order() {
        let m = Manifest::parse(&full().to_string()).unwrap();
        assert_eq!(m.permissions, [Permission::Read, Permission::Write]);
        assert!(m.has_code());
        let small = json!({ "id": "a", "name": "A", "version": "0.0.1", "about": "x" });
        assert!(!Manifest::parse(&small.to_string()).unwrap().has_code());
    }

    #[test]
    fn the_guides_example_is_right() {
        let guide = include_str!("../../../docs/guide/writing-plugins.md");
        let json = guide.split("```json\n").nth(1).unwrap();
        let m = Manifest::parse(json.split("```").next().unwrap()).unwrap();
        assert!(guide.contains(&format!("lumen.onCommand('{}'", m.commands[0].id)));
        assert_eq!(m.permissions, [Permission::Read]);
    }

    #[test]
    fn mistakes_are_refused() {
        for (key, value) in [
            ("id", json!("../up")),
            ("id", json!("Hello")),
            ("id", json!("a--b")),
            ("id", json!("")),
            ("name", json!("two\nlines")),
            ("name", json!("ab\u{202e}cd")),
            ("name", json!("  ")),
            ("version", json!("1.0")),
            ("main", json!("../main.js")),
            ("main", json!("/etc/x.js")),
            ("main", json!("main.html")),
            ("main", json!("a\\b.js")),
            ("main", json!(null)), // but it has commands
            (
                "panel",
                json!({ "title": "x", "page": "https://example.com/x.html" }),
            ),
            ("themes", json!([".hidden.json"])),
            ("permissions", json!(["pty.raed"])),
            ("permission", json!([])),
        ] {
            assert!(with(key, value.clone()).is_err(), "{key}: {value}");
        }
    }

    #[test]
    fn only_named_servers_elsewhere_can_be_reached() {
        for good in ["example.com", "api-2.example.co.uk"] {
            assert!(is_host(good), "{good}");
        }
        for bad in [
            "localhost",
            "app.localhost",
            "printer.local",
            "127.0.0.1",
            "10.0.0.1",
            "[::1]",
            "example",
            "*.example.com",
            "example.com:8080",
            "example.com/path",
            "example.com; script-src *",
            "a b.com",
            "Example.com",
            "-a.com",
            "",
        ] {
            assert!(!is_host(bad), "{bad}");
        }
    }

    #[test]
    fn themes_hold_only_known_colours() {
        let theme = |terminal: Value| {
            let all = json!({ "id": "dusk", "name": "Dusk", "kind": "dark", "accent": "#ffaa00", "terminal": terminal });
            Theme::parse("dusk.json", &all.to_string())
        };
        assert!(
            theme(json!({ "background": "#000000", "foreground": "#FFFFFF", "red": "#ff0000" }))
                .is_ok()
        );
        assert!(theme(json!({ "background": "#000000" })).is_err());
        assert!(
            theme(json!({ "background": "#000000", "foreground": "url(https://x.y)" })).is_err()
        );
        assert!(
            theme(json!({ "background": "#000000", "foreground": "#ffffff", "font": "#ffffff" }))
                .is_err()
        );
    }
}
