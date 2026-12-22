//! Changes to the person's own servers, made by Claude Code itself (`claude mcp …`), because it
//! keeps rewriting the file they are in.

use crate::config::{ConfigError, Edit, Form, Scope, merged, server_name};
use serde_json::Value;
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// Claude Code waits up to about 15 seconds for another one that is writing.
const TIME_LIMIT: Duration = Duration::from_secs(30);

/// Makes one change to the servers of `scope`. `form` and `text` are what was read before. Blocks.
///
/// # Errors
/// Fails with what Claude Code said, and for servers with settings it would drop.
pub fn change(
    claude: &Claude,
    scope: Scope,
    form: &Form,
    text: &str,
    change: &Edit,
) -> Result<(), ConfigError> {
    let scope = match scope {
        Scope::You => "user",
        Scope::Private => "local",
        Scope::Project => return Err(ConfigError::Unreadable),
    };
    let old = |name: &str| -> Option<Value> {
        let value: Value = serde_json::from_str(text).ok()?;
        value.get("mcpServers")?.get(name).cloned()
    };
    let add = |name: &str, entry: &Value| {
        let args = ["mcp", "add-json", "--scope", scope, "--", name, "-"];
        claude.run(&args, &entry.to_string())
    };
    let remove = |name: &str| claude.run(&["mcp", "remove", "--scope", scope, "--", name], "");
    match change {
        Edit::RemoveServer { name } => remove(server_name(name)?),
        Edit::SetServer { name, server, .. } => {
            let name = server_name(name)?;
            let Some(before) = form.servers.iter().find(|s| s.name == *name) else {
                return add(name, &merged(None, server)?);
            };
            if matches!(change, Edit::SetServer { fresh: true, .. }) {
                return Err(ConfigError::Invalid(
                    "There is already a server with that name.".to_owned(),
                ));
            }
            if before.more || before.server.is_none() {
                return Err(ConfigError::Invalid(
                    "This server has settings that would get lost here. Change it in the terminal."
                        .to_owned(),
                ));
            }
            let entry = merged(old(name), server)?;
            // Claude Code can't change one, only add and remove.
            remove(name)?;
            let Err(why) = add(name, &entry) else {
                return Ok(());
            };
            match old(name).map(|old| add(name, &old)) {
                Some(Ok(())) => Err(why),
                _ => Err(ConfigError::Invalid(format!(
                    "{why} The server “{name}” is gone now and has to be added again."
                ))),
            }
        }
        _ => Err(ConfigError::Unreadable),
    }
}

/// The installed program, and where to run it.
#[derive(Debug)]
pub struct Claude<'a> {
    /// The program.
    pub program: &'a Path,
    /// The `PATH` it gets.
    pub search_path: &'a str,
    /// The folder it runs in, which says which project is meant.
    pub cwd: &'a Path,
}

impl Claude<'_> {
    /// Runs it with `input`, which isn't visible to other programs as arguments are.
    fn run(&self, args: &[&str], input: &str) -> Result<(), ConfigError> {
        let mut command = Command::new(self.program);
        command
            .args(args)
            .env("PATH", self.search_path)
            .current_dir(self.cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        crate::process::no_window(&mut command);
        let mut child = command.spawn()?;
        if let Some(mut stdin) = child.stdin.take() {
            // It may end without reading; its answer says why.
            let _ = stdin.write_all(input.as_bytes());
        }
        let started = Instant::now();
        let done = loop {
            match child.try_wait()? {
                Some(status) => break status.success(),
                None if started.elapsed() < TIME_LIMIT => {
                    std::thread::sleep(Duration::from_millis(20));
                }
                None => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(ConfigError::Invalid(
                        "Claude Code didn’t answer in time.".to_owned(),
                    ));
                }
            }
        };
        if done {
            return Ok(());
        }
        let mut said = String::new();
        if let Some(stderr) = child.stderr.take() {
            let _ = stderr.take(2000).read_to_string(&mut said);
        }
        let said = said.replace(|c: char| c.is_control() && c != '\n', "");
        Err(ConfigError::Invalid(format!(
            "Claude Code said: {}",
            said.trim()
        )))
    }
}

#[cfg(test)]
#[cfg(unix)]
mod tests {
    use super::*;
    use crate::config;
    use serde_json::json;
    use std::fs;
    use std::os::unix::fs::PermissionsExt;

    const OLD: &str = r#"{"mcpServers":{"a":{"command":"old","env":{"T":"hunter2"}},
        "b":{"command":"x","timeout":3}}}"#;

    /// Runs a change against a program that writes down what it is told, and fails to add
    /// anything with `bad` in it. Gives the result and the calls.
    fn told(name: &str, scope: Scope, edit: Value) -> (Result<(), ConfigError>, Vec<String>) {
        let dir = std::env::temp_dir().join(format!("lumen-mcp-{name}-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let program = dir.join("claude");
        let script = "#!/bin/sh\nin=$(cat)\necho \"$* | $in\" >> log\n\
            case \"$in\" in *bad*) echo 'no such thing' >&2; exit 1;; esac\n";
        fs::write(&program, script).unwrap();
        fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
        let claude = Claude {
            program: &program,
            search_path: "/usr/bin:/bin",
            cwd: &dir,
        };
        let form = config::form(OLD, &|_| false).unwrap();
        let edit: Edit = serde_json::from_value(edit).unwrap();
        let result = change(&claude, scope, &form, OLD, &edit);
        let log = fs::read_to_string(dir.join("log")).unwrap_or_default();
        fs::remove_dir_all(dir).unwrap();
        (result, log.lines().map(str::to_owned).collect())
    }

    fn set(name: &str, command: &str, fresh: bool) -> Value {
        json!({"type":"setServer","name":name,"fresh":fresh,"server":{"type":"program",
            "command":command,"args":[],"env":[{"name":"T","value":"hunter2"}]}})
    }

    #[test]
    fn values_go_through_the_input_and_never_the_arguments() {
        let (done, calls) = told("add", Scope::You, set("c", "new", true));
        done.unwrap();
        let (arguments, input) = calls[0].split_once(" | ").unwrap();
        assert_eq!(arguments, "mcp add-json --scope user -- c -");
        assert!(input.contains("hunter2") && input.contains("\"new\""));
    }

    #[test]
    fn a_change_that_fails_puts_the_old_one_back() {
        let (done, calls) = told("change", Scope::Private, set("a", "new", false));
        done.unwrap();
        assert!(calls[0].starts_with("mcp remove --scope local -- a"));
        assert!(calls[1].contains("\"new\"") && calls.len() == 2);
        let (done, calls) = told("back", Scope::Private, set("a", "bad", false));
        assert!(done.unwrap_err().to_string().contains("no such thing"));
        assert!(calls[2].contains("\"old\"") && calls[2].contains("hunter2"));
    }

    #[test]
    fn nothing_runs_for_changes_that_would_lose_something() {
        for (name, edit) in [
            ("taken", set("a", "new", true)),
            ("more", set("b", "new", false)),
            ("option", set("--scope", "new", true)),
            ("gone", json!({"type":"removeServer","name":"-x"})),
        ] {
            let (done, calls) = told(name, Scope::You, edit);
            assert!(done.is_err() && calls.is_empty(), "{name}: {calls:?}");
        }
    }
}
