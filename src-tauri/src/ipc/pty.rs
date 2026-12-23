//! Terminal pane commands: spawn, write, resize, ack, kill, and the exit event.
//!
//! Output travels over a per-pane [`Channel`] as raw bytes (an `ArrayBuffer` in the UI),
//! so the hot path has no base64; each message is framed with its shell events ([`frame`]). Specta cannot type a raw-byte channel, so the
//! UI passes the channel's id string (`channel.toJSON()`) in [`SpawnRequest`], the
//! pattern tauri-specta documents; `ui/src/ipc/pty.ts` hides this from components.

// Tauri builds command arguments by value from the request, so they cannot be borrowed.
#![allow(clippy::needless_pass_by_value)]

use super::IpcError;
use super::lessons::LessonSink;
use super::settings::Look;
use crate::early::{EarlyShell, FirstPane};
use lumen_pty::{Output, OutputSink, PaneId, PtyManager, SpawnOptions, Trust};
use lumen_shell_integration::{ShellKind, inject, install};
use lumen_storage::Store;
use serde::{Deserialize, Serialize};
use specta::Type;
use std::sync::Arc;
use tauri::ipc::{Channel, InvokeResponseBody, JavaScriptChannelId};
use tauri::{AppHandle, Manager, State, Webview};
use tauri_specta::Event;

/// Input for a pane.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Type)]
#[serde(tag = "kind", content = "data", rename_all = "camelCase")]
pub enum PtyInput {
    /// Text typed or pasted (sent as UTF-8).
    Text(String),
    /// Raw bytes, e.g. legacy mouse reports from xterm's `onBinary`.
    Bytes(Vec<u8>),
}

impl PtyInput {
    /// The bytes to write to the PTY.
    #[must_use]
    pub fn as_bytes(&self) -> &[u8] {
        match self {
            Self::Text(text) => text.as_bytes(),
            Self::Bytes(bytes) => bytes,
        }
    }
}

/// Request of [`pty_spawn`].
#[derive(Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SpawnRequest {
    /// Width in character cells.
    pub cols: u16,
    /// Height in character cells.
    pub rows: u16,
    /// Id of the `Channel` that receives raw output bytes (`channel.toJSON()`).
    #[specta(type = String)]
    pub output: JavaScriptChannelId,
    /// A saved profile id, a detected shell id (`shells_list`) or `lesson:<run>`; `None` =
    /// the default.
    #[serde(default)]
    pub profile: Option<String>,
    /// Folder to start in (a restored pane's); ignored if it no longer exists.
    #[serde(default)]
    pub cwd: Option<String>,
}

/// Emitted when a pane's process exits.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type, Event)]
#[serde(rename_all = "camelCase")]
pub struct PtyExited {
    /// The pane whose process exited.
    pub pane: PaneId,
    /// Exit code; `null` when the process was ended by a signal.
    pub code: Option<u32>,
}

pub(crate) struct ChannelSink {
    pane: PaneId,
    output: Channel<InvokeResponseBody>,
    app: AppHandle,
}

impl ChannelSink {
    pub(crate) fn new(pane: PaneId, output: Channel<InvokeResponseBody>, app: AppHandle) -> Self {
        Self { pane, output, app }
    }
}

impl OutputSink for ChannelSink {
    fn on_output(&self, out: Output) {
        crate::trace::sent(&out);
        // A send fails only when the webview is gone; the pane is being torn down then.
        let _ = self.output.send(InvokeResponseBody::Raw(frame(&out)));
    }

    fn on_exit(&self, code: Option<u32>) {
        let _ = PtyExited {
            pane: self.pane,
            code,
        }
        .emit(&self.app);
    }
}

