//! Drives the installed Claude Code against a stand-in for Anthropic's service on this
//! computer (`tests/agent/fake-api.mjs`): no account, no cost, no internet, throwaway home.
//! Skipped where `claude` or `node` isn't installed.
#![cfg(unix)]
#![allow(clippy::unwrap_used, clippy::expect_used)]

use lumen_claude_bridge::config::{self, Edit, Form, Kind, Place, Scope, Server};
use lumen_claude_bridge::event::Outcome;
use lumen_claude_bridge::mcp;
use lumen_claude_bridge::past::{self, Past};
use lumen_claude_bridge::{
    AgentAdapter, AgentEvent, Agents, Answer, Change, Claude, Host, Incoming, Mode, Start, detect,
};
use serde_json::{Value, json};
use std::ffi::OsString;
use std::fs;
use std::io::{BufRead, BufReader};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::time::Duration;

const WAIT: Duration = Duration::from_secs(15);

enum Seen {
    Event(AgentEvent),
    Before(Change),
}

struct Test(Sender<Seen>);

impl Host for Test {
    fn event(&self, event: AgentEvent) {
        let _ = self.0.send(Seen::Event(event));
    }
    fn before(&self, change: Change) {
        let _ = self.0.send(Seen::Before(change));
    }
}

struct World {
    root: PathBuf,
    project: PathBuf,
    api: Child,
    program: PathBuf,
}

