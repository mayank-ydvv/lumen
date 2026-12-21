//! A plain-text copy of each pane's output, for searching across tabs.
//!
//! The batcher hands each batch to [`MirrorHub::feed`], which only tries to queue a copy and
//! never waits: if the mirror falls behind, that batch is skipped in the copy (the terminal
//! itself is unaffected). One shared thread strips escape sequences with `vte`, ignores
//! full-screen programs (the alternate screen: vim, less, htop) and keeps the last
//! [`MIRROR_BYTES`] of text per pane.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, SyncSender, TrySendError, sync_channel};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::thread;

use regex::{Regex, RegexBuilder};
use vte::{Params, Parser, Perform};

use crate::PaneId;

/// Text kept per pane; the oldest lines go first.
pub const MIRROR_BYTES: usize = 2 * 1024 * 1024;
/// Longest line kept; the rest of a longer line is dropped.
const MAX_LINE: usize = 4096;
/// Batches waiting for the mirror thread (each at most 64 KB).
const QUEUE: usize = 256;

/// Search options, as in the find bar.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct MatchOptions {
    /// Match upper and lower case exactly.
    pub case_sensitive: bool,
    /// Only whole words.
    pub whole_word: bool,
    /// Treat the query as a regular expression.
    pub regex: bool,
}

/// Builds the matcher for a query. Regex size is capped so a hostile pattern can't use
/// unbounded memory; the `regex` crate guarantees linear-time matching.
///
/// # Errors
/// When `regex` is set and the pattern is invalid or too large.
pub fn matcher(query: &str, opts: MatchOptions) -> Result<Regex, regex::Error> {
    let body = if opts.regex {
        query.to_owned()
    } else {
        regex::escape(query)
    };
    let pattern = if opts.whole_word {
        format!(r"\b(?:{body})\b")
    } else {
        body
    };
    RegexBuilder::new(&pattern)
        .case_insensitive(!opts.case_sensitive)
        .size_limit(1 << 20)
        .build()
}

/// One matching line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hit {
    /// The pane it was printed in.
    pub pane: PaneId,
    /// The line, without colours.
    pub line: String,
    /// How many lines above the newest one it is (0 = the last line printed).
    pub lines_ago: usize,
}

/// Memory a stored line costs beyond its text (the `String` header in the deque).
const LINE_OVERHEAD: usize = std::mem::size_of::<String>();

fn cost(line: &str) -> usize {
    line.len() + LINE_OVERHEAD
}

/// The text side of a terminal: what was printed, line by line.
#[derive(Debug)]
struct Text {
    lines: VecDeque<String>,
    bytes: usize,
    current: String,
    /// A carriage return without a newline: the next character starts the line again
    /// (progress bars redraw this way).
    overwrite: bool,
    /// A full-screen program is running; its screen isn't history.
    alt: bool,
    cap: usize,
}

impl Text {
    fn new(cap: usize) -> Self {
        Self {
            lines: VecDeque::new(),
            bytes: 0,
            current: String::new(),
            overwrite: false,
            alt: false,
            cap,
        }
    }

    /// Amortised O(1): each line is pushed and popped once. Each line is charged its text plus
    /// [`LINE_OVERHEAD`], so floods of empty or short lines stay within the cap too.
    fn end_line(&mut self) {
        let mut line = std::mem::take(&mut self.current);
        line.shrink_to_fit();
        self.bytes += cost(&line);
        self.lines.push_back(line);
        while self.bytes > self.cap {
            match self.lines.pop_front() {
                Some(old) => self.bytes -= cost(&old),
                None => break,
            }
        }
    }
}

impl Perform for Text {
    fn print(&mut self, c: char) {
        if self.alt {
            return;
        }
        if self.overwrite {
            self.current.clear();
            self.overwrite = false;
        }
        if self.current.len() < MAX_LINE {
            self.current.push(c);
        }
    }

