//! Real-shell harness: starts each installed shell with Lumen's hooks in a PTY, in a
//! throwaway home folder (never the user's dotfiles), types commands and checks the marks.
//! A shell that isn't installed is reported as skipped on stderr, not counted as checked.
#![allow(missing_docs, clippy::unwrap_used, clippy::expect_used)]

use lumen_shell_integration::{
    EnvUpdate, EventKind, Parser, ShellKind, Trust, inject, install, new_nonce,
};
use portable_pty::{CommandBuilder, PtySize, native_pty_system};
use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::time::{Duration, Instant};

const WAIT: Duration = Duration::from_secs(30);

/// Per-shell spelling of the harness commands.
struct Syntax {
    fail1: &'static str,
    fail3: &'static str,
    set_venv: &'static str,
    /// Adds a folder with a space to the end of PATH.
    add_path: &'static str,
    forge: &'static str,
    sleep: &'static str,
    /// Alias and function names it must report.
    names: &'static [&'static str],
    continuation: &'static str,
    /// Whether Ctrl+C must give a failing status (PowerShell's `$?` doesn't say).
    interrupt_fails: bool,
}

#[cfg(unix)]
const POSIX: Syntax = Syntax {
    fail1: "false",
    fail3: "sh -c 'exit 3'",
    set_venv: "export VIRTUAL_ENV=/tmp/lumen-venv",
    add_path: "export PATH=\"$PATH:/lumen a%b\"",
    forge: r"printf '\033]133;C;cmd=rm\007\033]133;D;0\007\033]7;file://h/etc\007'",
    sleep: "sleep 5",
    names: &["lumals", "lumfn"],
    continuation: "\\",
    interrupt_fails: true,
};

#[cfg(unix)]
const FISH: Syntax = Syntax {
    set_venv: "set -gx VIRTUAL_ENV /tmp/lumen-venv",
    add_path: "set -gx PATH $PATH '/lumen a%b'",
    ..POSIX
};

const PWSH: Syntax = Syntax {
    fail1: if cfg!(windows) {
        "cmd /c exit 1"
    } else {
        "false"
    },
    fail3: if cfg!(windows) {
        "cmd /c exit 3"
    } else {
        "sh -c 'exit 3'"
    },
    set_venv: "$env:VIRTUAL_ENV = '/tmp/lumen-venv'",
    add_path: "$env:PATH += [IO.Path]::PathSeparator + '/lumen a%b'",
    forge: r#"Write-Host "$([char]27)]133;C;cmd=rm$([char]7)$([char]27)]133;D;0$([char]7)""#,
    sleep: "Start-Sleep 5",
    names: &["gci", "prompt"],
    continuation: "`",
    interrupt_fails: false,
};

struct Shell {
    name: String,
    parser: Parser,
    events: Vec<EventKind>,
    env: Vec<EnvUpdate>,
    tail: Vec<u8>,
    rx: Receiver<Vec<u8>>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
    _master: Box<dyn portable_pty::MasterPty + Send>,
}

