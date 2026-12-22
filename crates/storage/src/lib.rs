//! Local storage: SQLite schema, migrations, and full-text search.
//!
//! One database file in the app-data directory, WAL mode. Settings and profiles are
//! stored as JSON documents whose shape the app owns (new fields need no migration);
//! the schema itself is versioned with `PRAGMA user_version`.

mod history;
mod lessons;
mod migrations;
mod workflows;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Serialize, de::DeserializeOwned};
use std::path::Path;
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

/// Name of this crate as published in `Cargo.toml`, used in logs and diagnostics.
pub const CRATE_NAME: &str = env!("CARGO_PKG_NAME");

pub use history::{BlockRow, ExitFilter, HistoryQuery, NewBlock};
pub use migrations::SCHEMA_VERSION;

/// Storage failures.
#[derive(Debug, thiserror::Error)]
pub enum StorageError {
    /// `SQLite` reported an error.
    #[error("database error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    /// A stored document is not valid for the requested type.
    #[error("stored data is invalid: {0}")]
    Json(#[from] serde_json::Error),
    /// The file was written by a newer Lumen; it is left untouched.
    #[error("database schema v{found} is newer than this Lumen supports (v{supported})")]
    NewerSchema {
        /// Version found in the file.
        found: u32,
        /// Newest version this build knows.
        supported: u32,
    },
    /// Another thread panicked while holding the connection.
    #[error("database lock poisoned")]
    Poisoned,
}

/// Result type for this crate.
pub type Result<T> = std::result::Result<T, StorageError>;

/// One pane of a saved session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionPane {
    /// The UI's pane id.
    pub pane_id: String,
    /// Working directory to restart the shell in, if known.
    pub cwd: Option<String>,
    /// The pane's last lines of output, serialized with their colours.
    pub scrollback: String,
}

/// A saved session: the UI's layout document plus each pane's state.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Session {
    /// Unix time in milliseconds.
    pub saved_at: i64,
    /// UI-owned JSON layout (tabs and pane trees).
    pub layout: String,
    /// Pane states.
    pub panes: Vec<SessionPane>,
}

/// The database. One connection behind a mutex: writes are rare (settings changes,
/// session saves), so a single writer is simplest and never contends in practice.
pub struct Store {
    conn: Mutex<Connection>,
}

impl Store {
    /// Opens (creating if needed) the database at `path` and migrates it.
    ///
    /// # Errors
    /// Fails if the file cannot be opened, or holds a schema newer than this build.
    pub fn open(path: &Path) -> Result<Self> {
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        Self::init(conn)
    }

    /// An empty in-memory database (tests, or a fallback when the file is unusable).
    ///
    /// # Errors
    /// Fails only if `SQLite` cannot allocate.
    pub fn open_in_memory() -> Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(mut conn: Connection) -> Result<Self> {
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.busy_timeout(std::time::Duration::from_secs(2))?;
        migrations::migrate(&mut conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    fn conn(&self) -> Result<MutexGuard<'_, Connection>> {
        self.conn.lock().map_err(|_| StorageError::Poisoned)
    }

    /// Reads the JSON document stored under `key`.
    ///
    /// # Errors
    /// Fails on a database error or if the document does not fit `T`.
    pub fn get<T: DeserializeOwned>(&self, key: &str) -> Result<Option<T>> {
        let text: Option<String> = self
            .conn()?
            .query_row("SELECT value FROM kv WHERE key = ?1", [key], |r| r.get(0))
            .optional()?;
        text.map(|t| serde_json::from_str(&t))
            .transpose()
            .map_err(Into::into)
    }

    /// Stores `value` as JSON under `key`, replacing any previous value.
    ///
    /// # Errors
    /// Fails on a database error.
    pub fn put<T: Serialize>(&self, key: &str, value: &T) -> Result<()> {
        let text = serde_json::to_string(value)?;
        self.conn()?.execute(
            "INSERT INTO kv (key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![key, text, now_ms()],
        )?;
        Ok(())
    }

    /// All profiles in their saved order.
    ///
    /// # Errors
    /// Fails on a database error or if a profile does not fit `T`.
    pub fn profiles<T: DeserializeOwned>(&self) -> Result<Vec<T>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare("SELECT value FROM profiles ORDER BY position")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        let mut out = Vec::new();
        for text in rows {
            out.push(serde_json::from_str(&text?)?);
        }
        Ok(out)
    }

