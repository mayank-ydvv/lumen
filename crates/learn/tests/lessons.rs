//! Goes through every lesson in every installed shell it supports, with its own solutions.

#![allow(clippy::unwrap_used)]

use lumen_claude_bridge::Part;
use lumen_learn::{
    Exercise, Lesson, Miss, Outcome, Practice, Shell, Sight, Step, Todo, check, lesson, lesson_of,
    lessons, prune, words,
};
use regex::Regex;
use std::collections::HashSet;
use std::io::{BufRead, BufReader, Write};
#[cfg(unix)]
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;

/// Name, kind, the flags that take a script, and what to add to a command so that the folder
/// it ends in is saved and its exit code kept (not needed for a lasting shell). PowerShell gets
/// no `exit 0`, because that throws away a table it is still laying out.
type ShellRow = (&'static str, Shell, &'static [&'static str], &'static str);
const SHELLS: [ShellRow; 5] = [
    ("bash", Shell::Posix, &["--norc", "-c"], ""),
    ("zsh", Shell::Posix, &["-f", "-c"], ""),
    ("sh", Shell::Posix, &["-c"], ""),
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
        "\n$ok = $?; [IO.File]::WriteAllText($env:LUMEN_CWD, (Get-Location).Path); if (-not $ok) { exit 1 }",
    ),
];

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

/// The example in the guide for lesson writers, read as a stranger's lesson.
fn example() -> Lesson {
    let guide = include_str!("../../../docs/guide/writing-lessons.md");
    let yaml = guide.split("```yaml\n").nth(1).unwrap();
    Lesson::parse(yaml.split("```").next().unwrap()).unwrap()
}

fn exercise(step: &Step) -> Option<&Exercise> {
    match &step.todo {
        Todo::Command(exercise) => Some(exercise),
        _ => None,
    }
}

/// What a command did: its exit code, what it printed, and the folder it ended in.
type Ran = (Option<i32>, String, PathBuf);

/// A shell that goes on from step to step like the one in the practice tab, so that variables
/// and programs in the background last.
struct Lasting {
    shell: Child,
    lines: BufReader<ChildStdout>,
    keys: ChildStdin,
}

impl Lasting {
    fn start(shell: &str, flags: &[&str], practice: &Practice) -> Self {
        let mut shell = Command::new(shell);
        #[cfg(unix)]
        shell.process_group(0);
        let mut shell = shell
            .args(flags.iter().filter(|f| **f != "-c"))
            .current_dir(practice.path())
            .envs(practice.env())
            .env("LC_ALL", "C")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let mut lasting = Self {
            lines: BufReader::new(shell.stdout.take().unwrap()),
            keys: shell.stdin.take().unwrap(),
            shell,
        };
        // bash knows aliases only at a real prompt, unless it is asked to.
        lasting.run("exec 2>&1; shopt -s expand_aliases");
        // Ctrl+C reaches the shell too, which goes on, and the programs it starts, which end.
        lasting.run("trap : INT");
        lasting
    }

    fn run(&mut self, command: &str) -> Ran {
        let keys = &mut self.keys;
        writeln!(keys, "{command}\nprintf '\\n%s\\n' \"=done $? $PWD\"").unwrap();
        let mut output = String::new();
        loop {
            let mut line = Vec::new();
            let read = self.lines.read_until(b'\n', &mut line).unwrap();
            assert!(read > 0, "the shell ended after {command}: {output}");
            let line = String::from_utf8_lossy(&line);
            if let Some((code, cwd)) = line
                .strip_prefix("=done ")
                .and_then(|end| end.trim_end().split_once(' '))
            {
                output.pop(); // the line break before the mark
                return (code.parse().ok(), output, PathBuf::from(cwd));
            }
            output.push_str(&line);
        }
    }
}

/// Sends a signal to a shell and all it started.
fn signal(name: &str, shell: u32) {
    let group = format!("-{shell}");
    let _ = Command::new("kill").args([name, "--", &group]).output();
}

/// How many programs a shell has started that still run, and itself.
fn members(shell: u32) -> usize {
    let listed = Command::new("ps").args(["-A", "-o", "pgid="]).output();
    let listed = listed.map(|o| String::from_utf8_lossy(&o.stdout).into_owned());
    let group = shell.to_string();
    listed.map_or(0, |all| all.lines().filter(|l| l.trim() == group).count())
}

