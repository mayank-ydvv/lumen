//! Reads a command line into commands, words and the signs between them. Uses the bash
//! grammar; `PowerShell` and anything the grammar can't read go through [`crate::tokens`].

use crate::tokens;
use std::ops::{ControlFlow, Range};
use std::time::{Duration, Instant};
use tree_sitter::{Node, ParseOptions, Parser};

/// Longest text given to the grammar, in bytes.
const MAX_LENGTH: usize = 10 * 1024;
/// Longest time the grammar gets.
const MAX_TIME: Duration = Duration::from_millis(20);
/// Deepest nesting followed.
const MAX_DEPTH: usize = 60;

/// One word of a command.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Word {
    /// Where it is in the text, in bytes, with its quotes.
    pub range: Range<usize>,
    /// Its text without quotes. Variables and substitutions stay as written.
    pub text: String,
    /// It holds a variable or a substitution, so its value isn't known.
    pub dynamic: bool,
    /// It holds an unquoted `*`, `?`, `[` or `{`.
    pub pattern: bool,
    /// It starts with an unquoted `~`: the home folder.
    pub home: bool,
}

/// Where output goes or input comes from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Redirect {
    /// The sign and its file.
    pub range: Range<usize>,
    /// The sign, such as `2>`.
    pub sign: String,
    /// The file, if there is one.
    pub target: Option<Word>,
}

/// A program with its arguments.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Command {
    /// The program first.
    pub words: Vec<Word>,
    /// Its redirections.
    pub redirects: Vec<Redirect>,
    /// The command whose output it reads, as an index into [`Script::commands`].
    pub reads: Option<usize>,
}

/// What a [`Mark`] is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MarkKind {
    /// `|`
    Pipe,
    /// `&&`, `||`, `;` or `&`
    Operator,
    /// Brackets around commands.
    Group,
    /// `$NAME`
    Variable,
    /// `$(…)`: the output of a command.
    Substitution,
    /// `if`, `for`, a condition, …
    Keyword,
    /// `NAME=value`
    Setting,
    /// `# …`
    Comment,
}

/// Something that isn't a command, word or redirection.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mark {
    /// Where it is, in bytes.
    pub range: Range<usize>,
    /// What it is.
    pub kind: MarkKind,
}

/// A whole command line.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Script {
    /// Every command, including those inside others.
    pub commands: Vec<Command>,
    /// Everything between them.
    pub marks: Vec<Mark>,
}

/// Programs that run the command after them, and their flags that take a value.
const WRAPPERS: &[(&str, &[&str])] = &[
    (
        "sudo",
        &[
            "-u", "-g", "-h", "-p", "-C", "-T", "-U", "-D", "-R", "--user", "--group",
        ],
    ),
    ("doas", &["-u", "-C"]),
    ("env", &["-u", "-C", "-S"]),
    ("nice", &["-n"]),
    ("ionice", &["-c", "-n", "-p"]),
    ("timeout", &["-k", "-s"]),
    (
        "xargs",
        &["-I", "-n", "-P", "-L", "-d", "-a", "-E", "-s", "-J", "-R"],
    ),
    ("stdbuf", &["-i", "-o", "-e"]),
    ("exec", &["-a"]),
    ("time", &[]),
    ("nohup", &[]),
    ("command", &[]),
    ("builtin", &[]),
    ("setsid", &[]),
    ("caffeinate", &["-t", "-w"]),
];

impl Command {
    /// The command split where a wrapper such as `sudo` hands over to the next program:
    /// `sudo -u me rm x` is `sudo -u me` and `rm x`. O(words).
    #[must_use]
    pub fn layers(&self) -> Vec<&[Word]> {
        let mut layers = Vec::new();
        let mut rest = self.words.as_slice();
        while let Some(program) = rest.first() {
            let name = program_name(&program.text);
            let Some((_, valued)) = WRAPPERS.iter().find(|(w, _)| *w == name) else {
                break;
            };
            let mut at = 1;
            let mut duration = name == "timeout";
            while let Some(word) = rest.get(at) {
                if valued.contains(&word.text.as_str()) {
                    at += 2;
                } else if word.text.starts_with('-') || (name == "env" && is_setting(&word.text)) {
                    at += 1;
                } else if duration {
                    duration = false;
                    at += 1;
                } else {
                    break;
                }
            }
            let at = at.min(rest.len());
            layers.push(&rest[..at]);
            rest = &rest[at..];
        }
        if !rest.is_empty() {
            layers.push(rest);
        }
        layers
    }
}

