//! The single IPC module on the Rust side: every command and event the UI can use.
//!
//! TypeScript bindings are generated from these types into `ui/src/ipc/bindings.ts`
//! by the `export_bindings` test. Bump [`IPC_SCHEMA`] on any breaking change.

use serde::Serialize;
use specta::Type;
use tauri_specta::{Builder, collect_commands};

/// Version of the IPC contract. The UI refuses to run against a different version.
pub const IPC_SCHEMA: u32 = 1;

/// Path of the generated TypeScript bindings, relative to `src-tauri/`.
pub const BINDINGS_PATH: &str = "../ui/src/ipc/bindings.ts";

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
pub fn builder() -> Builder<tauri::Wry> {
    Builder::<tauri::Wry>::new().commands(collect_commands![app_version])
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