impl Drop for Lasting {
    fn drop(&mut self) {
        signal("-KILL", self.shell.id()); // also what a lesson left in the background
        let _ = self.shell.wait();
    }
}

/// Runs a command in a shell of its own, for the shells that can't be driven through a pipe.
fn run_alone(shell: &str, flags: &[&str], script: &str, cwd: &Path, practice: &Practice) -> Ran {
    let saved = practice.path().with_extension("cwd");
    let run = Command::new(shell)
        .args(flags)
        .arg(script)
        .current_dir(cwd)
        .envs(practice.env())
        .env("LUMEN_CWD", &saved)
        .env("LC_ALL", "C")
        .output()
        .unwrap();
    let cwd = PathBuf::from(std::fs::read_to_string(&saved).unwrap().trim_end());
    std::fs::remove_file(&saved).unwrap();
    let output = String::from_utf8_lossy(&run.stdout) + String::from_utf8_lossy(&run.stderr);
    (run.status.code(), output.into_owned(), cwd)
}

fn go_through(lesson: &Lesson, (shell, kind, flags, ending): ShellRow, root: &Path) {
    let practice = Practice::create(root, lesson, 1).unwrap();
    let mut lasting = (kind == Shell::Posix).then(|| Lasting::start(shell, flags, &practice));
    let mut cwd = practice.path();
    let exercises = lesson.steps.iter().filter_map(|s| Some((s, exercise(s)?)));
    for (step, exercise) in exercises {
        let at = format!("{} in {shell}: {}", lesson.id, step.title);
        let idle = Outcome {
            command: "",
            exit: Some(0),
            output: "",
            cwd: Some(&cwd),
        };
        assert!(
            exercise.check.test(&practice.path(), &idle).is_err(),
            "{at}: done before it began"
        );

        let (exit, output, now) = match &mut lasting {
            Some(shell) if exercise.task.contains("Ctrl+C") => {
                let id = shell.shell.id();
                let before = members(id);
                let keys = std::thread::spawn(move || {
                    // On a busy computer the program may take a while to start. Too early a key
                    // would be lost, and the program would run on.
                    for _ in 0..100 {
                        if members(id) > before {
                            break;
                        }
                        std::thread::sleep(Duration::from_millis(100));
                    }
                    std::thread::sleep(Duration::from_millis(300));
                    signal("-INT", id);
                });
                let ran = shell.run(&exercise.solution);
                keys.join().unwrap();
                ran
            }
            Some(shell) => shell.run(&exercise.solution),
            None => {
                let script = format!("{}{ending}", exercise.solution);
                run_alone(shell, flags, &script, &cwd, &practice)
            }
        };
        cwd = now;
        let outcome = Outcome {
            command: &exercise.solution,
            exit,
            output: &output,
            cwd: Some(&cwd),
        };
        let done = exercise.check.test(&practice.path(), &outcome);
        assert_eq!(done, Ok(()), "{at}: {output}");
    }
}

/// Goes through one lesson in every shell that is installed and that it works in.
fn go_through_all(lesson: &Lesson) -> bool {
    let mut tried = false;
    for row in SHELLS.into_iter().filter(|s| installed(s.0)) {
        // On Windows a lesson runs in PowerShell; a bash there comes with Git and has other paths.
        let elsewhere = cfg!(windows) && (row.1 == Shell::Posix || !lesson.windows);
        if !lesson.shells.contains(&row.1) || elsewhere {
            continue;
        }
        let name = format!("lumen-{}-{}-{}", lesson.id, row.0, std::process::id());
        let root = std::env::temp_dir().join(name);
        std::fs::create_dir(&root).unwrap();
        let root = Temp(root.canonicalize().unwrap());
        go_through(lesson, row, &root.0);
        assert!(prune(&root.0, |_| false) > 0);
        tried = true;
    }
    tried
}

/// Four lessons at the same time, because some have to wait. One lesson never runs twice at
/// once: it would find its own programs of the other run.
#[test]
fn the_solutions_solve_every_lesson() {
    // A test started with `&` by a script ignores Ctrl+C, and so does all it starts: the lessons that
    // teach the key would wait for ever.
    let ignored = Command::new("sh").args(["-c", "kill -INT $$"]).status();
    assert!(
        cfg!(windows) || !ignored.unwrap().success(),
        "Ctrl+C is ignored here. Start the tests in the foreground, or after `set -m`."
    );
    let example = example();
    let waiting = Mutex::new(lessons().iter().chain([&example]));
    let work = || {
        while let Some(lesson) = { waiting.lock().unwrap().next() } {
            let needed = cfg!(unix) && lesson.uses_terminal();
            assert!(go_through_all(lesson) || !needed, "{}: no shell", lesson.id);
        }
    };
    std::thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(work);
        }
    });
}