/// `/usr/bin/rm` and `rm.exe` are both `rm`.
#[must_use]
pub(crate) fn program_name(text: &str) -> &str {
    let name = text.rsplit(['/', '\\']).next().unwrap_or(text);
    name.strip_suffix(".exe").unwrap_or(name)
}

pub(crate) fn is_setting(word: &str) -> bool {
    word.split_once('=').is_some_and(|(name, _)| {
        !name.is_empty()
            && !name.starts_with(|c: char| c.is_ascii_digit())
            && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
    })
}

/// Reads `text`. Never fails: what can't be read is split into plain words. O(n) for
/// ordinary lines; the grammar is stopped after 20 ms.
#[must_use]
pub fn parse(text: &str, powershell: bool) -> Script {
    if !powershell
        && text.len() <= MAX_LENGTH
        && let Some(script) = grammar(text)
    {
        return script;
    }
    tokens::parse(text, powershell)
}

fn grammar(text: &str) -> Option<Script> {
    let mut parser = Parser::new();
    parser
        .set_language(&tree_sitter_bash::LANGUAGE.into())
        .ok()?;
    let started = Instant::now();
    let mut watch = |_: &tree_sitter::ParseState| {
        if started.elapsed() > MAX_TIME {
            ControlFlow::Break(())
        } else {
            ControlFlow::Continue(())
        }
    };
    let bytes = text.as_bytes();
    let tree = parser.parse_with_options(
        &mut |at, _| bytes.get(at..).unwrap_or_default(),
        None,
        Some(ParseOptions::new().progress_callback(&mut watch)),
    )?;
    let root = tree.root_node();
    if root.has_error() {
        return None;
    }
    let mut reader = Reader {
        text,
        script: Script::default(),
    };
    reader.visit(root, None, 0).ok()?;
    Some(reader.script)
}

/// The line is nested too deeply to read.
struct TooDeep;

struct Reader<'a> {
    text: &'a str,
    script: Script,
}

