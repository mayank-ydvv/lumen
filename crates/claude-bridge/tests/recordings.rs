//! Replays recorded Claude Code sessions and broken lines through the adapter.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use lumen_claude_bridge::event::{Account, AskBody, Outcome, TodoState, ToolKind};
use lumen_claude_bridge::markdown::Block;
use lumen_claude_bridge::{AgentAdapter, AgentEvent, Answer, Change, Claude, Incoming, Mode};
use serde_json::Value;
use std::path::Path;

/// What came out of a recording.
#[derive(Default)]
struct Played {
    events: Vec<AgentEvent>,
    changes: Vec<Change>,
    replies: Vec<Value>,
}

/// Feeds a recording to an adapter; `answer` replies to its questions.
fn play(name: &str, mode: Mode, mut answer: impl FnMut(&AskBody) -> Option<Answer>) -> Played {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
    let text = std::fs::read_to_string(path.join(name).with_extension("jsonl")).unwrap();
    let mut claude = Claude::new(Path::new("/work/proj"), mode);
    let mut played = Played::default();
    for line in text.lines().filter(|l| !l.starts_with(">> ")) {
        for incoming in claude.read(line) {
            match incoming {
                Incoming::Event(event) => {
                    if let AgentEvent::Ask { ask } = &event
                        && let Some(answer) = answer(&ask.body)
                    {
                        let line = claude.answer(&ask.id, &answer).expect("fits");
                        played.replies.push(serde_json::from_str(&line).unwrap());
                        assert_eq!(claude.answer(&ask.id, &answer), None, "only once");
                    }
                    played.events.push(event);
                }
                Incoming::Before(change) => played.changes.push(change),
                Incoming::Reply(line) => played.replies.push(serde_json::from_str(&line).unwrap()),
            }
        }
    }
    let unknown = |e: &&AgentEvent| matches!(e, AgentEvent::Unknown { .. });
    assert_eq!(played.events.iter().find(unknown), None, "{name}");
    played
}

#[test]
fn an_edit_a_refused_command_and_the_answer() {
    let mut always = Vec::new();
    let played = play("edit", Mode::Ask, |_| None);
    let mut order = Vec::new();
    for event in &played.events {
        match event {
            AgentEvent::Account { account, models } => {
                assert_eq!((*account, models.len()), (Account::ApiKey, 4));
                order.push("account".to_owned());
            }
            AgentEvent::Ready { version, .. } => order.push(format!("ready {version}")),
            AgentEvent::Tool { card, .. } => order.push(format!("tool {}", card.title)),
            AgentEvent::ToolDone { ok, .. } => order.push(format!("done {ok}")),
            AgentEvent::Ask { ask } => {
                always.push(ask.always.clone());
                order.push(match &ask.body {
                    AskBody::Change { diff } => format!("change {}", diff.path),
                    AskBody::Command { command, .. } => format!("command {command}"),
                    other => panic!("{other:?}"),
                });
            }
            AgentEvent::TurnDone {
                outcome,
                cost,
                tokens,
                ..
            } => {
                assert!(*cost > 0.0 && *tokens > 0);
                order.push(format!("{outcome:?}"));
            }
            AgentEvent::Context { max, .. } => order.push(format!("context {max}")),
            _ => {}
        }
    }
    assert_eq!(
        order,
        [
            "account",
            "ready 2.1.355",
            "tool a.txt",
            "done true",
            "tool a.txt",
            "change a.txt",
            "done true",
            "tool touch made-by-bash",
            "command touch made-by-bash",
            "done false",
            "Done",
            "context 400000",
        ]
    );
    // Edits have no rule to save; the command shows exactly the rule that would be saved.
    assert_eq!(always[0], Vec::<String>::new());
    assert_eq!(always[1], ["Bash(touch made-by-bash *)"]);
    let files: Vec<_> = played.changes.iter().map(|c| c.file.as_deref()).collect();
    assert_eq!(files, [Some(Path::new("/work/proj/a.txt")), None]);
}

