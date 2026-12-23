//! Plays the practice lessons from start to end, with a wrong answer to every question, and
//! gives what the panel would show.

use lumen_claude_bridge::event::AskBody;
use lumen_claude_bridge::rehearsal::{Goal, Stage};
use lumen_claude_bridge::{AgentEvent, Answer, Change, Host, Pace, Part, Rehearsal};
use lumen_diff::Chunk;
use lumen_git::Checkpoints;
use lumen_learn::{Lesson, Practice, Step};
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

enum Seen {
    Event(Box<AgentEvent>),
    Reached,
    Missed(String),
}

struct Watcher {
    seen: Sender<Seen>,
    steps: Vec<Step>,
    at: Arc<Mutex<usize>>,
    points: Arc<Mutex<Checkpoints>>,
}

impl Host for Watcher {
    fn event(&self, event: AgentEvent) {
        let _ = self.seen.send(Seen::Event(Box::new(event)));
    }

    fn before(&self, change: Change) {
        let mut points = self.points.lock().unwrap();
        let file = change.file.unwrap();
        assert!(points.covers(&file));
        let soon = Instant::now() + Duration::from_secs(5);
        let point = points.save("practice", &change.title, Some(&file), soon);
        self.event(AgentEvent::Undo {
            tool: change.tool_use,
            point: Some(point.unwrap()),
            problem: None,
        });
    }
}

impl Stage for Watcher {
    fn reached(&self) -> Option<Part> {
        let mut at = self.at.lock().unwrap();
        *at += 1;
        let _ = self.seen.send(Seen::Reached);
        self.steps.get(*at).and_then(Step::part).cloned()
    }

    fn missed(&self, why: &str) {
        let _ = self.seen.send(Seen::Missed(why.to_owned()));
    }
}

fn yes(parts: Option<Vec<u32>>) -> Answer {
    Answer::Allow {
        always: false,
        parts,
    }
}

fn no() -> Answer {
    Answer::Deny {
        reason: String::new(),
    }
}

/// The right answer to a question.
fn right(goal: &Goal, body: &AskBody) -> Answer {
    match (goal, body) {
        (Goal::Accept, _) => yes(None),
        (Goal::Refuse, _) => no(),
        (Goal::Answer, AskBody::Questions { questions }) => Answer::Answers {
            answers: vec![questions[0].options[0].label.clone()],
        },
        (Goal::Without(text), AskBody::Change { diff }) => {
            let parts: Vec<_> = (diff.chunks.iter())
                .filter_map(|c| match c {
                    Chunk::Part { part, added, .. } => Some((*part, added)),
                    _ => None,
                })
                .collect();
            let wanted: Vec<_> = (parts.iter())
                .filter(|(_, added)| !added.iter().any(|l| l.contains(text)))
                .map(|(part, _)| *part)
                .collect();
            assert_eq!((parts.len(), wanted.len()), (3, 2), "as the lesson says");
            yes(Some(wanted))
        }
        _ => panic!("no answer for {goal:?}"),
    }
}

/// How the mock core knows a goal.
pub(super) fn name(goal: &Goal) -> &'static str {
    match goal {
        Goal::Write(_) => "write",
        Goal::Mode => "mode",
        Goal::Accept => "accept",
        Goal::Refuse => "refuse",
        Goal::Without(_) => "without",
        Goal::Answer => "answer",
        Goal::Undo => "undo",
        Goal::Stop => "stop",
    }
}

fn next(seen: &Receiver<Seen>) -> Seen {
    seen.recv_timeout(Duration::from_secs(5)).unwrap()
}

/// Everything in the folder.
fn files(folder: &Path) -> BTreeMap<String, String> {
    let read = |e: std::fs::DirEntry| {
        let name = e.file_name().into_string().unwrap();
        (name, std::fs::read_to_string(e.path()).unwrap())
    };
    let entries = std::fs::read_dir(folder).unwrap();
    entries.map(|e| read(e.unwrap())).collect()
}

fn silent(folder: &Path, done: &[Part]) -> BTreeMap<String, String> {
    let (seen, _keep) = channel();
    let points = Checkpoints::outside_git(folder, folder).unwrap();
    let stage = Watcher {
        seen,
        steps: Vec::new(),
        at: Arc::default(),
        points: Arc::new(Mutex::new(points)),
    };
    Rehearsal::start(folder, done, None, Pace::Instant, stage).unwrap();
    files(folder)
}

