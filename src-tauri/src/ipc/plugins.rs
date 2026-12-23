//! Plugins: listing, installing from a folder, switching on and off, and handing their files to
//! the sandbox. What a plugin may do is kept here, as it was agreed to at install, and not read
//! from its files, which could change.

// Tauri builds command arguments by value from the request, so they cannot be borrowed.
#![allow(clippy::needless_pass_by_value)]

use super::IpcError;
use lumen_learn::Lesson;
use lumen_plugins::{
    Contents, Folder, Manifest, Permission, PluginError, Running, Theme, ThemeKind,
};
use lumen_storage::Store;
use serde::{Deserialize, Serialize};
use specta::Type;
use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, mpsc};
use std::time::Duration;
use tauri::http::{Response, StatusCode, Uri, header};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_notification::NotificationExt;

/// The scheme of the sandbox's pages.
pub const SCHEME: &str = "lumen-plugin";
const KEY: &str = "plugins";
const FROZE: &str = "Switched off, because Lumen's window froze while its panel was open.";
/// How long the window may take to answer while a plugin's panel is open.
const PATIENCE: Duration = Duration::from_secs(15);
/// On Windows the web view gives Lumen's own start-up script, with the key to its commands, to
/// every frame, the sandbox included. So a plugin's code doesn't run there.
const RUNS_CODE: bool = !cfg!(windows);

/// What was agreed to for an installed plugin.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Record {
    id: String,
    enabled: bool,
    permissions: Vec<Permission>,
    network: Vec<String>,
    /// The window stopped answering while its panel was open.
    #[serde(default)]
    froze: bool,
}

impl Record {
    /// Whether `manifest` asks for no more than was agreed to.
    fn covers(&self, manifest: &Manifest) -> bool {
        manifest
            .permissions
            .iter()
            .all(|p| self.permissions.contains(p))
            && manifest.network.iter().all(|h| self.network.contains(h))
    }
}

#[derive(Default)]
struct Live {
    /// Plugins whose code may run (switched on, readable, and asking for no more than agreed),
    /// each with the secret part of its pages' addresses.
    running: HashMap<String, Running>,
    /// The folder being looked at, and its number.
    looking: Option<(u32, Folder)>,
    looks: u32,
    /// Changes whenever a panel opens or closes.
    panel: u32,
}

/// The state of plugins while Lumen runs.
#[derive(Clone, Default)]
pub struct PluginState(Arc<Mutex<Live>>);

impl PluginState {
    fn live(&self) -> MutexGuard<'_, Live> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Something a plugin may do with the terminal.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum PluginPermission {
    /// Read the last command and its output.
    Read,
    /// Put text at the prompt.
    Write,
}

impl From<PluginPermission> for Permission {
    fn from(permission: PluginPermission) -> Self {
        match permission {
            PluginPermission::Read => Self::Read,
            PluginPermission::Write => Self::Write,
        }
    }
}

/// An entry in the command palette.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct PluginCommand {
    /// What the plugin's code calls it.
    pub id: String,
    /// What people see.
    pub title: String,
}

/// A page beside the terminal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct PluginPage {
    /// What people see.
    pub title: String,
    /// Its address in the sandbox.
    pub url: String,
}

/// A theme from a plugin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct PluginTheme {
    /// `<plugin>.<theme>`.
    pub id: String,
    /// What people see.
    pub name: String,
    /// Dark, else light.
    pub dark: bool,
    /// `#rrggbb`.
    pub accent: String,
    /// The terminal's colours, `#rrggbb` by name.
    pub terminal: BTreeMap<String, String>,
}

/// A plugin, installed or about to be.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    /// Its short name.
    pub id: String,
    /// What people see.
    pub name: String,
    /// `1.2.3`.
    pub version: String,
    /// One line on what it does.
    pub about: String,
    /// Switched on.
    pub enabled: bool,
    /// Why it can't be used, or used fully.
    pub problem: Option<String>,
    /// The hidden page that answers its commands; `null` if it has none or can't run.
    pub main_url: Option<String>,
    /// What it adds to the command palette.
    pub commands: Vec<PluginCommand>,
    /// Its page beside the terminal.
    pub panel: Option<PluginPage>,
    /// Its themes.
    pub themes: Vec<PluginTheme>,
    /// The names of its lessons.
    pub lessons: Vec<String>,
    /// What it may do with the terminal.
    pub permissions: Vec<PluginPermission>,
    /// The servers it may talk to.
    pub network: Vec<String>,
}