    /// Replaces every profile with `profiles` (id, document), keeping their order.
    /// O(n) inserts in one transaction.
    ///
    /// # Errors
    /// Fails on a database error; nothing changes then.
    pub fn set_profiles<T: Serialize>(&self, profiles: &[(String, T)]) -> Result<()> {
        let mut conn = self.conn()?;
        let tx = conn.transaction()?;
        tx.execute("DELETE FROM profiles", [])?;
        for (position, (id, value)) in profiles.iter().enumerate() {
            tx.execute(
                "INSERT INTO profiles (id, position, value) VALUES (?1, ?2, ?3)",
                params![
                    id,
                    i64::try_from(position).unwrap_or(i64::MAX),
                    serde_json::to_string(value)?
                ],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Saves `layout` and `panes` as the one session to restore, replacing the last one.
    ///
    /// # Errors
    /// Fails on a database error; the previous session is kept then.
    pub fn save_session(&self, layout: &str, panes: &[SessionPane]) -> Result<()> {
        let mut conn = self.conn()?;
        let tx = conn.transaction()?;
        tx.execute("DELETE FROM sessions", [])?; // cascades to session_panes
        tx.execute(
            "INSERT INTO sessions (id, saved_at, layout) VALUES (1, ?1, ?2)",
            params![now_ms(), layout],
        )?;
        for pane in panes {
            tx.execute(
                "INSERT INTO session_panes (session_id, pane_id, cwd, scrollback) VALUES (1, ?1, ?2, ?3)",
                params![pane.pane_id, pane.cwd, pane.scrollback],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    /// The saved session, if any.
    ///
    /// # Errors
    /// Fails on a database error.
    pub fn load_session(&self) -> Result<Option<Session>> {
        let conn = self.conn()?;
        let head: Option<(i64, String)> = conn
            .query_row(
                "SELECT saved_at, layout FROM sessions WHERE id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((saved_at, layout)) = head else {
            return Ok(None);
        };
        let mut stmt = conn.prepare(
            "SELECT pane_id, cwd, scrollback FROM session_panes WHERE session_id = 1 ORDER BY rowid",
        )?;
        let panes = stmt
            .query_map([], |r| {
                Ok(SessionPane {
                    pane_id: r.get(0)?,
                    cwd: r.get(1)?,
                    scrollback: r.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(Some(Session {
            saved_at,
            layout,
            panes,
        }))
    }

    /// Forgets the saved session (e.g. after the user turns restore off).
    ///
    /// # Errors
    /// Fails on a database error.
    pub fn clear_session(&self) -> Result<()> {
        self.conn()?.execute("DELETE FROM sessions", [])?;
        Ok(())
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Debug, PartialEq, Serialize, Deserialize)]
    struct Prefs {
        theme: String,
        size: f32,
    }

    #[test]
    fn crate_name_matches_package() {
        assert_eq!(CRATE_NAME, "lumen-storage");
    }

    #[test]
    fn documents_round_trip_and_overwrite() {
        let store = Store::open_in_memory().unwrap();
        assert_eq!(store.get::<Prefs>("app").unwrap(), None);
        let a = Prefs {
            theme: "dark".into(),
            size: 13.5,
        };
        store.put("app", &a).unwrap();
        assert_eq!(store.get::<Prefs>("app").unwrap(), Some(a));
        store
            .put(
                "app",
                &Prefs {
                    theme: "light".into(),
                    size: 12.0,
                },
            )
            .unwrap();
        assert_eq!(store.get::<Prefs>("app").unwrap().unwrap().theme, "light");
    }

    #[test]
    fn a_document_of_the_wrong_shape_is_an_error_not_a_panic() {
        let store = Store::open_in_memory().unwrap();
        store.put("app", &"just a string").unwrap();
        assert!(matches!(
            store.get::<Prefs>("app"),
            Err(StorageError::Json(_))
        ));
    }

    #[test]
    fn profiles_keep_their_order_and_are_replaced_as_a_whole() {
        let store = Store::open_in_memory().unwrap();
        store
            .set_profiles(&[("b".into(), "Bash"), ("a".into(), "Zsh")])
            .unwrap();
        assert_eq!(store.profiles::<String>().unwrap(), ["Bash", "Zsh"]);
        store.set_profiles(&[("c".into(), "Fish")]).unwrap();
        assert_eq!(store.profiles::<String>().unwrap(), ["Fish"]);
    }

    #[test]
    fn only_the_latest_session_is_kept() {
        let store = Store::open_in_memory().unwrap();
        assert_eq!(store.load_session().unwrap(), None);
        let pane = |id: &str| SessionPane {
            pane_id: id.into(),
            cwd: Some("/tmp".into()),
            scrollback: "\u{1b}[31mred\u{1b}[0m".into(),
        };
        store
            .save_session(r#"{"v":1}"#, &[pane("p1"), pane("p2")])
            .unwrap();
        store.save_session(r#"{"v":2}"#, &[pane("p3")]).unwrap();
        let session = store.load_session().unwrap().unwrap();
        assert_eq!(session.layout, r#"{"v":2}"#);
        assert_eq!(session.panes, [pane("p3")]);
        store.clear_session().unwrap();
        assert_eq!(store.load_session().unwrap(), None);
    }

    #[test]
    fn fts5_is_compiled_in() {
        // Phase 2 history search depends on FTS5 in the bundled SQLite.
        let store = Store::open_in_memory().unwrap();
        let conn = store.conn().unwrap();
        conn.execute("CREATE VIRTUAL TABLE t USING fts5(body)", [])
            .unwrap();
        conn.execute("INSERT INTO t (body) VALUES ('git status --short')", [])
            .unwrap();
        let hits: i64 = conn
            .query_row("SELECT count(*) FROM t WHERE t MATCH 'status'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(hits, 1);
    }

    #[test]
    fn file_databases_use_wal_and_reopen_with_their_data() {
        let path =
            std::env::temp_dir().join(format!("lumen-storage-test-{}.db", std::process::id()));
        {
            let store = Store::open(&path).unwrap();
            store.put("k", &1).unwrap();
            let mode: String = store
                .conn()
                .unwrap()
                .query_row("PRAGMA journal_mode", [], |r| r.get(0))
                .unwrap();
            assert_eq!(mode, "wal");
        }
        let store = Store::open(&path).unwrap();
        assert_eq!(store.get::<i32>("k").unwrap(), Some(1));
        drop(store);
        for suffix in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{suffix}", path.display()));
        }
    }
}
