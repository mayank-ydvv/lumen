//! What the Git panel does, with the real `git` in temporary repositories.
#![cfg(unix)]
#![expect(clippy::unwrap_used, reason = "a test")]

use lumen_diff::Chunk;
use lumen_git::change::{Action, Git, GitError};
use lumen_git::conflict::{ConflictChunk, PartChoice, Side, conflict_view};
use lumen_git::diff::{Shown, file_diff};
use lumen_git::overview::{FileState, Operation, Overview, overview};
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::process::Command;

const PATH: &str = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";

struct Project(PathBuf);

impl Project {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("lumen-panel-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let project = Self(dir);
        project.git(&["init", "-q", "-b", "main"]);
        for (key, value) in [
            ("user.name", "Test"),
            ("user.email", "test@example.invalid"),
            ("commit.gpgsign", "false"),
            ("core.autocrlf", "false"),
            ("core.hooksPath", ".git/hooks"),
            ("merge.conflictStyle", "merge"),
        ] {
            project.git(&["config", key, value]);
        }
        project
    }

    fn git(&self, args: &[&str]) -> String {
        let output = Command::new("git")
            .args(args)
            .current_dir(&self.0)
            .env_remove("GIT_DIR")
            .output()
            .unwrap();
        String::from_utf8(output.stdout).unwrap()
    }

    fn write(&self, name: &str, text: impl AsRef<[u8]>) {
        let file = self.0.join(name);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, text).unwrap();
    }

    fn read(&self, name: &str) -> String {
        fs::read_to_string(self.0.join(name)).unwrap()
    }

    fn act(&self, action: &Action) -> Result<String, GitError> {
        let program = PATH.split(':').map(|d| PathBuf::from(d).join("git"));
        let program = program.into_iter().find(|p| p.exists()).unwrap();
        Git::new(program, PATH.to_owned(), &self.0)?.act(action)
    }

    fn commit(&self, message: &str) -> Result<String, GitError> {
        self.act(&Action::Commit {
            message: message.to_owned(),
            amend: false,
        })
    }

    fn all(&self, message: &str) {
        self.act(&Action::StageAll).unwrap();
        self.commit(message).unwrap();
    }

    fn look(&self) -> Overview {
        overview(&self.0).unwrap()
    }

    fn diff(&self, path: &str, staged: bool) -> Shown {
        file_diff(&self.0, path, staged).unwrap()
    }
}

