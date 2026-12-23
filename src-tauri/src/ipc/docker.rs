//! The Docker panel's side of the core, through the person's own `docker` command, so it works
//! with whatever that is set up for.
//!
//! The UI names a container by its id and one of three actions. Everything a container says
//! about itself is shown as text only.

use super::IpcError;
use super::agent::{bad, no_pane, sentence};
use super::learn::blocking;
use lumen_blocks::text::plain_text;
use lumen_diff::hidden::visible;
use lumen_pty::{PaneId, PtyManager, ShellEnv};
use lumen_tools::{Answer, Keep, Tool, ToolError};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::time::Duration;
use tauri::State;

/// The most of a container's log that is shown.
const MAX_LOG: usize = 2 * 1024 * 1024;
/// A line can be long, so this only keeps Docker from sending gigabytes.
const LOG_LINES: &str = "20000";
/// Listings are much smaller than this.
const MAX_LIST: usize = 4 * 1024 * 1024;
/// Most containers and images shown.
const MAX_ROWS: usize = 500;
const LOOK_LIMIT: Duration = Duration::from_secs(15);
/// Stopping gives a container ten seconds to end by itself.
const ACT_LIMIT: Duration = Duration::from_mins(1);

const CONTAINERS: &str = concat!(
    r#"{"id":{{json .ID}},"name":{{json .Names}},"image":{{json .Image}},"#,
    r#""state":{{json .State}},"status":{{json .Status}},"ports":{{json .Ports}},"#,
    r#""project":{{json (.Label "com.docker.compose.project")}}}"#,
);
const IMAGES: &str = concat!(
    r#"{"id":{{json .ID}},"name":{{json .Repository}},"tag":{{json .Tag}},"#,
    r#""size":{{json .Size}},"age":{{json .CreatedSince}}}"#,
);

/// What Docker has.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct DockerList {
    /// All containers, also stopped ones.
    pub containers: Vec<Container>,
    /// All images.
    pub images: Vec<Image>,
}

/// A container.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, Type)]
pub struct Container {
    /// Its full id.
    pub id: String,
    /// Its name.
    pub name: String,
    /// The image it was made from.
    pub image: String,
    /// `running`, `exited` and so on.
    pub state: String,
    /// The same in words, with a time.
    pub status: String,
    /// Its open ports.
    pub ports: String,
    /// The Compose project it belongs to, or an empty text.
    pub project: String,
    /// Opens a shell in it, if it runs. For a terminal.
    #[serde(default)]
    pub shell: Option<String>,
    /// Shows its log as it grows. For a terminal.
    #[serde(default)]
    pub follow: Option<String>,
}

/// An image.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, Type)]
pub struct Image {
    /// Its short id.
    pub id: String,
    /// Its name.
    pub name: String,
    /// Its tag.
    pub tag: String,
    /// Its size, in words.
    pub size: String,
    /// When it was made, in words.
    pub age: String,
}

/// What can be done with a container.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum ContainerAction {
    /// Starts it.
    Start,
    /// Stops it.
    Stop,
    /// Stops and starts it.
    Restart,
}

/// The end of a container's log.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct ContainerLog {
    /// Plain text, without colours.
    pub text: String,
    /// There is more before it.
    pub cut: bool,
}

struct Docker(Tool);

impl Docker {
    fn of(env: Option<ShellEnv>) -> Result<Self, IpcError> {
        let search_path = env.and_then(|e| e.path).ok_or_else(no_pane)?;
        let program = lumen_complete::find_program("docker", &search_path).ok_or_else(|| {
            bad(
                "docker_missing",
                "Docker isn’t installed, or the terminal can’t find it.",
            )
        })?;
        Ok(Self(Tool {
            program,
            search_path,
            // Docker takes nothing from the folder it runs in.
            folder: std::env::temp_dir(),
        }))
    }

