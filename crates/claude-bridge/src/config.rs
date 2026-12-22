//! Claude Code's own settings files: read, changed by one entry, and replaced safely.
//!
//! The window only says which file it means ([`Kind`] and [`Scope`]); the path comes from here.
//! Lumen writes the instructions, the settings and a project's `.mcp.json`. The person's own
//! servers are in a file that Claude Code keeps rewriting, so those are only read here and
//! changed by Claude Code itself (see [`crate::mcp`]).

use crate::place::main_root;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use specta::Type;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

/// Largest file that is shown and written.
const MAX_FILE: u64 = 1024 * 1024;
/// Claude Code's own file grows with every project.
const MAX_STATE: u64 = 64 * 1024 * 1024;
/// Longest rule, name, command or value of a form.
const MAX_FIELD: usize = 4000;
const HOOKS: &str = "hooks";
const PERMISSIONS: &str = "permissions";
const SERVERS: &str = "mcpServers";

/// For whom a file counts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum Scope {
    /// The person, in every project.
    You,
    /// Everyone in this project.
    Project,
    /// The person, in this project.
    Private,
}

/// What a file is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    /// `CLAUDE.md`.
    Instructions,
    /// Permissions, hooks and everything else.
    Settings,
    /// MCP servers.
    Servers,
}

/// Why a file wasn't read or written.
#[derive(Debug, thiserror::Error)]
pub enum ConfigError {
    /// It was changed since it was read.
    #[error("Another program changed this file in the meantime. Nothing was saved.")]
    Changed,
    /// The text isn't what Claude Code can read.
    #[error("{0}")]
    Invalid(String),
    /// A link leads out of the project.
    #[error("This file is a link to a place outside the project, so Lumen doesn’t write to it.")]
    Outside,
    /// It isn't a normal file, or too large.
    #[error("This isn’t a text file of a size that Lumen can edit.")]
    Unreadable,
    /// The disk said no.
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

fn invalid(text: &str) -> ConfigError {
    ConfigError::Invalid(text.to_owned())
}

/// Where the files are.
#[derive(Debug, Clone)]
pub struct Place {
    /// Claude Code's settings folder, usually `~/.claude`.
    pub config: PathBuf,
    /// The file Claude Code keeps its state in, usually `~/.claude.json`.
    pub state: PathBuf,
    /// The folder a session starts in.
    pub cwd: PathBuf,
}

impl Place {
    /// The file. A project's files are those of the folder a session starts in.
    #[must_use]
    pub fn path(&self, kind: Kind, scope: Scope) -> PathBuf {
        let folder = self.cwd.join(".claude");
        match (kind, scope) {
            (Kind::Instructions, Scope::You) => self.config.join("CLAUDE.md"),
            (Kind::Instructions, Scope::Project) => {
                let (plain, inner) = (self.cwd.join("CLAUDE.md"), folder.join("CLAUDE.md"));
                if !plain.exists() && inner.exists() {
                    inner
                } else {
                    plain
                }
            }
            (Kind::Instructions, Scope::Private) => self.cwd.join("CLAUDE.local.md"),
            (Kind::Settings, Scope::You) => self.config.join("settings.json"),
            (Kind::Settings, Scope::Project) => folder.join("settings.json"),
            (Kind::Settings, Scope::Private) => folder.join("settings.local.json"),
            (Kind::Servers, Scope::Project) => self.cwd.join(".mcp.json"),
            (Kind::Servers, _) => self.state.clone(),
        }
    }

    /// Whether Lumen writes this file itself.
    #[must_use]
    pub fn writes(kind: Kind, scope: Scope) -> bool {
        kind != Kind::Servers || scope == Scope::Project
    }

    /// Reads a file, or the part of Claude Code's state that is meant. `None` if there is none.
    ///
    /// # Errors
    /// Fails for files that are too large or not text.
    pub fn read(&self, kind: Kind, scope: Scope) -> Result<Option<String>, ConfigError> {
        let path = self.path(kind, scope);
        if Self::writes(kind, scope) {
            return read(&path, MAX_FILE);
        }
        let Some(text) = read(&path, MAX_STATE)? else {
            return Ok(None);
        };
        let state: State = serde_json::from_str(&text).map_err(|e| unreadable(&e))?;
        let servers = if scope == Scope::You {
            state.servers
        } else {
            let root = main_root(&self.cwd).unwrap_or_else(|| self.cwd.clone());
            // Claude Code writes `/` on Windows too.
            let key = root.to_string_lossy().replace('\\', "/");
            let mut projects = state.projects;
            projects
                .remove(&key)
                .or_else(|| projects.remove(&*root.to_string_lossy()))
                .and_then(|p| p.servers)
        };
        servers
            .map(|s| pretty(&json!({ SERVERS: s }), "  "))
            .transpose()
    }