/// A plugin's folder, looked at but not installed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct PluginPreview {
    /// Names this look for [`plugin_install`].
    pub look: u32,
    /// What it is and what it wants.
    pub plugin: PluginInfo,
    /// The installed version that it would replace.
    pub replaces: Option<String>,
    /// It wants more than the installed version.
    pub gains: bool,
}

fn failed(message: impl Into<String>) -> IpcError {
    IpcError {
        code: "plugin".to_owned(),
        message: message.into(),
    }
}

impl From<PluginError> for IpcError {
    fn from(err: PluginError) -> Self {
        failed(err.to_string())
    }
}

fn root(app: &AppHandle) -> Result<PathBuf, IpcError> {
    let data = app.path().app_data_dir();
    Ok(data.map_err(|e| failed(e.to_string()))?.join("plugins"))
}

fn records(store: &Store) -> Result<Vec<Record>, IpcError> {
    Ok(store.get(KEY)?.unwrap_or_default())
}

fn theme(plugin: &str, theme: Theme) -> PluginTheme {
    PluginTheme {
        id: format!("{plugin}.{}", theme.id),
        name: theme.name,
        dark: theme.kind == ThemeKind::Dark,
        accent: theme.accent,
        terminal: theme.terminal,
    }
}

fn info(
    manifest: Manifest,
    themes: Vec<Theme>,
    lessons: &[Lesson],
    enabled: bool,
    key: &str,
) -> PluginInfo {
    let page = |file: &str| {
        format!(
            "{}/{}/{key}/{file}",
            lumen_plugins::origin(cfg!(windows)),
            manifest.id
        )
    };
    let code = manifest.has_code();
    PluginInfo {
        problem: (code && !RUNS_CODE).then(|| {
            "Its commands and panel don't work on Windows yet; themes and lessons do.".to_owned()
        }),
        main_url: (manifest.main.is_some() && RUNS_CODE).then(|| page("-/main.html")),
        panel: manifest
            .panel
            .as_ref()
            .filter(|_| RUNS_CODE)
            .map(|p| PluginPage {
                title: p.title.clone(),
                url: page(&p.page),
            }),
        commands: if RUNS_CODE {
            let command = |c: &lumen_plugins::Command| PluginCommand {
                id: c.id.clone(),
                title: c.title.clone(),
            };
            manifest.commands.iter().map(command).collect()
        } else {
            Vec::new()
        },
        themes: themes.into_iter().map(|t| theme(&manifest.id, t)).collect(),
        lessons: lessons.iter().map(|l| l.title.clone()).collect(),
        permissions: manifest
            .permissions
            .iter()
            .map(|p| match p {
                Permission::Read => PluginPermission::Read,
                Permission::Write => PluginPermission::Write,
            })
            .collect(),
        network: manifest.network,
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        about: manifest.about,
        enabled,
    }
}

/// An installed plugin that can't be used.
fn broken(record: &Record, problem: String) -> PluginInfo {
    PluginInfo {
        id: record.id.clone(),
        name: record.id.clone(),
        version: String::new(),
        about: String::new(),
        enabled: false,
        problem: Some(problem),
        main_url: None,
        commands: Vec::new(),
        panel: None,
        themes: Vec::new(),
        lessons: Vec::new(),
        permissions: Vec::new(),
        network: Vec::new(),
    }
}

/// An installed plugin's data, if it asks for no more than was agreed to.
fn read(root: &std::path::Path, record: &Record) -> Result<Contents, String> {
    let contents = lumen_plugins::contents(root, &record.id).map_err(|e| e.to_string())?;
    if record.covers(&contents.manifest) {
        Ok(contents)
    } else {
        Err("Its files now ask for more than you agreed to. Install it again.".to_owned())
    }
}

