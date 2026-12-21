//! Build script: generates Tauri context and per-command permissions.
//!
//! Every app command must be listed here so it gets an `allow-*` permission;
//! a command is callable from the UI only if `capabilities/` grants it.

fn main() {
    let manifest = tauri_build::AppManifest::new().commands(&[
        "app_version",
        "pty_spawn",
        "pty_write",
        "pty_write_many",
        "pty_resize",
        "pty_ack",
        "pty_kill",
        "settings_get",
        "settings_set",
        "profiles_get",
        "profiles_set",
        "session_save",
        "session_load",
        "session_clear",
        "fonts_list",
        "shells_list",
        "pty_cwd",
        "app_quit",
        "link_open_url",
        "paths_stat",
        "path_open",
        "path_reveal",
        "search_panes",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .unwrap_or_else(|err| panic!("tauri build step failed: {err:#}"));
}
