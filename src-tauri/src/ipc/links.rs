//! Links in terminal output: opening the web URLs and local paths a user clicked.
//!
//! The UI only finds candidates in the text. Everything that touches the OS happens here and
//! is checked here, so the webview can ask but never decide. Only `http`/`https` URLs open.
//! Paths are resolved against the pane's folder. Network paths (UNC `\\host\…`, `//host/…`)
//! are refused before any file-system call: on Windows, touching one sends the user's
//! credentials to that host. Programs and scripts are revealed in the file manager, never run.

use std::path::{Path, PathBuf};
use std::time::Duration;

use lumen_pty::{PaneId, PtyManager};
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::State;

use super::IpcError;

/// Most paths one [`paths_stat`] call may check (one terminal line rarely has more).
pub const MAX_PATHS: usize = 32;
const MAX_LEN: usize = 4096;
/// A hung network mount must not leave a hover waiting.
const STAT_TIMEOUT: Duration = Duration::from_millis(500);

/// What a path points at.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum PathKind {
    /// A file that opens in its default app.
    File,
    /// A folder.
    Dir,
    /// A program, script or app bundle: clicking shows it in the file manager instead.
    Program,
}

/// An existing local path found in terminal output.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct PathInfo {
    /// The absolute path.
    pub path: String,
    /// What it is.
    pub kind: PathKind,
}

/// What [`path_open`] did.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum PathOpened {
    /// Opened in its default app (folders in the file manager).
    Opened,
    /// A program: shown in the file manager rather than run.
    Revealed,
}

fn error(code: &str, message: impl Into<String>) -> IpcError {
    IpcError {
        code: code.to_owned(),
        message: message.into(),
    }
}

/// Accepts only an absolute `http`/`https` URL with a host and no control characters.
///
/// # Errors
/// `bad_url` for anything else.
pub fn check_url(raw: &str) -> Result<url::Url, IpcError> {
    if raw.len() > 8 * MAX_LEN || raw.chars().any(char::is_control) {
        return Err(error("bad_url", "Not a web address."));
    }
    let url = url::Url::parse(raw).map_err(|e| error("bad_url", e.to_string()))?;
    if !matches!(url.scheme(), "http" | "https") || url.host().is_none() {
        return Err(error("bad_url", "Only http and https links open."));
    }
    Ok(url)
}

/// `\\host\share`, `//host/share` and mixed forms, including `\\?\UNC\…` and `\\.\` devices.
#[must_use]
pub fn is_network_path(path: &str) -> bool {
    let mut chars = path.chars();
    matches!(
        (chars.next(), chars.next()),
        (Some('\\' | '/'), Some('\\' | '/'))
    )
}

/// Resolves text from the terminal to an absolute local path, without touching the disk.
/// `~` is the home folder; relative paths are taken from `cwd`. `None` when it can't be
/// resolved or must not be touched.
#[must_use]
pub fn resolve(raw: &str, cwd: Option<&Path>, home: Option<&Path>) -> Option<PathBuf> {
    if raw.is_empty()
        || raw.len() > MAX_LEN
        || raw.chars().any(char::is_control)
        || is_network_path(raw)
    {
        return None;
    }
    let path = if raw == "~" {
        home?.to_path_buf()
    } else if let Some(rest) = raw.strip_prefix("~/").or_else(|| raw.strip_prefix("~\\")) {
        home?.join(rest)
    } else if Path::new(raw).is_absolute() {
        PathBuf::from(raw)
    } else {
        cwd?.join(raw)
    };
    // The pane's folder itself may be on a network share. Checked before normalising, which
    // would fold `//host` into `/host` on Unix.
    if is_network_path(&path.to_string_lossy()) {
        return None;
    }
    // `./a` → `a`: drop `.` parts (`..` stays; resolving it would follow symlinks).
    Some(
        path.components()
            .filter(|c| !matches!(c, std::path::Component::CurDir))
            .collect(),
    )
}

/// Extensions that run something when "opened", on any OS.
const PROGRAM_EXTENSIONS: &[&str] = &[
    "app",
    "appimage",
    "applescript",
    "bat",
    "cmd",
    "com",
    "command",
    "cpl",
    "desktop",
    "exe",
    "fileloc",
    "hta",
    "inetloc",
    "jar",
    "js",
    "jse",
    "lnk",
    "mpkg",
    "msc",
    "msi",
    "msp",
    "pif",
    "pkg",
    "ps1",
    "psm1",
    "reg",
    "run",
    "scpt",
    "scr",
    "sh",
    "terminal",
    "tool",
    "url",
    "vb",
    "vbe",
    "vbs",
    "webloc",
    "workflow",
    "ws",
    "wsf",
    "wsh",
];