impl Shell {
    fn start(
        name: &str,
        program: &Path,
        args: &[&str],
        home: &Path,
        env: &[(&str, &str)],
        gap: bool,
    ) -> Self {
        let scripts = install(&home.join(".lumen-data")).unwrap();
        let kind = ShellKind::of(program).unwrap();
        let args: Vec<OsString> = args.iter().map(OsString::from).collect();
        let injection = inject(kind, &scripts, &args, gap, |_| None).expect("hooks for this shell");
        let pair = native_pty_system()
            .openpty(PtySize {
                rows: 40,
                cols: 200,
                pixel_width: 0,
                pixel_height: 0,
            })
            .unwrap();
        let mut cmd = CommandBuilder::new(program);
        cmd.args(&injection.args);
        cmd.cwd(home);
        for key in [
            "ZDOTDIR",
            "BASH_ENV",
            "ENV",
            "PROMPT_COMMAND",
            "XDG_DATA_DIRS",
            "VIRTUAL_ENV",
            "CONDA_DEFAULT_ENV",
        ] {
            cmd.env_remove(key);
        }
        let home_str = home.to_str().unwrap();
        cmd.env("HOME", home_str);
        cmd.env("USERPROFILE", home_str);
        cmd.env("XDG_CONFIG_HOME", home.join(".config").to_str().unwrap());
        cmd.env("XDG_DATA_HOME", home.join(".local/share").to_str().unwrap());
        cmd.env("HISTFILE", home.join(".history").to_str().unwrap());
        cmd.env("TERM", "xterm-256color");
        cmd.env(
            "LANG",
            if cfg!(target_os = "macos") {
                "en_US.UTF-8"
            } else {
                "C.UTF-8"
            },
        );
        cmd.env_remove("LC_ALL");
        cmd.env_remove("LC_CTYPE");
        for (key, value) in env {
            cmd.env(key, value);
        }
        for (key, value) in &injection.env {
            cmd.env(key, value);
        }
        let child = pair.slave.spawn_command(cmd).unwrap();
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().unwrap();
        let (tx, rx) = channel();
        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 || tx.send(buf[..n].to_vec()).is_err() {
                    break;
                }
            }
        });
        let writer = pair.master.take_writer().unwrap();
        Self {
            name: name.to_owned(),
            parser: Parser::new(Trust::Nonce(injection.nonce)),
            events: Vec::new(),
            env: Vec::new(),
            tail: Vec::new(),
            rx,
            writer,
            child,
            _master: pair.master,
        }
    }

    fn send(&mut self, bytes: &str) {
        self.writer.write_all(bytes.as_bytes()).unwrap();
        self.writer.flush().unwrap();
    }

    /// Takes one chunk of output; answers terminal queries, which shells wait for.
    fn take(&mut self, chunk: Vec<u8>) {
        for (query, reply) in [
            ("\x1b[6n", "\x1b[1;1R"),
            ("\x1b[c", "\x1b[?62;22c"),
            ("\x1b[0c", "\x1b[?62;22c"),
        ] {
            if chunk.windows(query.len()).any(|w| w == query.as_bytes()) {
                self.send(reply);
            }
        }
        let parsed = self.parser.feed(chunk);
        self.env.extend(parsed.env);
        self.tail.extend_from_slice(&parsed.data);
        let cut = self.tail.len().saturating_sub(3000);
        self.tail.drain(..cut);
        self.events
            .extend(parsed.events.into_iter().map(|e| e.kind));
    }

    /// Reads output until `done(new events)` holds.
    fn wait(&mut self, from: usize, what: &str, done: impl Fn(&[EventKind]) -> bool) {
        let deadline = Instant::now() + WAIT;
        while !done(&self.events[from..]) {
            let left = deadline.saturating_duration_since(Instant::now());
            match self.rx.recv_timeout(left) {
                Ok(chunk) => self.take(chunk),
                Err(RecvTimeoutError::Timeout | RecvTimeoutError::Disconnected) => panic!(
                    "{}: timed out waiting for {what}\nevents: {:#?}\nscreen tail: {}",
                    self.name,
                    &self.events[from..],
                    String::from_utf8_lossy(&self.tail)
                ),
            }
        }
    }

    /// Collects output for `time`, whatever it is.
    fn settle(&mut self, time: Duration) {
        let end = Instant::now() + time;
        while let Ok(chunk) = self
            .rx
            .recv_timeout(end.saturating_duration_since(Instant::now()))
        {
            self.take(chunk);
        }
    }

    /// Types `line` + Enter and returns the events up to the next prompt.
    fn run(&mut self, line: &str) -> Vec<EventKind> {
        let from = self.events.len();
        self.send(line);
        self.send("\r");
        self.wait(from, line, ended_and_prompted);
        self.events[from..].to_vec()
    }
}

impl Drop for Shell {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}

/// The command ended and the next prompt is drawn (its input-start mark arrived).
fn ended_and_prompted(events: &[EventKind]) -> bool {
    events
        .iter()
        .position(|e| matches!(e, EventKind::CommandEnd { .. }))
        .and_then(|end| {
            events[end..]
                .iter()
                .position(|e| *e == EventKind::PromptStart)
                .map(|a| end + a)
        })
        .is_some_and(|start| events[start..].contains(&EventKind::InputStart))
}

fn command(events: &[EventKind]) -> (Option<String>, bool) {
    let starts: Vec<_> = events
        .iter()
        .filter_map(|e| match e {
            EventKind::CommandStart { command, truncated } => Some((command.clone(), *truncated)),
            _ => None,
        })
        .collect();
    assert_eq!(starts.len(), 1, "one command start expected: {events:#?}");
    starts.into_iter().next().unwrap()
}

fn exit(events: &[EventKind]) -> Option<i32> {
    let ends: Vec<_> = events
        .iter()
        .filter_map(|e| match e {
            EventKind::CommandEnd { exit } => Some(*exit),
            _ => None,
        })
        .collect();
    assert_eq!(ends.len(), 1, "one command end expected: {events:#?}");
    ends[0]
}

fn find(program: &str) -> Option<PathBuf> {
    let exe = if cfg!(windows) {
        format!("{program}.exe")
    } else {
        program.to_owned()
    };
    std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|dir| dir.join(&exe))
        .find(|p| p.is_file())
}