    fn list<T: for<'a> Deserialize<'a>>(&self, args: &[&str]) -> Result<Vec<T>, IpcError> {
        let answer = self
            .0
            .run(args, ENVS, b"", Keep::Start(MAX_LIST), LOOK_LIMIT);
        let answer = checked(answer)?;
        let text = String::from_utf8_lossy(&answer.output);
        // A line that can't be read is one row less, not no list.
        let rows = text.lines().filter_map(|l| serde_json::from_str(l).ok());
        Ok(rows.take(MAX_ROWS).collect())
    }

    fn everything(&self) -> Result<DockerList, IpcError> {
        let containers = ["ps", "-a", "--no-trunc", "--format", CONTAINERS];
        let containers = self.list(&containers)?.into_iter();
        let images = self.list(&["images", "--format", IMAGES])?.into_iter();
        Ok(DockerList {
            containers: containers.filter_map(for_screen).collect(),
            images: images
                .map(|mut image: Image| {
                    image.name = visible(&image.name).into_owned();
                    image.tag = visible(&image.tag).into_owned();
                    image
                })
                .collect(),
        })
    }

    fn log(&self, id: &str) -> Result<ContainerLog, IpcError> {
        let args = ["logs", "--tail", LOG_LINES, valid(id)?];
        let keep = Keep::End(MAX_LOG);
        let answer = checked(self.0.run_together(&args, ENVS, keep, LOOK_LIMIT))?;
        Ok(ContainerLog {
            text: visible(&plain_text(&answer.output)).into_owned(),
            cut: answer.cut,
        })
    }

    fn act(&self, id: &str, action: ContainerAction) -> Result<(), IpcError> {
        let verb = match action {
            ContainerAction::Start => "start",
            ContainerAction::Stop => "stop",
            ContainerAction::Restart => "restart",
        };
        let args = [verb, valid(id)?];
        let keep = Keep::End(16 * 1024);
        checked(self.0.run(&args, ENVS, b"", keep, ACT_LIMIT))?;
        Ok(())
    }
}

/// No advertisements after an answer.
const ENVS: &[(&str, Option<&str>)] = &[("DOCKER_CLI_HINTS", Some("false"))];

fn checked(answer: Result<Answer, ToolError>) -> Result<Answer, IpcError> {
    let answer = answer.map_err(|err| bad("docker_run", &sentence(&format!("docker: {err}"))))?;
    if answer.ok {
        return Ok(answer);
    }
    let printed = String::from_utf8_lossy(&answer.output);
    let said = visible(format!("{}\n{printed}", answer.errors).trim()).into_owned();
    let lower = said.to_lowercase();
    if lower.contains("docker daemon") || lower.contains("docker api") {
        return Err(bad(
            "docker_down",
            "Docker isn’t running. Start Docker Desktop, or what you use instead of it.",
        ));
    }
    Err(bad("docker_refused", &said))
}

/// Ids go to `docker` as an argument, so nothing else may.
fn valid(id: &str) -> Result<&str, IpcError> {
    if (12..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(id)
    } else {
        Err(bad("docker_id", "That isn’t a container."))
    }
}

/// The rows as they are shown, with the commands for a terminal.
fn for_screen(mut container: Container) -> Option<Container> {
    let id = valid(&container.id).ok()?.to_owned();
    // The short id: a name could mean something to a shell, and this can't.
    let short = &id[..12];
    container.shell = (container.state == "running").then(|| format!("docker exec -it {short} sh"));
    container.follow = Some(format!("docker logs --tail 100 -f {short}"));
    for text in [
        &mut container.name,
        &mut container.image,
        &mut container.state,
        &mut container.status,
        &mut container.ports,
        &mut container.project,
    ] {
        *text = visible(text).into_owned();
    }
    Some(container)
}

/// The containers and images.
///
/// # Errors
/// Fails without Docker (`docker_missing`) and while it isn't running (`docker_down`).
#[tauri::command]
pub async fn docker_list(
    manager: State<'_, PtyManager>,
    pane: PaneId,
) -> Result<DockerList, IpcError> {
    let env = manager.environment(pane);
    blocking(move || Docker::of(env)?.everything()).await?
}