/// One output message: `[u32 LE consumed][u32 LE n][n bytes: JSON array of ShellEvent]
/// [terminal bytes]`. `consumed` is what the UI acks (flow control counts raw bytes, markers
/// included); event offsets index into the terminal bytes. With no events `n` is 0.
///
/// Complexity: O(n) — one copy of the batch plus the (usually empty) event JSON.
pub(crate) fn frame(out: &Output) -> Vec<u8> {
    let events = if out.events.is_empty() {
        Vec::new()
    } else {
        serde_json::to_vec(&out.events).unwrap_or_default()
    };
    let len = |n: usize| u32::try_from(n).unwrap_or(u32::MAX).to_le_bytes();
    let mut buf = Vec::with_capacity(8 + events.len() + out.data.len());
    buf.extend_from_slice(&len(out.consumed));
    buf.extend_from_slice(&len(events.len()));
    buf.extend_from_slice(&events);
    buf.extend_from_slice(&out.data);
    buf
}

/// Adds Lumen's shell hooks when the setting is on and the shell is one Lumen knows (bash,
/// zsh, fish, PowerShell) started interactively. Otherwise the pane accepts standard
/// markers from shells that ship their own integration. Scripts are (re)written on every
/// spawn — a few small files, compared before writing — so a deleted folder can never leave
/// zsh pointed at a missing `ZDOTDIR`.
fn add_hooks(app: &AppHandle, store: &Store, opts: &mut SpawnOptions) {
    let settings = super::settings::stored_settings(store);
    let Some(kind) = ShellKind::of(&opts.command.program).filter(|_| settings.shell_integration)
    else {
        return;
    };
    let scripts = match app
        .path()
        .app_data_dir()
        .map_err(std::io::Error::other)
        .and_then(|d| install(&d))
    {
        Ok(dir) => dir,
        Err(err) => {
            eprintln!("lumen: shell integration unavailable: {err}");
            return;
        }
    };
    let env = &opts.env;
    let getenv = |key: &str| {
        env.iter()
            .rev()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.clone())
            .or_else(|| std::env::var(key).ok())
    };
    if let Some(hooks) = inject(
        kind,
        &scripts,
        &opts.command.args,
        settings.look == Some(Look::Notebook),
        getenv,
    ) {
        opts.command.args = hooks.args;
        opts.env.extend(hooks.env);
        opts.trust = Trust::Nonce(hooks.nonce);
    }
}

/// A pane that has just started.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SpawnedPane {
    /// Id used by every other `pty_*` command.
    pub pane: PaneId,
    /// Shell name for display, e.g. `zsh` or `pwsh` (file stem of the program).
    pub shell: String,
    /// Lumen started the shell with its hooks, so prompt and command marks are expected.
    pub integration: bool,
}

/// Starts the program for `profile` in a new pane, with its folder, environment and hooks.
///
/// # Errors
/// Fails for an unknown profile, or if a PTY cannot be opened or the shell cannot start.
pub(crate) fn launch(
    app: &AppHandle,
    profile: Option<&str>,
    cwd: Option<&str>,
    size: (u16, u16),
    make_sink: impl FnOnce(PaneId) -> Arc<dyn OutputSink>,
) -> Result<SpawnedPane, IpcError> {
    let store = app.state::<Arc<Store>>();
    let opts = super::shells::resolve_launch(&store, profile, cwd, size.0, size.1)?;
    launch_with(app, opts, make_sink)
}

fn launch_with(
    app: &AppHandle,
    mut opts: SpawnOptions,
    make_sink: impl FnOnce(PaneId) -> Arc<dyn OutputSink>,
) -> Result<SpawnedPane, IpcError> {
    opts.env.push((
        "TERM_PROGRAM_VERSION".to_owned(),
        env!("CARGO_PKG_VERSION").to_owned(),
    ));
    add_hooks(app, &app.state::<Arc<Store>>(), &mut opts);
    let shell = shell_name(&opts.command.program);
    let pane = app.state::<PtyManager>().spawn(&opts, make_sink)?;
    Ok(SpawnedPane {
        pane,
        shell,
        integration: matches!(opts.trust, Trust::Nonce(_)),
    })
}