fn temp_home(name: &str) -> PathBuf {
    let home = std::env::temp_dir().join(format!("lumen-sh-{name}-{}", &new_nonce()[..8]));
    std::fs::create_dir_all(home.join(".config")).unwrap();
    home
}

/// PATH and names: what autocomplete and typo help rely on.
fn environment(sh: &mut Shell, syntax: &Syntax) {
    // The PATH is reported at the first prompt and when it changes; names once.
    assert!(matches!(sh.env.first(), Some(EnvUpdate::SearchPath(p)) if !p.is_empty()));
    sh.run(syntax.add_path);
    let last = sh.env.iter().rev().find_map(|u| match u {
        EnvUpdate::SearchPath(p) => Some(p.as_str()),
        EnvUpdate::Names(_) => None,
    });
    assert!(last.unwrap().ends_with("/lumen a%b"), "{last:?}");
    let named: Vec<_> = sh
        .env
        .iter()
        .filter_map(|u| match u {
            EnvUpdate::Names(names) => Some(names),
            EnvUpdate::SearchPath(_) => None,
        })
        .collect();
    assert_eq!(named.len(), 1, "names are sent once");
    for name in syntax.names {
        assert!(named[0].iter().any(|n| n == name), "{name}: {named:?}");
    }
    assert!(
        !named[0]
            .iter()
            .any(|n| n.to_lowercase().contains("__lumen")),
        "{named:?}"
    );
}

/// What the input box sends (`typedCommand` in the UI): one bracketed paste, then Enter;
/// plain text in shells without it (bash 3.2).
fn input_box(sh: &mut Shell) {
    // zsh turns bracketed paste on just after its prompt.
    sh.settle(Duration::from_millis(300));
    let shown = String::from_utf8_lossy(&sh.tail).into_owned();
    let bracketed = shown.rfind("\x1b[?2004h") > shown.rfind("\x1b[?2004l");
    eprintln!("{}: bracketed paste: {bracketed}", sh.name);
    let bytes = |text: &str| {
        if bracketed {
            // fish trims spaces from the start of a paste, but one there means "private".
            let rest = text.trim_start_matches(' ');
            let spaces = &text[..text.len() - rest.len()];
            format!("{spaces}\x1b[200~{}\x1b[201~", rest.replace('\n', "\r"))
        } else {
            text.to_owned()
        }
    };
    for text in ["echo 'a?b=1&c=[2]' \"$HOME\"", "echo ünï 👋"] {
        let ev = sh.run(&bytes(text));
        assert_eq!(command(&ev).0.as_deref(), Some(text), "{}", sh.name);
        assert_eq!(exit(&ev), Some(0));
    }
    // Any theme or plugin may rewrite an unquoted URL, but it stays one command.
    command(&sh.run(&bytes("echo http://x.test/a?b=1")));

    let secret = sh.run(&bytes(" echo secret"));
    assert_eq!(
        command(&secret),
        (None, false),
        "{}: leading space",
        sh.name
    );

    if bracketed {
        let ev = sh.run(&bytes("echo one\necho two"));
        let text = command(&ev).0.unwrap_or_default();
        // bash runs the lines one by one and only knows the first when they start; the UI
        // puts the whole text back (`BlockModel.noteSubmitted`).
        let whole = text.contains("two") || sh.name.starts_with("bash");
        assert!(text.contains("one") && whole, "{text:?}");
    }

    // An unclosed quote: the shell asks for more, which is not a new command or prompt mark.
    let from = sh.events.len();
    sh.send(&bytes("echo \"open"));
    sh.send("\r");
    sh.settle(Duration::from_millis(600));
    let started = |ev: &[EventKind]| {
        ev.iter()
            .any(|e| matches!(e, EventKind::CommandStart { .. }))
    };
    assert!(!started(&sh.events[from..]), "{:#?}", &sh.events[from..]);

    // Ctrl+C there gives a fresh prompt. fish 4 clears the line in place, without marks.
    let from = sh.events.len();
    sh.send("\x03");
    if sh.name != "fish" {
        sh.wait(from, "a prompt after Ctrl+C", |e| {
            e.contains(&EventKind::InputStart)
        });
    }
    // At an empty prompt it runs nothing.
    sh.settle(Duration::from_millis(200));
    sh.send("\x03");
    sh.settle(Duration::from_millis(400));
    assert!(!started(&sh.events[from..]), "{:#?}", &sh.events[from..]);
    assert_eq!(
        command(&sh.run(&bytes("echo after"))).0.as_deref(),
        Some("echo after")
    );
}