    fn execute(&mut self, byte: u8) {
        if self.alt {
            return;
        }
        match byte {
            b'\n' => {
                self.overwrite = false;
                self.end_line();
            }
            b'\r' => self.overwrite = true,
            b'\t' => self.print(' '),
            _ => {}
        }
    }

    fn csi_dispatch(&mut self, params: &Params, intermediates: &[u8], _ignore: bool, action: char) {
        if intermediates != b"?" || !matches!(action, 'h' | 'l') {
            return;
        }
        // DECSET/DECRST 47, 1047, 1049: the alternate screen.
        if params
            .iter()
            .any(|p| matches!(p.first(), Some(47 | 1047 | 1049)))
        {
            let entering = action == 'h';
            if entering && !self.current.is_empty() && !self.overwrite {
                self.end_line();
            }
            self.alt = entering;
            self.overwrite = false;
            self.current.clear();
        }
    }
}

/// One pane's mirror: a parser plus its text.
struct Mirror {
    parser: Parser,
    text: Text,
}

impl Mirror {
    fn new(cap: usize) -> Self {
        Self {
            parser: Parser::new(),
            text: Text::new(cap),
        }
    }

    /// After lost output: start a fresh line outside full-screen mode.
    fn resync(&mut self) {
        self.parser = Parser::new();
        self.text.alt = false;
        self.text.overwrite = false;
        self.text.current.clear();
    }

    /// O(n) in the bytes fed.
    fn feed(&mut self, bytes: &[u8]) {
        self.parser.advance(&mut self.text, bytes);
    }

    /// Newest first: the line being written, then finished lines.
    fn lines_newest_first(&self) -> impl Iterator<Item = &str> {
        let current = (!self.text.current.is_empty()).then_some(self.text.current.as_str());
        current
            .into_iter()
            .chain(self.text.lines.iter().rev().map(String::as_str))
    }
}

enum Msg {
    Data(PaneId, Vec<u8>),
    /// Answered once everything queued before it is mirrored.
    Flush(SyncSender<()>),
}

#[derive(Default)]
struct Shared {
    /// Each pane has its own lock, so a search or a busy pane never holds up the others.
    mirrors: Mutex<HashMap<PaneId, Arc<Mutex<Mirror>>>>,
    sender: OnceLock<SyncSender<Msg>>,
    /// Batches skipped because the mirror fell behind (diagnostics).
    skipped: AtomicU64,
    /// Panes that lost a batch since their last one was mirrored. Their full-screen state is
    /// unknown, so it is reset: a missed "leave full screen" must not hide the pane from search.
    lost: Mutex<HashSet<PaneId>>,
    any_lost: AtomicBool,
}

/// Every pane's text mirror and the one thread that fills them. Cheap to clone.
#[derive(Clone, Default)]
pub struct MirrorHub {
    shared: Arc<Shared>,
}

impl std::fmt::Debug for MirrorHub {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MirrorHub")
            .field("skipped", &self.skipped())
            .finish_non_exhaustive()
    }
}

impl MirrorHub {
    /// Starts mirroring a pane (with the default size cap).
    pub fn open(&self, pane: PaneId) {
        self.open_with_cap(pane, MIRROR_BYTES);
    }

    fn open_with_cap(&self, pane: PaneId, cap: usize) {
        self.map()
            .insert(pane, Arc::new(Mutex::new(Mirror::new(cap))));
    }

    /// Forgets a pane's text.
    pub fn close(&self, pane: PaneId) {
        self.map().remove(&pane);
    }

    /// Queues a copy of a batch. Never blocks: a full queue skips the batch.
    pub fn feed(&self, pane: PaneId, bytes: &[u8]) {
        if let Err(TrySendError::Full(_)) = self.sender().try_send(Msg::Data(pane, bytes.to_vec()))
        {
            self.shared.skipped.fetch_add(1, Ordering::Relaxed);
            lock_one(&self.shared.lost).insert(pane);
            self.shared.any_lost.store(true, Ordering::Release);
        }
    }

