//! Settings, profiles and session-restore commands, backed by `lumen-storage`.
//!
//! The documents are typed here (and in the generated TypeScript); storage keeps them as
//! JSON, so adding a field with a `#[serde(default)]` needs no database migration.
#![allow(clippy::needless_pass_by_value)] // Tauri commands take their arguments by value

use super::IpcError;
use super::themes::{self, OwnTheme};
use crate::early::FirstPane;
use lumen_blocks::HistoryWriter;
use lumen_storage::{SessionPane, StorageError, Store};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::collections::BTreeMap;
use std::sync::Arc;
use tauri::{Manager, State};

impl From<StorageError> for IpcError {
    fn from(err: StorageError) -> Self {
        Self {
            code: "storage".to_owned(),
            message: err.to_string(),
        }
    }
}

/// Cursor shape in the terminal.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "lowercase")]
pub enum CursorStyle {
    /// Full cell.
    Block,
    /// Thin vertical bar (Lumen's default).
    Bar,
    /// Line under the cell.
    Underline,
}

/// Which built-in shortcut set the user starts from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "lowercase")]
pub enum KeymapPreset {
    /// Lumen's defaults (iTerm2-like on macOS, Windows Terminal-like elsewhere).
    Lumen,
    /// VS Code's integrated-terminal habits.
    Vscode,
    /// iTerm2's bindings.
    Iterm,
}

/// One user change to the preset: bind `action` to `chord`, or unbind it (`None`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct KeyBinding {
    /// Action id, e.g. `splitRight` or `focusPane.left`.
    pub action: String,
    /// Chord such as `Shift+Cmd+D`; `None` removes the binding.
    pub chord: Option<String>,
}

/// App-wide preferences. Missing fields take their defaults, so older files still load.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", default)]
#[allow(clippy::struct_excessive_bools)] // independent on/off preferences, not a state machine
pub struct Settings {
    /// The main screen; `None` only in settings saved before there was a choice.
    #[serde(default)]
    pub look: Option<Look>,
    /// Show how busy the computer is at the bottom of the window (minimal look); `None` only in
    /// settings saved before there was that look.
    #[serde(default)]
    pub computer_line: Option<bool>,
    /// Theme id, e.g. `minimal`, or that of a plugin's theme or one's own.
    pub theme: String,
    /// Themes the person made.
    pub own_themes: Vec<OwnTheme>,
    /// Raise every theme's contrast to at least 7:1.
    pub high_contrast: bool,
    /// Terminal font family name; empty = the bundled font (`JetBrains Mono`).
    pub font_family: String,
    /// Terminal font size in CSS pixels.
    pub font_size: f32,
    /// Line height as a multiple of the font size.
    pub line_height: f32,
    /// Cursor shape.
    pub cursor_style: CursorStyle,
    /// Whether the cursor blinks.
    pub cursor_blink: bool,
    /// Lines kept above the viewport per pane.
    pub scrollback: u32,
    /// Window opacity, 0.5–1.0.
    pub opacity: f32,
    /// Blur behind a translucent window (macOS and Windows).
    pub blur: bool,
    /// Starting shortcut set.
    pub keymap_preset: KeymapPreset,
    /// The user's changes to that set.
    pub keybindings: Vec<KeyBinding>,
    /// Profile new tabs use; `None` = the system default shell.
    pub default_profile: Option<String>,
    /// Reopen the last tabs, panes and scrollback on launch.
    pub restore_session: bool,
    /// Start bash, zsh, fish and PowerShell with Lumen's hooks, which mark prompts,
    /// commands and exit codes (command blocks and history). Dotfiles are never edited.
    pub shell_integration: bool,
    /// Most saved command output kept in the history, in MB; the oldest commands go first.
    pub history_mb: u32,
    /// Show the folder, git branch and last exit code under each pane.
    pub context_bar: bool,
    /// Type commands in Lumen's input box instead of the shell's own line editor.
    pub input_box: bool,
    /// How much Lumen explains; `None` until the person chose (then as `Intermediate`).
    pub skill: Option<Skill>,
    /// Warn before a dangerous command runs.
    pub shield: bool,
    /// Ids of the danger rules that are switched off.
    pub shield_off: Vec<String>,
    /// AI help is on. Off until the person turns it on; the core refuses every request then.
    pub ai: bool,
    /// Who answers.
    pub ai_provider: AiProvider,
    /// The Claude model.
    pub claude_model: ClaudeModel,
    /// The model chosen at each of the other companies.
    pub ai_models: BTreeMap<AiProvider, String>,
    /// The Ollama model; empty until one is chosen.
    pub ollama_model: String,
    /// The port Ollama listens on, on this computer.
    pub ollama_port: u16,
    /// Read the terminal's text and command results to a screen reader. Off by default: it
    /// keeps a second copy of the screen as text.
    pub screen_reader: bool,
    /// Fewer animations, also when the system doesn't ask for it.
    pub reduce_motion: bool,
    /// Notify when a command over 10 seconds ends while Lumen is in the background.
    pub notify: bool,
    /// Global hotkey for the drop-down terminal. Off by default: a global shortcut takes the
    /// key from every other app.
    pub quake_hotkey: QuakeHotkey,
}