/// Classifies an existing path. Executable files and program extensions are [`PathKind::Program`].
fn kind_of(path: &Path, meta: &std::fs::Metadata) -> PathKind {
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if PROGRAM_EXTENSIONS.contains(&ext.as_str()) {
        return PathKind::Program;
    }
    if meta.is_dir() {
        return PathKind::Dir;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o111 != 0 {
            return PathKind::Program;
        }
    }
    PathKind::File
}

/// Resolves and looks up one path. O(1) file-system calls.
fn stat(raw: &str, cwd: Option<&Path>, home: Option<&Path>) -> Option<PathInfo> {
    let path = resolve(raw, cwd, home)?;
    let meta = std::fs::metadata(&path).ok()?;
    Some(PathInfo {
        kind: kind_of(&path, &meta),
        path: path.to_string_lossy().into_owned(),
    })
}

/// Runs blocking file-system work off the IPC thread, giving up after [`STAT_TIMEOUT`].
async fn off_thread<T: Send + 'static>(
    job: impl FnOnce() -> T + Send + 'static,
) -> Result<Option<T>, IpcError> {
    let task = tauri::async_runtime::spawn_blocking(job);
    match tokio::time::timeout(STAT_TIMEOUT, task).await {
        Ok(Ok(value)) => Ok(Some(value)),
        Ok(Err(e)) => Err(error("io", e.to_string())),
        Err(_) => Ok(None),
    }
}

/// Looks up one pane's paths, resolving relative ones against its folder (asked once).
fn stat_all(pid: Option<u32>, paths: &[String]) -> Vec<Option<PathInfo>> {
    let home = std::env::home_dir();
    let needs_cwd = paths
        .iter()
        .any(|p| !p.starts_with('~') && !Path::new(p).is_absolute());
    let cwd = if needs_cwd {
        pid.and_then(lumen_pty::cwd::process_cwd)
    } else {
        None
    };
    paths
        .iter()
        .map(|p| stat(p, cwd.as_deref(), home.as_deref()))
        .collect()
}

/// Which of `paths` (as printed in `pane`) exist locally. Called when the pointer rests on a
/// line, never on output. A slow disk answers "none" after 500 ms.
///
/// # Errors
/// `too_many` past [`MAX_PATHS`]; `unknown_pane`.
#[tauri::command]
pub async fn paths_stat(
    manager: State<'_, PtyManager>,
    pane: PaneId,
    paths: Vec<String>,
) -> Result<Vec<Option<PathInfo>>, IpcError> {
    if paths.len() > MAX_PATHS {
        return Err(error("too_many", "Too many paths at once."));
    }
    let pid = manager.pid(pane)?;
    let count = paths.len();
    Ok(off_thread(move || stat_all(pid, &paths))
        .await?
        .unwrap_or_else(|| vec![None; count]))
}

fn lookup(pid: Option<u32>, raw: &str) -> Option<PathInfo> {
    stat_all(pid, &[raw.to_owned()]).pop().flatten()
}

fn missing() -> IpcError {
    error("not_found", "That path doesn't exist here.")
}

/// Shows a path selected in Finder / Explorer; on Linux opens its folder.
fn reveal(path: &Path) -> std::io::Result<()> {
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("-R")
            .arg(path)
            .status()
            .map(|_| ())
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // explorer wants `/select,"C:\a b"` as one raw argument; Windows paths can't contain `"`.
        std::process::Command::new("explorer")
            .raw_arg(format!("/select,\"{}\"", path.display()))
            .spawn()
            .map(|_| ())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        open::that_detached(path.parent().unwrap_or(path))
    }
}

/// Opens a web link in the default browser. Only `http`/`https`.
///
/// # Errors
/// `bad_url`; `io` if no browser could be started.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri commands take owned arguments.
pub fn link_open_url(url: String) -> Result<(), IpcError> {
    let url = check_url(&url)?;
    open::that_detached(url.as_str()).map_err(|e| error("io", e.to_string()))
}

/// Opens a path printed in `pane`: folders in the file manager, files in their default app,
/// programs and scripts only revealed (never run).
///
/// # Errors
/// `not_found`, `unknown_pane`, `io`.
#[tauri::command]
pub async fn path_open(
    manager: State<'_, PtyManager>,
    pane: PaneId,
    path: String,
) -> Result<PathOpened, IpcError> {
    let pid = manager.pid(pane)?;
    let info = off_thread(move || lookup(pid, &path))
        .await?
        .flatten()
        .ok_or_else(missing)?;
    let target = PathBuf::from(&info.path);
    off_thread(move || match info.kind {
        PathKind::Program => reveal(&target).map(|()| PathOpened::Revealed),
        PathKind::File | PathKind::Dir => open::that_detached(&target).map(|()| PathOpened::Opened),
    })
    .await?
    .unwrap_or(Ok(PathOpened::Opened))
    .map_err(|e| error("io", e.to_string()))
}

