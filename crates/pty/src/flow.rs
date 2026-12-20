//! Flow control between the PTY and the UI, based on bytes the UI has not yet rendered.

use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};

/// Above this many unacknowledged bytes, the batcher stops reading from the PTY.
pub const HIGH_WATER: usize = 1024 * 1024;

/// Once paused, reading resumes when unacknowledged bytes drop to this level.
pub const LOW_WATER: usize = 256 * 1024;

#[derive(Debug, Default)]
struct State {
    unacked: usize,
    closed: bool,
}

/// Counts bytes sent to the UI but not yet acknowledged, and blocks the producer while
/// the UI is too far behind (with hysteresis between [`HIGH_WATER`] and [`LOW_WATER`]).
///
/// While the producer is blocked it stops draining the PTY, so the child process blocks
/// on its own writes: memory stays bounded and no output is dropped.
#[derive(Debug, Default)]
pub struct FlowGate {
    state: Mutex<State>,
    resumed: Condvar,
}

impl FlowGate {
    /// Creates a gate with nothing outstanding.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Records `bytes` sent to the UI.
    pub fn add(&self, bytes: usize) {
        self.lock().unacked += bytes;
    }

    /// Records `bytes` the UI has rendered, waking the producer if it may resume.
    pub fn ack(&self, bytes: usize) {
        let mut state = self.lock();
        state.unacked = state.unacked.saturating_sub(bytes);
        if state.unacked <= LOW_WATER {
            self.resumed.notify_all();
        }
    }

    /// Bytes sent but not yet acknowledged.
    #[must_use]
    pub fn unacked(&self) -> usize {
        self.lock().unacked
    }

    /// Blocks while the UI is more than [`HIGH_WATER`] bytes behind, until it is back to
    /// [`LOW_WATER`] or the gate is closed. Returns `false` if the gate was closed.
    pub fn wait_for_capacity(&self) -> bool {
        let mut state = self.lock();
        if state.unacked > HIGH_WATER {
            while state.unacked > LOW_WATER && !state.closed {
                state = self
                    .resumed
                    .wait(state)
                    .unwrap_or_else(PoisonError::into_inner);
            }
        }
        !state.closed
    }

    /// Releases any waiting producer for good (the pane is closing).
    pub fn close(&self) {
        self.lock().closed = true;
        self.resumed.notify_all();
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::thread;
    use std::time::Duration;

    #[test]
    fn below_high_water_does_not_block() {
        let gate = FlowGate::new();
        gate.add(HIGH_WATER);
        assert!(gate.wait_for_capacity());
    }

    #[test]
    fn blocks_above_high_water_until_acked_to_low_water() {
        let gate = Arc::new(FlowGate::new());
        gate.add(HIGH_WATER + 1);
        let waiter = {
            let gate = Arc::clone(&gate);
            thread::spawn(move || gate.wait_for_capacity())
        };
        thread::sleep(Duration::from_millis(30));
        gate.ack(HIGH_WATER - LOW_WATER); // still above low water
        thread::sleep(Duration::from_millis(30));
        assert!(!waiter.is_finished());
        gate.ack(1);
        assert!(waiter.join().unwrap());
        assert_eq!(gate.unacked(), LOW_WATER);
    }

    #[test]
    fn close_releases_a_blocked_producer() {
        let gate = Arc::new(FlowGate::new());
        gate.add(HIGH_WATER * 2);
        let waiter = {
            let gate = Arc::clone(&gate);
            thread::spawn(move || gate.wait_for_capacity())
        };
        thread::sleep(Duration::from_millis(20));
        gate.close();
        assert!(!waiter.join().unwrap());
    }

    #[test]
    fn ack_never_underflows() {
        let gate = FlowGate::new();
        gate.add(10);
        gate.ack(100);
        assert_eq!(gate.unacked(), 0);
    }
}