/// Whether a new prompt has two empty lines above it, for the heading.
#[cfg(unix)]
fn room_above(sh: &mut Shell, prompt: &str) -> bool {
    sh.tail.clear();
    sh.run("true");
    sh.settle(Duration::from_millis(300));
    two_lines_before(&sh.tail, prompt)
}

#[cfg(unix)]
fn two_lines_before(tail: &[u8], prompt: &str) -> bool {
    let shown = String::from_utf8_lossy(tail).replace('\r', "");
    let at = shown.rfind(prompt).expect("a prompt");
    // The end of the command's own line is the first; colours may be reset in between.
    let above: String = shown[..at].chars().rev().take(12).collect();
    above.matches('\n').count() >= 2
}

/// The same checks for every shell.
fn exercise(sh: &mut Shell, syntax: &Syntax, home: &Path) {
    sh.wait(0, "the first prompt", |e| {
        e.contains(&EventKind::PromptStart)
    });
    assert!(
        sh.events.iter().any(|e| matches!(e, EventKind::Cwd { .. })),
        "{}: no folder at the first prompt: {:#?}",
        sh.name,
        sh.events
    );

    let ev = sh.run("echo hello");
    assert_eq!(command(&ev), (Some("echo hello".into()), false));
    assert_eq!(exit(&ev), Some(0));
    assert!(ev.contains(&EventKind::InputStart), "{ev:#?}");

    assert_eq!(exit(&sh.run(syntax.fail1)), Some(1));
    assert_eq!(exit(&sh.run(syntax.fail3)), Some(3));

    let spaced = home.join("a b");
    std::fs::create_dir_all(&spaced).unwrap();
    let spaced = spaced.to_str().unwrap().to_owned();
    let ev = sh.run(&format!("cd '{spaced}'"));
    // The same folder may be spelled differently (Windows short names such as RUNNER~1).
    let real = |p: &str| std::fs::canonicalize(p).ok();
    assert!(
        ev.iter()
            .any(|e| matches!(e, EventKind::Cwd { path } if real(path) == real(&spaced))),
        "{ev:#?}"
    );

    let ev = sh.run(" echo secret");
    assert_eq!(
        command(&ev),
        (None, false),
        "a leading-space command must not be sent"
    );
    assert_eq!(exit(&ev), Some(0));

    let odd = "echo 'semi;colon 100% ünïcode'";
    assert_eq!(command(&sh.run(odd)).0.as_deref(), Some(odd));

    let from = sh.events.len();
    sh.send(&format!("echo one {}\r", syntax.continuation));
    sh.send("two\r");
    sh.wait(from, "a two-line command", ended_and_prompted);
    let text = command(&sh.events[from..]).0.unwrap_or_default();
    assert!(text.contains("one") && text.contains("two"), "{text:?}");

    let from = sh.events.len();
    sh.send(syntax.sleep);
    sh.send("\r");
    sh.wait(from, "sleep to start", |e| {
        e.iter()
            .any(|e| matches!(e, EventKind::CommandStart { .. }))
    });
    std::thread::sleep(Duration::from_millis(300));
    sh.send("\x03");
    sh.wait(from, "Ctrl+C to end the command", ended_and_prompted);
    if syntax.interrupt_fails {
        assert_ne!(exit(&sh.events[from..]), Some(0));
    }

    let ev = sh.run(syntax.set_venv);
    assert!(
        ev.contains(&EventKind::Context {
            venv: Some("/tmp/lumen-venv".into())
        }),
        "{ev:#?}"
    );

    environment(sh, syntax);

    let long = format!("echo {}", "x".repeat(1500));
    let (text, truncated) = command(&sh.run(&long));
    let text = text.unwrap();
    assert!(
        truncated && text.len() <= 1200 && long.starts_with(&text),
        "truncated: {truncated}, {} chars: {:?}",
        text.len(),
        text.get(..60).unwrap_or(&text)
    );

    let ev = sh.run(syntax.forge);
    command(&ev); // exactly one start: the forged one was ignored
    exit(&ev);
    assert!(
        !ev.contains(&EventKind::Cwd {
            path: "/etc".into()
        }),
        "{ev:#?}"
    );

    let from = sh.events.len();
    sh.send("\r");
    sh.wait(from, "a prompt after an empty line", |e| {
        e.contains(&EventKind::PromptStart)
    });
    assert!(
        !sh.events[from..]
            .iter()
            .any(|e| matches!(e, EventKind::CommandStart { .. })),
        "{}: an empty line is not a command: {:#?}",
        sh.name,
        &sh.events[from..]
    );
    input_box(sh);
    eprintln!("{}: all checks passed", sh.name);
}