    /// Batches skipped so far because the mirror fell behind.
    #[must_use]
    pub fn skipped(&self) -> u64 {
        self.shared.skipped.load(Ordering::Relaxed)
    }

    /// Matching lines, newest first within each pane, at most `per_pane` per pane and `limit`
    /// in all. O(total mirrored text).
    #[must_use]
    pub fn search(&self, re: &Regex, per_pane: usize, limit: usize) -> Vec<Hit> {
        // Snapshot the pane list, then lock one pane at a time.
        let mut panes: Vec<(PaneId, Arc<Mutex<Mirror>>)> = self
            .map()
            .iter()
            .map(|(id, m)| (*id, Arc::clone(m)))
            .collect();
        panes.sort_unstable_by_key(|(id, _)| *id);
        let mut hits = Vec::new();
        for (pane, mirror) in panes {
            let mirror = lock_one(&mirror);
            let found = mirror
                .lines_newest_first()
                .enumerate()
                .filter(|(_, line)| re.is_match(line))
                .take(per_pane.min(limit - hits.len()))
                .map(|(lines_ago, line)| Hit {
                    pane,
                    line: line.to_owned(),
                    lines_ago,
                });
            hits.extend(found);
            if hits.len() >= limit {
                break;
            }
        }
        hits
    }

    /// Waits until every batch queued so far is mirrored (tests and benchmarks).
    pub fn flush(&self) {
        let (tx, rx) = sync_channel(1);
        if self.sender().send(Msg::Flush(tx)).is_ok() {
            let _ = rx.recv();
        }
    }

    fn sender(&self) -> &SyncSender<Msg> {
        let shared = Arc::clone(&self.shared);
        self.shared.sender.get_or_init(move || {
            let (tx, rx) = sync_channel(QUEUE);
            let weak = Arc::downgrade(&shared);
            drop(shared);
            // If the thread can't start, sends fail and the mirror simply stays empty.
            let _ = thread::Builder::new()
                .name("pty-mirror".to_owned())
                .spawn(move || mirror_loop(&rx, &weak));
            tx
        })
    }

    fn map(&self) -> MutexGuard<'_, HashMap<PaneId, Arc<Mutex<Mirror>>>> {
        lock_one(&self.shared.mirrors)
    }
}

fn lock_one<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