/// What the main screen looks like.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum Look {
    /// Commands and their output, one accent, the input line at the bottom.
    Minimal,
    /// Numbered commands with headings, a framed input line and notes in the margin.
    Notebook,
    /// A plain terminal.
    Classic,
}

/// How much Lumen explains. The danger shield doesn't depend on it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum Skill {
    /// Hints while typing, and on hover.
    Beginner,
    /// On hover.
    Intermediate,
    /// Only when asked.
    Pro,
}

/// Who answers AI questions. All but Ollama need the person's own API key.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum AiProvider {
    /// Claude.
    Claude,
    /// A model on this computer.
    Ollama,
    /// Google Gemini.
    Google,
    /// `OpenAI`.
    OpenAi,
    /// Groq.
    Groq,
    /// `OpenRouter`.
    OpenRouter,
    /// Mistral.
    Mistral,
    /// `DeepSeek`.
    DeepSeek,
    /// xAI (Grok).
    Xai,
}

/// The Claude models offered.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum ClaudeModel {
    /// Claude Opus 5.6.
    Opus,
    /// Claude Sonnet 5.6.
    Sonnet,
    /// Claude Haiku 5.5.
    Haiku,
}

/// Hotkeys offered for the drop-down terminal.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum QuakeHotkey {
    /// No drop-down terminal.
    #[default]
    Off,
    /// Ctrl+Backquote (Windows Terminal style; VS Code uses it too).
    CtrlBackquote,
    /// Alt/Option+Space.
    AltSpace,
    /// F12 (Guake's default).
    F12,
}

/// The standard theme.
const MINIMAL: &str = "minimal";
/// The standard themes before there was a minimal look.
const OLD_THEMES: [&str; 2] = ["notebook", "lumen-dark"];

impl Default for Settings {
    fn default() -> Self {
        Self {
            look: Some(Look::Minimal),
            computer_line: Some(true),
            theme: MINIMAL.to_owned(),
            own_themes: Vec::new(),
            high_contrast: false,
            font_family: String::new(),
            font_size: 13.5,
            line_height: 1.2,
            cursor_style: CursorStyle::Bar,
            cursor_blink: true,
            scrollback: 10_000,
            opacity: 1.0,
            blur: false,
            keymap_preset: KeymapPreset::Lumen,
            keybindings: Vec::new(),
            default_profile: None,
            restore_session: true,
            shell_integration: true,
            history_mb: 25,
            context_bar: true,
            input_box: true,
            skill: None,
            shield: true,
            shield_off: Vec::new(),
            ai: false,
            ai_provider: AiProvider::Claude,
            claude_model: ClaudeModel::Opus,
            ai_models: BTreeMap::new(),
            ollama_model: String::new(),
            ollama_port: lumen_ai::PORT,
            screen_reader: false,
            reduce_motion: false,
            notify: true,
            quake_hotkey: QuakeHotkey::Off,
        }
    }
}

/// An environment variable set for a profile's shell.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct EnvVar {
    /// Variable name.
    pub name: String,
    /// Its value.
    pub value: String,
}

