//! Takes secrets out of text before it is shown for sending. It can't catch everything: the
//! person sees the exact text before it leaves the computer.

use regex::{Captures, Regex};
use std::sync::LazyLock;

/// What a secret is replaced with.
pub const MARK: &str = "[removed]";

/// Text without the secrets that were recognised.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Redacted {
    /// The text.
    pub text: String,
    /// How many values were taken out.
    pub removed: usize,
}

/// Rules in the order they run. The part named `s` goes; the rest of the match stays.
static RULES: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [
        // Private keys, also when their start or end is missing.
        r"(?s)(?P<s>-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----.*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|\z))",
        r"(?m)(?P<s>(?:^[ \t]*[A-Za-z0-9+/=]{8,}[ \t]*\r?\n)+^[ \t]*-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----)",
        // Tokens known by how they start.
        r"\b(?P<s>(?:sk|pk|rk)[-_][A-Za-z0-9_-]{12,}|gh[a-z]_[A-Za-z0-9]{16,}|github_pat_\w{16,}|gl[a-z]{2,6}-[\w-]{16,}|xox[a-z]-[\w-]{8,}|xapp-[\w-]{8,}|(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{12,}|AIza[\w-]{20,}|ya29\.[\w-]{10,}|(?:npm|hf|whsec|shpat|shpss|dckr_pat|lin_api|ntn|secret)_[\w-]{12,}|pypi-[\w-]{16,}|dop_v1_\w{16,}|SG\.[\w-]{12,}\.[\w-]{12,}|AGE-SECRET-KEY-1\w{16,})",
        r"\b(?P<s>AQ\.[A-Za-z0-9_-]{20,}|gsk_[A-Za-z0-9]{16,}|xai-[A-Za-z0-9_-]{16,})",
        r"(?P<s>\beyJ[\w-]{6,}\.[\w-]{6,}(?:\.[\w-]*)?)",
        // Names and passwords inside addresses.
        r#"\b[A-Za-z][A-Za-z0-9+.-]*://(?P<s>[^\s/@'"]*:[^\s/'"]+)@"#,
        // Headers.
        r#"(?i)\b(?:proxy-)?authorization["']?\s*[:=]\s*["']?(?:(?:bearer|basic|token|digest)\s+)?(?P<s>[^\s"',]+)"#,
        r"(?i)\bbearer\s+(?P<s>[\w.~+/=-]{8,})",
        r#"(?im)\b(?:set-)?cookie["']?\s*:\s*(?P<s>[^\r\n"']+)"#,
        // Values with a telling name: `db_password=…`, `"apiKey": "…"`, `--token …`.
        r#"(?i)[\w.-]*(?:passw(?:or)?d|passwd|passphrase|passcode|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|encryption[_-]?key|signing[_-]?key|account[_-]?key|credential|auth[_-]?key|_pass|_pwd)[\w.-]*["']?\s*(?::=|=>|[:=])\s*(?P<s>"[^"\r\n]*"?|'[^'\r\n]*'?|[^\s"',;&]+)"#,
        r#"(?i)(?:^|\s)--?[\w-]*(?:passw(?:or)?d|passwd|passphrase|secret|token|api-?key|access-?key|private-?key|credential)[\w-]*\s+(?P<s>"[^"\r\n]*"?|'[^'\r\n]*'?|[^\s"'-][^\s]*)"#,
        r#"(?m)\b(?:pwd|pass)\s*[:=]\s*(?P<s>"[^"\r\n]*"?|'[^'\r\n]*'?|[^\s"',;&/~][^\s"',;&]*)"#,
        r#"\b(?:curl|wget|http|https)\b[^\r\n|;]*?\s(?:-u|--user)[ =]?(?P<s>"[^"\r\n]*"?|'[^'\r\n]*'?|\S+)"#,
        r#"\b(?:mysql|mysqldump|mysqladmin|mariadb)\b[^\r\n|;]*?\s-p(?P<s>"[^"\r\n]*"?|'[^'\r\n]*'?|[^\s"']+)"#,
        r#"\bsshpass\b[^\r\n|;]*?\s-p\s*(?P<s>"[^"\r\n]*"?|'[^'\r\n]*'?|[^\s"']+)"#,
        r#"\b(?:docker|podman|helm|buildah|skopeo|az|oc)\b[^\r\n|;]*?\blogin\b[^\r\n|;]*?\s-p[ =]?(?P<s>"[^"\r\n]*"?|'[^'\r\n]*'?|[^\s"']+)"#,
        r#"\bredis-cli\b[^\r\n|;]*?\s-a\s*(?P<s>"[^"\r\n]*"?|'[^'\r\n]*'?|[^\s"']+)"#,
        // A line that is nothing but `NAME=value`, as in an `.env` file.
        r#"(?m)^[ \t]*(?:export[ \t]+|set[ \t]+)?[A-Z][A-Z0-9_]*=(?P<s>"[^"\r\n]*"|'[^'\r\n]*'|[^\s"']+)[ \t]*\r?$"#,
    ]
    .iter()
    // A rule that doesn't compile would be a hole: the tests build every one of them.
    .filter_map(|rule| Regex::new(rule).ok())
    .collect()
});

