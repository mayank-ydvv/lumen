//! Terminal output to plain text, for history and search.

use vte::{Params, Parser, Perform};

/// The text a terminal would show for `bytes`, line by line: escape sequences dropped, a
/// carriage return starts its line again (progress bars keep only their last state), and
/// full-screen programs (alternate screen) are left out. Invalid UTF-8 becomes U+FFFD.
///
/// Complexity: O(n) time; O(n) space for the result.
#[must_use]
pub fn plain_text(bytes: &[u8]) -> String {
    let mut text = Text::default();
    let mut parser = Parser::new();
    parser.advance(&mut text, bytes);
    text.end_line(false);
    text.out
}

#[derive(Default)]
struct Text {
    out: String,
    line: String,
    overwrite: bool,
    alt: bool,
}

impl Text {
    fn end_line(&mut self, newline: bool) {
        self.out.push_str(self.line.trim_end());
        self.line.clear();
        if newline {
            self.out.push('\n');
        }
    }
}

impl Perform for Text {
    fn print(&mut self, c: char) {
        if self.alt {
            return;
        }
        if self.overwrite {
            self.line.clear();
            self.overwrite = false;
        }
        self.line.push(c);
    }

    fn execute(&mut self, byte: u8) {
        if self.alt {
            return;
        }
        match byte {
            b'\n' => {
                self.overwrite = false;
                self.end_line(true);
            }
            b'\r' => self.overwrite = true,
            b'\t' => self.print('\t'),
            _ => {}
        }
    }

    fn csi_dispatch(&mut self, params: &Params, intermediates: &[u8], _ignore: bool, action: char) {
        if intermediates == b"?"
            && matches!(action, 'h' | 'l')
            && params
                .iter()
                .any(|p| matches!(p.first(), Some(47 | 1047 | 1049)))
        {
            self.alt = action == 'h';
            self.overwrite = false;
            self.line.clear();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::plain_text;

    #[test]
    fn escapes_go_progress_bars_keep_their_last_state() {
        let raw = b"\x1b[1;31merror\x1b[0m: oops\r\n 10%\r 50%\r100%\r\ndone";
        assert_eq!(plain_text(raw), "error: oops\n100%\ndone");
    }

    #[test]
    fn full_screen_programs_are_left_out() {
        let raw = b"before\r\n\x1b[?1049hTUI SCREEN\x1b[?1049lafter\r\n";
        assert_eq!(plain_text(raw), "before\nafter\n");
    }

    #[test]
    fn broken_utf8_and_cut_sequences_are_harmless() {
        assert_eq!(plain_text(b"ok \xff\x1b[3"), "ok \u{fffd}");
    }
}
