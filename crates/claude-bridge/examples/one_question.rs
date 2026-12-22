//! Asks your own Claude Code one tiny question the way the Agent panel does, to see whether your
//! sign-in works there. It counts towards your usage. Everything Claude wants to do is refused.
//!
//! ```sh
//! cargo run -q -p lumen-claude-bridge --example one_question
//! ```

use lumen_claude_bridge::event::{Account, Outcome};
use lumen_claude_bridge::markdown::Block;
use lumen_claude_bridge::{AgentEvent, Agents, Answer, Change, Claude, Host, Mode, Start, detect};
use std::sync::mpsc::{Sender, channel};
use std::time::Duration;

struct Events(Sender<AgentEvent>);

impl Host for Events {
    fn event(&self, event: AgentEvent) {
        let _ = self.0.send(event);
    }
    fn before(&self, _: Change) {}
}

fn text(blocks: &[Block]) -> String {
    let texts = blocks.iter().filter_map(|block| match block {
        Block::Text { spans } => Some(spans.iter().map(|s| s.text.as_str()).collect::<String>()),
        _ => None,
    });
    texts.collect::<Vec<_>>().join("\n")
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let search_path = std::env::var("PATH")?;
    let program = std::env::split_paths(&search_path)
        .map(|folder| {
            folder.join(if cfg!(windows) {
                "claude.exe"
            } else {
                "claude"
            })
        })
        .find(|file| file.is_file())
        .ok_or("Claude Code isn't installed here")?;
    let found = detect(&program, &search_path).ok_or("Claude Code didn't say its version")?;
    println!(
        "Claude Code {}, supported: {}",
        found.version, found.supported
    );
    let cwd = std::env::temp_dir().join("lumen-one-question");
    std::fs::create_dir_all(&cwd)?;
    let start = Start {
        program,
        cwd: cwd.canonicalize()?,
        search_path,
        trusted: false,
        mode: Mode::Ask,
        model: None,
        resume: None,
    };
    let (agents, (send, events)) = (Agents::default(), channel());
    let adapter = Box::new(Claude::new(&start.cwd, start.mode));
    let session = agents.start(&start, adapter, |_| Events(send))?;
    agents.send(session, "Reply with only the word: ready")?;
    let mut worked = false;
    while let Ok(event) = events.recv_timeout(Duration::from_secs(90)) {
        match event {
            AgentEvent::Account { account, .. } => println!(
                "Signed in with: {}",
                match account {
                    Account::Plan => "your Claude account",
                    Account::ApiKey => "an API key",
                    Account::Other => "another provider",
                    Account::SignedOut => "nothing (run `claude` once to sign in)",
                }
            ),
            AgentEvent::Text { add, .. } if !add.is_empty() => println!("Claude: {}", text(&add)),
            AgentEvent::Ask { ask } => {
                let reason = String::new();
                agents.answer(session, &ask.id, &Answer::Deny { reason })?;
            }
            AgentEvent::TurnDone {
                outcome, message, ..
            } => {
                worked = outcome == Outcome::Done;
                println!("Result: {outcome:?} {}", message.unwrap_or_default());
                break;
            }
            AgentEvent::Ended { error } => {
                println!("It ended: {}", error.unwrap_or_default());
                break;
            }
            _ => {}
        }
    }
    agents.close_all();
    println!(
        "{}",
        if worked {
            "It works."
        } else {
            "It did not work."
        }
    );
    Ok(())
}