/// Reads all installed plugins and notes whose code may run.
fn list(
    root: &std::path::Path,
    store: &Store,
    state: &PluginState,
) -> Result<Vec<PluginInfo>, IpcError> {
    let before = state.live().running.clone();
    let mut running = HashMap::new();
    let infos = records(store)?
        .iter()
        .map(|record| match read(root, record) {
            Ok(Contents {
                manifest,
                themes,
                lessons,
            }) => {
                let known = before.get(&record.id).cloned();
                let key = known.map_or_else(lumen_shell_integration::new_nonce, |r| r.key);
                let mut info = info(manifest, themes, &lessons, record.enabled, &key);
                if record.froze {
                    info.problem = Some(FROZE.to_owned());
                }
                if record.enabled && RUNS_CODE {
                    let network = record.network.clone();
                    running.insert(record.id.clone(), Running { key, network });
                }
                info
            }
            Err(problem) => broken(record, problem),
        })
        .collect();
    state.live().running = running;
    Ok(infos)
}

/// The lessons of the plugins that are switched on, with ids of the form `<plugin>.<lesson>`,
/// each with its plugin's name.
pub(crate) fn lessons(app: &AppHandle, store: &Store) -> Vec<(String, Lesson)> {
    let (Ok(root), Ok(records)) = (root(app), records(store)) else {
        return Vec::new();
    };
    records
        .iter()
        .filter(|r| r.enabled)
        .filter_map(|r| read(&root, r).ok())
        .flat_map(|contents| {
            let Manifest { id, name, .. } = contents.manifest;
            contents.lessons.into_iter().map(move |mut lesson| {
                lesson.id = format!("{id}.{}", lesson.id);
                (name.clone(), lesson)
            })
        })
        .collect()
}

/// The installed plugins, in the order they were installed.
///
/// # Errors
/// Fails if the background job could not run, or on a database error.
#[tauri::command]
pub async fn plugins_list(
    app: AppHandle,
    store: State<'_, Arc<Store>>,
    state: State<'_, PluginState>,
) -> Result<Vec<PluginInfo>, IpcError> {
    let (root, store, state) = (root(&app)?, Arc::clone(&store), state.inner().clone());
    super::learn::blocking(move || list(&root, &store, &state)).await?
}

/// Reads the plugin in `folder` and says what it is and wants. Installs nothing.
///
/// # Errors
/// Says why it isn't a plugin, or what is wrong with it.
#[tauri::command]
pub async fn plugin_look(
    app: AppHandle,
    store: State<'_, Arc<Store>>,
    state: State<'_, PluginState>,
    folder: String,
) -> Result<PluginPreview, IpcError> {
    let folder = folder.trim();
    let path = match folder.strip_prefix("~") {
        Some(rest) if rest.is_empty() || rest.starts_with(['/', '\\']) => {
            let home = app.path().home_dir().map_err(|e| failed(e.to_string()))?;
            home.join(rest.trim_start_matches(['/', '\\']))
        }
        _ => PathBuf::from(folder),
    };
    // Looking at a folder on a Windows server would send it the user's sign-in.
    if !path.is_absolute() || super::links::is_network_path(folder) {
        return Err(failed("Give the full path of a folder on this computer."));
    }
    let (root, store, state) = (root(&app)?, Arc::clone(&store), state.inner().clone());
    super::learn::blocking(move || {
        let folder = Folder::read(&path)?;
        let contents = folder.contents()?;
        let before = lumen_plugins::contents(&root, &folder.manifest.id).ok();
        let record = records(&store)?
            .into_iter()
            .find(|r| r.id == folder.manifest.id);
        let gains = record.is_some_and(|r| !r.covers(&folder.manifest));
        let mut live = state.live();
        live.looks += 1;
        let look = live.looks;
        live.looking = Some((look, folder));
        Ok(PluginPreview {
            look,
            plugin: info(
                contents.manifest,
                contents.themes,
                &contents.lessons,
                false,
                "",
            ),
            replaces: before.map(|b| b.manifest.version),
            gains,
        })
    })
    .await?
}