/// The lines of the lesson that is for real, in a home folder made for this test. What only
/// Anthropic or the learner can do is left out.
#[test]
fn the_lines_for_real_do_what_their_steps_look_for() {
    let real = lesson("real").unwrap();
    let looks: Vec<_> = real
        .steps
        .iter()
        .filter_map(|s| match &s.todo {
            Todo::Look(look) => Some(look),
            _ => None,
        })
        .collect();
    for look in &looks {
        for kind in [Shell::Posix, Shell::Fish, Shell::Powershell] {
            let Some(line) = &look.line else { continue };
            let line = line.fill(kind, ".zshrc");
            let warned = check(&line, kind == Shell::Powershell).len();
            let expected = usize::from(look.sight == Sight::Installed);
            assert_eq!(warned, expected, "{line}");
            assert!(!line.contains(['{', '\n']), "{line}");
        }
    }
    if cfg!(windows) {
        return;
    }
    for (shell, kind, flags, _) in SHELLS.into_iter().filter(|s| s.0 != "sh" && installed(s.0)) {
        if kind == Shell::Powershell {
            continue; // it changes the user's settings on Windows, not a file in the home folder
        }
        let home = std::env::temp_dir().join(format!("lumen-real-{shell}-{}", std::process::id()));
        std::fs::create_dir_all(home.join(".local/bin")).unwrap();
        let home = Temp(home.canonicalize().unwrap());
        let program = home.0.join(".local/bin/claude");
        std::fs::write(&program, "#!/bin/sh\necho found\n").unwrap();
        #[cfg(unix)]
        std::fs::set_permissions(
            &program,
            std::os::unix::fs::PermissionsExt::from_mode(0o755),
        )
        .unwrap();
        let line = |sight: &Sight| {
            let look = looks.iter().find(|l| l.sight == *sight).unwrap();
            look.line.as_ref().unwrap().fill(kind, ".profile-of-test")
        };
        let folder = "my-page".to_owned();
        let script = [
            line(&Sight::Reachable),
            line(&Sight::Made(folder.clone())),
            line(&Sight::Inside(folder)),
            "claude; pwd".to_owned(),
        ]
        .join("\n");
        // fish builds its PATH in its own settings, which are safe to load from this home folder.
        let flags = flags.iter().filter(|f| **f != "--no-config");
        let run = Command::new(shell)
            .args(flags)
            .arg(script)
            .current_dir("/")
            .env("HOME", &home.0)
            .env("PATH", "/usr/bin:/bin")
            .env_remove("XDG_CONFIG_HOME")
            .env_remove("XDG_DATA_HOME")
            .output();
        // A shell that isn't in the usual folders has to be named in full; skip it.
        let Ok(run) = run else { continue };
        let text = String::from_utf8_lossy(&run.stdout);
        let expected = format!("found\n{}\n", home.0.join("my-page").display());
        assert_eq!(
            text,
            expected,
            "{shell}: {}",
            String::from_utf8_lossy(&run.stderr)
        );
    }
}

#[test]
fn a_real_lesson_goes_on_where_a_new_pane_can() {
    let real = lesson("real").unwrap();
    let inside = |s: &Step| matches!(&s.todo, Todo::Look(l) if matches!(l.sight, Sight::Inside(_)));
    let first = real.steps.iter().position(inside).unwrap();
    assert!(!real.starts_over() && real.uses_terminal() && !real.uses_panel());
    assert_eq!(real.resume_at(2), 2);
    assert_eq!(real.resume_at(first + 3), first);
}