/// Starts a shell in a new pane: the requested profile or shell, else the default.
/// Output arrives on the request's channel as raw bytes. The first pane after a launch may get
/// the shell that was started early ([`EarlyShell`]).
///
/// # Errors
/// Fails for an unknown profile, or if a PTY cannot be opened or the shell cannot start.
#[tauri::command]
pub fn pty_spawn(
    app: AppHandle,
    webview: Webview,
    manager: State<'_, PtyManager>,
    store: State<'_, Arc<Store>>,
    early: State<'_, EarlyShell>,
    request: SpawnRequest,
) -> Result<SpawnedPane, IpcError> {
    crate::trace::mark("shell wanted");
    let size = (request.cols, request.rows);
    let (profile, cwd) = (request.profile.as_deref(), request.cwd.as_deref());
    let main = webview.label() == "main";
    let output: Channel<InvokeResponseBody> = request.output.channel_on(webview);
    let plain = |pane| ChannelSink::new(pane, output.clone(), app.clone());

    if let Some(run) = profile.and_then(|p| p.strip_prefix("lesson:")) {
        if let Some(opts) = super::lessons::launch(&app, &store, run, cwd, size) {
            return launch_with(&app, opts, |pane| {
                Arc::new(LessonSink::new(&app, pane, run, plain(pane)))
            });
        }
        // A practice folder that is gone leaves a normal shell.
        return launch(&app, None, cwd, size, |pane| Arc::new(plain(pane)));
    }
    let wanted = FirstPane {
        profile: request.profile.clone(),
        cwd: request.cwd.clone(),
        cols: size.0,
        rows: size.1,
    };
    if main && let Some(pane) = early.claim(&manager, &wanted, |pane| Arc::new(plain(pane))) {
        return Ok(pane);
    }
    launch(&app, profile, cwd, size, |pane| Arc::new(plain(pane)))
}

/// `/bin/zsh` → `zsh`, `C:\...\pwsh.exe` → `pwsh`.
fn shell_name(program: &std::path::Path) -> String {
    program
        .file_stem()
        .map_or_else(|| "shell".to_owned(), |s| s.to_string_lossy().into_owned())
}

/// Sends keystrokes, pastes or raw bytes to a pane.
///
/// # Errors
/// Fails for an unknown pane or a closed PTY.
#[tauri::command]
pub fn pty_write(
    manager: State<'_, PtyManager>,
    pane: PaneId,
    input: PtyInput,
) -> Result<(), IpcError> {
    Ok(manager.write(pane, input.as_bytes())?)
}

/// Most panes one broadcast may reach (a tab never has nearly this many).
pub const MAX_BROADCAST: usize = 64;

/// Broadcast input: sends the same keystrokes to several panes in one call. Panes that have
/// exited are skipped. Returns how many panes received it.
///
/// # Errors
/// `too_many` past [`MAX_BROADCAST`] panes.
#[tauri::command]
pub fn pty_write_many(
    manager: State<'_, PtyManager>,
    panes: Vec<PaneId>,
    input: PtyInput,
) -> Result<u32, IpcError> {
    write_many(&manager, &panes, input.as_bytes())
}

fn write_many(manager: &PtyManager, panes: &[PaneId], bytes: &[u8]) -> Result<u32, IpcError> {
    if panes.len() > MAX_BROADCAST {
        return Err(IpcError {
            code: "too_many".to_owned(),
            message: format!("At most {MAX_BROADCAST} panes."),
        });
    }
    let mut seen = Vec::with_capacity(panes.len());
    let mut sent = 0;
    for &pane in panes {
        // A pane listed twice must not get the keystrokes twice.
        if seen.contains(&pane) {
            continue;
        }
        seen.push(pane);
        if manager.write(pane, bytes).is_ok() {
            sent += 1;
        }
    }
    Ok(sent)
}

/// Resizes a pane to `cols` × `rows` cells.
///
/// # Errors
/// Fails for an unknown pane or if the OS rejects the size.
#[tauri::command]
pub fn pty_resize(
    manager: State<'_, PtyManager>,
    pane: PaneId,
    cols: u16,
    rows: u16,
) -> Result<(), IpcError> {
    Ok(manager.resize(pane, cols, rows)?)
}