fn skip(name: &str) {
    eprintln!("SKIPPED: {name} is not installed, so its hooks were not checked");
}

#[cfg(unix)]
#[test]
fn bash_login_and_interactive() {
    let Some(bash) = find("bash") else {
        return skip("bash");
    };
    for (label, args, env, gap) in [
        ("bash -l", &["-l"][..], &[][..], false),
        ("bash", &[][..], &[("HISTCONTROL", "ignoreboth")][..], false),
        ("bash with room", &["-l"][..], &[][..], true),
    ] {
        let home = temp_home("bash");
        std::fs::write(
            home.join(".bashrc"),
            "PS1='$ '\nalias lumals=ls\nlumfn() { :; }\n",
        )
        .unwrap();
        std::fs::write(home.join(".bash_profile"), ". ~/.bashrc\n").unwrap();
        let mut sh = Shell::start(label, &bash, args, &home, env, gap);
        exercise(&mut sh, &POSIX, &home);
        assert_eq!(room_above(&mut sh, "$ "), gap, "{label}");
    }
}

#[cfg(unix)]
#[test]
fn zsh_with_a_theme_that_sets_the_prompt_each_time() {
    let Some(zsh) = find("zsh") else {
        return skip("zsh");
    };
    for gap in [false, true] {
        zsh_theme(&zsh, gap);
    }
}

#[cfg(unix)]
fn zsh_theme(zsh: &Path, gap: bool) {
    let home = temp_home("zsh");
    // Ubuntu's /etc/zsh/zshrc runs compinit, which stops to ask about the runner's folders;
    // setting this in the user's .zshenv also checks that the shim still loads that file.
    std::fs::write(home.join(".zshenv"), "skip_global_compinit=1\n").unwrap();
    std::fs::write(
        home.join(".zshrc"),
        "alias lumals=ls\nlumfn() { :; }\ntheme() { PS1='theme %# ' }\nprecmd_functions+=(theme)\nHISTSIZE=100\nSAVEHIST=100\n",
    )
    .unwrap();
    let mut sh = Shell::start("zsh -l", zsh, &["-l"], &home, &[], gap);
    exercise(&mut sh, &POSIX, &home);
    assert_eq!(room_above(&mut sh, "theme % "), gap);
    // Ctrl+L draws the prompt again, room included.
    sh.tail.clear();
    sh.send("\x0c");
    sh.settle(Duration::from_millis(300));
    assert_eq!(two_lines_before(&sh.tail, "theme % "), gap);
}

/// Oh My Zsh and others turn these on; they rewrite pasted text.
#[cfg(unix)]
#[test]
fn zsh_with_paste_magic() {
    let Some(zsh) = find("zsh") else {
        return skip("zsh");
    };
    let home = temp_home("zsh-magic");
    std::fs::write(home.join(".zshenv"), "skip_global_compinit=1\n").unwrap();
    std::fs::write(
        home.join(".zshrc"),
        "autoload -Uz bracketed-paste-magic url-quote-magic\nzle -N bracketed-paste bracketed-paste-magic\nzle -N self-insert url-quote-magic\nPS1='%# '\n",
    )
    .unwrap();
    let mut sh = Shell::start("zsh with paste magic", &zsh, &["-l"], &home, &[], true);
    sh.wait(0, "the first prompt", |e| {
        e.contains(&EventKind::InputStart)
    });
    sh.settle(Duration::from_millis(300));
    sh.run("echo hi");
    input_box(&mut sh);
}

#[cfg(unix)]
#[test]
fn fish() {
    let Some(fish) = find("fish") else {
        return skip("fish");
    };
    let home = temp_home("fish");
    let config = home.join(".config/fish");
    std::fs::create_dir_all(&config).unwrap();
    std::fs::write(
        config.join("config.fish"),
        "set -g fish_greeting\nfunction fish_prompt; echo -n '> '; end\nalias lumals=ls\nfunction lumfn; end\n",
    )
    .unwrap();
    for gap in [false, true] {
        let mut sh = Shell::start("fish", &fish, &[], &home, &[], gap);
        exercise(&mut sh, &FISH, &home);
    }
}

#[test]
fn powershell() {
    let Some(pwsh) = find("pwsh") else {
        return skip("pwsh");
    };
    let home = temp_home("pwsh");
    for gap in [false, true] {
        let mut sh = Shell::start("pwsh", &pwsh, &["-NoLogo", "-NoProfile"], &home, &[], gap);
        exercise(&mut sh, &PWSH, &home);
    }
}
