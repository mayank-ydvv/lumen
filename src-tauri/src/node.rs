//! Which Node.js version a project folder uses, for the context bar.

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

/// How long `node --version` may take; version managers can be slow the first time.
const TIMEOUT: Duration = Duration::from_secs(2);

/// Versions already asked for, by program and project (a version manager's `node` answers
/// differently per project).
#[derive(Debug, Default)]
pub struct NodeVersions {
    known: Mutex<HashMap<(PathBuf, PathBuf), Option<String>>>,
}

impl NodeVersions {
    /// The version (`22.4.1`) of the `node` the shell would run in `dir`, only when `dir` is
    /// in a Node project. Runs `node --version` once per program and project.
    pub fn version(&self, dir: &Path, search_path: &str) -> Option<String> {
        let project = project_root(dir)?.canonicalize().ok()?;
        let node = lumen_complete::find_program("node", search_path)?;
        let resolved = node.canonicalize().ok()?;
        // Looking at a project must never run a program that came with it.
        if resolved.starts_with(&project) || node.starts_with(&project) {
            return None;
        }
        let key = (resolved, project);
        if let Some(known) = self.lock().get(&key) {
            return known.clone();
        }
        let version = ask(&node, &key.1, search_path);
        self.lock().insert(key, version.clone());
        version
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<(PathBuf, PathBuf), Option<String>>> {
        self.known.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// The closest folder at or above `dir` with a `package.json`. O(depth).
fn project_root(dir: &Path) -> Option<&Path> {
    if !dir.is_absolute() {
        return None;
    }
    dir.ancestors().find(|d| d.join("package.json").is_file())
}

fn ask(node: &Path, project: &Path, search_path: &str) -> Option<String> {
    let mut command = Command::new(node);
    command
        .arg("--version")
        .current_dir(project)
        .env("PATH", search_path)
        .env_remove("NODE_OPTIONS")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command.spawn().ok()?;
    let deadline = Instant::now() + TIMEOUT;
    let done = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.success(),
            Ok(None) if Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(10));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                break false;
            }
        }
    };
    if !done {
        return None;
    }
    let mut text = Vec::new();
    child.stdout?.take(64).read_to_end(&mut text).ok()?;
    parse(&String::from_utf8_lossy(&text))
}

/// `v22.4.1\n` → `22.4.1`; anything else is not a version.
fn parse(text: &str) -> Option<String> {
    let version = text.trim().strip_prefix('v')?;
    let ok = version.starts_with(|c: char| c.is_ascii_digit())
        && version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    ok.then(|| version.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_versions_are_accepted() {
        assert_eq!(parse("v22.4.1\n").as_deref(), Some("22.4.1"));
        assert_eq!(
            parse("v23.0.0-nightly1").as_deref(),
            Some("23.0.0-nightly1")
        );
        assert_eq!(parse("Welcome to Node"), None);
        assert_eq!(parse("v1.2 \u{1b}[31m"), None);
        assert_eq!(parse(""), None);
    }

    #[cfg(unix)]
    #[test]
    fn asks_once_and_never_runs_a_projects_own_node() {
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("lumen-node-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (tools, project) = (root.join("tools"), root.join("project"));
        let script = |dir: &Path| {
            std::fs::create_dir_all(dir).unwrap();
            let file = dir.join("node");
            let log = root.join("ran");
            let body = format!("#!/bin/sh\necho x >> '{}'\necho v20.1.0\n", log.display());
            std::fs::write(&file, body).unwrap();
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
        };
        script(&tools);
        script(&project.join("bin"));
        let runs = || std::fs::read_to_string(root.join("ran")).map_or(0, |s| s.lines().count());
        let nodes = NodeVersions::default();
        let path = format!("{}:/usr/bin:/bin", tools.display());

        assert_eq!(nodes.version(&project, &path), None); // no package.json
        std::fs::write(project.join("package.json"), "{}").unwrap();
        let inside = format!("{}:{path}", project.join("bin").display());
        assert_eq!(nodes.version(&project, &inside), None);
        assert_eq!(runs(), 0);
        for _ in 0..2 {
            let version = nodes.version(&project.join("bin"), &path);
            assert_eq!(version.as_deref(), Some("20.1.0"));
        }
        assert_eq!(runs(), 1);
        std::fs::remove_dir_all(&root).unwrap();
    }
}