/// How to start a shell: program, arguments, folder, environment and look.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    /// Stable id.
    pub id: String,
    /// Name shown in menus.
    pub name: String,
    /// Program to run; `None` = the system default shell.
    #[serde(default)]
    pub program: Option<String>,
    /// Arguments for the program.
    #[serde(default)]
    pub args: Vec<String>,
    /// Starting folder; `None` = home.
    #[serde(default)]
    pub cwd: Option<String>,
    /// Extra environment variables.
    #[serde(default)]
    pub env: Vec<EnvVar>,
    /// Theme override for this profile.
    #[serde(default)]
    pub theme: Option<String>,
    /// Font size override for this profile.
    #[serde(default)]
    pub font_size: Option<f32>,
    /// Always use this shell's own line editor (vi mode, custom widgets), not the input box.
    #[serde(default)]
    pub raw_input: bool,
}

/// A pane's state in a saved session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SavedPane {
    /// The UI's pane id.
    pub pane_id: String,
    /// Folder to reopen the shell in.
    pub cwd: Option<String>,
    /// Last lines of output, with colours (xterm serialize format).
    pub scrollback: String,
}

/// The pane that has the keyboard, so the next launch can start its shell early.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct NextLaunch {
    /// The UI's pane id.
    pub pane_id: String,
    /// What it runs; `None` = the default.
    pub profile: Option<String>,
    /// Width in character cells.
    pub cols: u16,
    /// Height in character cells.
    pub rows: u16,
}

/// The session to restore on the next launch.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SavedSession {
    /// When it was saved (Unix milliseconds).
    pub saved_at: f64,
    /// UI-owned JSON: tabs and pane trees.
    pub layout: String,
    /// Each pane's state.
    pub panes: Vec<SavedPane>,
}

const SETTINGS_KEY: &str = "settings";

/// The saved settings, read once at startup; the defaults if nothing usable is stored.
#[must_use]
pub fn stored_settings(store: &Store) -> Settings {
    store
        .get::<Settings>(SETTINGS_KEY)
        .ok()
        .flatten()
        .unwrap_or_default()
        .clamped()
}

/// Upper bound on scrollback lines per pane, so memory stays bounded whatever is stored.
pub const MAX_SCROLLBACK: u32 = 100_000;
/// Most saved output the history limit allows, in MB.
const MAX_HISTORY_MB: u32 = 1024;

impl Settings {
    /// Brings every number into its valid range (NaN becomes the default).
    #[must_use]
    pub fn clamped(mut self) -> Self {
        let d = Self::default();
        // Saved before the minimal look: it is the standard now, in place of the notebook. Who
        // chose Classic keeps it, and so does a theme the person chose.
        if self.computer_line.is_none() {
            self.computer_line = d.computer_line;
            if self.look != Some(Look::Classic) {
                self.look = d.look;
                if OLD_THEMES.contains(&self.theme.as_str()) {
                    self.theme.clone_from(&d.theme);
                }
            }
        }
        self.look = self.look.or(d.look);
        if let Some(next) = themes::successor(&self.theme) {
            self.high_contrast |= themes::had_high_contrast(&self.theme);
            next.clone_into(&mut self.theme);
        }
        themes::keep_usable(&mut self.own_themes);
        let fit = |v: f32, lo: f32, hi: f32, fallback: f32| {
            if v.is_nan() {
                fallback
            } else {
                v.clamp(lo, hi)
            }
        };
        self.font_size = fit(self.font_size, 6.0, 72.0, d.font_size);
        self.line_height = fit(self.line_height, 0.8, 3.0, d.line_height);
        self.opacity = fit(self.opacity, 0.5, 1.0, d.opacity);
        self.scrollback = self.scrollback.min(MAX_SCROLLBACK);
        self.ai_models.retain(|_, model| model.len() <= 200);
        self.history_mb = self.history_mb.clamp(1, MAX_HISTORY_MB);
        self
    }

    /// The history limit in bytes.
    #[must_use]
    pub fn history_bytes(&self) -> u64 {
        u64::from(self.history_mb) * 1024 * 1024
    }
}

/// Runs a storage call off the IPC thread.
async fn blocking<T: Send + 'static>(
    store: &Arc<Store>,
    f: impl FnOnce(&Store) -> lumen_storage::Result<T> + Send + 'static,
) -> Result<T, IpcError> {
    let store = Arc::clone(store);
    tauri::async_runtime::spawn_blocking(move || f(&store))
        .await
        .map_err(|e| IpcError {
            code: "storage".to_owned(),
            message: e.to_string(),
        })?
        .map_err(Into::into)
}

