//! Saved workflows, as JSON documents.

use crate::{Result, Store};
use rusqlite::{OptionalExtension, params};
use serde::{Serialize, de::DeserializeOwned};

impl Store {
    /// All workflows with their ids, by name. O(n log n).
    ///
    /// # Errors
    /// Fails on a database error or a document that isn't a `T`.
    pub fn workflows<T: DeserializeOwned>(&self) -> Result<Vec<(i64, T)>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, value FROM workflows ORDER BY value ->> 'name' COLLATE NOCASE, id",
        )?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get::<_, String>(1)?)))?;
        let mut out = Vec::new();
        for row in rows {
            let (id, text) = row?;
            out.push((id, serde_json::from_str(&text)?));
        }
        Ok(out)
    }

    /// Saves a workflow over `id`, or as a new one when there is none with that id. Returns
    /// its id. O(log n).
    ///
    /// # Errors
    /// Fails on a database error.
    pub fn save_workflow<T: Serialize>(&self, id: Option<i64>, workflow: &T) -> Result<i64> {
        let text = serde_json::to_string(workflow)?;
        let conn = self.conn()?;
        if let Some(id) = id {
            let done = conn
                .query_row(
                    "UPDATE workflows SET value = ?2 WHERE id = ?1 RETURNING id",
                    params![id, text],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(id) = done {
                return Ok(id);
            }
        }
        conn.execute("INSERT INTO workflows (value) VALUES (?1)", [text])?;
        Ok(conn.last_insert_rowid())
    }

    /// Deletes a workflow; no error if it is gone already.
    ///
    /// # Errors
    /// Fails on a database error.
    pub fn delete_workflow(&self, id: i64) -> Result<()> {
        self.conn()?
            .execute("DELETE FROM workflows WHERE id = ?1", [id])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use crate::Store;
    use serde_json::{Value, json};

    #[test]
    fn workflows_are_saved_replaced_and_deleted() {
        let store = Store::open_in_memory().unwrap();
        let b = store.save_workflow(None, &json!({"name": "b"})).unwrap();
        let a = store.save_workflow(None, &json!({"name": "A"})).unwrap();
        assert_eq!(
            store.save_workflow(Some(b), &json!({"name": "c"})).unwrap(),
            b
        );
        let all = store.workflows::<Value>().unwrap();
        assert_eq!(all, [(a, json!({"name": "A"})), (b, json!({"name": "c"}))]);
        store.delete_workflow(a).unwrap();
        // Edited while another window deleted it: kept, as a new one.
        let again = store.save_workflow(Some(a), &json!({"name": "A"})).unwrap();
        assert_eq!(store.workflows::<Value>().unwrap().len(), 2);
        assert_ne!(again, a);
    }
}