#[test]
fn lessons_are_complete_and_safe() {
    let all = lessons();
    assert_eq!(all.len(), 37, "a lesson file is broken");
    let ids: HashSet<_> = all.iter().map(|l| &l.id).collect();
    assert_eq!(ids.len(), all.len());
    for lesson in all {
        assert!(
            !lesson.steps.is_empty() && lesson.uses_terminal() != lesson.shells.is_empty(),
            "{}",
            lesson.id
        );
        for step in &lesson.steps {
            if let Some(Exercise { solution, .. }) = exercise(step) {
                let dangers = check(solution, false);
                assert!(dangers.is_empty(), "{}: {solution}", lesson.id);
            }
            if let Some(link) = &step.link {
                assert!(link.url.starts_with("https://"), "{}", link.url);
            }
            for text in step.texts() {
                assert_eq!(text.matches('`').count() % 2, 0, "{}: {text}", lesson.id);
            }
        }
    }
}

/// The two lessons that every course builds on.
const BASICS: [&str; 2] = ["computer", "terminal"];

/// Goes through one course, whose reader knows the words in `known`, and adds those it explains.
fn read_course(course: Option<&str>, known: &mut HashSet<String>) {
    let list = words();
    for lesson in lessons().iter().filter(|l| l.course.as_deref() == course) {
        for step in &lesson.steps {
            for word in &step.words {
                assert!(list.iter().any(|w| w.word == *word), "{word} isn't listed");
                assert!(known.insert(word.clone()), "{word} is explained twice");
            }
            // What is between backticks is a file's name or a command, not a word to explain.
            let prose = |t: &str| t.split('`').step_by(2).collect::<Vec<_>>().join(" ");
            let command = exercise(step).map(|e| e.solution.as_str());
            let text = step
                .texts()
                .into_iter()
                .filter(|t| Some(*t) != command)
                .map(prose)
                .collect::<Vec<_>>()
                .join("\n");
            for term in list.iter().filter(|w| !known.contains(&w.word)) {
                let forms: Vec<_> = [&term.word].into_iter().chain(&term.also).collect();
                for form in forms {
                    // “Claude” is also the start of “Claude Code”.
                    let found = Regex::new(&format!(r"(?i)\b{form}\b"))
                        .unwrap()
                        .is_match(&text);
                    let at = format!("{}: {}", lesson.id, step.title);
                    assert!(!found, "“{form}” comes too early in {at}");
                }
            }
        }
    }
}

#[test]
fn the_courses_explain_every_word_before_they_use_it() {
    let basics = || -> HashSet<String> {
        let steps = BASICS.iter().flat_map(|id| &lesson(id).unwrap().steps);
        steps.flat_map(|s| s.words.clone()).collect()
    };
    let mut explained = HashSet::new();
    for (course, mut known) in [
        (Some("claude"), HashSet::new()),
        (Some("computer"), basics()),
        (None, basics()),
    ] {
        read_course(course, &mut known);
        explained.extend(known);
    }
    let courses: HashSet<_> = lessons().iter().map(|l| l.course.as_deref()).collect();
    assert!(courses.is_subset(&HashSet::from([Some("claude"), Some("computer"), None])));
    let never: Vec<_> = words()
        .iter()
        .filter(|w| !explained.contains(&w.word))
        .collect();
    assert!(never.is_empty(), "never explained: {never:?}");
}

#[test]
fn the_agent_only_acts_when_it_was_asked() {
    use lumen_claude_bridge::rehearsal::Goal;
    for lesson in lessons().iter().filter(|l| l.uses_panel()) {
        for (i, step) in lesson.steps.iter().enumerate() {
            let at = format!("{}: {}", lesson.id, step.title);
            let next = lesson.steps.get(i + 1).and_then(Step::part);
            let next_plays = next.is_some_and(Part::plays);
            let Some(part) = step.part() else {
                assert!(!next_plays, "{at}: nobody asked for what comes next");
                continue;
            };
            let asked = matches!(part.goal, Goal::Write(_));
            assert!(!asked || next_plays, "{at}: no answer follows");
            assert!(asked || part.plays() || !next_plays, "{at}");
            assert!(
                part.goal != Goal::Stop || !next_plays,
                "{at}: it was stopped"
            );
        }
        for done in 0..=lesson.steps.len() {
            let at = lesson.resume_at(done);
            let plays = |i: usize| {
                lesson
                    .steps
                    .get(i)
                    .and_then(Step::part)
                    .is_some_and(Part::plays)
            };
            assert!(at <= done && !plays(at), "{}: {done}", lesson.id);
        }
    }
    let trouble = lesson("trouble").unwrap();
    let undo = trouble
        .steps
        .iter()
        .position(|s| s.title == "Go back")
        .unwrap();
    // The change comes with the answer to the second step.
    assert_eq!(trouble.resume_at(undo), 1);
    assert_eq!(trouble.resume_at(undo + 1), undo + 1);
}