impl Reader<'_> {
    fn mark(&mut self, node: Node, kind: MarkKind) {
        self.script.marks.push(Mark {
            range: node.byte_range(),
            kind,
        });
    }

    fn source(&self, range: Range<usize>) -> &str {
        self.text.get(range).unwrap_or_default()
    }

    /// Reads a statement whose input comes from command `reads`. Returns the last command in
    /// it.
    fn visit(
        &mut self,
        node: Node,
        reads: Option<usize>,
        depth: usize,
    ) -> Result<Option<usize>, TooDeep> {
        if depth > MAX_DEPTH {
            return Err(TooDeep);
        }
        let depth = depth + 1;
        match node.kind() {
            "command" | "declaration_command" | "unset_command" => {
                return self.command(node, reads, depth).map(Some);
            }
            "redirected_statement" => {
                let mut last = None;
                for child in children(node) {
                    if child.kind().ends_with("_redirect") {
                        self.redirect(child, last, depth)?;
                    } else {
                        last = self.visit(child, reads, depth)?;
                    }
                }
                return Ok(last);
            }
            "pipeline" => {
                let mut last = reads;
                for child in children(node) {
                    if child.is_named() {
                        last = self.visit(child, last, depth)?;
                    } else {
                        self.mark(child, MarkKind::Pipe);
                    }
                }
                return Ok(last);
            }
            "comment" => self.mark(node, MarkKind::Comment),
            "test_command" => {
                self.mark(node, MarkKind::Keyword);
                self.inside(node, depth)?;
            }
            "variable_assignment" => {
                self.mark(node, MarkKind::Setting);
                self.inside(node, depth)?;
            }
            "word"
            | "string"
            | "raw_string"
            | "concatenation"
            | "simple_expansion"
            | "expansion"
            | "variable_name"
            | "command_substitution"
            | "process_substitution" => {
                self.inside(node, depth)?;
            }
            _ => {
                let mut last = None;
                for child in children(node) {
                    if child.is_named() {
                        last = self.visit(child, reads, depth)?.or(last);
                    } else {
                        self.sign(child);
                    }
                }
                return Ok(last);
            }
        }
        Ok(None)
    }

    /// An unnamed token between statements.
    fn sign(&mut self, node: Node) {
        let kind = match node.kind() {
            "&&" | "||" | ";" | "&" | ";;" => MarkKind::Operator,
            "(" | ")" | "{" | "}" | "((" | "))" => MarkKind::Group,
            "\n" | "" => return,
            _ => MarkKind::Keyword,
        };
        self.mark(node, kind);
    }

    /// Marks the variables and reads the commands inside a word.
    fn inside(&mut self, node: Node, depth: usize) -> Result<(), TooDeep> {
        if depth > MAX_DEPTH {
            return Err(TooDeep);
        }
        match node.kind() {
            "simple_expansion" | "expansion" => self.mark(node, MarkKind::Variable),
            "command_substitution" | "process_substitution" => {
                self.mark(node, MarkKind::Substitution);
                for child in children(node).into_iter().filter(Node::is_named) {
                    self.visit(child, None, depth + 1)?;
                }
                return Ok(());
            }
            _ => {}
        }
        for child in children(node) {
            self.inside(child, depth + 1)?;
        }
        Ok(())
    }

    fn command(
        &mut self,
        node: Node,
        reads: Option<usize>,
        depth: usize,
    ) -> Result<usize, TooDeep> {
        let index = self.script.commands.len();
        self.script.commands.push(Command {
            reads,
            ..Command::default()
        });
        // `export A=1`: here a setting is an argument.
        let declares = node.kind() != "command";
        for child in children(node) {
            match child.kind() {
                "variable_assignment" if !declares => {
                    self.mark(child, MarkKind::Setting);
                    self.inside(child, depth)?;
                }
                kind if kind.ends_with("_redirect") => {
                    self.redirect(child, Some(index), depth)?;
                }
                _ => {
                    let word = self.word(child);
                    self.script.commands[index].words.push(word);
                    self.inside(child, depth)?;
                }
            }
        }
        Ok(index)
    }

    fn redirect(
        &mut self,
        node: Node,
        command: Option<usize>,
        depth: usize,
    ) -> Result<(), TooDeep> {
        let target = children(node).into_iter().find(|c| {
            c.is_named()
                && !matches!(
                    c.kind(),
                    "file_descriptor" | "heredoc_start" | "heredoc_body" | "heredoc_end"
                )
        });
        let start = node.start_byte();
        let sign = match target {
            Some(t) if node.kind() != "heredoc_redirect" => self.source(start..t.start_byte()),
            _ => "<<",
        };
        let mut sign = sign.trim().to_owned();
        let mut target = target
            .filter(|_| node.kind() != "heredoc_redirect")
            .map(|t| self.word(t));
        // `2>&1` has no file: the number is part of the sign.
        if sign.ends_with('&') {
            sign.extend(target.take().map(|t| t.text));
        }
        if let Some(command) = command.and_then(|i| self.script.commands.get_mut(i)) {
            command.redirects.push(Redirect {
                range: node.byte_range(),
                sign,
                target,
            });
        }
        // `<<EOF | next` puts the next command inside the redirection.
        for child in children(node).into_iter().filter(Node::is_named) {
            if matches!(child.kind(), "command" | "pipeline" | "list") {
                let reads = command.filter(|_| child.kind() == "pipeline");
                self.visit(child, reads, depth + 1)?;
            } else {
                self.inside(child, depth)?;
            }
        }
        Ok(())
    }

    fn word(&self, node: Node) -> Word {
        let mut word = Word {
            range: node.byte_range(),
            ..Word::default()
        };
        word.home = self.source(node.byte_range()).starts_with('~');
        self.unquote(node, &mut word, 0);
        word
    }

    /// Adds the text of `node` to `word`.
    fn unquote(&self, node: Node, word: &mut Word, depth: usize) {
        let source = self.source(node.byte_range());
        match node.kind() {
            "raw_string" => word.text.push_str(source.trim_matches('\'')),
            "word" | "brace_expression" | "extglob_pattern" | "number" => {
                word.pattern |= node.kind() != "word";
                let mut chars = source.chars();
                while let Some(c) = chars.next() {
                    if c == '\\' {
                        word.text.extend(chars.next().filter(|c| *c != '\n'));
                    } else {
                        word.pattern |= matches!(c, '*' | '?' | '[' | '{');
                        word.text.push(c);
                    }
                }
                word.pattern &= node.kind() != "number";
            }
            "string" | "concatenation" | "command_name" | "translated_string"
                if depth < MAX_DEPTH =>
            {
                // The grammar leaves out blanks at the edges of a string, so copy the gaps.
                let quoted = node.kind() == "string";
                let mut at = node.start_byte() + usize::from(quoted);
                for child in children(node).into_iter().filter(Node::is_named) {
                    word.text.push_str(self.source(at..child.start_byte()));
                    if child.kind() == "string_content" {
                        push_string(self.source(child.byte_range()), &mut word.text);
                    } else {
                        self.unquote(child, word, depth + 1);
                    }
                    at = child.end_byte();
                }
                let end = node.end_byte() - usize::from(quoted);
                word.text.push_str(self.source(at..end.max(at)));
            }
            kind => {
                word.dynamic |= matches!(
                    kind,
                    "simple_expansion"
                        | "expansion"
                        | "command_substitution"
                        | "process_substitution"
                        | "arithmetic_expansion"
                );
                word.text.push_str(source);
            }
        }
    }
}

