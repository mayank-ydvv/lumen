//! Schema migrations, applied in order and tracked in `PRAGMA user_version`.

use crate::{Result, StorageError};
use rusqlite::Connection;

/// Each entry upgrades the schema by one version; never edit a released entry.
const MIGRATIONS: &[&str] = &[
    // v1: settings documents, profiles, the last session.
    "CREATE TABLE kv (
         key        TEXT PRIMARY KEY,
         value      TEXT NOT NULL CHECK (json_valid(value)),
         updated_at INTEGER NOT NULL
     );
     CREATE TABLE profiles (
         id       TEXT PRIMARY KEY,
         position INTEGER NOT NULL,
         value    TEXT NOT NULL CHECK (json_valid(value))
     );
     CREATE TABLE sessions (
         id       INTEGER PRIMARY KEY,
         saved_at INTEGER NOT NULL,
         layout   TEXT NOT NULL CHECK (json_valid(layout))
     );
     CREATE TABLE session_panes (
         session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
         pane_id    TEXT NOT NULL,
         cwd        TEXT,
         scrollback TEXT NOT NULL DEFAULT '',
         PRIMARY KEY (session_id, pane_id)
     );",
    // v2: command history (blocks) with full-text search over command and output.
    "CREATE TABLE blocks (
         id          INTEGER PRIMARY KEY,
         command     TEXT NOT NULL,
         cwd         TEXT,
         started_at  INTEGER NOT NULL,
         ended_at    INTEGER NOT NULL,
         exit_code   INTEGER,
         truncated   INTEGER NOT NULL DEFAULT 0,
         output_len  INTEGER NOT NULL DEFAULT 0,
         output_size INTEGER NOT NULL DEFAULT 0,
         output      TEXT NOT NULL DEFAULT ''
     );
     CREATE INDEX blocks_cwd ON blocks (cwd, id);
     CREATE VIRTUAL TABLE blocks_fts USING fts5 (
         command, output, content = 'blocks', content_rowid = 'id'
     );
     CREATE TRIGGER blocks_ai AFTER INSERT ON blocks BEGIN
         INSERT INTO blocks_fts (rowid, command, output)
         VALUES (new.id, new.command, new.output);
     END;
     CREATE TRIGGER blocks_ad AFTER DELETE ON blocks BEGIN
         INSERT INTO blocks_fts (blocks_fts, rowid, command, output)
         VALUES ('delete', old.id, old.command, old.output);
     END;",
    // v3: workflows.
    "CREATE TABLE workflows (
         id    INTEGER PRIMARY KEY AUTOINCREMENT,
         value TEXT NOT NULL CHECK (json_valid(value))
     );",
    // v4: lessons.
    "CREATE TABLE lesson_progress (
         lesson TEXT PRIMARY KEY,
         steps  INTEGER NOT NULL
     );
     CREATE TABLE practice_days (
         day TEXT PRIMARY KEY
     );",
];

/// Newest schema version this build can read and write.
#[allow(clippy::cast_possible_truncation)] // a handful of migrations, never near u32::MAX
pub const SCHEMA_VERSION: u32 = MIGRATIONS.len() as u32;

/// Brings the database to [`SCHEMA_VERSION`], one transaction per step.
///
/// # Errors
/// Fails on a database error, or if the file is newer than this build (left untouched).
pub(crate) fn migrate(conn: &mut Connection) -> Result<()> {
    let found: u32 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if found > SCHEMA_VERSION {
        return Err(StorageError::NewerSchema {
            found,
            supported: SCHEMA_VERSION,
        });
    }
    for (version, sql) in (1..=SCHEMA_VERSION).zip(MIGRATIONS).skip(found as usize) {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", version)?;
        tx.commit()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_a_fresh_database_to_the_latest_version_once() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate(&mut conn).unwrap();
        migrate(&mut conn).unwrap(); // idempotent
        let v: u32 = conn
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        assert_eq!(v, SCHEMA_VERSION);
    }

    #[test]
    fn refuses_a_newer_schema() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "user_version", SCHEMA_VERSION + 1)
            .unwrap();
        assert!(matches!(
            migrate(&mut conn),
            Err(StorageError::NewerSchema { .. })
        ));
    }
}