/// Goes through a lesson and gives the events that each of its steps begins with.
pub(super) fn events(lesson: &Lesson) -> Vec<Vec<AgentEvent>> {
    if !lesson.uses_panel() {
        return Vec::new();
    }
    let root = std::env::temp_dir().join(format!(
        "lumen-rehearsed-{}-{}",
        lesson.id,
        std::process::id()
    ));
    let practice = Practice::create(&root, lesson, 1).unwrap();
    let folder = practice.path().canonicalize().unwrap();
    let points = Checkpoints::outside_git(&folder, &practice.undo_store()).unwrap();
    let (points, at) = (Arc::new(Mutex::new(points)), Arc::new(Mutex::new(0)));
    let (sender, seen) = channel();
    let stage = Watcher {
        seen: sender,
        steps: lesson.steps.clone(),
        at: Arc::clone(&at),
        points: Arc::clone(&points),
    };
    let part = |i: usize| lesson.steps.get(i).and_then(Step::part);
    let rehearsal = Rehearsal::start(&folder, &[], part(0).cloned(), Pace::Instant, stage).unwrap();
    let mut shown = vec![Vec::new(); lesson.steps.len()];
    let mut done = Vec::new();
    for (i, step) in lesson.steps.iter().enumerate() {
        let name = format!("{}: {}", lesson.id, step.title);
        if let Some(part) = step.part() {
            play(&rehearsal, &seen, part, &points, &mut shown[i], &name);
            done.push(part.clone());
            // What is said after the last part of a turn belongs to it.
            if !lesson
                .steps
                .get(i + 1)
                .and_then(Step::part)
                .is_some_and(Part::plays)
                && !matches!(part.goal, Goal::Mode | Goal::Undo | Goal::Stop)
            {
                loop {
                    let Seen::Event(event) = next(&seen) else {
                        panic!("{name}: goes on")
                    };
                    let over = matches!(*event, AgentEvent::TurnDone { .. });
                    shown[i].push(*event);
                    if over {
                        break;
                    }
                }
            }
        } else {
            *at.lock().unwrap() += 1;
        }
        if let Some(next) = part(i + 1).filter(|p| !p.plays() && step.part().is_none()) {
            rehearsal.cue(next.clone()).unwrap();
        }

        // Going on here after a restart gives the same files.
        let again = Practice::create(&root, lesson, 2 + i as u64).unwrap();
        assert_eq!(silent(&again.path(), &done), files(&folder), "{name}");
    }
    rehearsal.close();
    std::fs::remove_dir_all(&root).unwrap();
    shown
}

fn play(
    rehearsal: &Rehearsal,
    seen: &Receiver<Seen>,
    part: &Part,
    points: &Mutex<Checkpoints>,
    shown: &mut Vec<AgentEvent>,
    name: &str,
) {
    match part.goal {
        Goal::Write(_) => rehearsal.send().unwrap(),
        Goal::Mode => rehearsal.plan_first().unwrap(),
        Goal::Undo => {
            let mut points = points.lock().unwrap();
            let last = points.list("practice").unwrap().pop().unwrap().number;
            let soon = Instant::now() + Duration::from_secs(5);
            assert_ne!(points.compare("practice", last, soon).unwrap().len(), 0);
            points.restore("practice", last, soon).unwrap();
            rehearsal.undone().unwrap();
        }
        _ => {}
    }
    let mut tried = false;
    loop {
        match next(seen) {
            Seen::Reached => return,
            Seen::Missed(why) => {
                assert!(tried && why == part.otherwise, "{name}: {why}");
            }
            Seen::Event(event) => {
                if let AgentEvent::Ask { ask } = &*event {
                    let answer = if tried {
                        right(&part.goal, &ask.body)
                    } else {
                        // First the wrong one.
                        match part.goal {
                            Goal::Refuse | Goal::Without(_) => yes(None),
                            _ => no(),
                        }
                    };
                    rehearsal.answer(&ask.id, answer).unwrap();
                    if !tried {
                        shown.push(*event);
                    }
                    tried = true;
                    continue;
                }
                let thinks = matches!(*event, AgentEvent::Thinking);
                if !tried {
                    shown.push(*event);
                    if thinks && part.goal == Goal::Stop && shown.len() > 1 {
                        rehearsal.stop().unwrap();
                    }
                }
            }
        }
    }
}
