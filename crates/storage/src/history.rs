//! Command history: finished command blocks, searchable by command and output text.
//!
//! Rows are written in batches by the history writer and pruned oldest-first to stay
//! within the caps it passes. Searching pages backwards by id (keyset paging), so any page
//! costs the same however deep the user scrolls.

use crate::{Result, Store};
use rusqlite::{OptionalExtension, params, params_from_iter, types::Value};

/// A finished command to record.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct NewBlock {
    /// The command line as typed.
    pub command: String,
    /// The command line was cut short (only its start is known).
    pub truncated: bool,
    /// The folder it ran in, when known.
    pub cwd: Option<String>,
    /// Start, in Unix milliseconds.
    pub started_at: i64,
    /// End, in Unix milliseconds.
    pub ended_at: i64,
    /// Exit status, when known.
    pub exit_code: Option<i32>,
    /// Plain text of the output (escapes removed, head and tail kept when long).
    pub output: String,
    /// How many bytes of output the command really printed.
    pub output_size: u64,
}

/// A stored block, without its output.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BlockRow {
    /// Row id; later blocks have larger ids.
    pub id: i64,
    /// The command line.
    pub command: String,
    /// The command line was cut short.
    pub truncated: bool,
    /// The folder it ran in.
    pub cwd: Option<String>,
    /// Start, in Unix milliseconds.
    pub started_at: i64,
    /// End, in Unix milliseconds.
    pub ended_at: i64,
    /// Exit status, when known.
    pub exit_code: Option<i32>,
    /// Bytes of output the command printed.
    pub output_size: u64,
}

/// Which exit statuses to include.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ExitFilter {
    /// Every block.
    #[default]
    Any,
    /// Exit status 0.
    Succeeded,
    /// A known, non-zero exit status.
    Failed,
}

/// A history search.
#[derive(Debug, Clone, Default)]
pub struct HistoryQuery<'a> {
    /// Words to find in the command or its output; the last word matches as a prefix.
    /// Empty: every block.
    pub text: &'a str,
    /// Only blocks run in this folder.
    pub cwd: Option<&'a str>,
    /// Only these exit statuses.
    pub exit: ExitFilter,
    /// Only blocks older than this id (the last id of the previous page).
    pub before: Option<i64>,
    /// Page size.
    pub limit: u32,
}

/// The FTS5 query for the user's words: each one quoted (so operators and punctuation are
/// literal), all required, the last one a prefix. `None` when there are no words. O(n).
fn fts_query(text: &str) -> Option<String> {
    let words: Vec<String> = text
        .split_whitespace()
        .map(|w| format!("\"{}\"", w.replace('"', "\"\"")))
        .collect();
    let (last, rest) = words.split_last()?;
    let mut query = rest.join(" ");
    if !query.is_empty() {
        query.push(' ');
    }
    query.push_str(last);
    query.push('*');
    Some(query)
}

