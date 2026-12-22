//! Writes a name so that the shell reads it back unchanged. File, branch and script names can
//! come from a downloaded project, so this is what keeps `$(…)` in one from running.

/// `name` as text to put at the cursor, inside the open `quote` if there is one. `None` when
/// it can't be written safely: control characters, or characters that no quoting of that
/// kind can hold in every shell. O(n).
pub fn quoted(name: &str, quote: Option<char>, powershell: bool) -> Option<String> {
    if name.is_empty() || name.chars().any(char::is_control) {
        return None;
    }
    let mut out = String::with_capacity(name.len() + 4);
    for c in name.chars() {
        match quote {
            Some('\'') if c == '\'' => out.push_str(if powershell { "''" } else { "'\\''" }),
            Some('\'') => {
                // fish reads `\\` and `\'` inside single quotes, other shells don't.
                if c == '\\' && !powershell {
                    return None;
                }
                // PowerShell also ends a string at typographic quotes.
                if powershell && matches!(c, '‘' | '’' | '‚' | '‛') {
                    return None;
                }
                out.push(c);
            }
            Some(_) => {
                // Each of these is escaped differently from shell to shell.
                if matches!(c, '`' | '!' | '\\' | '“' | '”' | '„') {
                    return None;
                }
                if matches!(c, '"' | '$') {
                    out.push(if powershell { '`' } else { '\\' });
                }
                out.push(c);
            }
            None => {
                let plain = c.is_alphanumeric()
                    || matches!(c, '_' | '-' | '.' | '/' | ':')
                    || (c == '=' && !out.is_empty())
                    || (!powershell && matches!(c, '@' | '+' | ','));
                if !plain {
                    out.push(if powershell { '`' } else { '\\' });
                }
                out.push(c);
            }
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::quoted;

    #[test]
    fn plain_names_stay_and_others_are_escaped() {
        for (name, quote, want) in [
            ("main.rs", None, Some("main.rs")),
            ("ünï", None, Some("ünï")),
            ("my file", None, Some("my\\ file")),
            ("$(rm -rf ~)", None, Some("\\$\\(rm\\ -rf\\ \\~\\)")),
            ("--color=auto", None, Some("--color=auto")),
            ("it's", Some('\''), Some("it'\\''s")),
            ("a $b", Some('"'), Some("a \\$b")),
            ("a`b", Some('"'), None),
            ("a\nb", None, None),
            ("a\x1bb", Some('\''), None),
        ] {
            assert_eq!(quoted(name, quote, false).as_deref(), want, "{name:?}");
        }
        assert_eq!(quoted("a $b", None, true).as_deref(), Some("a` `$b"));
        assert_eq!(quoted("it's", Some('\''), true).as_deref(), Some("it''s"));
    }

    /// Real shells read every quoted name back as it was.
    #[cfg(unix)]
    #[test]
    fn shells_read_names_back_unchanged() {
        let nasty = [
            "$(touch /tmp/no)",
            "`id`",
            "a;b",
            "a&b|c",
            "*?[x]",
            "~root",
            "#x",
            "=ls",
            "!!",
            "'",
            "\"",
            "\\",
            "{a,b}",
            "a b  c",
            "%1",
            "^x",
            "<>",
            "ü 👋",
            "-n",
        ];
        for shell in ["sh", "bash", "zsh", "fish"] {
            for name in nasty {
                for quote in [None, Some('\''), Some('"')] {
                    let Some(text) = quoted(name, quote, false) else {
                        continue;
                    };
                    let q = quote.map(String::from).unwrap_or_default();
                    let script = format!("printf '%s' x{q}{text}{q}");
                    let Ok(out) = std::process::Command::new(shell)
                        .args(["-c", &script])
                        .output()
                    else {
                        continue; // not installed
                    };
                    let got = String::from_utf8_lossy(&out.stdout).into_owned();
                    assert_eq!(got, format!("x{name}"), "{shell}: {script}");
                }
            }
        }
    }
}
