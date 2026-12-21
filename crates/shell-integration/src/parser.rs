//! Streaming parser for shell-integration markers in terminal output.
//!
//! Finds OSC 133 (prompt / command marks), OSC 7 (working folder) and Lumen's private OSC 6973
//! (folder and Python environment) in a byte stream, removes them from what the terminal
//! draws, and reports them as [`ShellEvent`]s with their position in the remaining output.
//! Every other byte, including other OSC sequences, passes through unchanged.
//!
//! In a pane where Lumen injected its hooks ([`Trust::Nonce`]), only markers that carry that
//! pane's secret nonce count: printing a file that contains marker sequences can't fake a
//! command or a folder. Elsewhere ([`Trust::Plain`], e.g. SSH) the standard forms are accepted.

use serde::Serialize;
use specta::Type;

/// Lumen's private OSC number (folder and environment, always with the nonce).
const LUMEN_OSC: u32 = 6973;
/// Longest marker payload kept; the rest of an over-long marker is swallowed and the event
/// is marked truncated. Hooks also cap the command text well below this.
pub const MAX_MARKER: usize = 4096;
/// OSC numbers longer than this many digits are never ours.
const MAX_NUMBER_DIGITS: usize = 5;

const ESC: u8 = 0x1b;
const BEL: u8 = 0x07;
const CAN: u8 = 0x18;
const SUB: u8 = 0x1a;

/// Which markers a pane accepts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Trust {
    /// Lumen injected hooks with this nonce; markers without it are ignored (but still hidden).
    Nonce(String),
    /// No hooks of ours: standard OSC 133 / OSC 7 are accepted as they are.
    Plain,
}

/// A shell-integration event at a byte offset in the parsed output.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ShellEvent {
    /// Position in this chunk's output: the event happened after `offset` bytes.
    pub offset: u32,
    /// What happened.
    pub kind: EventKind,
}

/// The kinds of shell-integration event.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum EventKind {
    /// The prompt starts drawing (OSC 133;A).
    PromptStart,
    /// The prompt is drawn; the user types from here (OSC 133;B).
    InputStart,
    /// The user ran a command (OSC 133;C).
    CommandStart {
        /// The command line, when the shell sent it.
        command: Option<String>,
        /// The command line was cut short (longer than the marker limit).
        truncated: bool,
    },
    /// The command finished (OSC 133;D).
    CommandEnd {
        /// Its exit status, when known.
        exit: Option<i32>,
    },
    /// The shell's working folder.
    Cwd {
        /// Absolute path, as the shell spells it.
        path: String,
    },
    /// The active Python environment changed.
    Context {
        /// Name or path of the virtualenv / conda env; `None` when none is active.
        venv: Option<String>,
    },
}