/// Long runs of characters that could be a key.
static RUNS: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r"[A-Za-z0-9+/_=-]{20,}").ok());

/// Takes out what looks like a secret, and writes the home folder as `~`.
///
/// O(n) in the text for each of the fixed rules.
#[must_use]
pub fn redact(text: &str, home: Option<&str>) -> Redacted {
    // Colour codes and other control characters could split a secret in two.
    let mut text: String = strip_controls(text);
    if let Some(home) = home {
        text = tilde(&text, home);
    }
    let mut removed = 0;
    for rule in RULES.iter() {
        text = rule
            .replace_all(&text, |found: &Captures<'_>| {
                let whole = found.get(0).map_or("", |m| m.as_str());
                let (Some(all), Some(secret)) = (found.get(0), found.name("s")) else {
                    return whole.to_owned();
                };
                let value = secret.as_str();
                if value.contains(MARK) || is_reference(value) {
                    return whole.to_owned();
                }
                removed += 1;
                let (from, to) = (secret.start() - all.start(), secret.end() - all.start());
                format!("{}{MARK}{}", &whole[..from], &whole[to..])
            })
            .into_owned();
    }
    if let Some(runs) = RUNS.as_ref() {
        text = runs
            .replace_all(&text, |found: &Captures<'_>| {
                let run = found.get(0).map_or("", |m| m.as_str());
                let (out, n) = without_random(run);
                removed += n;
                out
            })
            .into_owned();
    }
    Redacted { text, removed }
}

