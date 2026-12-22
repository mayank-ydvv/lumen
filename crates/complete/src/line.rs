//! Splits a half-typed command line, up to the cursor, into words.

/// Words that run another command: what follows is completed as a command of its own.
const WRAPPERS: [&str; 19] = [
    "sudo", "doas", "time", "env", "nohup", "nice", "xargs", "command", "builtin", "exec", "if",
    "then", "else", "elif", "do", "while", "until", "and", "!",
];

/// The word at the cursor and the words before it, in the command the cursor is in.
// Independent facts about one word, not a state machine.
#[allow(clippy::struct_excessive_bools)]
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Line {
    /// Finished words before it, without quotes. The first is the program.
    pub words: Vec<String>,
    /// The word being typed, without quotes; may be empty.
    pub word: String,
    /// Byte offset where that word's text starts (after an opening quote).
    pub start: usize,
    /// Byte offset just after its last `/` (or `\` in `PowerShell`), else `start`.
    pub name_start: usize,
    /// The quote the cursor is inside.
    pub quote: Option<char>,
    /// It holds a variable, a substitution or a pattern, so its text isn't known.
    pub dynamic: bool,
    /// Its last part mixes quoted and plain text, so it can't be replaced by itself.
    pub mixed: bool,
    /// The same for the whole word.
    pub mixed_word: bool,
    /// It is the file of a redirection (`> file`).
    pub redirect: bool,
}

/// Reads the state of one word and one command at a time.
#[derive(Default)]
struct Reader {
    line: Line,
    /// Inside a word (it may still be empty, as in `''`).
    open: bool,
    /// After `)`: what comes next isn't a plain command.
    lost: bool,
}

impl Reader {
    fn begin(&mut self, at: usize) {
        if !self.open {
            self.open = true;
            self.line.start = at;
            self.line.name_start = at;
        }
    }

    fn push(&mut self, c: char, at: usize, separator: bool) {
        self.begin(at);
        self.line.word.push(c);
        if separator {
            self.line.name_start = at + c.len_utf8();
            self.line.mixed = false;
        }
    }

    fn end_word(&mut self) {
        if self.open {
            let word = std::mem::take(&mut self.line.word);
            if !self.line.redirect {
                self.line.words.push(word);
            }
            self.line.redirect = false;
        }
        self.open = false;
        self.line.dynamic = false;
        self.line.mixed = false;
        self.line.mixed_word = false;
    }

    fn end_command(&mut self) {
        self.line = Line::default();
        self.open = false;
        self.lost = false;
    }
}

/// The command the cursor is in, at the end of `text`; `None` in a comment or where Lumen
/// can't tell. `powershell`: its escape character is `` ` ``. O(n).
pub fn parse(text: &str, powershell: bool) -> Option<Line> {
    let escape = if powershell { '`' } else { '\\' };
    let mut r = Reader::default();
    let mut chars = text.char_indices().peekable();
    while let Some((at, c)) = chars.next() {
        let next = at + c.len_utf8();
        if let Some(quote) = r.line.quote {
            if c == quote {
                r.line.quote = None;
                r.line.mixed = true;
                r.line.mixed_word = true;
            } else if c == escape && quote == '"' {
                if let Some((at, c)) = chars.next() {
                    r.push(c, at, false);
                }
            } else {
                r.line.dynamic |= quote == '"' && matches!(c, '$' | '`');
                r.push(c, at, c == '/' || (powershell && c == '\\'));
            }
            continue;
        }
        match c {
            _ if c == escape => match chars.next() {
                Some((_, '\n')) => {} // a line that goes on
                Some((_, c)) => r.push(c, at, false),
                None => return None, // half an escape
            },
            '\'' | '"' => {
                r.line.quote = Some(c);
                if r.open {
                    // `dir/"na`: the name starts after the quote; `na"me` has two halves.
                    r.line.mixed |= r.line.name_start != at;
                    r.line.mixed_word = true;
                    r.line.name_start = next;
                }
                r.begin(next);
            }
            ' ' | '\t' => r.end_word(),
            '&' if r.line.redirect => {} // 2>&1
            '\n' | ';' | '|' | '(' | '`' | '&' => r.end_command(),
            '{' if !r.open => r.end_command(),
            ')' | '}' if !r.open || c == ')' => {
                r.end_command();
                r.lost = true;
            }
            '<' | '>' => {
                // `2>`: the number belongs to the redirection.
                if r.open && r.line.word.bytes().all(|b| b.is_ascii_digit()) {
                    r.line.word.clear();
                    r.open = false;
                }
                r.end_word();
                r.line.redirect = true;
            }
            '#' if !r.open => {
                // A comment runs to the end of its line.
                if !chars.by_ref().any(|(_, c)| c == '\n') {
                    return None;
                }
                r.end_command();
            }
            _ => {
                r.line.dynamic |= matches!(c, '$' | '*' | '?' | '[' | '{');
                r.push(c, at, c == '/' || (powershell && c == '\\'));
            }
        }
    }
    if r.lost {
        return None;
    }
    r.begin(text.len());
    let mut line = r.line;
    unwrap_command(&mut line);
    Some(line)
}