/// Shows a path printed in `pane` in Finder / Explorer (Linux: opens its folder).
///
/// # Errors
/// `not_found`, `unknown_pane`, `io`.
#[tauri::command]
pub async fn path_reveal(
    manager: State<'_, PtyManager>,
    pane: PaneId,
    path: String,
) -> Result<(), IpcError> {
    let pid = manager.pid(pane)?;
    let info = off_thread(move || lookup(pid, &path))
        .await?
        .flatten()
        .ok_or_else(missing)?;
    off_thread(move || reveal(Path::new(&info.path)))
        .await?
        .unwrap_or(Ok(()))
        .map_err(|e| error("io", e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_urls_with_a_host_open() {
        assert!(check_url("https://example.com/a?b=1#c").is_ok());
        assert!(check_url("http://localhost:3000").is_ok());
        for bad in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "ssh://host",
            "x-apple.systempreferences:",
            "smb://host/share",
            "https://exa\nmple.com",
            "notaurl",
        ] {
            assert!(check_url(bad).is_err(), "{bad} must not open");
        }
    }

    #[test]
    fn network_paths_are_recognised_in_every_spelling() {
        for p in [
            r"\\host\share",
            "//host/share",
            r"\/host",
            r"/\host",
            r"\\?\UNC\h\s",
            r"\\.\pipe\x",
        ] {
            assert!(is_network_path(p), "{p}");
        }
        for p in ["/usr/bin", r"C:\Users", "./a", "~/x", r"\Windows"] {
            assert!(!is_network_path(p), "{p}");
        }
    }

    #[test]
    fn resolves_home_relative_and_absolute_without_touching_disk() {
        let home = Path::new("/home/u");
        let cwd = Path::new("/work");
        assert_eq!(
            resolve("~", Some(cwd), Some(home)),
            Some(home.to_path_buf())
        );
        assert_eq!(
            resolve("~/a/b", Some(cwd), Some(home)),
            Some(home.join("a/b"))
        );
        assert_eq!(
            resolve("src/x.rs", Some(cwd), Some(home)),
            Some(cwd.join("src/x.rs"))
        );
        assert_eq!(resolve("../up", Some(cwd), None), Some(cwd.join("../up")));
        assert_eq!(resolve("./a/./b", Some(cwd), None), Some(cwd.join("a/b")));
        // Relative with no known folder, or home unknown: nothing.
        assert_eq!(resolve("src/x.rs", None, Some(home)), None);
        assert_eq!(resolve("~/a", Some(cwd), None), None);
        #[cfg(unix)]
        assert_eq!(
            resolve("/etc/hosts", None, None),
            Some(PathBuf::from("/etc/hosts"))
        );
    }

    #[test]
    fn refuses_network_control_characters_and_huge_input() {
        let cwd = Path::new("/work");
        assert_eq!(resolve("//evil/share/x", Some(cwd), None), None);
        assert_eq!(resolve(r"\\evil\share", Some(cwd), None), None);
        assert_eq!(resolve("a\nb", Some(cwd), None), None);
        assert_eq!(resolve("a\u{1b}[31m", Some(cwd), None), None);
        assert_eq!(resolve("", Some(cwd), None), None);
        assert_eq!(resolve(&"a".repeat(MAX_LEN + 1), Some(cwd), None), None);
        // A pane sitting in a network folder: relative paths stay untouched too.
        assert_eq!(resolve("x", Some(Path::new("//evil/share")), None), None);
    }

    #[test]
    fn classifies_files_folders_and_programs() {
        let dir = std::env::temp_dir().join(format!("lumen-links-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("Tool.app")).unwrap();
        std::fs::write(dir.join("notes.txt"), "hi").unwrap();
        std::fs::write(dir.join("run.sh"), "echo").unwrap();
        let s = |name: &str| stat(name, Some(&dir), None).map(|i| i.kind);
        assert_eq!(s("notes.txt"), Some(PathKind::File));
        assert_eq!(s("."), Some(PathKind::Dir));
        assert_eq!(s("run.sh"), Some(PathKind::Program));
        assert_eq!(s("Tool.app"), Some(PathKind::Program));
        assert_eq!(s("missing.txt"), None);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let bin = dir.join("tool");
            std::fs::write(&bin, "x").unwrap();
            std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
            assert_eq!(s("tool"), Some(PathKind::Program));
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
