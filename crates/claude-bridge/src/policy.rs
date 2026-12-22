//! "Accept edits": which file edits Lumen allows by itself, when the person chose that for a
//! session. Everything here says no unless it is sure.

use std::path::{Component, Path, PathBuf};

/// Files and folders that can run something or hold the agent's own rules, so editing them always
/// asks. Claude Code asks about most of these too.
const CAREFUL: [&str; 8] = [
    ".git",
    ".gitmodules",
    ".claude",
    ".mcp.json",
    ".vscode",
    ".idea",
    ".husky",
    ".devcontainer",
];

/// Whether an edit of `file` stays inside the project folder, links followed, and away from
/// folders that need care. O(depth) file checks.
#[must_use]
pub fn is_plain_project_file(project: &Path, file: &Path) -> bool {
    let Ok(project) = project.canonicalize() else {
        return false;
    };
    let Some(real) = real_path(file) else {
        return false;
    };
    let Ok(inside) = real.strip_prefix(&project) else {
        return false;
    };
    inside != Path::new("")
        && inside.components().all(|part| match part {
            Component::Normal(name) => !CAREFUL
                .iter()
                .any(|careful| name.eq_ignore_ascii_case(careful)),
            _ => false,
        })
}

/// Where a file that may not exist yet really is: the closest existing folder with its links
/// followed, plus the rest. `None` for relative paths, `..` and links that lead nowhere.
fn real_path(file: &Path) -> Option<PathBuf> {
    if !file.is_absolute() || file.components().any(|part| part == Component::ParentDir) {
        return None;
    }
    let mut missing = Vec::new();
    let mut at = file;
    loop {
        if at.symlink_metadata().is_ok() {
            let mut real = at.canonicalize().ok()?;
            real.extend(missing.iter().rev());
            return Some(real);
        }
        missing.push(at.file_name()?);
        at = at.parent()?;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_files_that_really_are_in_the_project_pass() {
        let root = std::env::temp_dir().join(format!("lumen-policy-{}", std::process::id()));
        let project = root.join("project");
        std::fs::create_dir_all(project.join("src")).unwrap();
        std::fs::create_dir_all(root.join("project-two")).unwrap();
        std::fs::write(project.join("a.txt"), "").unwrap();
        let ok = |file: &str| is_plain_project_file(&project, &project.join(file));
        assert!(ok("a.txt") && ok("src/new.rs") && ok("new/deep/file.rs"));
        for no in [
            "",
            "../project-two/x",
            "src/../../x",
            ".git/hooks/pre-commit",
            ".GIT/config",
            ".claude/settings.json",
            "sub/.mcp.json",
            ".vscode/tasks.json",
        ] {
            assert!(!ok(no), "{no}");
        }
        assert!(!is_plain_project_file(&project, Path::new("a.txt")));
        assert!(!is_plain_project_file(
            &project,
            &root.join("project-two/x")
        ));
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.join("project-two"), project.join("out")).unwrap();
            std::os::unix::fs::symlink(root.join("nowhere"), project.join("dangling")).unwrap();
            assert!(!ok("out/x") && !ok("dangling"));
        }
        std::fs::remove_dir_all(root).unwrap();
    }
}