/// The end of a container's log, at most 2 MB.
///
/// # Errors
/// Fails if the container is gone.
#[tauri::command]
pub async fn docker_log(
    manager: State<'_, PtyManager>,
    pane: PaneId,
    id: String,
) -> Result<ContainerLog, IpcError> {
    let env = manager.environment(pane);
    blocking(move || Docker::of(env)?.log(&id)).await?
}

/// Starts, stops or restarts a container.
///
/// # Errors
/// Fails with Docker's reason.
#[tauri::command]
pub async fn docker_act(
    manager: State<'_, PtyManager>,
    pane: PaneId,
    id: String,
    action: ContainerAction,
) -> Result<(), IpcError> {
    let env = manager.environment(pane);
    blocking(move || Docker::of(env)?.act(&id, action)).await?
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "bd4fea834f306d395379dfd3c81c7bb63eac4257f0ea501f81f1c274804d5cbc";

    /// Stops and starts the container it is given, so it needs one made for this. See
    /// `docs/manual-tests.md`.
    #[test]
    #[ignore = "needs Docker and LUMEN_TEST_CONTAINER, the full id of a running container"]
    fn a_real_container_is_listed_read_stopped_and_started() {
        let id = std::env::var("LUMEN_TEST_CONTAINER").unwrap();
        let env = ShellEnv {
            path: std::env::var("PATH").ok(),
            ..ShellEnv::default()
        };
        let docker = Docker::of(Some(env)).unwrap();
        let state = || {
            let all = docker.everything().unwrap().containers;
            let found = all.into_iter().find(|c| c.id == id).unwrap();
            (found.state, found.shell.is_some())
        };
        assert_eq!(state(), ("running".to_owned(), true));
        let log = docker.log(&id).unwrap();
        assert!(!log.text.is_empty() && !log.text.contains('\u{1b}'));
        docker.act(&id, ContainerAction::Stop).unwrap();
        assert_eq!(state(), ("exited".to_owned(), false));
        docker.act(&id, ContainerAction::Start).unwrap();
        docker.act(&id, ContainerAction::Restart).unwrap();
        assert_eq!(state(), ("running".to_owned(), true));
        let gone = docker.act(&"0".repeat(64), ContainerAction::Start);
        assert_eq!(gone.unwrap_err().code, "docker_refused");
    }

    #[test]
    fn only_ids_reach_docker() {
        assert!(valid(ID).is_ok() && valid(&ID[..12]).is_ok());
        for id in [
            "",
            "web",
            "-f",
            "--privileged",
            "bd4fea834f3",
            "bd4fea834f30;id",
            "bd4fea834f30 x",
        ] {
            assert!(valid(id).is_err(), "{id}");
        }
    }

    #[test]
    fn rows_get_commands_that_hold_no_names() {
        let line = format!(
            r#"{{"id":"{ID}","name":"$(id)\u202e","image":"x","state":"running","status":"Up","ports":"","project":""}}"#
        );
        let row = for_screen(serde_json::from_str(&line).unwrap()).unwrap();
        assert_eq!(row.name, "$(id)⟨U+202E⟩");
        assert_eq!(
            row.shell.as_deref(),
            Some("docker exec -it bd4fea834f30 sh")
        );
        let stopped = line.replace("running", "exited");
        let row = for_screen(serde_json::from_str(&stopped).unwrap()).unwrap();
        assert_eq!(row.shell, None);
        let odd = line.replace(ID, "web");
        assert_eq!(for_screen(serde_json::from_str(&odd).unwrap()), None);
    }

    #[test]
    fn a_daemon_that_is_not_there_is_said_in_plain_words() {
        for errors in [
            "failed to connect to the docker API at unix:///x.sock; check if the daemon is running",
            "Cannot connect to the Docker daemon at unix:///x.sock. Is the docker daemon running?",
        ] {
            let answer = Answer {
                ok: false,
                output: Vec::new(),
                errors: errors.to_owned(),
                cut: false,
            };
            assert_eq!(checked(Ok(answer)).unwrap_err().code, "docker_down");
        }
    }
}