/// The saved settings, or defaults when none are saved yet (or the saved ones are unreadable).
///
/// # Errors
/// Fails only if the database cannot be read at all.
#[tauri::command]
pub async fn settings_get(store: State<'_, Arc<Store>>) -> Result<Settings, IpcError> {
    blocking(&store, |s| match s.get::<Settings>(SETTINGS_KEY) {
        Ok(found) => Ok(found.unwrap_or_default().clamped()),
        Err(StorageError::Json(_)) => Ok(Settings::default()),
        Err(e) => Err(e),
    })
    .await
}

/// Saves the settings.
///
/// # Errors
/// Fails if the database cannot be written.
#[tauri::command]
pub async fn settings_set(
    app: tauri::AppHandle,
    store: State<'_, Arc<Store>>,
    settings: Settings,
) -> Result<(), IpcError> {
    let settings = settings.clamped();
    let (hotkey, history) = (settings.quake_hotkey, settings.history_bytes());
    let ai = settings.ai;
    blocking(&store, move |s| s.put(SETTINGS_KEY, &settings)).await?;
    if !ai && let Some(state) = app.try_state::<super::ai::AiState>() {
        state.stop_all();
    }
    if !ai && let Some(state) = app.try_state::<super::agent::AgentState>() {
        let state = state.inner().clone();
        std::thread::spawn(move || state.close_all());
    }
    if let Some(writer) = app.try_state::<HistoryWriter>() {
        writer.set_max_output(history);
    }
    crate::quake::set_hotkey(&app, hotkey);
    Ok(())
}

/// All profiles in the user's order.
///
/// # Errors
/// Fails if the database cannot be read.
#[tauri::command]
pub async fn profiles_get(store: State<'_, Arc<Store>>) -> Result<Vec<Profile>, IpcError> {
    let mut profiles = blocking(&store, Store::profiles::<Profile>).await?;
    for theme in profiles.iter_mut().filter_map(|p| p.theme.as_mut()) {
        if let Some(next) = themes::successor(theme) {
            next.clone_into(theme);
        }
    }
    Ok(profiles)
}

/// Replaces all profiles.
///
/// # Errors
/// Fails if the database cannot be written.
#[tauri::command]
pub async fn profiles_set(
    store: State<'_, Arc<Store>>,
    profiles: Vec<Profile>,
) -> Result<(), IpcError> {
    blocking(&store, move |s| {
        let rows: Vec<(String, &Profile)> = profiles.iter().map(|p| (p.id.clone(), p)).collect();
        s.set_profiles(&rows)
    })
    .await
}

/// Saves the session to restore on the next launch, replacing the previous one.
///
/// # Errors
/// Fails if the database cannot be written.
#[tauri::command]
pub async fn session_save(
    store: State<'_, Arc<Store>>,
    layout: String,
    panes: Vec<SavedPane>,
    next: NextLaunch,
) -> Result<(), IpcError> {
    let cwd = panes
        .iter()
        .find(|p| p.pane_id == next.pane_id)
        .and_then(|p| p.cwd.clone());
    let first = FirstPane {
        profile: next.profile,
        cwd,
        cols: next.cols,
        rows: next.rows,
    };
    blocking(&store, move |s| {
        first.save(s)?;
        let panes: Vec<SessionPane> = panes
            .into_iter()
            .map(|p| SessionPane {
                pane_id: p.pane_id,
                cwd: p.cwd,
                scrollback: p.scrollback,
            })
            .collect();
        s.save_session(&layout, &panes)
    })
    .await
}

/// The saved session, if any.
///
/// # Errors
/// Fails if the database cannot be read.
#[tauri::command]
pub async fn session_load(store: State<'_, Arc<Store>>) -> Result<Option<SavedSession>, IpcError> {
    blocking(&store, |s| {
        Ok(s.load_session()?.map(|session| SavedSession {
            #[allow(clippy::cast_precision_loss)] // ms timestamps fit f64 exactly until year 287,000
            saved_at: session.saved_at as f64,
            layout: session.layout,
            panes: session
                .panes
                .into_iter()
                .map(|p| SavedPane {
                    pane_id: p.pane_id,
                    cwd: p.cwd,
                    scrollback: p.scrollback,
                })
                .collect(),
        }))
    })
    .await
}