#[test]
fn says_what_is_missing() {
    let step = exercise(&lesson("files").unwrap().steps[0]).unwrap();
    let nowhere = Path::new("/nonexistent");
    let outcome = |exit| Outcome {
        command: "",
        exit: Some(exit),
        output: "",
        cwd: None,
    };
    assert_eq!(step.check.test(nowhere, &outcome(1)), Err(Miss::Failed));
    let miss = step.check.test(nowhere, &outcome(0)).unwrap_err();
    assert_eq!(miss.describe(), "There is no `projects` yet.");
}

#[test]
fn a_plugins_lesson_cant_bring_hidden_files_or_a_git_project() {
    let with = |id: &str, item: &str| {
        Lesson::parse(&format!(
            "id: {id}\ntitle: T\nabout: A\nminutes: 1\nshells: [posix]\nsetup:\n  - {item}\nsteps:\n  - {{ title: t, text: t, task: t, hint: h, solution: ls, check: {{}} }}\n"
        ))
    };
    assert!(with("hello-2", "{ file: notes/a b.txt, text: hi }").is_ok());
    for item in [
        "{ file: .git/config, text: x }",
        "{ file: a/.GIT/config, text: x }",
        "{ folder: .vim }",
        "{ file: head, text: x }",
        "{ file: repo/HEAD, text: x }",
        "{ file: GIT~1/config, text: x }",
        "{ file: ../up, text: x }",
        "{ file: /etc/x, text: x }",
    ] {
        assert!(with("hello", item).is_err(), "{item}");
    }
    for id in ["Hello", "a.b", "../a", "\"\""] {
        assert!(with(id, "{ folder: a }").is_err(), "{id}");
    }
}

#[test]
fn a_step_is_one_of_three_kinds() {
    let own =
        |fields: &str| serde_saphyr::from_str::<Step>(&format!("title: t\ntext: t\n{fields}"));
    assert!(matches!(own("").unwrap().todo, Todo::Read));
    let question =
        "ask: q\noptions:\n  - { label: a, say: Yes., right: true }\n  - { label: b, say: No. }\n";
    let step = own(question).unwrap();
    assert!(matches!(step.todo, Todo::Choose { .. }));
    assert_eq!(step.after, "Yes.");
    for bad in [
        "task: x",
        "ask: q",
        "ask: q\noptions: [{ label: a, say: s }]",
        "ask: q\noptions: [{ label: a, say: s, right: true }, { label: b, say: s, right: true }]",
        &format!("{question}after: x"),
        &format!("{question}task: x"),
    ] {
        assert!(own(bad).is_err(), "{bad}");
    }
    let plugin =
        "id: a\ntitle: t\nabout: a\nminutes: 1\nshells: [posix]\nsteps: [{ title: t, text: t }]";
    assert!(Lesson::parse(plugin).is_err(), "not for plugins yet");
}

#[test]
fn a_run_names_its_lesson() {
    assert_eq!(lesson_of("git-12"), Some("git"));
    assert_eq!(
        lesson_of("hello-lumen.part-2-17"),
        Some("hello-lumen.part-2")
    );
    for bad in [
        "a..b-1", ".a-1", "a.-1", "a.b.c-1", "../a-1", "-1", "a-", "A-1",
    ] {
        assert_eq!(lesson_of(bad), None, "{bad}");
    }
}

/// A variable shows nowhere outside the shell, so what was typed has to count.
#[test]
fn some_steps_look_at_what_was_typed() {
    let steps = &lesson("variables").unwrap().steps;
    let check = &exercise(&steps[0]).unwrap().check;
    let try_it = |command, exit| {
        let outcome = Outcome {
            command,
            exit: Some(exit),
            output: "",
            cwd: None,
        };
        check.test(Path::new("/nowhere"), &outcome)
    };
    assert_eq!(try_it("city=Paris", 0), Ok(()));
    assert_eq!(try_it("city=\"Paris\"", 0), Ok(()));
    assert_eq!(try_it("city = Paris", 127), Err(Miss::Failed));
    assert_eq!(try_it("echo Paris", 0), Err(Miss::Other));
}