#[test]
fn text_arrives_once() {
    let played = play("edit", Mode::Ask, |_| None);
    let texts: Vec<_> = played
        .events
        .iter()
        .filter_map(|e| match e {
            AgentEvent::Text { id, add, .. } if !add.is_empty() => Some((*id, add.clone())),
            _ => None,
        })
        .collect();
    assert_eq!(texts.len(), 2, "{texts:?}");
    let Block::Text { spans } = &texts[1].1[0] else {
        panic!()
    };
    assert_eq!((spans[1].text.as_str(), spans[1].bold), ("done", true));
}

#[test]
fn sensitive_files_ask_and_always_never_reaches_further_than_this_project() {
    let mut careful = Vec::new();
    let played = play("rules", Mode::AcceptEdits, |_| {
        Some(Answer::Allow {
            always: true,
            parts: None,
        })
    });
    for event in &played.events {
        if let AgentEvent::Ask { ask } = event {
            careful.push((ask.card.kind, ask.careful));
        }
    }
    // `.git/hooks` asks in "Accept edits" too, and so does every command.
    assert_eq!(careful[0], (ToolKind::Edit, true));
    assert!(careful[1..].iter().all(|c| c.0 == ToolKind::Command));
    assert_eq!(careful.len(), 3);
    for reply in &played.replies {
        let answer = &reply["response"]["response"];
        for saved in answer["updatedPermissions"]
            .as_array()
            .into_iter()
            .flatten()
        {
            assert_eq!(saved["type"], "addRules");
            assert_eq!(saved["destination"], "localSettings");
        }
    }
    // Every change is announced first, whether a rule allows it or not.
    assert_eq!(played.changes.len(), 6);
}