    /// Replaces a file. `seen` is what was read before; if the file differs by now, nothing is
    /// written. Links stay links, and the file's rights stay as they are.
    ///
    /// # Errors
    /// Fails for text that Claude Code couldn't read and for links out of the project.
    pub fn write(
        &self,
        kind: Kind,
        scope: Scope,
        seen: Option<&str>,
        text: &str,
    ) -> Result<(), ConfigError> {
        if !Self::writes(kind, scope) || text.len() as u64 > MAX_FILE {
            return Err(ConfigError::Unreadable);
        }
        if kind != Kind::Instructions {
            parse(text)?;
        }
        let path = self.path(kind, scope);
        let inside = (scope != Scope::You)
            .then(|| main_root(&self.cwd).filter(|root| self.cwd.starts_with(root)))
            .map(|root| root.unwrap_or_else(|| self.cwd.clone()));
        replace(
            &path,
            inside.as_deref(),
            scope != Scope::Project,
            seen,
            text,
        )
    }
}

/// The two parts of Claude Code's state that are of interest. The rest isn't kept.
#[derive(Deserialize)]
struct State {
    #[serde(rename = "mcpServers")]
    servers: Option<Value>,
    #[serde(default)]
    projects: std::collections::HashMap<String, ProjectState>,
}

#[derive(Deserialize)]
struct ProjectState {
    #[serde(rename = "mcpServers")]
    servers: Option<Value>,
}

fn read(path: &Path, max: u64) -> Result<Option<String>, ConfigError> {
    let meta = match path.metadata() {
        Ok(meta) => meta,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.into()),
    };
    if !meta.is_file() || meta.len() > max {
        return Err(ConfigError::Unreadable);
    }
    let mut text = String::new();
    File::open(path)?
        .take(max)
        .read_to_string(&mut text)
        .map_err(|_| ConfigError::Unreadable)?;
    Ok(Some(text))
}

/// Writes a new file beside the old one and puts it in its place.
fn replace(
    path: &Path,
    inside: Option<&Path>,
    private: bool,
    seen: Option<&str>,
    text: &str,
) -> Result<(), ConfigError> {
    static COUNT: AtomicU32 = AtomicU32::new(0);
    let folder = path.parent().ok_or(ConfigError::Unreadable)?;
    let check = |place: &Path| match inside {
        Some(root) if !place.starts_with(root.canonicalize()?) => Err(ConfigError::Outside),
        _ => Ok(()),
    };
    if !folder.exists() {
        // One level only: `.claude`. A link that leads nowhere also ends here.
        fs::create_dir(folder)?;
    }
    let target = match path.canonicalize() {
        Ok(target) => target,
        Err(_) if path.symlink_metadata().is_ok() => return Err(ConfigError::Outside),
        Err(_) => {
            let name = path.file_name().ok_or(ConfigError::Unreadable)?;
            folder.canonicalize()?.join(name)
        }
    };
    check(&target)?;
    if read(&target, MAX_FILE)?.as_deref() != seen {
        return Err(ConfigError::Changed);
    }
    if seen == Some(text) {
        return Ok(());
    }
    let number = COUNT.fetch_add(1, Ordering::Relaxed);
    let part = target.with_file_name(format!(".lumen-{}-{number}.tmp", std::process::id()));
    let written = (|| {
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        if private {
            std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        }
        #[cfg(not(unix))]
        let _ = private;
        let mut file = options.open(&part)?;
        if let Ok(meta) = target.metadata() {
            file.set_permissions(meta.permissions())?;
        }
        file.write_all(text.as_bytes())?;
        file.sync_all()?;
        drop(file);
        // Again, right before: the time in between is as short as it can be.
        if read(&target, MAX_FILE)?.as_deref() != seen {
            return Err(ConfigError::Changed);
        }
        fs::rename(&part, &target)?;
        Ok(())
    })();
    if written.is_err() {
        let _ = fs::remove_file(&part);
    }
    written
}

