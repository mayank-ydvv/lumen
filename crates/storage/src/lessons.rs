//! Lesson progress and practice days.

use crate::{Result, Store};
use rusqlite::params;

impl Store {
    /// Notes that the first `steps` steps of a lesson were done, and that today (local date)
    /// was a practice day. Going through a lesson again never takes progress away. O(log n).
    ///
    /// # Errors
    /// Fails on a database error.
    pub fn save_lesson_steps(&self, lesson: &str, steps: u32) -> Result<()> {
        let conn = self.conn()?;
        conn.execute(
            "INSERT INTO lesson_progress (lesson, steps) VALUES (?1, ?2)
             ON CONFLICT (lesson) DO UPDATE SET steps = max(steps, excluded.steps)",
            params![lesson, steps],
        )?;
        conn.execute(
            "INSERT OR IGNORE INTO practice_days (day) VALUES (date('now', 'localtime'))",
            [],
        )?;
        Ok(())
    }

    /// Lessons with the number of steps done.
    ///
    /// # Errors
    /// Fails on a database error.
    pub fn lesson_steps(&self) -> Result<Vec<(String, u32)>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare("SELECT lesson, steps FROM lesson_progress")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// How many days in a row had practice, up to today or yesterday: a streak isn't lost
    /// before the day is over. O(length of the streak).
    ///
    /// # Errors
    /// Fails on a database error.
    pub fn practice_streak(&self) -> Result<u32> {
        let today: String = self
            .conn()?
            .query_row("SELECT date('now', 'localtime')", [], |r| r.get(0))?;
        self.streak_at(&today)
    }

    fn streak_at(&self, today: &str) -> Result<u32> {
        let conn = self.conn()?;
        // Whole days: a Julian day starts at noon, so midnight is always `x.5`.
        let today: i64 = conn.query_row("SELECT CAST(julianday(?1) AS INTEGER)", [today], |r| {
            r.get(0)
        })?;
        let mut stmt = conn.prepare(
            "SELECT CAST(julianday(day) AS INTEGER) FROM practice_days ORDER BY day DESC",
        )?;
        let mut streak = 0;
        let mut expected = None;
        for day in stmt.query_map([], |r| r.get::<_, i64>(0))? {
            let day = day?;
            // Days after today: the clock was set back.
            if day > today {
                continue;
            }
            if day != expected.unwrap_or(day.max(today - 1)) {
                break;
            }
            streak += 1;
            expected = Some(day - 1);
        }
        Ok(streak)
    }
}

#[cfg(test)]
mod tests {
    use crate::Store;

    #[test]
    fn progress_only_grows() {
        let store = Store::open_in_memory().unwrap();
        assert_eq!(store.practice_streak().unwrap(), 0);
        store.save_lesson_steps("files", 3).unwrap();
        store.save_lesson_steps("files", 1).unwrap();
        store.save_lesson_steps("git", 2).unwrap();
        let mut steps = store.lesson_steps().unwrap();
        steps.sort();
        assert_eq!(steps, [("files".to_owned(), 3), ("git".to_owned(), 2)]);
        assert_eq!(store.practice_streak().unwrap(), 1);
    }

    #[test]
    fn a_streak_ends_after_a_day_without_practice() {
        let store = Store::open_in_memory().unwrap();
        for day in [
            "2026-02-26",
            "2026-02-27",
            "2026-02-28",
            "2026-03-01",
            "2026-02-20",
        ] {
            let conn = store.conn().unwrap();
            conn.execute("INSERT INTO practice_days (day) VALUES (?1)", [day])
                .unwrap();
        }
        let streak = |today: &str| store.streak_at(today).unwrap();
        assert_eq!(streak("2026-03-01"), 4);
        assert_eq!(streak("2026-03-02"), 4, "today isn't over");
        assert_eq!(streak("2026-03-03"), 0);
        assert_eq!(streak("2026-02-27"), 2, "the clock was set back");
    }
}