/// The file name of the program a command line starts with, for showing without the rest of
/// the line; `None` when it isn't plain. O(n).
#[must_use]
pub fn program_name(command: &str) -> Option<String> {
    let first = command.split([';', '|', '&', '\n', '(']).next()?;
    let line = parse(&format!("{first} "), cfg!(windows))?;
    if line.quote.is_some() {
        return None;
    }
    let name = line.words.first()?.rsplit(['/', '\\']).next()?;
    let plain = |c: char| c.is_alphanumeric() || matches!(c, '.' | '_' | '-' | '+');
    let fits = !name.is_empty() && name.chars().count() <= 40;
    (fits && name.chars().all(plain)).then(|| name.to_owned())
}

/// Drops `NAME=value` settings and wrappers such as `sudo` before the real command.
fn unwrap_command(line: &mut Line) {
    let is_setting = |w: &str| {
        w.split_once('=').is_some_and(|(name, _)| {
            !name.is_empty() && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
        })
    };
    let mut skip = 0;
    while let Some(first) = line.words.get(skip) {
        let after = line.words.get(skip + 1).unwrap_or(&line.word);
        if !(is_setting(first) || WRAPPERS.contains(&first.as_str()) && !after.starts_with('-')) {
            break;
        }
        skip += 1;
    }
    line.words.drain(..skip);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(text: &str) -> (Vec<String>, String) {
        let line = parse(text, false).unwrap();
        (line.words, line.word)
    }

    #[test]
    fn finds_the_command_the_cursor_is_in() {
        for (text, before, word) in [
            ("", &[][..], ""),
            ("gi", &[], "gi"),
            ("git ", &["git"], ""),
            (
                "git  commit -m 'a b' --am",
                &["git", "commit", "-m", "a b"],
                "--am",
            ),
            ("ls | gr", &[], "gr"),
            ("make && git che", &["git"], "che"),
            ("echo $(git st", &["git"], "st"),
            ("a\nb c", &["b"], "c"),
            ("FOO=1 sudo git p", &["git"], "p"),
            ("sudo ", &[], ""),
            ("sudo -u me l", &["sudo", "-u", "me"], "l"),
            ("if test", &[], "test"),
            ("echo a\\ b", &["echo"], "a b"),
            ("echo \"a \\\"b", &["echo"], "a \"b"),
            ("# note\nls x", &["ls"], "x"),
            ("cat '' x", &["cat", ""], "x"),
        ] {
            assert_eq!(
                words(text),
                (
                    before.iter().map(|w| (*w).to_owned()).collect(),
                    word.to_owned()
                ),
                "{text:?}"
            );
        }
    }

    #[test]
    fn names_the_program_without_anything_secret() {
        for (command, name) in [
            ("cargo test && echo done", Some("cargo")),
            ("TOKEN=abc ./run.sh x", Some("run.sh")),
            ("sudo make", Some("make")),
            ("TOKEN=abc", None),
            ("TOKEN='a;b' run", None),
            ("$SECRET", None),
            ("t[0]=secret", None),
            ("", None),
        ] {
            assert_eq!(program_name(command).as_deref(), name, "{command}");
        }
    }

    #[test]
    fn redirections_take_a_file_and_are_not_arguments() {
        let line = parse("sort a 2>/tmp/e > out", false).unwrap();
        assert_eq!(line.words, ["sort", "a"]);
        assert!(line.redirect && line.word == "out");
        assert_eq!(words("make 2>&1 al").0, ["make"]);
        assert_eq!(words("cat < in ").0, ["cat"]);
    }

    #[test]
    fn says_where_the_name_starts() {
        for (text, name) in [
            ("ls src/li", "li"),
            ("ls 'my dir/fi", "fi"),
            ("ls \"fi", "fi"),
            ("ls my\\ dir/", ""),
            ("ls fi", "fi"),
        ] {
            let line = parse(text, false).unwrap();
            assert_eq!(&text[line.name_start..], name, "{text:?}");
        }
        let line = parse("ls .\\src\\li", true).unwrap();
        assert_eq!(line.name_start, 9);
    }

    #[test]
    fn notices_words_that_are_partly_quoted() {
        for (text, mixed, word) in [
            ("ls 'a b", false, false),
            ("ls 'a b'", true, true),
            ("ls a'b", true, true),
            ("ls 'a b'/c", false, true),
            ("ls a/'b", false, true),
            ("ls 'a' b", false, false),
        ] {
            let line = parse(text, false).unwrap();
            assert_eq!((line.mixed, line.mixed_word), (mixed, word), "{text:?}");
        }
    }

    #[test]
    fn unknown_text_is_marked_or_refused() {
        assert!(parse("ls $HOME/x", false).unwrap().dynamic);
        assert!(parse("ls *.r", false).unwrap().dynamic);
        assert!(parse("ls \"$x", false).unwrap().dynamic);
        assert!(!parse("ls '$x", false).unwrap().dynamic);
        assert!(!parse("ls $x y", false).unwrap().dynamic);
        assert_eq!(parse("echo hi # not", false), None);
        assert_eq!(parse("ls a\\", false), None);
        assert_eq!(parse("(a) b", false), None);
    }
}