impl Drop for World {
    fn drop(&mut self) {
        let _ = self.api.kill();
        let _ = self.api.wait();
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn which(name: &str) -> Option<PathBuf> {
    std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|dir| dir.join(name))
        .find(|file| file.is_file())
}

/// A project, a home and a stand-in service that plays `script`, or `None` to skip the test.
fn world(name: &str, script: impl Fn(&Path) -> Value) -> Option<World> {
    let (Some(claude), Some(node)) = (which("claude"), which("node")) else {
        eprintln!("skipped: claude or node is not installed");
        return None;
    };
    let root = std::env::temp_dir().join(format!("lumen-real-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let project = root.join("project");
    fs::create_dir_all(&project).unwrap();
    fs::create_dir_all(root.join("home")).unwrap();
    let project = project.canonicalize().unwrap();
    fs::write(root.join("script.json"), script(&project).to_string()).unwrap();
    let server = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/agent/fake-api.mjs");
    let mut api = Command::new(node)
        .arg(server)
        .arg(root.join("script.json"))
        .arg(root.join("log.jsonl"))
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut port = String::new();
    BufReader::new(api.stdout.take().unwrap())
        .read_line(&mut port)
        .unwrap();
    // A wrapper sets the throwaway home, so the bridge itself stays as it is in the app.
    let program = root.join("claude");
    let home = root.join("home");
    fs::write(
        &program,
        format!(
            "#!/bin/sh\nexport HOME='{0}' CLAUDE_CONFIG_DIR='{0}/.claude' ANTHROPIC_API_KEY=sk-ant-fake \
             ANTHROPIC_BASE_URL=http://127.0.0.1:{1} CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1\n\
             exec '{2}' \"$@\"\n",
            home.display(),
            port.trim(),
            claude.display()
        ),
    )
    .unwrap();
    fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
    Some(World {
        root,
        project,
        api,
        program,
    })
}

fn start(world: &World, agents: &Agents, mode: Mode) -> (u32, Receiver<Seen>) {
    let start = Start {
        program: world.program.clone(),
        cwd: world.project.clone(),
        search_path: std::env::var("PATH").unwrap(),
        trusted: false,
        mode,
        model: None,
        resume: None,
    };
    let (sender, seen) = channel();
    let adapter = Box::new(Claude::new(&world.project, mode));
    let id = agents.start(&start, adapter, |_| Test(sender)).unwrap();
    (id, seen)
}

fn next_event(seen: &Receiver<Seen>, wanted: impl Fn(&AgentEvent) -> bool) -> AgentEvent {
    loop {
        match seen.recv_timeout(WAIT).expect("the event comes") {
            Seen::Event(event) if wanted(&event) => return event,
            _ => {}
        }
    }
}

fn alive(marker: &str) -> bool {
    let found = Command::new("pgrep").args(["-f", marker]).output().unwrap();
    found.status.success()
}

#[test]
fn edits_ask_first_and_the_undo_point_comes_before_the_change() {
    let Some(world) = world("edit", |project| {
        let file = project.join("a.txt");
        json!([
            [{ "type": "tool_use", "name": "Read", "input": { "file_path": file } }],
            [{ "type": "tool_use", "name": "Edit", "input": { "file_path": file, "old_string": "one", "new_string": "two" } }],
            [{ "type": "text", "text": "Done" }],
        ])
    }) else {
        return;
    };
    let found = detect(&world.program, &std::env::var("PATH").unwrap()).unwrap();
    assert!(found.supported, "{found:?}");
    let file = world.project.join("a.txt");
    fs::write(&file, "one\n").unwrap();
    let agents = Agents::default();
    let (id, seen) = start(&world, &agents, Mode::Ask);
    agents.send(id, "Change it").unwrap();
    let before = loop {
        if let Seen::Before(change) = seen.recv_timeout(WAIT).unwrap() {
            break change;
        }
    };
    assert_eq!(before.file.as_deref(), Some(file.as_path()));
    let AgentEvent::Ask { ask } = next_event(&seen, |e| matches!(e, AgentEvent::Ask { .. })) else {
        unreachable!()
    };
    assert_eq!(fs::read_to_string(&file).unwrap(), "one\n");
    agents
        .answer(
            id,
            &ask.id,
            &Answer::Allow {
                always: false,
                parts: None,
            },
        )
        .unwrap();
    let done = next_event(&seen, |e| matches!(e, AgentEvent::TurnDone { .. }));
    assert!(
        matches!(
            done,
            AgentEvent::TurnDone {
                outcome: Outcome::Done,
                ..
            }
        ),
        "{done:?}"
    );
    assert_eq!(fs::read_to_string(&file).unwrap(), "two\n");
    agents.close(id);
    let ended = next_event(&seen, |e| matches!(e, AgentEvent::Ended { .. }));
    assert_eq!(ended, AgentEvent::Ended { error: None });
    assert!(agents.send(id, "more").is_err());

    // The conversation can be found again where Claude Code itself put it.
    let config = world.root.join("home/.claude");
    let past = past::list(&config, &world.project);
    let [
        Past {
            conversation,
            title,
            ..
        },
    ] = &past[..]
    else {
        panic!("{past:?}")
    };
    assert_eq!(title.as_deref(), Some("Change it"));
    let hits = past::search(&config, &world.project, "DONE", &|| false);
    assert_eq!(hits.len(), 1, "{hits:?}");
    let entries = past::read(&config, &world.project, conversation).unwrap();
    assert_eq!(entries.len(), 4, "{entries:?}");
}

#[test]
fn a_change_can_be_accepted_in_part_and_the_agent_hears_what_was_refused() {
    let lines = |second: &str, eighth: &str| {
        (1..=10)
            .map(|n| match n {
                2 => second.to_owned(),
                8 => eighth.to_owned(),
                _ => format!("line {n}"),
            })
            .collect::<Vec<_>>()
            .join("\n")
    };
    let (old, new) = (lines("line 2", "line 8"), lines("SECOND", "EIGHTH"));
    let Some(world) = world("parts", |project| {
        let file = project.join("a.txt");
        json!([
            [{ "type": "tool_use", "name": "Read", "input": { "file_path": file } }],
            [{ "type": "tool_use", "name": "Edit", "input": { "file_path": file, "old_string": old, "new_string": new } }],
            [{ "type": "text", "text": "Done" }],
        ])
    }) else {
        return;
    };
    let file = world.project.join("a.txt");
    fs::write(&file, &old).unwrap();
    let agents = Agents::default();
    let (id, seen) = start(&world, &agents, Mode::Ask);
    agents.send(id, "Change it").unwrap();
    let AgentEvent::Ask { ask } = next_event(&seen, |e| matches!(e, AgentEvent::Ask { .. })) else {
        unreachable!()
    };
    let answer = Answer::Allow {
        always: false,
        parts: Some(vec![1]),
    };
    agents.answer(id, &ask.id, &answer).unwrap();
    next_event(&seen, |e| matches!(e, AgentEvent::TurnDone { .. }));
    assert_eq!(
        fs::read_to_string(&file).unwrap(),
        lines("line 2", "EIGHTH")
    );
    let sent = fs::read_to_string(world.root.join("log.jsonl")).unwrap();
    let last = sent
        .lines()
        .rfind(|l| l.contains("accepted only some"))
        .unwrap();
    assert!(last.contains("- line 2\\n+ SECOND"), "{last}");
}

#[test]
fn closing_ends_the_command_it_runs_too() {
    // An unusual number, so the search below finds only this command.
    let marker = format!("sleep 31{}", std::process::id());
    // A plain `sleep` needs no permission; one that also makes a file does.
    let command = format!("touch started; {marker}");
    let Some(world) = world(
        "tree",
        move |_| json!([[{ "type": "tool_use", "name": "Bash", "input": { "command": command, "description": "Wait" } }]]),
    ) else {
        return;
    };
    let agents = Agents::default();
    let (id, seen) = start(&world, &agents, Mode::Ask);
    agents.send(id, "Wait").unwrap();
    let AgentEvent::Ask { ask } = next_event(&seen, |e| matches!(e, AgentEvent::Ask { .. })) else {
        unreachable!()
    };
    let answer = Answer::Allow {
        always: false,
        parts: None,
    };
    agents.answer(id, &ask.id, &answer).unwrap();
    let until = |wanted: bool| {
        (0..100).any(|_| {
            std::thread::sleep(Duration::from_millis(50));
            alive(&marker) == wanted
        })
    };
    assert!(until(true), "the command runs");
    agents.close_all();
    assert!(until(false), "the command is gone");
}

/// An agent program made of `cat`, to test the process side alone.
struct Echo;

impl AgentAdapter for Echo {
    fn arguments(&self, _: &Start) -> Vec<OsString> {
        Vec::new()
    }
    fn hello(&mut self) -> Vec<String> {
        vec!["hello".into()]
    }
    fn read(&mut self, line: &str) -> Vec<Incoming> {
        vec![Incoming::Event(AgentEvent::Note { text: line.into() })]
    }
    fn prompt(&mut self, text: &str) -> String {
        text.into()
    }
    fn answer(&mut self, _: &str, _: &Answer) -> Option<String> {
        None
    }
    fn stop(&mut self) -> String {
        "stop".into()
    }
    fn set_mode(&mut self, mode: Mode) -> String {
        format!("{mode:?}")
    }
    fn set_model(&mut self, model: &str) -> String {
        model.into()
    }
    fn output(&self, _: &str) -> Option<String> {
        None
    }
}

#[test]
fn any_agent_program_can_be_plugged_in_and_only_four_run() {
    let agents = Agents::default();
    let start = Start {
        program: "/bin/cat".into(),
        cwd: std::env::temp_dir(),
        search_path: "/bin".into(),
        trusted: true,
        mode: Mode::Ask,
        model: None,
        resume: None,
    };
    let (sender, seen) = channel();
    let ids: Vec<_> = (0..4)
        .map(|_| {
            let sender = sender.clone();
            agents
                .start(&start, Box::new(Echo), |_| Test(sender))
                .unwrap()
        })
        .collect();
    let fifth = agents.start(&start, Box::new(Echo), |_| Test(sender.clone()));
    assert!(fifth.is_err());
    let long = "x".repeat(3_000_000);
    agents.send(ids[0], &long).unwrap();
    next_event(&seen, |e| *e == AgentEvent::Note { text: long.clone() });
    assert!(
        agents
            .answer(
                ids[0],
                "x",
                &Answer::Allow {
                    always: false,
                    parts: None
                }
            )
            .is_err()
    );
    agents.close(ids[1]);
    next_event(&seen, |e| *e == AgentEvent::Ended { error: None });
    agents
        .start(&start, Box::new(Echo), |_| Test(sender))
        .unwrap();
    agents.close_all();
}

#[test]
fn own_servers_are_changed_by_claude_code_itself() {
    // There it takes no server from its input, so that nobody overlooks one. Not worked around:
    // run this test from a terminal of your own.
    if std::env::var_os("CLAUDECODE").is_some() {
        eprintln!("skipped: inside a Claude Code session");
        return;
    }
    let Some(world) = world("servers", |_| json!([])) else {
        return;
    };
    Command::new("git")
        .args(["init", "-q"])
        .current_dir(&world.project)
        .status()
        .unwrap();
    let sub = world.project.join("sub");
    fs::create_dir(&sub).unwrap();
    let config = world.root.join("home/.claude");
    let place = Place {
        state: config.join(".claude.json"),
        config,
        cwd: sub.clone(),
    };
    let search_path = std::env::var("PATH").unwrap();
    let claude = mcp::Claude {
        program: &world.program,
        search_path: &search_path,
        cwd: &sub,
    };
    let read = |scope| -> (String, Form) {
        let text = place
            .read(Kind::Servers, scope)
            .unwrap()
            .unwrap_or_default();
        let form = config::form(&text, &|_| false).unwrap();
        (text, form)
    };
    let change = |scope, edit: Value| {
        let (text, form) = read(scope);
        let edit: Edit = serde_json::from_value(edit).unwrap();
        mcp::change(&claude, scope, &form, &text, &edit)
    };
    let set = |command: &str, fresh: bool| {
        json!({"type":"setServer","name":"files","fresh":fresh,"server":{"type":"program",
            "command":command,"args":["--root","a b"],"env":[{"name":"TOKEN","value":"hunter2"}]}})
    };
    change(Scope::Private, set("one", true)).unwrap();
    assert!(change(Scope::Private, set("one", true)).is_err());
    change(Scope::Private, set("two", false)).unwrap();
    let (_, form) = read(Scope::Private);
    let Some(Server::Program { command, args, env }) = &form.servers[0].server else {
        panic!("{form:?}")
    };
    assert_eq!((command.as_str(), args[1].as_str()), ("two", "a b"));
    assert_eq!(env[0].value, "hunter2");
    assert!(
        !form.servers[0].more,
        "nothing that would get lost next time"
    );
    assert_eq!(read(Scope::You).1, Form::default());
    change(
        Scope::Private,
        json!({"type":"removeServer","name":"files"}),
    )
    .unwrap();
    assert_eq!(read(Scope::Private).1, Form::default());
    let said = change(Scope::You, json!({"type":"removeServer","name":"none"}));
    assert!(said.unwrap_err().to_string().contains("none"));
}