/// The inside of `"…"`: a backslash only escapes a few characters there.
fn push_string(source: &str, out: &mut String) {
    let mut chars = source.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\\' && matches!(chars.peek(), Some('"' | '\\' | '$' | '`' | '\n')) {
            out.extend(chars.next().filter(|c| *c != '\n'));
        } else {
            out.push(c);
        }
    }
}

fn children(node: Node<'_>) -> Vec<Node<'_>> {
    node.children(&mut node.walk()).collect()
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Commands as `word word >sign file`, with `<n` for the command they read from.
    pub(crate) fn show(script: &Script) -> Vec<String> {
        script
            .commands
            .iter()
            .map(|c| {
                let mut out: Vec<_> = c.words.iter().map(|w| w.text.clone()).collect();
                for r in &c.redirects {
                    let target = r.target.as_ref().map_or("", |t| &t.text);
                    out.push(format!("[{} {target}]", r.sign));
                }
                out.extend(c.reads.map(|i| format!("<{i}")));
                out.join(" ")
            })
            .collect()
    }

    #[test]
    fn reads_commands_words_and_redirections() {
        for (text, want) in [
            ("ls", &["ls"][..]),
            (
                "sudo rm -rf \"$DIR\"/* > out 2>&1 | tee a",
                &["sudo rm -rf $DIR/* [> out] [2>&1 ]", "tee a <0"],
            ),
            (
                "A=1 git commit -m \" a $(date -u) b \" && ls ~/x",
                &["git commit -m  a $(date -u) b ", "date -u", "ls ~/x"],
            ),
            (
                "export X=1; echo 'a  b' c\\ d",
                &["export X=1", "echo a  b c d"],
            ),
            ("for f in *.txt; do rm $f; done", &["rm $f"]),
            ("bash <(curl x) # hi", &["bash <(curl x)", "curl x"]),
            ("grep x <<< \"a\" ", &["grep x [<<< a]"]),
            ("(cd a; ls) & sleep 1", &["cd a", "ls", "sleep 1"]),
            (":(){ :|:& };:", &[":", ": <0", ":"]),
            ("cat <<EOF | sh\nhi $X\nEOF", &["cat [<< ]", "sh <0"]),
            ("! grep -q a b || exit 1", &["grep -q a b", "exit 1"]),
            ("cat a | (sort; uniq)", &["cat a", "sort <0", "uniq <0"]),
        ] {
            assert!(grammar(text).is_some(), "{text}");
            assert_eq!(show(&parse(text, false)), want, "{text}");
        }
    }

    #[test]
    fn notes_what_is_not_known_before_running() {
        let words = |text: &str| parse(text, false).commands[0].words[1].clone();
        assert!(words("rm $X").dynamic && !words("rm '$X'").dynamic);
        assert!(words("rm *.o").pattern && !words("rm \"*.o\"").pattern);
        assert!(words("rm ~/x").home && !words("rm '~/x'").home);
        assert!(!words("rm x\\*").pattern);
    }

    #[test]
    fn marks_signs_variables_and_settings() {
        let text = "A=1 ls $X | wc && (pwd) # end";
        let marks = parse(text, false).marks;
        let show: Vec<_> = marks
            .iter()
            .map(|m| (&text[m.range.clone()], m.kind))
            .collect();
        for want in [
            ("A=1", MarkKind::Setting),
            ("$X", MarkKind::Variable),
            ("|", MarkKind::Pipe),
            ("&&", MarkKind::Operator),
            ("(", MarkKind::Group),
            ("# end", MarkKind::Comment),
        ] {
            assert!(show.contains(&want), "{want:?} in {show:?}");
        }
    }

    #[test]
    fn splits_off_programs_that_run_another() {
        let layers = |text: &str| {
            let script = parse(text, false);
            let show = |l: &&[Word]| {
                l.iter()
                    .map(|w| w.text.as_str())
                    .collect::<Vec<_>>()
                    .join(" ")
            };
            script.commands[0]
                .layers()
                .iter()
                .map(show)
                .collect::<Vec<_>>()
        };
        assert_eq!(layers("sudo -u me rm x"), ["sudo -u me", "rm x"]);
        assert_eq!(
            layers("sudo env A=1 nice -n 5 ls"),
            ["sudo", "env A=1", "nice -n 5", "ls"]
        );
        assert_eq!(layers("timeout 5s ls"), ["timeout 5s", "ls"]);
        assert_eq!(layers("sudo -u"), ["sudo -u"]);
        assert_eq!(layers("/bin/rm x"), ["/bin/rm x"]);
    }

    #[test]
    fn random_lines_never_break_it() {
        let parts = [
            "a", " ", "rm", "$", "(", ")", "{", "}", "'", "\"", "\\", "`", "|", "&", ";", "<", ">",
            "\n", "#", "=", "é", "😀", "*", "2", "-x", "if", "<<E", "\t", "[", "~/",
        ];
        let mut seed = 0x2545_f491_u32;
        for _ in 0..4_000 {
            let mut text = String::new();
            for _ in 0..12 {
                seed ^= seed << 13;
                seed ^= seed >> 17;
                seed ^= seed << 5;
                text.push_str(parts[seed as usize % parts.len()]);
            }
            for script in [
                parse(&text, false),
                parse(&text, true),
                tokens::parse(&text, false),
            ] {
                let words = script.commands.iter().flat_map(|c| &c.words);
                let ranges = words.map(|w| &w.range);
                for range in ranges.chain(script.marks.iter().map(|m| &m.range)) {
                    assert!(text.get(range.clone()).is_some(), "{text:?} {range:?}");
                }
            }
        }
    }

    #[test]
    fn deep_or_long_text_does_not_break_it() {
        for text in [
            "(".repeat(5000),
            "$(".repeat(5000),
            "a ".repeat(20_000),
            "\"$(".repeat(2000),
        ] {
            let _ = parse(&text, false);
            let _ = parse(&text, true);
        }
        let nested = format!("{}ls{}", "(".repeat(300), ")".repeat(300));
        assert_eq!(parse(&nested, false).commands.len(), 1);
    }
}