/// Forgets the saved session.
///
/// # Errors
/// Fails if the database cannot be written.
#[tauri::command]
pub async fn session_clear(store: State<'_, Arc<Store>>) -> Result<(), IpcError> {
    blocking(&store, |s| {
        FirstPane::forget_pane(s)?;
        s.clear_session()
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_fill_missing_fields_with_defaults() {
        let partial: Settings = serde_json::from_str(r#"{"theme":"nord","fontSize":15}"#).unwrap();
        assert_eq!(partial.theme, "nord");
        assert!((partial.font_size - 15.0).abs() < f32::EPSILON);
        assert_eq!(partial.cursor_style, CursorStyle::Bar);
        assert!(partial.restore_session);
        assert!(partial.shell_integration);
    }

    #[test]
    fn older_settings_get_the_minimal_look_but_keep_what_was_chosen() {
        let read = |json: &str| {
            let read = serde_json::from_str::<Settings>(json).unwrap().clamped();
            assert_eq!(read.computer_line, Some(true));
            (read.look.unwrap(), read.theme)
        };
        let is = |look, theme: &str| (look, theme.to_owned());
        let minimal = is(Look::Minimal, "minimal");
        assert_eq!(read(r#"{"theme":"lumen-dark"}"#), minimal);
        assert_eq!(read(r#"{"look":"notebook","theme":"notebook"}"#), minimal);
        assert_eq!(read(r#"{"theme":"nord"}"#), is(Look::Minimal, "midnight"));
        assert_eq!(
            read(r#"{"look":"classic","theme":"lumen-dark"}"#),
            is(Look::Classic, "minimal")
        );
        // Chosen since then.
        assert_eq!(
            read(r#"{"look":"notebook","computerLine":true,"theme":"notebook"}"#),
            is(Look::Notebook, "minimal-light")
        );
        assert_eq!(read(r#"{"theme":"sun"}"#), is(Look::Minimal, "sun"));
    }

    #[test]
    fn the_high_contrast_themes_become_the_switch() {
        let read = |theme: &str| {
            let json = format!(r#"{{"computerLine":true,"theme":"{theme}"}}"#);
            let read = serde_json::from_str::<Settings>(&json).unwrap().clamped();
            (read.theme, read.high_contrast)
        };
        assert_eq!(read("high-contrast-dark"), ("minimal".into(), true));
        assert_eq!(read("high-contrast-light"), ("minimal-light".into(), true));
        assert_eq!(read("dracula"), ("midnight".into(), false));
    }

    #[test]
    fn settings_round_trip_through_storage() {
        let store = Store::open_in_memory().unwrap();
        let mut settings = Settings::default();
        settings.keybindings.push(KeyBinding {
            action: "splitRight".into(),
            chord: Some("Ctrl+Alt+D".into()),
        });
        store.put(SETTINGS_KEY, &settings).unwrap();
        assert_eq!(store.get::<Settings>(SETTINGS_KEY).unwrap(), Some(settings));
    }

    #[test]
    fn settings_are_clamped_to_bounded_values() {
        let wild = Settings {
            font_size: f32::NAN,
            line_height: 50.0,
            opacity: 0.0,
            scrollback: u32::MAX,
            history_mb: 0,
            ..Settings::default()
        }
        .clamped();
        assert!((wild.font_size - 13.5).abs() < f32::EPSILON);
        assert!((wild.line_height - 3.0).abs() < f32::EPSILON);
        assert!((wild.opacity - 0.5).abs() < f32::EPSILON);
        assert_eq!(wild.scrollback, MAX_SCROLLBACK);
        assert_eq!(wild.history_mb, 1);
    }

    #[test]
    fn profiles_accept_minimal_documents() {
        let p: Profile = serde_json::from_str(r#"{"id":"zsh","name":"Zsh"}"#).unwrap();
        assert_eq!(p.program, None);
        assert_eq!(p.args, Vec::<String>::new());
    }
}
