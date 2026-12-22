//! Goes through every lesson in every installed shell it supports, with its own solutions.

#![allow(clippy::unwrap_used)]

use lumen_learn::{Lesson, Miss, Outcome, Practice, Shell, check, lessons, prune};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Command;

/// Name, kind, the flag that takes a script, and what to add to a command so that the folder
/// it ends in is saved and its exit code kept.
const SHELLS: [(&str, Shell, &[&str], &str); 5] = [
    ("bash", Shell::Posix, &["--norc", "-c"], POSIX),
    ("zsh", Shell::Posix, &["-f", "-c"], POSIX),
    ("sh", Shell::Posix, &["-c"], POSIX),
    (
        "fish",
        Shell::Fish,
        &["--no-config", "-c"],
        "\nset s $status; pwd > $LUMEN_CWD; exit $s",
    ),
    (
        "pwsh",
        Shell::Powershell,
        &["-NoProfile", "-Command"],
        "\n$ok = $?; [IO.File]::WriteAllText($env:LUMEN_CWD, (Get-Location).Path); if ($ok) { exit 0 } else { exit 1 }",
    ),
];
const POSIX: &str = "\ns=$?; pwd > \"$LUMEN_CWD\"; exit $s";

struct Temp(PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn installed(shell: &str) -> bool {
    Command::new(shell)
        .args(["-c", "exit 0"])
        .output()
        .is_ok_and(|o| o.status.success())
}

fn go_through(lesson: &Lesson, shell: &str, flags: &[&str], ending: &str, root: &Path) {
    let practice = Practice::create(root, lesson, 1).unwrap();
    let saved = root.join("cwd");
    let mut cwd = practice.path();
    for step in &lesson.steps {
        let at = format!("{} in {shell}: {}", lesson.id, step.title);
        let idle = Outcome {
            exit: Some(0),
            output: "",
            cwd: Some(&cwd),
        };
        assert!(
            step.check.test(&practice.path(), &idle).is_err(),
            "{at}: done before it began"
        );

        let run = Command::new(shell)
            .args(flags)
            .arg(format!("{}{ending}", step.solution))
            .current_dir(&cwd)
            .envs(practice.env())
            .env("LUMEN_CWD", &saved)
            .env("LC_ALL", "C")
            .output()
            .unwrap();
        cwd = PathBuf::from(std::fs::read_to_string(&saved).unwrap().trim_end());
        let output = String::from_utf8_lossy(&run.stdout) + String::from_utf8_lossy(&run.stderr);
        let outcome = Outcome {
            exit: run.status.code(),
            output: &output,
            cwd: Some(&cwd),
        };
        let done = step.check.test(&practice.path(), &outcome);
        assert_eq!(done, Ok(()), "{at}: {output}");
    }
}

#[test]
fn the_solutions_solve_every_lesson() {
    let mut tried = HashSet::new();
    for (shell, kind, flags, ending) in SHELLS.into_iter().filter(|s| installed(s.0)) {
        let root =
            std::env::temp_dir().join(format!("lumen-lessons-{shell}-{}", std::process::id()));
        std::fs::create_dir(&root).unwrap();
        let root = Temp(root.canonicalize().unwrap());
        for lesson in lessons() {
            if lesson.shells.contains(&kind) && (lesson.windows || !cfg!(windows)) {
                go_through(lesson, shell, flags, ending, &root.0);
                tried.insert(lesson.id.as_str());
            }
        }
        assert!(prune(&root.0, |_| false) > 0);
    }
    if cfg!(unix) {
        assert_eq!(tried.len(), lessons().len());
    }
}

#[test]
fn lessons_are_complete_and_safe() {
    let all = lessons();
    assert_eq!(all.len(), 5, "a lesson file is broken");
    let ids: HashSet<_> = all.iter().map(|l| &l.id).collect();
    assert_eq!(ids.len(), all.len());
    for lesson in all {
        assert!(
            !lesson.steps.is_empty() && !lesson.shells.is_empty(),
            "{}",
            lesson.id
        );
        for step in &lesson.steps {
            let dangers = check(&step.solution, false);
            assert!(dangers.is_empty(), "{}: {}", lesson.id, step.solution);
            for text in [&step.text, &step.task, &step.hint, &step.after] {
                assert_eq!(text.matches('`').count() % 2, 0, "{}: {text}", lesson.id);
            }
        }
    }
}

#[test]
fn says_what_is_missing() {
    let step = &lessons()[1].steps[0];
    let nowhere = Path::new("/nonexistent");
    let outcome = |exit| Outcome {
        exit: Some(exit),
        output: "",
        cwd: None,
    };
    assert_eq!(step.check.test(nowhere, &outcome(1)), Err(Miss::Failed));
    let miss = step.check.test(nowhere, &outcome(0)).unwrap_err();
    assert_eq!(miss.describe(), "There is no `projects` yet.");
}
