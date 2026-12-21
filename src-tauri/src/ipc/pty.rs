//! Terminal pane commands: spawn, write, resize, ack, kill, and the exit event.
//!
//! Output travels over a per-pane [`Channel`] as raw bytes (an `ArrayBuffer` in the UI),
//! so the hot path has no JSON or base64. Specta cannot type a raw-byte channel, so the
//! UI passes the channel's id string (`channel.toJSON()`) in [`SpawnRequest`], the
//! pattern tauri-specta documents; `ui/src/ipc/pty.ts` hides this from components.

// Tauri builds command arguments by value from the request, so they cannot be borrowed.
#![allow(clippy::needless_pass_by_value)]

use super::IpcError;
use lumen_pty::{OutputSink, PaneId, PtyManager};
use lumen_storage::Store;
use serde::{Deserialize, Serialize};
use specta::Type;
use std::sync::Arc;
use tauri::ipc::{Channel, InvokeResponseBody, JavaScriptChannelId};
use tauri::{AppHandle, State, Webview};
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
    /// A saved profile id or a detected shell id (`shells_list`); `None` = the default.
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

struct ChannelSink {
    pane: PaneId,
    output: Channel<InvokeResponseBody>,
    app: AppHandle,
}

impl OutputSink for ChannelSink {
    fn on_output(&self, data: Vec<u8>) {
        // A send fails only when the webview is gone; the pane is being torn down then.
        let _ = self.output.send(InvokeResponseBody::Raw(data));
    }

    fn on_exit(&self, code: Option<u32>) {
        let _ = PtyExited {
            pane: self.pane,
            code,
        }
        .emit(&self.app);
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
}

/// Starts a shell in a new pane: the requested profile or shell, else the default.
/// Output arrives on the request's channel as raw bytes.
///
/// # Errors
/// Fails for an unknown profile, or if a PTY cannot be opened or the shell cannot start.
#[tauri::command]
pub fn pty_spawn(
    app: AppHandle,
    webview: Webview,
    manager: State<'_, PtyManager>,
    store: State<'_, Arc<Store>>,
    request: SpawnRequest,
) -> Result<SpawnedPane, IpcError> {
    let mut opts = super::shells::resolve_launch(
        &store,
        request.profile.as_deref(),
        request.cwd.as_deref(),
        request.cols,
        request.rows,
    )?;
    let output: Channel<InvokeResponseBody> = request.output.channel_on(webview);
    opts.env.push((
        "TERM_PROGRAM_VERSION".to_owned(),
        env!("CARGO_PKG_VERSION").to_owned(),
    ));
    let shell = shell_name(&opts.command.program);
    let pane = manager.spawn(&opts, |pane| Arc::new(ChannelSink { pane, output, app }))?;
    Ok(SpawnedPane { pane, shell })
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
    fn shell_name_is_the_file_stem() {
        assert_eq!(shell_name(std::path::Path::new("/bin/zsh")), "zsh");
        assert_eq!(shell_name(std::path::Path::new("pwsh.exe")), "pwsh");
        assert_eq!(shell_name(std::path::Path::new("")), "shell");
    }
}