impl Store {
    /// Records finished blocks in one transaction.
    ///
    /// # Errors
    /// Fails on a database error; nothing is written then.
    pub fn add_blocks(&self, blocks: &[NewBlock]) -> Result<()> {
        let mut conn = self.conn()?;
        let tx = conn.transaction()?;
        {
            let mut insert = tx.prepare_cached(
                "INSERT INTO blocks
                     (command, truncated, cwd, started_at, ended_at, exit_code, output, output_len, output_size)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            )?;
            for b in blocks {
                insert.execute(params![
                    b.command,
                    b.truncated,
                    b.cwd,
                    b.started_at,
                    b.ended_at,
                    b.exit_code,
                    b.output,
                    i64::try_from(b.output.len()).unwrap_or(i64::MAX),
                    i64::try_from(b.output_size).unwrap_or(i64::MAX),
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    /// Deletes the oldest blocks until at most `max_blocks` remain and their stored output
    /// totals at most `max_output` bytes. Returns how many were deleted.
    ///
    /// Complexity: O(n) to total the stored sizes, plus the deletes.
    ///
    /// # Errors
    /// Fails on a database error.
    pub fn prune_blocks(&self, max_blocks: u64, max_output: u64) -> Result<u64> {
        let mut conn = self.conn()?;
        let tx = conn.transaction()?;
        let (count, bytes): (i64, i64) = tx.query_row(
            "SELECT count(*), coalesce(sum(output_len), 0) FROM blocks",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let count = u64::try_from(count).unwrap_or(0);
        let mut over_bytes = u64::try_from(bytes).unwrap_or(0).saturating_sub(max_output);
        let mut over_count = count.saturating_sub(max_blocks);
        let mut deleted = 0;
        if over_count > 0 || over_bytes > 0 {
            let mut oldest = tx.prepare("SELECT id, output_len FROM blocks ORDER BY id")?;
            let mut rows = oldest.query([])?;
            let mut last = None;
            while over_count > 0 || over_bytes > 0 {
                let Some(row) = rows.next()? else { break };
                let len: i64 = row.get(1)?;
                last = Some(row.get::<_, i64>(0)?);
                over_count = over_count.saturating_sub(1);
                over_bytes = over_bytes.saturating_sub(u64::try_from(len).unwrap_or(0));
                deleted += 1;
            }
            drop(rows);
            drop(oldest);
            if let Some(last) = last {
                tx.execute("DELETE FROM blocks WHERE id <= ?1", [last])?;
            }
        }
        tx.commit()?;
        Ok(deleted)
    }

    /// Rewrites the database file without the space deleted rows left behind. Needs as much
    /// free disk as the data that stays, and blocks other queries meanwhile. O(file size).
    ///
    /// # Errors
    /// Fails on a database error, such as a full disk; the data is then unchanged.
    pub fn compact(&self) -> Result<()> {
        let conn = self.conn()?;
        // Deleted rows stay in the search index as tombstones until its parts are merged.
        conn.execute_batch("INSERT INTO blocks_fts (blocks_fts) VALUES ('optimize'); VACUUM")?;
        // The rewrite went through the WAL; fold it back in so both files shrink.
        conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))?;
        Ok(())
    }

    /// One page of history, newest first. With search words, only blocks whose command or
    /// output contains them.
    ///
    /// Complexity: an index walk from `before` for plain paging; with words, the FTS index
    /// lookup plus sorting its matches by id.
    ///
    /// # Errors
    /// Fails on a database error.
    pub fn search_blocks(&self, q: &HistoryQuery<'_>) -> Result<Vec<BlockRow>> {
        let mut sql = String::from(
            "SELECT b.id, b.command, b.truncated, b.cwd, b.started_at, b.ended_at, b.exit_code, b.output_size
             FROM blocks b",
        );
        let mut args: Vec<Value> = Vec::new();
        let mut filters: Vec<&str> = Vec::new();
        if let Some(fts) = fts_query(q.text) {
            sql.push_str(" JOIN blocks_fts f ON f.rowid = b.id");
            filters.push("blocks_fts MATCH ?");
            args.push(Value::Text(fts));
        }
        if let Some(before) = q.before {
            filters.push("b.id < ?");
            args.push(Value::Integer(before));
        }
        if let Some(cwd) = q.cwd {
            filters.push("b.cwd = ?");
            args.push(Value::Text(cwd.to_owned()));
        }
        match q.exit {
            ExitFilter::Any => {}
            ExitFilter::Succeeded => filters.push("b.exit_code = 0"),
            ExitFilter::Failed => filters.push("b.exit_code <> 0"),
        }
        if !filters.is_empty() {
            sql.push_str(" WHERE ");
            sql.push_str(&filters.join(" AND "));
        }
        sql.push_str(" ORDER BY b.id DESC LIMIT ?");
        args.push(Value::Integer(i64::from(q.limit)));
        let conn = self.conn()?;
        let mut stmt = conn.prepare_cached(&sql)?;
        let rows = stmt.query_map(params_from_iter(args), |r| {
            Ok(BlockRow {
                id: r.get(0)?,
                command: r.get(1)?,
                truncated: r.get(2)?,
                cwd: r.get(3)?,
                started_at: r.get(4)?,
                ended_at: r.get(5)?,
                exit_code: r.get(6)?,
                output_size: u64::try_from(r.get::<_, i64>(7)?).unwrap_or(0),
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Folders commands ran in, the last used first, with when that was (Unix milliseconds).
    ///
    /// Complexity: one walk over the `(cwd, id)` index, then `limit` lookups.
    ///
    /// # Errors
    /// Fails on a database error.
    pub fn recent_folders(&self, limit: u32) -> Result<Vec<(String, i64)>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare_cached(
            "SELECT b.cwd, b.ended_at FROM
                 (SELECT MAX(id) AS id FROM blocks WHERE cwd IS NOT NULL
                  GROUP BY cwd ORDER BY 1 DESC LIMIT ?1) last
             JOIN blocks b ON b.id = last.id ORDER BY b.id DESC",
        )?;
        let rows = stmt.query_map([limit], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// The saved output of one block.
    ///
    /// # Errors
    /// Fails on a database error.
    pub fn block_output(&self, id: i64) -> Result<Option<String>> {
        Ok(self
            .conn()?
            .query_row("SELECT output FROM blocks WHERE id = ?1", [id], |r| {
                r.get(0)
            })
            .optional()?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn block(command: &str, cwd: &str, exit: Option<i32>, output: &str) -> NewBlock {
        NewBlock {
            command: command.into(),
            truncated: command.ends_with('…'),
            cwd: Some(cwd.into()),
            started_at: 1_000,
            ended_at: 2_000,
            exit_code: exit,
            output: output.into(),
            output_size: output.len() as u64,
        }
    }

    fn sample() -> Store {
        let store = Store::open_in_memory().unwrap();
        store
            .add_blocks(&[
                block("git status", "/repo", Some(0), "On branch main"),
                block(
                    "cargo test",
                    "/repo",
                    Some(101),
                    "error[E0308]: mismatched types",
                ),
                block("ls -la", "/home", Some(0), "total 0"),
                block("make \"all\"", "/repo", None, ""),
            ])
            .unwrap();
        store
    }

    #[test]
    fn recent_folders_come_once_each_last_used_first() {
        let store = sample();
        assert_eq!(
            store.recent_folders(5).unwrap(),
            [("/repo".to_owned(), 2_000), ("/home".to_owned(), 2_000)]
        );
        store
            .add_blocks(&[block("pwd", "/home", Some(0), "")])
            .unwrap();
        let folders = store.recent_folders(1).unwrap();
        assert_eq!(folders, [("/home".to_owned(), 2_000)]);
    }

    fn commands(rows: &[BlockRow]) -> Vec<&str> {
        rows.iter().map(|r| r.command.as_str()).collect()
    }

    #[allow(clippy::needless_pass_by_value)] // struct-update syntax at every call site
    fn search(store: &Store, q: HistoryQuery<'_>) -> Vec<BlockRow> {
        store
            .search_blocks(&HistoryQuery { limit: 50, ..q })
            .unwrap()
    }

    #[test]
    fn newest_first_and_paged_by_id() {
        let store = sample();
        let all = search(&store, HistoryQuery::default());
        assert_eq!(
            commands(&all),
            ["make \"all\"", "ls -la", "cargo test", "git status"]
        );
        let page = store
            .search_blocks(&HistoryQuery {
                limit: 2,
                ..Default::default()
            })
            .unwrap();
        let next = search(
            &store,
            HistoryQuery {
                before: Some(page[1].id),
                ..Default::default()
            },
        );
        assert_eq!(commands(&next), ["cargo test", "git status"]);
    }

    #[test]
    fn words_match_command_or_output_and_the_last_word_is_a_prefix() {
        let store = sample();
        assert_eq!(
            commands(&search(
                &store,
                HistoryQuery {
                    text: "git sta",
                    ..Default::default()
                }
            )),
            ["git status"]
        );
        assert_eq!(
            commands(&search(
                &store,
                HistoryQuery {
                    text: "mismatched",
                    ..Default::default()
                }
            )),
            ["cargo test"]
        );
        assert_eq!(
            commands(&search(
                &store,
                HistoryQuery {
                    text: "\"all\" OR",
                    ..Default::default()
                }
            )),
            Vec::<&str>::new()
        );
        assert_eq!(
            commands(&search(
                &store,
                HistoryQuery {
                    text: "  ",
                    ..Default::default()
                }
            ))
            .len(),
            4
        );
    }

    #[test]
    fn folder_and_exit_filters() {
        let store = sample();
        let q = |cwd, exit| HistoryQuery {
            cwd,
            exit,
            ..Default::default()
        };
        assert_eq!(
            commands(&search(&store, q(Some("/home"), ExitFilter::Any))),
            ["ls -la"]
        );
        assert_eq!(
            commands(&search(&store, q(Some("/repo"), ExitFilter::Failed))),
            ["cargo test"]
        );
        assert_eq!(
            commands(&search(&store, q(None, ExitFilter::Succeeded))),
            ["ls -la", "git status"]
        );
    }

    #[test]
    fn output_is_fetched_on_demand() {
        let store = sample();
        let id = search(
            &store,
            HistoryQuery {
                text: "cargo",
                ..Default::default()
            },
        )[0]
        .id;
        assert_eq!(
            store.block_output(id).unwrap().as_deref(),
            Some("error[E0308]: mismatched types")
        );
        assert_eq!(store.block_output(9999).unwrap(), None);
        store
            .add_blocks(&[block("cat big…", "/w", Some(0), "")])
            .unwrap();
        let rows = search(&store, HistoryQuery::default());
        assert!(rows[0].truncated && !rows[1].truncated);
    }

    #[test]
    fn compacting_after_a_prune_shrinks_the_file() {
        let path = std::env::temp_dir().join(format!("lumen-compact-{}.db", std::process::id()));
        let store = Store::open(&path).unwrap();
        let output = "a line of build output\n".repeat(700);
        let blocks: Vec<_> = (0..200)
            .map(|i| NewBlock {
                command: format!("make {i}"),
                output: output.clone(),
                ..NewBlock::default()
            })
            .collect();
        store.add_blocks(&blocks).unwrap();
        store.compact().unwrap();
        let size = || std::fs::metadata(&path).unwrap().len();
        let before = size();
        store.prune_blocks(10, u64::MAX).unwrap();
        store.compact().unwrap();
        assert!(size() < before / 5, "{before} -> {}", size());
        let found = search(
            &store,
            HistoryQuery {
                text: "build",
                ..Default::default()
            },
        );
        assert_eq!(found.len(), 10, "search still works after the rewrite");
        drop(store);
        for end in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{end}", path.display()));
        }
    }

    #[test]
    fn pruning_removes_the_oldest_and_their_search_entries() {
        let store = sample();
        assert_eq!(store.prune_blocks(3, u64::MAX).unwrap(), 1);
        assert_eq!(
            search(
                &store,
                HistoryQuery {
                    text: "branch",
                    ..Default::default()
                }
            ),
            []
        );
        // "total 0" (7 bytes) is the only output left after dropping the 30-byte one.
        assert_eq!(store.prune_blocks(100, 10).unwrap(), 1);
        assert_eq!(
            commands(&search(&store, HistoryQuery::default())),
            ["make \"all\"", "ls -la"]
        );
        assert_eq!(store.prune_blocks(100, 10).unwrap(), 0);
    }
}