impl Drop for Project {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn names(files: &[lumen_git::overview::ChangedFile]) -> Vec<&str> {
    files.iter().map(|f| f.path.as_str()).collect()
}

fn strings(names: &[&str]) -> Vec<String> {
    names.iter().map(|n| (*n).to_owned()).collect()
}

#[test]
fn stages_exactly_the_named_files_whatever_they_are_called() {
    let p = Project::new("names");
    // As patterns, some of these would match others.
    let odd = [
        "*.txt",
        "a.txt",
        "!a.txt",
        ":(top)x",
        "-A",
        "[a].txt",
        "q\"é\n.txt",
        "\\a",
        "#x",
    ];
    for name in odd {
        p.write(name, "one\n");
    }
    for name in odd {
        assert!(p.diff(name, false).diff.created, "{name}");
        p.act(&Action::Stage {
            paths: strings(&[name]),
        })
        .unwrap();
        assert_eq!(names(&p.look().staged), [name]);
        assert_eq!(p.diff(name, true).diff.added, 1);
        p.act(&Action::Unstage {
            paths: strings(&[name]),
        })
        .unwrap();
        assert!(p.look().staged.is_empty(), "{name}");
    }
    let shown = p.look().unstaged;
    assert!(shown.iter().any(|f| f.shown == "q\"é\n.txt"));
    p.act(&Action::StageAll).unwrap();
    assert_eq!(p.look().staged.len(), odd.len());
    p.act(&Action::UnstageAll).unwrap();
    assert_eq!(p.look().staged, []);
}

#[test]
fn any_choice_of_parts_goes_into_the_index_and_the_file_stays() {
    let p = Project::new("parts");
    let lines = |change: &[usize]| {
        (0..30)
            .map(|n| {
                if change.contains(&n) {
                    format!("new {n}\r\n")
                } else {
                    format!("line {n}\r\n")
                }
            })
            .collect::<String>()
    };
    p.write("a b.txt", lines(&[]));
    fs::set_permissions(p.0.join("a b.txt"), fs::Permissions::from_mode(0o755)).unwrap();
    p.all("first");
    let after = lines(&[2, 14, 27]);
    p.write("a b.txt", &after);
    let at = [2, 14, 27];
    for choice in 1_u32..8 {
        let parts: Vec<u32> = (0..3).filter(|n| choice >> n & 1 == 1).collect();
        let chosen: Vec<usize> = parts.iter().map(|n| at[*n as usize]).collect();
        let shown = p.diff("a b.txt", false);
        assert!(shown.diff.by_part);
        let path = "a b.txt".to_owned();
        p.act(&Action::StageParts {
            path: path.clone(),
            version: shown.version.clone(),
            parts: parts.clone(),
        })
        .unwrap();
        assert_eq!(p.git(&["show", ":a b.txt"]), lines(&chosen));
        assert_eq!(p.read("a b.txt"), after);
        assert!(p.git(&["ls-files", "-s"]).starts_with("100755"));
        // The same question again is about a file that has changed since.
        let again = p.act(&Action::StageParts {
            path: path.clone(),
            version: shown.version,
            parts,
        });
        assert!(matches!(again, Err(GitError::Changed)));
        // Out again, one part less.
        let staged = p.diff("a b.txt", true);
        p.act(&Action::UnstageParts {
            path,
            version: staged.version,
            parts: vec![0],
        })
        .unwrap();
        assert_eq!(p.git(&["show", ":a b.txt"]), lines(&chosen[1..]));
        p.act(&Action::UnstageAll).unwrap();
    }
}

#[test]
fn new_deleted_renamed_and_other_kinds_of_files() {
    let p = Project::new("kinds");
    p.write("old name", "some text\nthat stays\nthe same\n");
    p.write("gone", "x\n");
    p.write("tool", "#!/bin/sh\n");
    p.write("crlf", "a\nb\n");
    p.write("picture", [0, 1, 2]);
    p.all("first");
    p.git(&["mv", "old name", "new name"]);
    fs::remove_file(p.0.join("gone")).unwrap();
    fs::set_permissions(p.0.join("tool"), fs::Permissions::from_mode(0o755)).unwrap();
    p.write("crlf", "a\r\nb\r\n");
    p.write("picture", [0, 1, 3]);
    p.write("folder/x", "1");
    p.write("folder/y", "2");
    let look = p.look();
    assert_eq!(
        (names(&look.staged), look.staged[0].state),
        (vec!["new name"], FileState::Renamed)
    );
    assert_eq!(look.staged[0].from.as_deref(), Some("old name"));
    assert_eq!(
        names(&look.unstaged),
        ["crlf", "folder/", "gone", "picture", "tool"]
    );
    assert!(p.diff("tool", false).note.unwrap().contains("permissions"));
    assert!(p.diff("crlf", false).note.unwrap().contains("line ends"));
    assert!(
        p.diff("picture", false)
            .note
            .unwrap()
            .contains("isn’t text")
    );
    assert!(p.diff("folder/", false).note.unwrap().contains("folder"));
    assert_eq!(p.diff("gone", false).diff.removed, 1);
    p.act(&Action::Stage {
        paths: strings(&["gone", "folder/", "tool"]),
    })
    .unwrap();
    p.act(&Action::Unstage {
        paths: strings(&["new name", "old name"]),
    })
    .unwrap();
    assert_eq!(
        names(&p.look().staged),
        ["folder/x", "folder/y", "gone", "tool"]
    );
}

#[test]
fn files_that_git_converts_are_staged_as_a_whole() {
    let p = Project::new("filter");
    p.git(&["config", "filter.up.clean", "tr a-z A-Z"]);
    p.write(".gitattributes", "*.up filter=up\n");
    p.write("x.up", "abc\n");
    assert!(p.diff("x.up", false).note.unwrap().contains("“up”"));
    p.act(&Action::Stage {
        paths: strings(&["x.up"]),
    })
    .unwrap();
    assert_eq!(
        p.git(&["show", ":x.up"]),
        "ABC\n",
        "the person’s own git ran the filter"
    );
}

#[test]
fn commits_with_hooks_and_says_why_not() {
    let p = Project::new("commit");
    p.write("a", "1\n");
    assert!(p.commit("nothing staged").is_err());
    assert!(p.look().last.is_none());
    p.act(&Action::StageAll).unwrap();
    assert!(p.commit("  \n").is_err());
    p.write(
        ".git/hooks/pre-commit",
        "#!/bin/sh\nprintf 'no \\033[31mway\\n' >&2; exit 1\n",
    );
    let hook = p.0.join(".git/hooks/pre-commit");
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    let refused = p.commit("x").unwrap_err().to_string();
    assert_eq!(refused, "no ⟨U+001B⟩[31mway");
    fs::remove_file(hook).unwrap();
    p.commit("Title\n\n# not a comment\n$(touch pwned)")
        .unwrap();
    let last = p.look().last.unwrap();
    assert_eq!(last.message, "Title\n\n# not a comment\n$(touch pwned)");
    assert!(!last.pushed && !p.0.join("pwned").exists());
    p.act(&Action::Commit {
        message: "Better".to_owned(),
        amend: true,
    })
    .unwrap();
    assert_eq!(p.git(&["log", "--format=%s"]), "Better\n");
}

#[test]
fn branches_are_made_and_switched_and_git_protects_work() {
    let p = Project::new("branches");
    p.write("a", "1\n");
    p.all("first");
    let make = |name: &str| {
        p.act(&Action::CreateBranch {
            name: name.to_owned(),
        })
    };
    let go = |branch: &str| {
        p.act(&Action::Switch {
            branch: branch.to_owned(),
        })
    };
    make("topic/x").unwrap();
    for bad in ["-f", "a b", "", "HEAD", "a..b", "@{-1}", "--detach"] {
        assert!(make(bad).is_err() && go(bad).is_err(), "{bad}");
    }
    assert!(make("main").is_err());
    p.write("a", "2\n");
    p.all("second");
    p.write("a", "unsaved\n");
    let refused = go("main").unwrap_err().to_string();
    assert!(refused.contains("overwritten"), "{refused}");
    assert_eq!(p.read("a"), "unsaved\n");
    p.git(&["checkout", "-q", "a"]);
    go("main").unwrap();
    let list = lumen_git::branch_list(&p.0).unwrap();
    let names: Vec<_> = list.iter().map(|b| (b.name.as_str(), b.current)).collect();
    assert_eq!(names, [("main", true), ("topic/x", false)]);
}

fn conflict(name: &str) -> Project {
    let p = Project::new(name);
    let text = |a: &str, b: &str| format!("{a}\n1\n2\n3\n4\n5\n6\n7\n8\n9\n{b}\n");
    p.write("a", text("top", "end"));
    p.write("deleted", "x\n");
    p.write("other", "x\n");
    p.all("first");
    p.act(&Action::CreateBranch {
        name: "topic".to_owned(),
    })
    .unwrap();
    p.write("a", text("their top", "their end"));
    fs::remove_file(p.0.join("deleted")).unwrap();
    p.write("other", "theirs\n");
    p.all("theirs");
    p.git(&["switch", "-q", "main"]);
    p.write("a", text("our top", "our end"));
    p.write("deleted", "changed\n");
    p.write("other", "ours\n");
    p.all("ours");
    p.git(&["merge", "topic"]);
    p
}

#[test]
fn conflicts_are_resolved_part_by_part_and_the_merge_ends_with_a_commit() {
    let p = conflict("conflict");
    let look = p.look();
    assert_eq!(look.operation, Some(Operation::Merge));
    assert_eq!(look.commands.abort.as_deref(), Some("git merge --abort"));
    assert_eq!(look.message.as_deref(), Some("Merge branch 'topic'"));
    let conflicts: Vec<_> = look
        .conflicts
        .iter()
        .map(|c| (c.path.as_str(), c.ours, c.theirs))
        .collect();
    assert_eq!(
        conflicts,
        [
            ("a", true, true),
            ("deleted", true, false),
            ("other", true, true)
        ]
    );
    assert!(look.unstaged.is_empty() && look.staged.is_empty());

    let view = conflict_view(&p.0, "a").unwrap();
    assert_eq!(
        (view.parts, view.ours.as_str(), view.theirs.as_str()),
        (2, "HEAD", "topic")
    );
    assert!(view.chunks.contains(&ConflictChunk::Skipped { lines: 3 }));
    let resolve = |version: &str, choices: &[PartChoice]| {
        p.act(&Action::Resolve {
            path: "a".to_owned(),
            version: version.to_owned(),
            choices: choices.to_vec(),
        })
    };
    assert!(
        resolve(&view.version, &[PartChoice::Ours]).is_err(),
        "every part needs a choice"
    );
    assert!(resolve("other", &[PartChoice::Ours, PartChoice::Both]).is_err());
    assert_eq!(p.look().conflicts.len(), 3);
    // Unstaging everything must not give up the merge.
    p.act(&Action::UnstageAll).unwrap();
    assert_eq!(p.look().operation, Some(Operation::Merge));
}

#[test]
fn a_merge_can_be_finished_in_the_panel() {
    let p = conflict("finish");
    let view = conflict_view(&p.0, "a").unwrap();
    p.act(&Action::Resolve {
        path: "a".to_owned(),
        version: view.version,
        choices: vec![PartChoice::Theirs, PartChoice::Both],
    })
    .unwrap();
    assert_eq!(
        p.read("a"),
        "their top\n1\n2\n3\n4\n5\n6\n7\n8\n9\nour end\ntheir end\n"
    );
    assert!(p.commit("too early").is_err());
    for (path, side) in [("deleted", Side::Theirs), ("other", Side::Theirs)] {
        p.act(&Action::TakeSide {
            path: path.to_owned(),
            side,
        })
        .unwrap();
    }
    assert!(!p.0.join("deleted").exists());
    assert_eq!(p.read("other"), "theirs\n");
    let look = p.look();
    assert_eq!(look.conflicts, []);
    p.commit(&look.message.unwrap()).unwrap();
    assert_eq!(p.look().operation, None);
    assert_eq!(p.git(&["log", "-1", "--format=%p"]).split(' ').count(), 2);
}

#[test]
fn a_conflict_behind_a_link_is_never_written() {
    let p = conflict("link");
    let outside = Project::new("link-outside");
    outside.write("a", "<<<<<<< x\n1\n=======\n2\n>>>>>>> y\n");
    fs::remove_file(p.0.join("a")).unwrap();
    std::os::unix::fs::symlink(outside.0.join("a"), p.0.join("a")).unwrap();
    let view = conflict_view(&p.0, "a").unwrap();
    assert!(view.note.is_some() && view.chunks.is_empty());
    assert!(conflict_view(&p.0, "../x").is_err());
}

#[test]
fn commands_hold_no_names_that_a_shell_could_read() {
    let p = Project::new("remote");
    p.write("a", "1\n");
    p.all("first");
    assert_eq!(p.look().commands.push, None);
    let config = p.0.join(".git/config");
    let before = fs::read_to_string(&config).unwrap();
    for (remote, push) in [
        ("origin", Some("git push -u origin HEAD")),
        ("x;id", None),
        ("-f", None),
    ] {
        let text = format!("{before}[remote \"{remote}\"]\n\turl = https://example.invalid/x\n");
        fs::write(&config, text).unwrap();
        assert_eq!(p.look().commands.push.as_deref(), push, "{remote}");
    }
}

#[test]
fn looking_changes_nothing_and_runs_nothing() {
    let p = Project::new("quiet");
    p.write("a", "1\n");
    p.all("first");
    p.write("a", "2\n");
    p.git(&["config", "core.fsmonitor", "touch ran; false"]);
    p.git(&["config", "diff.external", "touch ran"]);
    let index = fs::read(p.0.join(".git/index")).unwrap();
    let shown = p.diff("a", false);
    assert!(matches!(shown.diff.chunks[0], Chunk::Part { .. }));
    p.look();
    assert_eq!(fs::read(p.0.join(".git/index")).unwrap(), index);
    assert!(!p.0.join("ran").exists());
}