fn unreadable(e: &serde_json::Error) -> ConfigError {
    ConfigError::Invalid(format!("This isn’t valid JSON: {e}."))
}

/// Reads a settings file and checks the parts that the forms use.
fn parse(text: &str) -> Result<Map<String, Value>, ConfigError> {
    if text.trim().is_empty() {
        return Ok(Map::new());
    }
    let value: Value = serde_json::from_str(text).map_err(|e| unreadable(&e))?;
    let Value::Object(map) = value else {
        return Err(invalid("The file has to be one object: { … }."));
    };
    for key in [HOOKS, PERMISSIONS, SERVERS] {
        if map.get(key).is_some_and(|v| !v.is_object()) {
            return Err(ConfigError::Invalid(format!(
                "“{key}” has to be an object: {{ … }}."
            )));
        }
    }
    Ok(map)
}

fn pretty(value: &Value, indent: &str) -> Result<String, ConfigError> {
    let mut out = Vec::new();
    let format = serde_json::ser::PrettyFormatter::with_indent(indent.as_bytes());
    let mut writer = serde_json::Serializer::with_formatter(&mut out, format);
    value.serialize(&mut writer).map_err(|e| unreadable(&e))?;
    out.push(b'\n');
    String::from_utf8(out).map_err(|_| ConfigError::Unreadable)
}

/// The white space the file starts its second line with, so that a change stays small.
fn indent(text: &str) -> &str {
    let line = text.lines().nth(1).unwrap_or_default();
    let width = line.len() - line.trim_start_matches([' ', '\t']).len();
    if width == 0 { "  " } else { &line[..width] }
}

/// What a rule does.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum RuleList {
    /// Never.
    Deny,
    /// Only after asking.
    Ask,
    /// Without asking.
    Allow,
}

impl RuleList {
    const fn key(self) -> &'static str {
        match self {
            Self::Deny => "deny",
            Self::Ask => "ask",
            Self::Allow => "allow",
        }
    }
}

/// A permission rule.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct Rule {
    /// What it does.
    pub list: RuleList,
    /// The rule, such as `Read(./.env)`.
    pub rule: String,
}

/// A command that Claude Code runs by itself.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct Hook {
    /// When.
    pub event: String,
    /// For which tools; empty for all.
    pub matcher: String,
    /// The command, or the entry as it is if it is of another kind.
    pub command: String,
    /// Its place in the file.
    pub group: u32,
    /// Its place in the group.
    pub index: u32,
    /// Something in it looks secret.
    pub secret: bool,
}

/// A name with its value.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct Pair {
    /// The name.
    pub name: String,
    /// The value, often a secret.
    pub value: String,
}

/// How a server is reached.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Server {
    /// A program that is started.
    Program {
        /// Its name or path.
        command: String,
        /// Its arguments.
        args: Vec<String>,
        /// Variables it gets.
        env: Vec<Pair>,
    },
    /// An address.
    Address {
        /// `http` or `sse`.
        transport: String,
        /// The address.
        url: String,
        /// Headers sent with every request.
        headers: Vec<Pair>,
    },
}

/// A server and its name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct NamedServer {
    /// Its name.
    pub name: String,
    /// `None` if the form can't show all of it.
    pub server: Option<Server>,
    /// It has more settings than the form shows.
    pub more: bool,
    /// Its arguments or address look secret.
    pub secret: bool,
}

/// What the forms show of a file.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Type)]
pub struct Form {
    /// Permission rules.
    pub rules: Vec<Rule>,
    /// Hooks.
    pub hooks: Vec<Hook>,
    /// Servers.
    pub servers: Vec<NamedServer>,
}