/// Installs what [`plugin_look`] showed, and switches it on. Exactly those files: the folder is
/// not read again.
///
/// # Errors
/// Fails if something else was looked at since, or if the files can't be written.
#[tauri::command]
pub async fn plugin_install(
    app: AppHandle,
    store: State<'_, Arc<Store>>,
    state: State<'_, PluginState>,
    look: u32,
) -> Result<Vec<PluginInfo>, IpcError> {
    let (root, store, state) = (root(&app)?, Arc::clone(&store), state.inner().clone());
    super::learn::blocking(move || {
        let folder = {
            let mut live = state.live();
            match live.looking.take() {
                Some((number, folder)) if number == look => folder,
                other => {
                    live.looking = other;
                    return Err(failed("Look at the plugin's folder again."));
                }
            }
        };
        let manifest = &folder.manifest;
        // Its old code must not meet its new files or rights.
        state.live().running.remove(&manifest.id);
        folder.install(&root)?;
        let mut all = records(&store)?;
        let record = Record {
            id: manifest.id.clone(),
            enabled: true,
            permissions: manifest.permissions.clone(),
            network: manifest.network.clone(),
            froze: false,
        };
        match all.iter_mut().find(|r| r.id == record.id) {
            Some(old) => *old = record,
            None => all.push(record),
        }
        store.put(KEY, &all)?;
        list(&root, &store, &state)
    })
    .await?
}

/// Switches a plugin on or off.
///
/// # Errors
/// Fails if the background job could not run, or on a database error.
#[tauri::command]
pub async fn plugin_enable(
    app: AppHandle,
    store: State<'_, Arc<Store>>,
    state: State<'_, PluginState>,
    id: String,
    on: bool,
) -> Result<Vec<PluginInfo>, IpcError> {
    let (root, store, state) = (root(&app)?, Arc::clone(&store), state.inner().clone());
    super::learn::blocking(move || {
        let mut all = records(&store)?;
        for record in all.iter_mut().filter(|r| r.id == id) {
            record.enabled = on;
            record.froze = false;
        }
        store.put(KEY, &all)?;
        list(&root, &store, &state)
    })
    .await?
}

/// Notes which plugin's panel is open. Its page shares the window's thread, so a loop in it stops
/// everything: then the plugin is switched off, and a notification says what to do.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri passes command arguments by value
pub fn plugin_panel(app: AppHandle, state: State<'_, PluginState>, id: Option<String>) {
    let turn = {
        let mut live = state.live();
        live.panel = live.panel.wrapping_add(1);
        live.panel
    };
    let Some(id) = id.filter(|id| state.live().running.contains_key(id)) else {
        return;
    };
    let state = state.inner().clone();
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(Duration::from_secs(2));
            if state.live().panel != turn {
                return;
            }
            if !answers(&app) && state.live().panel == turn {
                if let Err(err) = switch_off(&app, &state, &id) {
                    eprintln!("lumen: plugin not switched off: {}", err.message);
                }
                return;
            }
        }
    });
}

/// Whether the window still runs scripts. A closed window counts as answering.
fn answers(app: &AppHandle) -> bool {
    let Some(window) = app.get_webview_window("main") else {
        return true;
    };
    let (tx, rx) = mpsc::channel();
    // Not a timer in the page: those are slowed down while the window is hidden.
    let asked = window.eval_with_callback("1", move |_| {
        let _ = tx.send(());
    });
    asked.is_err() || rx.recv_timeout(PATIENCE) != Err(mpsc::RecvTimeoutError::Timeout)
}

fn switch_off(app: &AppHandle, state: &PluginState, id: &str) -> Result<(), IpcError> {
    let store = Arc::clone(&app.state::<Arc<Store>>());
    let mut all = records(&store)?;
    for record in all.iter_mut().filter(|r| r.id == id) {
        record.enabled = false;
        record.froze = true;
    }
    store.put(KEY, &all)?;
    let infos = list(&root(app)?, &store, state)?;
    let name = infos.iter().find(|i| i.id == id).map_or(id, |i| &i.name);
    let shown = app
        .notification()
        .builder()
        .title("Lumen's window stopped answering")
        .body(format!(
            "The plugin {name} was switched off. Quit Lumen and open it again."
        ))
        .show();
    if let Err(err) = shown {
        eprintln!("lumen: notification not shown: {err}");
    }
    Ok(())
}

