//! The single IPC module on the Rust side: every command and event the UI can use.
//!
//! TypeScript bindings are generated from these types into `ui/src/ipc/bindings.ts`
//! by the `export_bindings` test. Bump [`IPC_SCHEMA`] on any breaking change.
//!
//! Schema 3: pane output messages are framed (see [`pty::frame`]) and carry shell events.
//! Schema 4: the palette, pane context and the other Phase 3 commands.
//! Schema 5: learn mode.
//! Schema 6: the Agent panel.
//! Schema 7: the Git and Docker panels and project scripts.
//! Schema 8: plugins, the About page and updates.

pub mod about;
pub mod agent;
mod agent_files;
pub mod ai;
pub mod complete;
pub mod computer;
pub mod context;
pub mod diagnose;
pub mod docker;
pub mod fonts;
pub mod git;
pub mod history;
pub mod learn;
pub mod lessons;
pub mod lifecycle;
pub mod links;
pub mod notify;
pub mod palette;
pub mod plugins;
pub mod practice;
pub mod pty;
mod real;
pub mod scripts;
pub mod search;
pub mod settings;
pub mod shells;
pub mod ssh;
pub mod themes;
pub mod update;
pub mod workflows;

use serde::Serialize;
use specta::Type;
use tauri_specta::{Builder, collect_commands, collect_events};

/// Version of the IPC contract. The UI refuses to run against a different version.
pub const IPC_SCHEMA: u32 = 13;

/// Path of the generated TypeScript bindings, relative to `src-tauri/`.
pub const BINDINGS_PATH: &str = "../ui/src/ipc/bindings.ts";

/// Error returned by any command: a stable machine-readable `code` plus a message.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct IpcError {
    /// Stable identifier, e.g. `unknown_pane`.
    pub code: String,
    /// Human-readable explanation.
    pub message: String,
}

impl From<lumen_pty::PtyError> for IpcError {
    fn from(err: lumen_pty::PtyError) -> Self {
        use lumen_pty::PtyError as E;
        let code = match &err {
            E::Open(_) => "pty_open",
            E::Spawn { .. } => "pty_spawn",
            E::Resize(_) => "pty_resize",
            E::UnknownPane(_) => "unknown_pane",
            E::Io(_) => "pty_io",
        };
        Self {
            code: code.to_owned(),
            message: err.to_string(),
        }
    }
}

/// Response of [`app_version`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AppVersion {
    /// Lumen's semantic version, from `Cargo.toml`.
    pub version: String,
    /// The IPC contract version the core speaks.
    pub ipc_schema: u32,
}

/// Returns the app version and the IPC contract version.
#[tauri::command]
#[must_use]
pub fn app_version() -> AppVersion {
    AppVersion {
        version: env!("CARGO_PKG_VERSION").to_owned(),
        ipc_schema: IPC_SCHEMA,
    }
}

/// Collects every IPC command and event into one typed builder.
#[must_use]
#[allow(clippy::too_many_lines)] // One line per command.
pub fn builder() -> Builder<tauri::Wry> {
    Builder::<tauri::Wry>::new()
        .commands(collect_commands![
            app_version,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_write_many,
            pty::pty_resize,
            pty::pty_ack,
            pty::pty_kill,
            settings::settings_get,
            settings::settings_set,
            settings::profiles_get,
            settings::profiles_set,
            settings::session_save,
            settings::session_load,
            settings::session_clear,
            fonts::fonts_list,
            shells::shells_list,
            pty::pty_cwd,
            lifecycle::app_quit,
            about::about,
            about::error_notes_open,
            about::window_error,
            about::app_restart,
            update::update_check,
            update::update_install,
            links::link_open_url,
            links::paths_stat,
            links::path_open,
            links::path_reveal,
            search::search_panes,
            ssh::ssh_hosts_get,
            ssh::ssh_hosts_set,
            ssh::ssh_open,
            ssh::ssh_answer,
            ssh::ssh_forget_host_key,
            ssh::ssh_forget_secrets,
            history::history_search,
            history::block_output,
            history::recent_folders,
            computer::computer_facts,
            computer::computer_load,
            palette::palette_rank,
            context::pane_context,
            diagnose::error_help,
            learn::builder_form,
            learn::builder_line,
            learn::command_explain,
            learn::danger_check,
            learn::danger_rules,
            lessons::lessons_list,
            lessons::lesson_start,
            lessons::lesson_next,
            practice::lesson_open,
            lessons::lesson_look,
            plugins::plugins_list,
            plugins::plugin_look,
            plugins::plugin_install,
            plugins::plugin_enable,
            plugins::plugin_remove,
            plugins::plugin_may,
            plugins::plugin_panel,
            ai::ai_prepare,
            ai::ai_send,
            ai::ai_cancel,
            ai::ai_key_status,
            ai::ai_key_recognise,
            ai::ai_key_save,
            ai::ai_key_remove,
            ai::ai_models,
            ai::ai_ollama_models,
            agent::agent_check,
            agent::agent_start,
            practice::agent_practice,
            agent::agent_send,
            agent::agent_answer,
            agent::agent_stop,
            agent::agent_set_mode,
            agent::agent_set_model,
            agent::agent_close,
            agent::agent_output,
            agent::agent_points,
            agent::agent_compare,
            agent::agent_restore,
            agent::agent_past,
            agent::agent_past_search,
            agent::agent_past_read,
            agent_files::agent_file,
            agent_files::agent_file_save,
            agent_files::agent_file_edit,
            agent_files::agent_markdown,
            git::git_overview,
            git::git_diff,
            git::git_conflict,
            git::git_branches,
            git::git_act,
            docker::docker_list,
            docker::docker_log,
            docker::docker_act,
            scripts::scripts_list,
            complete::complete_line,
            notify::command_ended,
            workflows::workflows_get,
            workflows::workflow_save,
            workflows::workflow_delete,
            workflows::workflow_import,
            workflows::workflow_export,
            workflows::workflow_fill,
        ])
        .events(collect_events![
            pty::PtyExited,
            lifecycle::QuitRequested,
            ssh::SshPrompt,
            lessons::LessonProgress,
            agent::AgentUpdate
        ])
        // Sent inside framed channel messages, which specta can't see: exported by hand.
        .typ::<lumen_pty::ShellEvent>()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_version_reports_package_version_and_schema() {
        let v = app_version();
        assert_eq!(v.version, env!("CARGO_PKG_VERSION"));
        assert_eq!(v.ipc_schema, IPC_SCHEMA);
    }

    /// Regenerates `ui/src/ipc/bindings.ts`. CI fails if the committed file differs.
    #[test]
    fn export_bindings() {
        builder()
            .export(specta_typescript::Typescript::default(), BINDINGS_PATH)
            .expect("export TypeScript bindings");
    }
}