/// One change made with a form.
#[derive(Debug, Clone, Deserialize, Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Edit {
    /// Adds a rule, unless it is there.
    AddRule {
        /// To which list.
        list: RuleList,
        /// The rule.
        rule: String,
    },
    /// Takes a rule away.
    RemoveRule {
        /// From which list.
        list: RuleList,
        /// The rule.
        rule: String,
    },
    /// Adds a command.
    AddHook {
        /// When it runs.
        event: String,
        /// For which tools; empty for all.
        matcher: String,
        /// The command.
        command: String,
    },
    /// Takes a hook away.
    RemoveHook {
        /// When it runs.
        event: String,
        /// Its place in the file.
        group: u32,
        /// Its place in the group.
        index: u32,
    },
    /// Adds or changes a server.
    SetServer {
        /// Its name.
        name: String,
        /// How it is reached.
        server: Server,
        /// It is a new one, so the name must be free.
        fresh: bool,
    },
    /// Takes a server away.
    RemoveServer {
        /// Its name.
        name: String,
    },
}

/// Reads what the forms show. `secret` says whether a text looks secret. O(text).
///
/// # Errors
/// Fails for text that isn't a settings file.
pub fn form(text: &str, secret: &dyn Fn(&str) -> bool) -> Result<Form, ConfigError> {
    let map = parse(text)?;
    let mut form = Form::default();
    let permissions = map.get(PERMISSIONS);
    for list in [RuleList::Deny, RuleList::Ask, RuleList::Allow] {
        let rules = permissions.and_then(|p| p.get(list.key())?.as_array());
        for rule in rules.into_iter().flatten().filter_map(Value::as_str) {
            let rule = rule.to_owned();
            form.rules.push(Rule { list, rule });
        }
    }
    let events = map.get(HOOKS).and_then(Value::as_object);
    for (event, groups) in events.into_iter().flatten() {
        for (group, value) in (0..).zip(groups.as_array().into_iter().flatten()) {
            let matcher = value.get("matcher").and_then(Value::as_str);
            let hooks = value.get(HOOKS).and_then(Value::as_array);
            for (index, hook) in (0..).zip(hooks.into_iter().flatten()) {
                let command = match hook.get("command").and_then(Value::as_str) {
                    Some(command) => command.to_owned(),
                    None => hook.to_string(),
                };
                form.hooks.push(Hook {
                    event: event.clone(),
                    matcher: matcher.unwrap_or_default().to_owned(),
                    secret: secret(&command),
                    command,
                    group,
                    index,
                });
            }
        }
    }
    let servers = map.get(SERVERS).and_then(Value::as_object);
    for (name, value) in servers.into_iter().flatten() {
        let (server, more) = server(value);
        let shown = match &server {
            Some(Server::Program { command, args, .. }) => format!("{command} {}", args.join(" ")),
            Some(Server::Address { url, .. }) => url.clone(),
            None => String::new(),
        };
        form.servers.push(NamedServer {
            name: name.clone(),
            secret: secret(&shown),
            server,
            more,
        });
    }
    Ok(form)
}

/// The names and values of an object of texts; `None` if it holds anything else.
fn pairs(value: Option<&Value>) -> Option<Vec<Pair>> {
    let Some(value) = value else {
        return Some(Vec::new());
    };
    let pair = |(name, value): (&String, &Value)| {
        Some(Pair {
            name: name.clone(),
            value: value.as_str()?.to_owned(),
        })
    };
    value.as_object()?.iter().map(pair).collect()
}

/// A server for the form, and whether it has more than that.
fn server(value: &Value) -> (Option<Server>, bool) {
    let Some(map) = value.as_object() else {
        return (None, true);
    };
    let text = |key: &str| map.get(key).and_then(Value::as_str);
    let read = || match text("type").unwrap_or("stdio") {
        "stdio" => {
            let args = match map.get("args") {
                None => Vec::new(),
                Some(args) => args
                    .as_array()?
                    .iter()
                    .map(|a| a.as_str().map(str::to_owned))
                    .collect::<Option<_>>()?,
            };
            Some(Server::Program {
                command: text("command")?.to_owned(),
                args,
                env: pairs(map.get("env"))?,
            })
        }
        transport @ ("http" | "sse") => Some(Server::Address {
            transport: transport.to_owned(),
            url: text("url")?.to_owned(),
            headers: pairs(map.get("headers"))?,
        }),
        _ => None,
    };
    let server = read();
    let known: &[&str] = match server {
        Some(Server::Program { .. }) => &["type", "command", "args", "env"],
        Some(Server::Address { .. }) => &["type", "url", "headers"],
        None => &[],
    };
    let more = map.keys().any(|key| !known.contains(&key.as_str()));
    (server, more)
}