/// Deletes an installed plugin. The folder it came from stays.
///
/// # Errors
/// Fails for an unknown plugin, or if its files can't be deleted.
#[tauri::command]
pub async fn plugin_remove(
    app: AppHandle,
    store: State<'_, Arc<Store>>,
    state: State<'_, PluginState>,
    id: String,
) -> Result<Vec<PluginInfo>, IpcError> {
    let (root, store, state) = (root(&app)?, Arc::clone(&store), state.inner().clone());
    super::learn::blocking(move || {
        let mut all = records(&store)?;
        // Only a known id may become a path.
        if !all.iter().any(|r| r.id == id) {
            return Err(failed("There is no such plugin."));
        }
        state.live().running.remove(&id);
        lumen_plugins::remove(&root, &id)?;
        all.retain(|r| r.id != id);
        store.put(KEY, &all)?;
        list(&root, &store, &state)
    })
    .await?
}

/// Whether the running plugin `id` was given `permission`. Asked again for every call.
///
/// # Errors
/// Fails on a database error.
#[tauri::command]
pub fn plugin_may(
    store: State<'_, Arc<Store>>,
    state: State<'_, PluginState>,
    id: String,
    permission: PluginPermission,
) -> Result<bool, IpcError> {
    if !state.live().running.contains_key(&id) {
        return Ok(false);
    }
    let wanted = permission.into();
    let given = |r: &Record| r.id == id && r.enabled && r.permissions.contains(&wanted);
    Ok(records(&store)?.iter().any(given))
}

/// Answers the sandbox's requests for files.
pub fn serve(app: &AppHandle, uri: &Uri) -> Response<Vec<u8>> {
    let state = app.state::<PluginState>();
    let running = |id: &str| state.live().running.get(id).cloned();
    let served = root(app).ok().and_then(|root| {
        lumen_plugins::serve(
            &root,
            lumen_plugins::origin(cfg!(windows)),
            uri.path(),
            running,
        )
    });
    let answer = Response::builder()
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        // The sandbox has no origin of its own, and module scripts need an allowed one.
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");
    let answer = match served.filter(|_| RUNS_CODE) {
        Some(file) => answer
            .header(header::CONTENT_TYPE, file.mime)
            .header(header::CONTENT_SECURITY_POLICY, file.csp)
            .body(file.body),
        None => answer
            .status(StatusCode::NOT_FOUND)
            .header(header::CONTENT_SECURITY_POLICY, "default-src 'none'")
            .body(Vec::new()),
    };
    answer.unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    struct Place(PathBuf);

    impl Place {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir()
                .join(format!("lumen-ipc-plugins-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(dir.join("a")).unwrap();
            Self(dir)
        }

        fn manifest(&self, permissions: &str) {
            fs::write(
                self.0.join("a/lumen-plugin.json"),
                format!(
                    r#"{{"id":"a","name":"A","version":"1.0.0","about":"x","main":"m.js","permissions":[{permissions}]}}"#
                ),
            )
            .unwrap();
        }
    }

    impl Drop for Place {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn agreed(store: &Store, enabled: bool) {
        let record = Record {
            id: "a".to_owned(),
            enabled,
            permissions: vec![Permission::Read],
            network: Vec::new(),
            froze: false,
        };
        store.put(KEY, &vec![record]).unwrap();
    }

    #[test]
    fn code_runs_only_when_on_and_within_what_was_agreed() {
        let (place, store) = (Place::new("agreed"), Store::open_in_memory().unwrap());
        let state = PluginState::default();
        let runs = || {
            let infos = list(&place.0, &store, &state).unwrap();
            assert_eq!(infos.len(), 1);
            let problem = infos[0].problem.clone();
            (state.live().running.contains_key("a"), problem.is_some())
        };
        place.manifest(r#""pty.read""#);
        agreed(&store, true);
        assert_eq!(runs(), (RUNS_CODE, !RUNS_CODE));
        agreed(&store, false);
        assert!(!runs().0);

        agreed(&store, true);
        place.manifest(r#""pty.read","pty.write""#);
        assert_eq!(runs(), (false, true));

        fs::remove_dir_all(place.0.join("a")).unwrap();
        assert_eq!(runs(), (false, true));
    }
}