/// `$TOKEN` and `${TOKEN}` name a secret without giving it away, and help the answer.
fn is_reference(value: &str) -> bool {
    let bare = value.trim_matches('"');
    let Some(name) = bare.strip_prefix('$') else {
        return false;
    };
    let name = name
        .strip_prefix('{')
        .and_then(|n| n.strip_suffix('}'))
        .unwrap_or(name);
    !name.is_empty()
        && !name.starts_with(|c: char| c.is_ascii_digit())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// A run may be a path with a random folder in it, so try its parts before the whole.
fn without_random(run: &str) -> (String, usize) {
    if !run.contains('/') {
        return if is_random(run) {
            (MARK.to_owned(), 1)
        } else {
            (run.to_owned(), 0)
        };
    }
    // Keys in base64 hold slashes too; a path of words doesn't look random as a whole.
    if is_random(run) {
        return (MARK.to_owned(), 1);
    }
    let mut n = 0;
    let parts: Vec<&str> = run
        .split('/')
        .map(|part| {
            if part.len() >= 20 && is_random(part) {
                n += 1;
                MARK
            } else {
                part
            }
        })
        .collect();
    (parts.join("/"), n)
}

/// Whether text changes between kinds of characters as often as a random string does.
/// Words, even joined ones, change rarely.
fn is_random(run: &str) -> bool {
    #[derive(PartialEq, Clone, Copy)]
    enum Class {
        Lower,
        Upper,
        Digit,
    }
    let classes: Vec<Class> = run
        .chars()
        .filter_map(|c| match c {
            'a'..='z' => Some(Class::Lower),
            'A'..='Z' => Some(Class::Upper),
            '0'..='9' => Some(Class::Digit),
            _ => None,
        })
        .collect();
    let digits = classes.iter().filter(|c| **c == Class::Digit).count();
    // Dates, versions and sizes are digits only.
    if classes.len() < 16 || digits == classes.len() {
        return false;
    }
    let changes = classes.windows(2).filter(|w| w[0] != w[1]).count();
    let percent = changes * 100 / classes.len();
    percent >= if digits > 0 { 25 } else { 45 }
}

/// Without escape sequences and control characters, except line breaks and tabs.
pub(crate) fn strip_controls(text: &str) -> String {
    static ESCAPES: LazyLock<Option<Regex>> = LazyLock::new(|| {
        Regex::new(r"\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|.)").ok()
    });
    let text = ESCAPES
        .as_ref()
        .map_or(text.into(), |escapes| escapes.replace_all(text, ""));
    text.chars()
        .filter(|c| matches!(c, '\n' | '\t') || !(c.is_control() || is_invisible(*c)))
        .collect()
}

/// Characters that show nothing or change the reading direction.
pub(crate) fn is_invisible(c: char) -> bool {
    matches!(c, '\u{ad}' | '\u{61c}' | '\u{180e}' | '\u{200b}'..='\u{200f}'
        | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}' | '\u{e0000}'..='\u{e007f}')
}

/// Writes the home folder as `~`. A Windows one is also found with the other slashes, in any
/// case, and as Git Bash (`/c/…`) and WSL (`/mnt/c/…`) write it. O(text) per form.
fn tilde(text: &str, home: &str) -> String {
    let home = home.trim_end_matches(['/', '\\']);
    if home.len() < 2 {
        return text.to_owned();
    }
    let Some((drive, rest)) = home.split_once(':').filter(|(d, _)| d.len() == 1) else {
        let text = replace_folder(text, home, false);
        // A home on a network share, with the other slashes.
        return if home.starts_with(r"\\") {
            replace_folder(&text, &home.replace('\\', "/"), false)
        } else {
            text
        };
    };
    if rest.is_empty() {
        return text.to_owned();
    }
    let slashes = rest.replace('\\', "/");
    [
        format!("/mnt/{drive}{slashes}"),
        format!("/{drive}{slashes}"),
        format!("{drive}:{slashes}"),
        format!("{drive}:{}", slashes.replace('/', r"\\")),
        format!("{drive}:{}", slashes.replace('/', r"\")),
    ]
    .iter()
    .fold(text.to_owned(), |text, form| {
        replace_folder(&text, form, true)
    })
}

fn replace_folder(text: &str, home: &str, any_case: bool) -> String {
    // ASCII only, so every position is the same in both.
    let fold = |s: &str| {
        if any_case {
            s.to_ascii_lowercase()
        } else {
            s.to_owned()
        }
    };
    let (folded, home) = (fold(text), fold(home));
    let mut out = String::with_capacity(text.len());
    let mut done = 0;
    for (at, _) in folded.match_indices(&home) {
        let end = at + home.len();
        let after = &text[end..];
        // `/Users/anna` is not the home folder of `ann`.
        let ends = !after
            .starts_with(|c: char| c.is_alphanumeric() || matches!(c, '_' | '-' | '.'))
            || after.starts_with(". ");
        if ends {
            out.push_str(&text[done..at]);
            out.push('~');
            done = end;
        }
    }
    out.push_str(&text[done..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Made up for these tests; none of them is or was a real secret.
    const SECRETS: &[(&str, &str)] = &[
        (
            "export ANTHROPIC_API_KEY=sk-ant-api03-FAKEfake1234567890abcd",
            "FAKEfake",
        ),
        ("token is sk-proj-FAKEfake1234567890abcd ok", "FAKEfake"),
        (
            "remote: ghp_FAKEfake1234567890abcdefFAKEfake12 denied",
            "FAKEfake",
        ),
        ("github_pat_11FAKEfake_1234567890abcdef", "FAKEfake"),
        ("glpat-FAKEfake1234567890ab", "FAKEfake"),
        ("xoxb-123456789012-FAKEfake1234", "FAKEfake"),
        ("aws_access_key_id = AKIAFAKEFAKEFAKE1234", "FAKEFAKE"),
        ("key wJalrFAKEfakeK7MDENG/bPxRfiCYEXAMPLEKEY99 x", "wJalr"),
        ("AIzaFAKEfake1234567890abcdefghijkl", "FAKEfake"),
        ("use AQ.FAKEfake-1234567890_abcdef now", "FAKEfake"),
        ("gsk_FAKEfake1234567890abcd", "FAKEfake"),
        ("xai-FAKEfake1234567890abcd", "FAKEfake"),
        (
            "//registry.npmjs.org/:_authToken=npm_FAKEfake1234567890",
            "FAKEfake",
        ),
        (
            "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.FAKEfake_123",
            "eyJ",
        ),
        ("git clone https://bob:hunter2@example.com/x.git", "hunter2"),
        ("postgres://app:p@ss!word@db:5432/x", "ss!word"),
        ("redis://:hunter2@localhost", "hunter2"),
        ("Authorization: Bearer hunter2hunter2", "hunter2"),
        ("curl -H 'Authorization: Basic Ym9iOmh1bnRlcjI=' x", "Ym9i"),
        ("Set-Cookie: session=hunter2; Path=/", "hunter2"),
        ("DB_PASSWORD=hunter2", "hunter2"),
        ("DB_PASSWORD=\"hunter2 with spaces\"", "with spaces"),
        ("{\"apiKey\": \"hunter2\", \"port\": 1}", "hunter2"),
        ("password: hunter2", "hunter2"),
        ("pwd=hunter2;server=x", "hunter2"),
        ("mytool --password hunter2 run", "hunter2"),
        ("mytool --api-key=hunter2 run", "hunter2"),
        ("mytool --token 'hunter2 x' run", "hunter2"),
        ("curl -s -u bob:hunter2 https://example.com", "hunter2"),
        ("mysql -u root -phunter2 shop", "hunter2"),
        ("sshpass -p hunter2 ssh bob@example.com", "hunter2"),
        ("docker login -u bob -p hunter2 example.com", "hunter2"),
        ("redis-cli -h db -a hunter2 ping", "hunter2"),
        ("SMTP_HOST=mail.internal.example", "internal"),
        ("  export REGION='eu-secret-1'  ", "eu-secret"),
        ("id 3f786850e387550fdab836ed7e6dc881de23001b", "3f7868"),
        ("id 123e4567-e89b-12d3-a456-426614174000", "e89b"),
        (
            "/var/folders/x5/k3j2h4k5j6h7k8j9h0k1j2h30000gn/T/a",
            "k3j2h4",
        ),
        ("pass\u{1b}[31mword\u{1b}[0m=hunter2", "hunter2"),
        ("pass\u{200b}word=hunter2", "hunter2"),
    ];

    #[test]
    fn every_rule_compiles() {
        assert_eq!(RULES.len(), 18);
        assert!(RUNS.is_some());
    }

    #[test]
    fn secrets_are_removed() {
        for (text, secret) in SECRETS {
            let out = redact(text, None);
            assert!(!out.text.contains(secret), "{text:?} → {:?}", out.text);
            assert!(out.removed > 0 && out.text.contains(MARK), "{text:?}");
            // Also in the middle of other output, and twice makes no difference.
            let longer = redact(&format!("one\n{text}\ntwo"), None);
            assert!(
                !longer.text.contains(secret),
                "{text:?} → {:?}",
                longer.text
            );
            assert!(longer.text.ends_with("two") || text.contains("BEGIN"));
            assert_eq!(redact(&out.text, None).text, out.text, "{text:?}");
        }
    }

    #[test]
    fn private_keys_are_removed_whole_or_cut() {
        let body = "b3BlbnNzaC1rZXktdjEAAAAA\nQyNTUxOQAAACDfakefakefake\nfakeAAAA\n";
        let whole = format!(
            "x\n-----BEGIN OPENSSH PRIVATE KEY-----\n{body}-----END OPENSSH PRIVATE KEY-----\ny"
        );
        assert_eq!(redact(&whole, None).text, format!("x\n{MARK}\ny"));
        let no_end = format!("x\n-----BEGIN RSA PRIVATE KEY-----\n{body}");
        assert_eq!(redact(&no_end, None).text, format!("x\n{MARK}"));
        let no_start = format!("{body}-----END OPENSSH PRIVATE KEY-----\ny");
        assert_eq!(redact(&no_start, None).text, format!("{MARK}\ny"));
    }

    #[test]
    fn ordinary_text_stays() {
        for text in [
            "error[E0432]: unresolved import `crate::terminal::session`",
            "npm ERR! missing script: build-everything-for-production",
            "fatal: not a git repository (or any of the parent directories): .git",
            "drwxr-xr-x  12 root  wheel  384 Dec 22 10:15 node_modules",
            "ModuleNotFoundError: No module named 'my_long_module_name_here'",
            "at VeryLongClassNameFactoryBuilder.create (src/components/dashboard/Widget.tsx:12:3)",
            "2026-12-22T10:15:30 INFO server listening on 127.0.0.1:8080",
            "curl -H \"Authorization: Bearer $TOKEN\" https://example.com",
            "mytool --password \"${DB_PASSWORD}\"",
            "NODE_ENV=production npm run build",
            "git push --force-with-lease origin feature/login-page-redesign",
            "ssh git@github.com",
            "10000000000000000000000000",
        ] {
            assert_eq!(redact(text, None).text, text);
        }
    }

    #[test]
    fn the_home_folder_becomes_a_tilde() {
        let at = |text: &str, home: &str| redact(text, Some(home)).text;
        assert_eq!(
            at("/Users/ann/x and /Users/ann", "/Users/ann/"),
            "~/x and ~"
        );
        assert_eq!(at("/Users/anna/x", "/Users/ann"), "/Users/anna/x");
        assert_eq!(
            at(r"C:\Users\ann\x C:/Users/ann/y", r"C:\Users\ann"),
            r"~\x ~/y"
        );
        assert_eq!(
            at(
                r"c:\users\ANN\é /c/Users/ann/x /mnt/c/Users/ann C:\\Users\\ann\\z C:\Users\anna",
                r"C:\Users\ann"
            ),
            r"~\é ~/x ~ ~\\z C:\Users\anna"
        );
        assert_eq!(at("/users/ann", "/Users/ann"), "/users/ann");
        assert_eq!(at(r"\\nas\ann\x //nas/ann/y", r"\\nas\ann"), r"~\x ~/y");
        assert_eq!(at("/etc", "/"), "/etc");
        assert_eq!(at(r"/c C:\x", r"C:\"), r"/c C:\x");
    }
}