#[test]
fn accept_edits_lets_only_plain_project_edits_through() {
    let dir = std::env::temp_dir().join(format!("lumen-accept-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let ask = |tool: &str, input: Value, extra: Value| {
        let mut request = serde_json::json!({ "subtype": "can_use_tool", "tool_name": tool, "input": input, "tool_use_id": "t" });
        for (key, value) in extra.as_object().unwrap() {
            request[key] = value.clone();
        }
        serde_json::json!({ "type": "control_request", "request_id": "r", "request": request })
            .to_string()
    };
    let file = |name: &str| serde_json::json!({ "file_path": dir.join(name) });
    let none = serde_json::json!({});
    let accepted = |mode, line: &str| {
        let read = Claude::new(&dir, mode).read(line);
        matches!(read[0], Incoming::Event(AgentEvent::Accepted { .. }))
    };
    let edit = ask("Edit", file("a.txt"), none.clone());
    assert!(accepted(Mode::AcceptEdits, &edit));
    assert!(!accepted(Mode::Ask, &edit) && !accepted(Mode::Plan, &edit));
    for no in [
        ask(
            "Bash",
            serde_json::json!({ "command": "rm a", "file_path": dir.join("a") }),
            none.clone(),
        ),
        ask("mcp__x__Edit", file("a.txt"), none.clone()),
        ask("Edit", file("../out.txt"), none.clone()),
        ask("Write", file(".git/config"), none.clone()),
        ask("Write", serde_json::json!({}), none.clone()),
        ask(
            "Edit",
            file("a"),
            serde_json::json!({ "decision_reason": "sensitive" }),
        ),
        ask(
            "Edit",
            file("a"),
            serde_json::json!({ "blocked_path": "/x" }),
        ),
        ask(
            "Edit",
            file("a"),
            serde_json::json!({ "default_to_no": true }),
        ),
    ] {
        assert!(!accepted(Mode::AcceptEdits, &no), "{no}");
    }
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn questions_and_to_dos() {
    let played = play("question", Mode::Plan, |body| {
        assert!(
            matches!(body, AskBody::Questions { questions } if questions[0].options.len() == 2)
        );
        Some(Answer::Answers {
            answers: vec!["Blue".into()],
        })
    });
    let answered = &played.replies[0]["response"]["response"]["updatedInput"]["answers"];
    assert_eq!(answered["Which colour?"], "Blue");
    let todos: Vec<_> = played
        .events
        .iter()
        .filter_map(|e| match e {
            AgentEvent::Todos { todos } => Some((todos[0].text.as_str(), todos[0].state)),
            _ => None,
        })
        .collect();
    assert_eq!(
        todos,
        [
            ("Paint it", TodoState::Waiting),
            ("Paint it", TodoState::Doing)
        ]
    );
}

#[test]
fn a_question_cannot_be_answered_with_a_plain_yes() {
    let line = r#"{"type":"control_request","request_id":"r","request":{"subtype":"can_use_tool","tool_name":"AskUserQuestion","input":{"questions":[{"question":"Q?"}]}}}"#;
    let mut claude = Claude::new(Path::new("/work"), Mode::Ask);
    claude.read(line);
    assert_eq!(
        claude.answer(
            "r",
            &Answer::Allow {
                always: false,
                parts: None
            }
        ),
        None
    );
    let wrong = Answer::Answers { answers: vec![] };
    assert_eq!(claude.answer("r", &wrong), None);
    let no = Answer::Deny { reason: " ".into() };
    assert!(
        claude
            .answer("r", &no)
            .unwrap()
            .contains(r#""behavior":"deny""#)
    );
}

#[test]
fn a_plan_is_shown_and_a_stop_is_no_error() {
    let mut plans = 0;
    play("plan", Mode::Plan, |body| {
        assert!(matches!(body, AskBody::Plan { plan } if matches!(plan[0], Block::Heading { .. })));
        plans += 1;
        Some(Answer::Allow {
            always: false,
            parts: None,
        })
    });
    assert_eq!(plans, 1);
    let stopped = play("stop", Mode::Ask, |_| {
        Some(Answer::Allow {
            always: false,
            parts: None,
        })
    });
    let outcomes: Vec<_> = stopped
        .events
        .iter()
        .filter_map(|e| match e {
            AgentEvent::TurnDone {
                outcome, message, ..
            } => Some((*outcome, message.is_some())),
            _ => None,
        })
        .collect();
    assert_eq!(
        outcomes,
        [(Outcome::Stopped, false), (Outcome::Done, false)]
    );
}

#[test]
fn broken_and_unknown_lines_never_fail() {
    let mut claude = Claude::new(Path::new("/work"), Mode::Ask);
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
    for name in ["edit", "rules", "plan", "question", "stop"] {
        let text = std::fs::read_to_string(path.join(name).with_extension("jsonl")).unwrap();
        for line in text.lines() {
            for cut in [line.len() / 3, line.len() / 2, line.len() - 1] {
                claude.read(&String::from_utf8_lossy(&line.as_bytes()[..cut]));
            }
            // Every value replaced by another kind of value.
            for other in ["null", "[]", "7", r#""x""#, "{}"] {
                let mut value: Value =
                    serde_json::from_str(line.trim_start_matches(">> ")).unwrap();
                for (_, v) in value.as_object_mut().unwrap().iter_mut().skip(1) {
                    *v = serde_json::from_str(other).unwrap();
                }
                claude.read(&value.to_string());
            }
        }
    }
    let known = |kind: &str| AgentEvent::Unknown { kind: kind.into() };
    assert_eq!(claude.read("not json"), [Incoming::Event(known("text"))]);
    assert_eq!(
        claude.read(r#"{"type":"new"}"#),
        [Incoming::Event(known("new"))]
    );
    // A new kind of question gets an answer, so the agent doesn't wait for ever.
    let read =
        claude.read(r#"{"type":"control_request","request_id":"9","request":{"subtype":"new"}}"#);
    assert!(matches!(&read[1], Incoming::Reply(line) if line.contains(r#""subtype":"error""#)));
}