fn mirror_loop(rx: &Receiver<Msg>, shared: &std::sync::Weak<Shared>) {
    while let Ok(msg) = rx.recv() {
        match msg {
            Msg::Data(pane, bytes) => {
                let Some(shared) = shared.upgrade() else {
                    return;
                };
                // Output of a pane that was closed meanwhile is dropped. The map lock is
                // released before parsing.
                let resync = shared.any_lost.load(Ordering::Acquire) && {
                    let mut lost = lock_one(&shared.lost);
                    let was_lost = lost.remove(&pane);
                    shared.any_lost.store(!lost.is_empty(), Ordering::Release);
                    was_lost
                };
                let mirror = lock_one(&shared.mirrors).get(&pane).map(Arc::clone);
                if let Some(mirror) = mirror {
                    let mut mirror = lock_one(&mirror);
                    if resync {
                        mirror.resync();
                    }
                    mirror.feed(&bytes);
                }
            }
            Msg::Flush(done) => {
                let _ = done.send(());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text_of(bytes: &[u8]) -> Vec<String> {
        let mut m = Mirror::new(MIRROR_BYTES);
        m.feed(bytes);
        let mut lines: Vec<String> = m.lines_newest_first().map(str::to_owned).collect();
        lines.reverse();
        lines
    }

    #[test]
    fn strips_colours_and_splits_lines() {
        assert_eq!(
            text_of(b"\x1b[1;31merror\x1b[0m: oops\r\nnext line\r\n$ "),
            ["error: oops", "next line", "$ "]
        );
    }

    #[test]
    fn carriage_return_redraws_the_line() {
        assert_eq!(text_of(b"10%\r50%\r100%\r\ndone\n"), ["100%", "done"]);
    }

    #[test]
    fn full_screen_programs_are_not_history() {
        let out = text_of(b"$ vim\r\n\x1b[?1049h\x1b[Hsecret buffer\r\n~\r\n\x1b[?1049l$ ls\r\n");
        assert_eq!(out, ["$ vim", "$ ls"]);
    }

    #[test]
    fn keeps_only_the_newest_text_within_the_cap() {
        let cap = 2 * cost("aaaa");
        let mut m = Mirror::new(cap);
        m.feed(b"aaaa\nbbbb\ncccc\n");
        let lines: Vec<&str> = m.lines_newest_first().collect();
        assert_eq!(lines, ["cccc", "bbbb"]);
        assert!(m.text.bytes <= cap);
    }

    #[test]
    fn floods_of_empty_lines_stay_within_the_cap() {
        let cap = 64 * 1024;
        let mut m = Mirror::new(cap);
        m.feed(&vec![b'\n'; 1_000_000]);
        assert!(m.text.bytes <= cap);
        assert!(m.text.lines.len() <= cap / LINE_OVERHEAD);
    }

    #[test]
    fn resync_leaves_full_screen_mode() {
        let mut m = Mirror::new(MIRROR_BYTES);
        m.feed(b"\x1b[?1049hscreen");
        m.resync();
        m.feed(b"after\n");
        assert_eq!(m.lines_newest_first().collect::<Vec<_>>(), ["after"]);
    }

    #[test]
    fn long_lines_are_truncated() {
        let long = vec![b'x'; MAX_LINE * 2];
        assert_eq!(text_of(&long)[0].len(), MAX_LINE);
    }

    #[test]
    fn matcher_handles_plain_case_word_and_regex() {
        let plain = matcher("a.b", MatchOptions::default()).unwrap();
        assert!(plain.is_match("xA.Bx") && !plain.is_match("aXb"));
        let case = matcher(
            "Err",
            MatchOptions {
                case_sensitive: true,
                ..Default::default()
            },
        )
        .unwrap();
        assert!(case.is_match("Err") && !case.is_match("err"));
        let word = matcher(
            "cat",
            MatchOptions {
                whole_word: true,
                ..Default::default()
            },
        )
        .unwrap();
        assert!(word.is_match("a cat!") && !word.is_match("concat"));
        let re = matcher(
            r"exit \d+",
            MatchOptions {
                regex: true,
                ..Default::default()
            },
        )
        .unwrap();
        assert!(re.is_match("exit 127"));
        assert!(
            matcher(
                "(",
                MatchOptions {
                    regex: true,
                    ..Default::default()
                }
            )
            .is_err()
        );
    }

    #[test]
    fn hub_mirrors_open_panes_and_searches_newest_first() {
        let hub = MirrorHub::default();
        hub.open(1);
        hub.open(2);
        hub.feed(1, b"build ok\r\nerror: first\r\nerror: second\r\n");
        hub.feed(2, b"\x1b[31merror\x1b[0m in pane two\r\n");
        hub.feed(3, b"error: never opened\r\n");
        hub.flush();
        let re = matcher("error", MatchOptions::default()).unwrap();
        let hits = hub.search(&re, 10, 10);
        let got: Vec<(PaneId, &str, usize)> = hits
            .iter()
            .map(|h| (h.pane, h.line.as_str(), h.lines_ago))
            .collect();
        assert_eq!(
            got,
            [
                (1, "error: second", 0),
                (1, "error: first", 1),
                (2, "error in pane two", 0)
            ]
        );
        assert_eq!(hub.search(&re, 1, 10).len(), 2);
        assert_eq!(hub.search(&re, 10, 2).len(), 2);
        hub.close(1);
        assert_eq!(hub.search(&re, 10, 10).len(), 1);
    }
}