/// Makes one change to the text of a settings file. Everything else in it keeps its value and
/// its order. O(text).
///
/// # Errors
/// Fails for invalid text and for entries that make no sense.
pub fn edit(text: &str, change: &Edit) -> Result<String, ConfigError> {
    let mut map = parse(text)?;
    match change {
        Edit::AddRule { list, rule } => {
            let rule = field(rule)?;
            let rules = array(object(&mut map, PERMISSIONS)?, list.key())?;
            if !rules.iter().any(|r| r == rule) {
                rules.push(rule.into());
            }
        }
        Edit::RemoveRule { list, rule } => {
            array(object(&mut map, PERMISSIONS)?, list.key())?.retain(|r| r != rule);
        }
        Edit::AddHook {
            event,
            matcher,
            command,
        } => {
            if event.is_empty() || !event.bytes().all(|b| b.is_ascii_alphabetic()) {
                return Err(invalid("That isn’t a moment a hook can run at."));
            }
            let hook = json!({ "type": "command", "command": field(command)? });
            let groups = array(object(&mut map, HOOKS)?, event)?;
            groups.push(if matcher.trim().is_empty() {
                json!({ HOOKS: [hook] })
            } else {
                json!({ "matcher": field(matcher)?, HOOKS: [hook] })
            });
        }
        Edit::RemoveHook {
            event,
            group,
            index,
        } => remove_hook(&mut map, event, *group as usize, *index as usize)?,
        Edit::SetServer {
            name,
            server,
            fresh,
        } => {
            let servers = object(&mut map, SERVERS)?;
            if *fresh && servers.contains_key(server_name(name)?) {
                return Err(invalid("There is already a server with that name."));
            }
            let old = servers.get(name).cloned();
            servers.insert(name.clone(), merged(old, server)?);
        }
        Edit::RemoveServer { name } => {
            object(&mut map, SERVERS)?.shift_remove(name);
        }
    }
    let mut out = pretty(&Value::Object(map), indent(text))?;
    if !text.is_empty() && !text.ends_with('\n') {
        out.pop();
    }
    Ok(out)
}

fn remove_hook(
    map: &mut Map<String, Value>,
    event: &str,
    group: usize,
    index: usize,
) -> Result<(), ConfigError> {
    let gone = || invalid("That hook isn’t there any more.");
    let events = object(map, HOOKS)?;
    let groups = array(events, event)?;
    let hooks = groups
        .get_mut(group)
        .and_then(|g| g.get_mut(HOOKS)?.as_array_mut())
        .filter(|hooks| index < hooks.len())
        .ok_or_else(gone)?;
    hooks.remove(index);
    if hooks.is_empty() {
        groups.remove(group);
    }
    if groups.is_empty() {
        events.shift_remove(event);
    }
    Ok(())
}

/// A server's entry with what the form says; other settings in it stay.
pub(crate) fn merged(old: Option<Value>, server: &Server) -> Result<Value, ConfigError> {
    let mut map = match old {
        Some(Value::Object(map)) => map,
        _ => Map::new(),
    };
    let values = |pairs: &[Pair]| -> Result<Value, ConfigError> {
        let mut map = Map::new();
        for pair in pairs {
            if pair.value.len() > MAX_FIELD {
                return Err(invalid("That is too long."));
            }
            map.insert(field(&pair.name)?.to_owned(), pair.value.clone().into());
        }
        Ok(Value::Object(map))
    };
    let mut set = |key: &str, value: Value| {
        // An empty list is only written over an old one.
        let empty = value.as_array().is_some_and(Vec::is_empty)
            || value.as_object().is_some_and(Map::is_empty);
        if !empty || map.contains_key(key) {
            map.insert(key.to_owned(), value);
        }
    };
    let other: &[&str] = match server {
        Server::Program { command, args, env } => {
            if args.iter().any(|a| a.len() > MAX_FIELD) {
                return Err(invalid("That is too long."));
            }
            set("type", "stdio".into());
            set("command", field(command)?.into());
            set("args", args.clone().into());
            set("env", values(env)?);
            &["url", "headers"]
        }
        Server::Address {
            transport,
            url,
            headers,
        } => {
            if !matches!(transport.as_str(), "http" | "sse") {
                return Err(invalid("The connection has to be HTTP or SSE."));
            }
            let url = field(url)?;
            if !(url.starts_with("https://") || url.starts_with("http://")) {
                return Err(invalid(
                    "The address has to start with https:// or http://.",
                ));
            }
            set("type", transport.clone().into());
            set("url", url.into());
            set("headers", values(headers)?);
            &["command", "args", "env"]
        }
    };
    for key in other {
        map.shift_remove(*key);
    }
    Ok(Value::Object(map))
}