/// The output of one [`Parser::feed`].
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Parsed {
    /// What the terminal should draw: the input with markers removed.
    pub data: Vec<u8>,
    /// Markers found, in order, with offsets into `data`.
    pub events: Vec<ShellEvent>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum State {
    Ground,
    /// Saw ESC; the next byte decides.
    Esc,
    /// Inside `ESC ]`, reading the OSC number to see whose it is.
    Number,
    /// Inside one of our markers, buffering its payload.
    Ours,
    /// Saw ESC inside our marker: `\` ends it, anything else aborts it.
    OursEsc,
    /// Inside someone else's OSC, copying it through.
    Pass,
    /// Saw ESC inside someone else's OSC.
    PassEsc,
}

/// Streaming marker parser for one pane. Keeps state between chunks, so markers split
/// across reads are found.
#[derive(Debug)]
pub struct Parser {
    trust: Trust,
    state: State,
    /// Payload of the OSC being read (number included), at most [`MAX_MARKER`] bytes.
    buf: Vec<u8>,
    truncated: bool,
}

impl Parser {
    /// A parser in the ground state.
    #[must_use]
    pub fn new(trust: Trust) -> Self {
        Self {
            trust,
            state: State::Ground,
            buf: Vec::with_capacity(MAX_MARKER),
            truncated: false,
        }
    }

    /// Parses the next chunk of output.
    ///
    /// Complexity: O(n) time; output bytes are copied in runs (`extend_from_slice`), and a
    /// chunk with no escape byte is returned without copying. Space: O(n) for the output plus
    /// the fixed marker buffer, reused across calls.
    pub fn feed(&mut self, input: Vec<u8>) -> Parsed {
        if self.state == State::Ground && !input.contains(&ESC) {
            return Parsed {
                data: input,
                events: Vec::new(),
            };
        }
        let mut out = Parsed {
            data: Vec::with_capacity(input.len()),
            events: Vec::new(),
        };
        let mut i = 0;
        while i < input.len() {
            if self.state == State::Ground {
                // Copy the run up to the next ESC in one go.
                let run = input[i..]
                    .iter()
                    .position(|&b| b == ESC)
                    .unwrap_or(input.len() - i);
                out.data.extend_from_slice(&input[i..i + run]);
                i += run;
                if i < input.len() {
                    self.state = State::Esc;
                    i += 1;
                }
                continue;
            }
            self.step(input[i], &mut out);
            i += 1;
        }
        out
    }

    /// One byte outside the ground state.
    fn step(&mut self, byte: u8, out: &mut Parsed) {
        match self.state {
            State::Ground => out.data.push(byte),
            State::Esc => {
                if byte == b']' {
                    self.buf.clear();
                    self.truncated = false;
                    self.state = State::Number;
                } else if byte == ESC {
                    out.data.push(ESC);
                } else {
                    out.data.extend_from_slice(&[ESC, byte]);
                    self.state = State::Ground;
                }
            }
            State::Number => {
                if byte.is_ascii_digit() && self.buf.len() < MAX_NUMBER_DIGITS {
                    self.buf.push(byte);
                } else if !byte.is_ascii_digit() && is_ours(&self.buf) {
                    self.state = State::Ours;
                    self.step(byte, out);
                } else {
                    out.data.extend_from_slice(&[ESC, b']']);
                    out.data.extend_from_slice(&self.buf);
                    self.state = State::Pass;
                    self.step(byte, out);
                }
            }
            State::Ours => match byte {
                BEL => self.finish(out),
                ESC => self.state = State::OursEsc,
                CAN | SUB => self.state = State::Ground, // aborted: drop it
                _ if self.buf.len() < MAX_MARKER => self.buf.push(byte),
                _ => self.truncated = true,
            },
            State::OursEsc => {
                if byte == b'\\' {
                    self.finish(out);
                } else {
                    // ESC aborts the marker and starts a new sequence.
                    self.state = State::Esc;
                    self.step(byte, out);
                }
            }
            State::Pass => match byte {
                BEL | CAN | SUB => {
                    out.data.push(byte);
                    self.state = State::Ground;
                }
                ESC => self.state = State::PassEsc,
                _ => out.data.push(byte),
            },
            State::PassEsc => {
                if byte == b'\\' {
                    out.data.extend_from_slice(&[ESC, b'\\']);
                    self.state = State::Ground;
                } else {
                    self.state = State::Esc;
                    self.step(byte, out);
                }
            }
        }
    }

    /// A complete marker: hide it, and report it if it is trusted.
    fn finish(&mut self, out: &mut Parsed) {
        self.state = State::Ground;
        let offset = u32::try_from(out.data.len()).unwrap_or(u32::MAX);
        if let Some(kind) = self.interpret() {
            out.events.push(ShellEvent { offset, kind });
        }
    }

    fn interpret(&self) -> Option<EventKind> {
        let text = String::from_utf8_lossy(&self.buf);
        let mut fields = text.split(';');
        let number: u32 = fields.next()?.parse().ok()?;
        let fields: Vec<&str> = fields.collect();
        let nonce = fields.iter().find_map(|f| f.strip_prefix("n="));
        let trusted = match &self.trust {
            Trust::Nonce(expected) => nonce == Some(expected.as_str()),
            Trust::Plain => true,
        };
        if !trusted {
            return None;
        }
        let value = |key: &str| {
            fields
                .iter()
                .find_map(|f| f.strip_prefix(key))
                .map(percent_decode)
        };
        match number {
            133 => match *fields.first()? {
                "A" => Some(EventKind::PromptStart),
                "B" => Some(EventKind::InputStart),
                // Without the nonce, any program's output could name a command that Re-run
                // or history would then offer: only Lumen's own hooks may say what ran.
                "C" => Some(EventKind::CommandStart {
                    command: match self.trust {
                        Trust::Nonce(_) => value("cmd="),
                        Trust::Plain => None,
                    },
                    truncated: self.truncated || fields.contains(&"t=1"),
                }),
                "D" => Some(EventKind::CommandEnd {
                    exit: fields.get(1).and_then(|f| f.parse().ok()),
                }),
                _ => None,
            },
            LUMEN_OSC => {
                if let Some(path) = value("cwd=") {
                    Some(EventKind::Cwd { path })
                } else {
                    value("venv=").map(|v| EventKind::Context {
                        venv: Some(v).filter(|v| !v.is_empty()),
                    })
                }
            }
            // OSC 7 can't carry a nonce, so panes with our hooks take the folder from OSC 6973.
            7 if self.trust == Trust::Plain => {
                file_url_path(fields.first()?).map(|path| EventKind::Cwd { path })
            }
            _ => None,
        }
    }
}

/// Is this OSC number one of ours (to hide and interpret)?
fn is_ours(number: &[u8]) -> bool {
    matches!(number, b"133" | b"7" | b"6973")
}

/// `%XX` decoding; invalid escapes are kept as written. Non-UTF-8 results are replaced
/// lossily. O(n).
fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = |b: u8| char::from(b).to_digit(16);
        if bytes[i] == b'%'
            && let (Some(hi), Some(lo)) = (
                bytes.get(i + 1).copied().and_then(hex),
                bytes.get(i + 2).copied().and_then(hex),
            )
        {
            out.push(u8::try_from(hi * 16 + lo).unwrap_or(b'?'));
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The path of a `file://host/path` URL (OSC 7), decoded. `file:///C:/x` gives `C:/x`.
fn file_url_path(url: &str) -> Option<String> {
    let rest = url.strip_prefix("file://")?;
    let path = percent_decode(&rest[rest.find('/')?..]);
    let bytes = path.as_bytes();
    let windows_drive =
        bytes.len() >= 3 && bytes[0] == b'/' && bytes[1].is_ascii_alphabetic() && bytes[2] == b':';
    Some(if windows_drive {
        path[1..].to_owned()
    } else {
        path
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const N: &str = "s3cr3t";

    fn nonce() -> Parser {
        Parser::new(Trust::Nonce(N.into()))
    }

    fn feed_all(parser: &mut Parser, chunks: &[&[u8]]) -> Parsed {
        let mut all = Parsed::default();
        for chunk in chunks {
            let base = u32::try_from(all.data.len()).unwrap();
            let mut p = parser.feed(chunk.to_vec());
            all.data.append(&mut p.data);
            all.events.extend(p.events.into_iter().map(|e| ShellEvent {
                offset: e.offset + base,
                ..e
            }));
        }
        all
    }

    fn stream() -> Vec<u8> {
        format!(
            "\x1b]133;A;n={N}\x07$ \x1b]133;B;n={N}\x07ls\r\n\x1b]133;C;n={N};cmd=ls%20-la\x07\
             \x1b[1;34mfile\x1b[0m\r\n\x1b]133;D;0;n={N}\x07\x1b]6973;n={N};cwd=/home/a%20b\x1b\\"
        )
        .into_bytes()
    }

    fn expected_events() -> Vec<EventKind> {
        vec![
            EventKind::PromptStart,
            EventKind::InputStart,
            EventKind::CommandStart {
                command: Some("ls -la".into()),
                truncated: false,
            },
            EventKind::CommandEnd { exit: Some(0) },
            EventKind::Cwd {
                path: "/home/a b".into(),
            },
        ]
    }

    #[test]
    fn markers_are_reported_at_their_offsets_and_hidden() {
        let parsed = nonce().feed(stream());
        let text = String::from_utf8(parsed.data.clone()).unwrap();
        assert_eq!(text, "$ ls\r\n\x1b[1;34mfile\x1b[0m\r\n");
        let kinds: Vec<_> = parsed.events.iter().map(|e| e.kind.clone()).collect();
        assert_eq!(kinds, expected_events());
        let offsets: Vec<_> = parsed.events.iter().map(|e| e.offset).collect();
        assert_eq!(offsets, [0, 2, 6, 23, 23]);
    }

    #[test]
    fn a_split_at_every_byte_gives_the_same_result() {
        let whole = nonce().feed(stream());
        let bytes = stream();
        for cut in 0..=bytes.len() {
            let split = feed_all(&mut nonce(), &[&bytes[..cut], &bytes[cut..]]);
            assert_eq!(split, whole, "split at {cut}");
        }
        let singles: Vec<&[u8]> = bytes.chunks(1).collect();
        assert_eq!(feed_all(&mut nonce(), &singles), whole);
    }

    #[test]
    fn markers_without_the_nonce_are_hidden_but_ignored() {
        let forged =
            b"a\x1b]133;C;cmd=rm\x07b\x1b]133;D;0;n=wrong\x07c\x1b]7;file://h/etc\x07d".to_vec();
        let parsed = nonce().feed(forged);
        assert_eq!(parsed.data, b"abcd");
        assert_eq!(parsed.events, []);
    }

    #[test]
    fn plain_panes_accept_standard_markers_and_osc_7_but_no_command_text() {
        let input = b"\x1b]133;A\x07\x1b]133;C;cmdline_url=make%20test\x07\x1b]133;D;2\x07\x1b]7;file://host/C:/Users/a%20b\x1b\\";
        let kinds: Vec<_> = Parser::new(Trust::Plain)
            .feed(input.to_vec())
            .events
            .into_iter()
            .map(|e| e.kind)
            .collect();
        assert_eq!(
            kinds,
            [
                EventKind::PromptStart,
                EventKind::CommandStart {
                    command: None,
                    truncated: false
                },
                EventKind::CommandEnd { exit: Some(2) },
                EventKind::Cwd {
                    path: "C:/Users/a b".into()
                },
            ]
        );
    }

    #[test]
    fn other_escape_sequences_pass_through_untouched() {
        let input = b"\x1b]0;title\x07\x1b]8;;https://x\x1b\\link\x1b]8;;\x1b\\\x1b[31mred\x1b\x1b[0m\x1b]1337;File=a\x07\x1b]13".to_vec();
        let mut parser = nonce();
        let parsed = parser.feed(input.clone());
        assert_eq!(parsed.events, []);
        // The trailing, unfinished "ESC ] 13" is held until we know whose OSC it is.
        let mut rest = parser.feed(b"38;x\x07".to_vec());
        let mut all = parsed.data;
        all.append(&mut rest.data);
        let mut expected = input;
        expected.extend_from_slice(b"38;x\x07");
        assert_eq!(all, expected);
    }

    #[test]
    fn an_over_long_command_is_truncated_not_leaked() {
        let long = "x".repeat(MAX_MARKER * 3);
        let input = format!("\x1b]133;C;n={N};cmd={long}\x07after").into_bytes();
        let parsed = nonce().feed(input);
        assert_eq!(parsed.data, b"after");
        let [
            ShellEvent {
                kind:
                    EventKind::CommandStart {
                        command: Some(cmd),
                        truncated: true,
                    },
                ..
            },
        ] = parsed.events.as_slice()
        else {
            panic!("expected one truncated command, got {:?}", parsed.events);
        };
        assert!(cmd.len() < MAX_MARKER && cmd.chars().all(|c| c == 'x'));
    }

    #[test]
    fn aborted_and_malformed_markers_never_break_the_stream() {
        let cases: &[&[u8]] = &[
            b"\x1b]133;A\x18rest",          // CAN aborts
            b"\x1b]133;A\x1b[31mrest",      // ESC starts something else
            b"\x1b]133;Z;n=s3cr3t\x07rest", // unknown letter
            b"\x1b]133\x07rest",            // no fields
            b"\x1b]6973;n=s3cr3t\x07rest",  // nothing to report
            b"\x1b]99999999;x\x07rest",     // huge number: not ours, passes
        ];
        for case in cases {
            let parsed = nonce().feed(case.to_vec());
            assert!(
                parsed.data.ends_with(b"rest"),
                "{:?}",
                String::from_utf8_lossy(case)
            );
            assert_eq!(parsed.events, []);
        }
        let passed = nonce().feed(b"\x1b]99999999;x\x07rest".to_vec());
        assert_eq!(passed.data, b"\x1b]99999999;x\x07rest");
    }

    #[test]
    fn exit_codes_and_environments() {
        let input = format!(
            "\x1b]133;D;n={N}\x07\x1b]133;D;-1;n={N}\x07\x1b]6973;n={N};venv=.venv\x07\x1b]6973;n={N};venv=\x07"
        );
        let kinds: Vec<_> = nonce()
            .feed(input.into_bytes())
            .events
            .into_iter()
            .map(|e| e.kind)
            .collect();
        assert_eq!(
            kinds,
            [
                EventKind::CommandEnd { exit: None },
                EventKind::CommandEnd { exit: Some(-1) },
                EventKind::Context {
                    venv: Some(".venv".into())
                },
                EventKind::Context { venv: None },
            ]
        );
    }

    #[test]
    fn plain_output_is_returned_without_copying() {
        let input = b"no escapes here\r\n".to_vec();
        let ptr = input.as_ptr();
        let parsed = nonce().feed(input);
        assert_eq!(parsed.data.as_ptr(), ptr);
    }

    #[test]
    fn percent_decoding_keeps_bad_escapes_and_handles_utf8() {
        assert_eq!(percent_decode("a%20b%zz%e2%9c%93%"), "a b%zz✓%");
    }
}