/// Tells the core that the UI has rendered `bytes` of a pane's output (flow control).
///
/// # Errors
/// Fails for an unknown pane.
#[tauri::command]
pub fn pty_ack(manager: State<'_, PtyManager>, pane: PaneId, bytes: u32) -> Result<(), IpcError> {
    crate::trace::acked(bytes as usize);
    Ok(manager.ack(pane, bytes as usize)?)
}

/// Closes a pane and ends its process group.
///
/// # Errors
/// Fails for an unknown pane.
#[tauri::command]
pub fn pty_kill(manager: State<'_, PtyManager>, pane: PaneId) -> Result<(), IpcError> {
    Ok(manager.kill(pane)?)
}

/// Best-effort current folder of a pane's shell, for session restore (`None` on Windows,
/// or when the OS won't say). Runs off the IPC thread: on macOS it asks `lsof`.
///
/// # Errors
/// Fails for an unknown pane.
#[tauri::command]
pub async fn pty_cwd(
    manager: State<'_, PtyManager>,
    pane: PaneId,
) -> Result<Option<String>, IpcError> {
    let Some(pid) = manager.pid(pane)? else {
        return Ok(None);
    };
    let dir = tauri::async_runtime::spawn_blocking(move || lumen_pty::cwd::process_cwd(pid))
        .await
        .map_err(|e| IpcError {
            code: "pty_io".to_owned(),
            message: e.to_string(),
        })?;
    Ok(dir.map(|d| d.to_string_lossy().into_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use lumen_pty::{EventKind, ShellEvent};

    #[test]
    fn frames_carry_acked_bytes_events_and_data() {
        let plain = frame(&Output::raw(b"hi".to_vec()));
        assert_eq!(plain, [2, 0, 0, 0, 0, 0, 0, 0, b'h', b'i']);
        let framed = frame(&Output {
            data: b"$ ".to_vec(),
            events: vec![ShellEvent {
                offset: 0,
                kind: EventKind::PromptStart,
            }],
            consumed: 30,
        });
        assert_eq!(framed[..4], 30u32.to_le_bytes());
        let n = u32::from_le_bytes(framed[4..8].try_into().unwrap()) as usize;
        let json: serde_json::Value = serde_json::from_slice(&framed[8..8 + n]).unwrap();
        assert_eq!(
            json,
            serde_json::json!([{ "offset": 0, "kind": { "kind": "promptStart" } }])
        );
        assert_eq!(&framed[8 + n..], b"$ ");
    }

    #[test]
    fn text_input_is_utf8_and_bytes_pass_through() {
        assert_eq!(PtyInput::Text("é".into()).as_bytes(), "é".as_bytes());
        assert_eq!(PtyInput::Bytes(vec![0x1b, 0xff]).as_bytes(), &[0x1b, 0xff]);
    }

    #[test]
    fn input_deserializes_from_tagged_json() {
        let text: PtyInput = serde_json::from_str(r#"{"kind":"text","data":"ls\r"}"#).unwrap();
        assert_eq!(text, PtyInput::Text("ls\r".into()));
        let bytes: PtyInput = serde_json::from_str(r#"{"kind":"bytes","data":[27,91]}"#).unwrap();
        assert_eq!(bytes, PtyInput::Bytes(vec![27, 91]));
    }

    #[test]
    fn broadcast_skips_unknown_and_duplicate_panes_and_caps_the_count() {
        let manager = PtyManager::default();
        assert_eq!(write_many(&manager, &[7, 7, 8], b"ls\r").unwrap(), 0);
        let too_many: Vec<PaneId> = (0..=u32::try_from(MAX_BROADCAST).unwrap()).collect();
        assert_eq!(
            write_many(&manager, &too_many, b"x").unwrap_err().code,
            "too_many"
        );
    }

    #[test]
    fn shell_name_is_the_file_stem() {
        assert_eq!(shell_name(std::path::Path::new("/bin/zsh")), "zsh");
        assert_eq!(shell_name(std::path::Path::new("pwsh.exe")), "pwsh");
        assert_eq!(shell_name(std::path::Path::new("")), "shell");
    }
}