/// A name that Claude Code accepts, and that can't be taken for an option.
pub(crate) fn server_name(name: &str) -> Result<&str, ConfigError> {
    let fine = (1..=64).contains(&name.len())
        && !name.starts_with('-')
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'));
    if fine {
        Ok(name)
    } else {
        Err(invalid(
            "A name can have letters, digits, - and _, and doesn’t start with -.",
        ))
    }
}

fn field(text: &str) -> Result<&str, ConfigError> {
    let text = text.trim();
    if text.is_empty() {
        return Err(invalid("Something is still empty."));
    }
    if text.len() > MAX_FIELD {
        return Err(invalid("That is too long."));
    }
    if text.contains(|c: char| c.is_control() && c != '\n' && c != '\t') {
        return Err(invalid("There is a character in it that can’t be shown."));
    }
    Ok(text)
}

fn object<'a>(
    map: &'a mut Map<String, Value>,
    key: &str,
) -> Result<&'a mut Map<String, Value>, ConfigError> {
    map.entry(key)
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .ok_or_else(|| ConfigError::Invalid(format!("“{key}” has to be an object: {{ … }}.")))
}

fn array<'a>(
    map: &'a mut Map<String, Value>,
    key: &str,
) -> Result<&'a mut Vec<Value>, ConfigError> {
    map.entry(key)
        .or_insert_with(|| json!([]))
        .as_array_mut()
        .ok_or_else(|| ConfigError::Invalid(format!("“{key}” has to be a list: [ … ].")))
}

