//! Which folders Claude Code counts as belonging to a project.

use std::fs;
use std::path::{Component, Path, PathBuf};

/// The root of the Git project `cwd` is in, and for a linked worktree that of the project it
/// was made from: Claude Code keeps private settings there. `None` outside Git. Reads two
/// small files at most.
#[must_use]
pub fn main_root(cwd: &Path) -> Option<PathBuf> {
    let (root, git) = cwd
        .ancestors()
        .map(|folder| (folder, folder.join(".git")))
        .find(|(_, git)| git.exists())?;
    if git.is_dir() {
        return Some(root.to_owned());
    }
    Some(linked(root, &git).unwrap_or_else(|| root.to_owned()))
}

/// A linked worktree has a file that names its own Git folder, which names the common one.
fn linked(root: &Path, file: &Path) -> Option<PathBuf> {
    let text = fs::read_to_string(file).ok()?;
    let git = root.join(text.strip_prefix("gitdir:")?.trim());
    let common = git.join(fs::read_to_string(git.join("commondir")).ok()?.trim());
    // On Windows the real path would start with `\\?\`, which matches nothing else.
    let common = if cfg!(windows) {
        tidy(&common)
    } else {
        common.canonicalize().unwrap_or_else(|_| tidy(&common))
    };
    (common.file_name()? == ".git").then(|| common.parent().map(Path::to_owned))?
}

/// Takes `..` out of a path.
fn tidy(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            other => out.push(other),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_linked_worktree_belongs_to_its_project() {
        let root = std::env::temp_dir().join(format!("lumen-place-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let root = root.canonicalize().unwrap();
        fs::create_dir_all(root.join("main/.git/worktrees/wt")).unwrap();
        fs::create_dir_all(root.join("main/sub")).unwrap();
        fs::create_dir_all(root.join("wt/deep")).unwrap();
        fs::write(root.join("main/.git/worktrees/wt/commondir"), "../..\n").unwrap();
        let link = format!(
            "gitdir: {}\n",
            root.join("main/.git/worktrees/wt").display()
        );
        fs::write(root.join("wt/.git"), link).unwrap();
        assert_eq!(main_root(&root.join("main/sub")), Some(root.join("main")));
        assert_eq!(main_root(&root.join("wt/deep")), Some(root.join("main")));
        // A submodule has no common folder; it stands for itself.
        fs::write(root.join("wt/.git"), "gitdir: ../nowhere").unwrap();
        assert_eq!(main_root(&root.join("wt")), Some(root.join("wt")));
        fs::remove_dir_all(root).unwrap();
    }
}
