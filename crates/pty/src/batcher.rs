//! Output batching: turns a stream of PTY reads into few, well-sized UI updates.

use std::time::{Duration, Instant};

/// Longest time bytes wait in the batcher while output keeps arriving.
pub const FLUSH_INTERVAL: Duration = Duration::from_millis(8);

/// A batch is flushed as soon as it holds at least this many bytes.
pub const FLUSH_BYTES: usize = 64 * 1024;

/// Coalesces PTY output into batches, with a leading edge.
///
/// - The first bytes after a quiet period (no flush in the last [`FLUSH_INTERVAL`]) are
///   flushed at once, so a keystroke echo is not delayed.
/// - Bytes that follow within the interval are held and flushed together at the deadline,
///   or earlier once [`FLUSH_BYTES`] have built up.
///
/// The clock is passed in, so the logic is deterministic and testable.
///
/// Complexity: O(n) over the bytes pushed (each byte is copied once into the buffer);
/// O(1) amortised work per call. Memory: at most `FLUSH_BYTES` plus one pushed chunk.
#[derive(Debug)]
pub struct Batcher {
    buf: Vec<u8>,
    deadline: Option<Instant>,
    last_flush: Option<Instant>,
}

impl Default for Batcher {
    fn default() -> Self {
        Self::new()
    }
}

impl Batcher {
    /// Creates an empty batcher with no flush history (the first push flushes at once).
    #[must_use]
    pub fn new() -> Self {
        Self {
            buf: Vec::with_capacity(FLUSH_BYTES),
            deadline: None,
            last_flush: None,
        }
    }

    /// Adds `data` read at time `now`; returns a batch if one is due.
    pub fn push(&mut self, data: &[u8], now: Instant) -> Option<Vec<u8>> {
        if data.is_empty() {
            return None;
        }
        self.buf.extend_from_slice(data);
        let quiet = self
            .last_flush
            .is_none_or(|last| now.saturating_duration_since(last) >= FLUSH_INTERVAL);
        if (self.deadline.is_none() && quiet) || self.buf.len() >= FLUSH_BYTES {
            return Some(self.flush(now));
        }
        if self.deadline.is_none() {
            // Not quiet: hold the bytes until one interval after the previous flush.
            self.deadline = self.last_flush.map(|last| last + FLUSH_INTERVAL);
        }
        None
    }

    /// Returns the held batch if its deadline has passed by `now`.
    pub fn poll(&mut self, now: Instant) -> Option<Vec<u8>> {
        match self.deadline {
            Some(deadline) if now >= deadline => Some(self.flush(now)),
            _ => None,
        }
    }

    /// When the held batch is due, if any bytes are held.
    #[must_use]
    pub fn deadline(&self) -> Option<Instant> {
        self.deadline
    }

    /// Takes whatever is held, regardless of deadlines (used when the stream ends).
    pub fn drain(&mut self) -> Option<Vec<u8>> {
        if self.buf.is_empty() {
            None
        } else {
            Some(std::mem::take(&mut self.buf))
        }
    }

    fn flush(&mut self, now: Instant) -> Vec<u8> {
        self.deadline = None;
        self.last_flush = Some(now);
        std::mem::replace(&mut self.buf, Vec::with_capacity(FLUSH_BYTES))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ms(n: u64) -> Duration {
        Duration::from_millis(n)
    }

    #[test]
    fn first_chunk_after_quiet_period_flushes_immediately() {
        let t0 = Instant::now();
        let mut b = Batcher::new();
        assert_eq!(b.push(b"a", t0), Some(b"a".to_vec()));
        assert_eq!(b.push(b"b", t0 + ms(20)), Some(b"b".to_vec()));
    }

    #[test]
    fn chunks_inside_the_window_are_merged_until_the_deadline() {
        let t0 = Instant::now();
        let mut b = Batcher::new();
        assert!(b.push(b"a", t0).is_some());
        assert_eq!(b.push(b"b", t0 + ms(1)), None);
        assert_eq!(b.push(b"c", t0 + ms(3)), None);
        assert_eq!(b.deadline(), Some(t0 + FLUSH_INTERVAL));
        assert_eq!(b.poll(t0 + ms(7)), None);
        assert_eq!(b.poll(t0 + ms(8)), Some(b"bc".to_vec()));
        assert_eq!(b.deadline(), None);
    }

    #[test]
    fn a_full_batch_flushes_before_the_deadline() {
        let t0 = Instant::now();
        let mut b = Batcher::new();
        assert!(b.push(b"x", t0).is_some());
        let half = vec![7u8; FLUSH_BYTES / 2];
        assert_eq!(b.push(&half, t0 + ms(1)), None);
        let flushed = b.push(&half, t0 + ms(2)).expect("full batch flushes");
        assert_eq!(flushed.len(), FLUSH_BYTES);
        assert_eq!(b.deadline(), None);
    }

    #[test]
    fn a_steady_flood_flushes_about_once_per_interval() {
        let t0 = Instant::now();
        let mut b = Batcher::new();
        let mut flushes = 0;
        for i in 0..100u64 {
            let now = t0 + ms(i);
            if b.poll(now).is_some() {
                flushes += 1;
            }
            if b.push(b"0123456789", now).is_some() {
                flushes += 1;
            }
        }
        // 100 ms of 1 kB/ms output: one leading flush plus one per 8 ms window.
        assert!((12..=14).contains(&flushes), "flushes = {flushes}");
    }

    #[test]
    fn drain_returns_held_bytes_and_empty_input_is_ignored() {
        let t0 = Instant::now();
        let mut b = Batcher::new();
        assert_eq!(b.push(b"", t0), None);
        assert!(b.push(b"a", t0).is_some());
        assert_eq!(b.push(b"b", t0 + ms(1)), None);
        assert_eq!(b.drain(), Some(b"b".to_vec()));
        assert_eq!(b.drain(), None);
    }
}