/// Whether a settings file holds variables or headers, whose values are often secret.
#[must_use]
pub fn has_values(text: &str) -> bool {
    fn look(value: &Value) -> bool {
        match value {
            Value::Object(map) => map.iter().any(|(key, value)| {
                let filled = value.as_object().is_some_and(|v| !v.is_empty());
                (filled && matches!(key.as_str(), "env" | "headers")) || look(value)
            }),
            Value::Array(all) => all.iter().any(look),
            _ => false,
        }
    }
    // Broken text could hold them too.
    serde_json::from_str(text).map_or(true, |value| look(&value))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(PathBuf);

    impl Folder {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("lumen-cfg-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(dir.join("project/.git")).unwrap();
            fs::create_dir_all(dir.join("home/.claude")).unwrap();
            Self(dir.canonicalize().unwrap())
        }
        fn place(&self) -> Place {
            Place {
                config: self.0.join("home/.claude"),
                state: self.0.join("home/.claude.json"),
                cwd: self.0.join("project"),
            }
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    const SETTINGS: &str = r#"{
    "zebra": {"b": 1, "a": [1.5, 12345678901234567890, null]},
    "permissions": {
        "allow": ["Bash(ls)"],
        "defaultMode": "plan"
    },
    "hooks": {
        "PreToolUse": [
            {"matcher": "Bash", "note": "mine", "hooks": [
                {"type": "command", "command": "one", "timeout": 5},
                {"type": "prompt", "prompt": "ok?"}
            ]}
        ]
    },
    "alpha": "é"
}"#;

    fn change(text: &str, change: Value) -> Result<String, ConfigError> {
        edit(text, &serde_json::from_value(change).unwrap())
    }

    #[test]
    fn a_change_keeps_everything_else_and_its_order() {
        let add = json!({"type":"addRule","list":"deny","rule":" Read(./.env) "});
        let out = change(SETTINGS, add.clone()).unwrap();
        let mut expected: Value = serde_json::from_str(SETTINGS).unwrap();
        expected["permissions"]["deny"] = json!(["Read(./.env)"]);
        // As text, so that the order counts.
        assert_eq!(out, pretty(&expected, "    ").unwrap().trim_end());
        assert_eq!(change(&out, add).unwrap(), out);
        let gone = change(
            &out,
            json!({"type":"removeRule","list":"allow","rule":"Bash(ls)"}),
        );
        let rules = form(&gone.unwrap(), &|_| false).unwrap().rules;
        assert_eq!(rules.len(), 1);
        assert_eq!(rules[0].list, RuleList::Deny);
        // From nothing.
        let first = json!({"type":"addRule","list":"ask","rule":"Bash"});
        assert_eq!(
            change("", first).unwrap(),
            "{\n  \"permissions\": {\n    \"ask\": [\n      \"Bash\"\n    ]\n  }\n}\n"
        );
    }

    #[test]
    fn hooks_are_added_and_removed_one_by_one() {
        let shown = form(SETTINGS, &|t| t == "one").unwrap().hooks;
        assert_eq!(shown.len(), 2);
        assert!(shown[0].secret && shown[0].matcher == "Bash");
        assert!(shown[1].command.contains("prompt"));
        let remove = json!({"type":"removeHook","event":"PreToolUse","group":0,"index":0});
        let one = change(SETTINGS, remove.clone()).unwrap();
        assert!(one.contains("ok?") && one.contains("mine") && !one.contains("timeout"));
        let none = change(&one, remove.clone()).unwrap();
        assert!(!none.contains("PreToolUse") && none.contains("alpha"));
        assert!(change(&none, remove).is_err());
        let add = |event: &str, command: &str| json!({"type":"addHook","event":event,"matcher":"","command":command});
        let more = change(&none, add("Stop", "say done")).unwrap();
        let hooks = form(&more, &|_| false).unwrap().hooks;
        assert_eq!(hooks[0].command, "say done");
        for (event, command) in [("", "x"), ("a b", "x"), ("Stop", " "), ("Stop", "a\u{1b}b")] {
            assert!(change(SETTINGS, add(event, command)).is_err());
        }
    }

    #[test]
    fn a_server_keeps_its_other_settings_and_hidden_values() {
        let text = r#"{"mcpServers":{"a":{"command":"x","timeout":9,"env":{"T":"hunter2"}},
            "odd":{"type":"ws","url":"ws://x"}},"other":1}"#;
        let shown = form(text, &|_| false).unwrap().servers;
        assert!(shown[0].more && shown[1].server.is_none());
        let Some(Server::Program { env, .. }) = &shown[0].server else {
            panic!("{shown:?}")
        };
        let set = |name: &str, fresh: bool| {
            json!({"type":"setServer","name":name,"fresh":fresh,
                "server":{"type":"program","command":"y","args":["-v"],"env":env}})
        };
        let out: Value = serde_json::from_str(&change(text, set("a", false)).unwrap()).unwrap();
        assert_eq!(
            out["mcpServers"]["a"],
            json!({"command":"y","timeout":9,"env":{"T":"hunter2"},"type":"stdio","args":["-v"]})
        );
        assert!(change(text, set("a", true)).is_err());
        for name in ["", "-s", "a b", "ä", "../x"] {
            assert!(change(text, set(name, true)).is_err(), "{name}");
        }
        let address = |url: &str| {
            json!({"type":"setServer","name":"a","fresh":false,
                "server":{"type":"address","transport":"http","url":url,"headers":[]}})
        };
        let out: Value =
            serde_json::from_str(&change(text, address("https://x")).unwrap()).unwrap();
        assert_eq!(
            out["mcpServers"]["a"],
            json!({"timeout":9,"type":"http","url":"https://x"})
        );
        assert!(change(text, address("file:///etc")).is_err());
        let gone = change(text, json!({"type":"removeServer","name":"a"})).unwrap();
        assert!(!gone.contains("hunter2") && gone.contains("ws://x"));
    }

    #[test]
    fn broken_text_is_never_saved() {
        let folder = Folder::new("broken");
        let place = folder.place();
        for bad in ["{", "[]", "{\"hooks\": 1}", "{\"mcpServers\": []}", "{} {}"] {
            assert!(form(bad, &|_| false).is_err(), "{bad}");
            for kind in [Kind::Settings, Kind::Servers] {
                assert!(place.write(kind, Scope::Project, None, bad).is_err());
            }
        }
        assert!(!place.path(Kind::Settings, Scope::Project).exists());
        assert!(has_values(r#"{"env":{"A":"b"}}"#) && has_values("{"));
        assert!(!has_values(r#"{"env":{},"a":[1]}"#));
    }

    #[test]
    fn a_file_that_changed_meanwhile_is_left_alone() {
        let folder = Folder::new("changed");
        let place = folder.place();
        let (kind, scope) = (Kind::Settings, Scope::Private);
        assert_eq!(place.read(kind, scope).unwrap(), None);
        place.write(kind, scope, None, "{}").unwrap();
        assert_eq!(place.read(kind, scope).unwrap().as_deref(), Some("{}"));
        // Made by someone else since it was looked at, or changed, or removed.
        for seen in [None, Some("{ }")] {
            let refused = place.write(kind, scope, seen, "{\"a\":1}");
            assert!(matches!(refused, Err(ConfigError::Changed)));
        }
        fs::remove_file(place.path(kind, scope)).unwrap();
        let refused = place.write(kind, scope, Some("{}"), "{\"a\":1}");
        assert!(matches!(refused, Err(ConfigError::Changed)));
        let left = fs::read_dir(place.cwd.join(".claude")).unwrap().count();
        assert_eq!(left, 0, "no parts are left behind");
        // Claude Code's own state is never written.
        let state = place.write(Kind::Servers, Scope::You, None, "{}");
        assert!(state.is_err() && !place.state.exists());
    }

    #[cfg(unix)]
    #[test]
    fn links_and_rights_stay_and_links_out_of_the_project_are_refused() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let folder = Folder::new("links");
        let place = folder.place();
        let mode = |path: &Path| path.metadata().unwrap().permissions().mode() & 0o777;

        let dotfiles = folder.0.join("dotfiles.json");
        fs::write(&dotfiles, "{}").unwrap();
        fs::set_permissions(&dotfiles, fs::Permissions::from_mode(0o640)).unwrap();
        let own = place.path(Kind::Settings, Scope::You);
        symlink(&dotfiles, &own).unwrap();
        place
            .write(Kind::Settings, Scope::You, Some("{}"), "{\"a\":1}")
            .unwrap();
        assert!(own.symlink_metadata().unwrap().is_symlink());
        assert_eq!(fs::read_to_string(&dotfiles).unwrap(), "{\"a\":1}");
        assert_eq!(mode(&dotfiles), 0o640);
        place
            .write(Kind::Instructions, Scope::You, None, "hi")
            .unwrap();
        assert_eq!(mode(&place.path(Kind::Instructions, Scope::You)), 0o600);

        // A project can't make Lumen write somewhere else.
        let (kind, scope) = (Kind::Instructions, Scope::Project);
        symlink(&dotfiles, place.path(kind, scope)).unwrap();
        let refused = place.write(kind, scope, Some("{\"a\":1}"), "x");
        assert!(matches!(refused, Err(ConfigError::Outside)));
        symlink(folder.0.join("home/.claude"), place.cwd.join(".claude")).unwrap();
        let refused = place.write(Kind::Settings, scope, None, "{}");
        assert!(refused.is_err());
        symlink(folder.0.join("new"), place.cwd.join(".mcp.json")).unwrap();
        assert!(place.write(Kind::Servers, scope, None, "{}").is_err());
        assert!(!folder.0.join("new").exists());
    }

    #[test]
    fn own_servers_are_read_from_the_state() {
        let folder = Folder::new("state");
        let mut place = folder.place();
        let root = place.cwd.to_string_lossy().replace('\\', "/");
        let state = json!({"token":"hunter2","mcpServers":{"a":{"command":"x"}},
            "projects":{ root: {"mcpServers":{"b":{"command":"y"}}}}});
        fs::write(&place.state, state.to_string()).unwrap();
        fs::create_dir(place.cwd.join("sub")).unwrap();
        place.cwd.push("sub");
        let read = |scope| place.read(Kind::Servers, scope).unwrap().unwrap();
        assert!(read(Scope::You).contains("\"a\"") && !read(Scope::You).contains("hunter2"));
        assert!(read(Scope::Private).contains("\"b\""));
    }
}
