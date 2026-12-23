//! The Agent panel's side of the core: runs Claude Code in a pane's folder.
//!
//! The UI never names a program, a folder or an argument. It names a pane, and the core takes
//! the folder and `PATH` from there. Nothing starts while AI is off, in a pane without Lumen's
//! hooks (SSH panes too), or in a project whose own settings the person hasn't decided about.

use super::IpcError;
use super::learn::blocking;
use super::lessons::LessonState;
use super::practice::{self, Practising};
use super::settings::stored_settings;
use lumen_claude_bridge::config;
use lumen_claude_bridge::past::{self, Hit, Past, PastEntry};
use lumen_claude_bridge::trust::{self, TrustItem};
use lumen_claude_bridge::{
    AgentEvent, Agents, Answer, BridgeError, Change, Claude, Detected, Host, Mode, Rehearsal,
    Resume, SessionId, Start, detect,
};
use lumen_git::{CheckpointError, Checkpoints, FileChange};
use lumen_pty::{PaneId, PtyManager, ShellEnv};
use lumen_storage::Store;
use serde::{Deserialize, Serialize};
use specta::Type;
use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};
use tauri::{Manager as _, State};
use tauri_specta::Event as _;

/// Where the answers to the trust question are kept: folder → fingerprint.
const TRUST_KEY: &str = "agent.trust";
/// Longest message to the agent, in bytes.
const MAX_MESSAGE: usize = 1024 * 1024;
/// How long the first look at a project and each undo point may take.
const FIRST_LOOK: Duration = Duration::from_secs(10);
const UNDO_POINT: Duration = Duration::from_secs(5);

/// The running sessions.
#[derive(Debug, Clone, Default)]
pub struct AgentState {
    agents: Agents,
    open: Arc<Mutex<HashMap<SessionId, Arc<Open>>>>,
    practice: Arc<Mutex<Option<Practising>>>,
    /// Counts searches; a new one ends the one before.
    searches: Arc<AtomicU32>,
}

/// What the app adds to a session.
#[derive(Debug)]
struct Open {
    /// The agent's id for the conversation, known once it runs.
    conversation: Mutex<String>,
    /// Or why there are none.
    points: Mutex<Result<Checkpoints, String>>,
    /// Where it works; `None` in practice.
    folder: Option<PathBuf>,
    /// A message was sent.
    asked: AtomicBool,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl AgentState {
    /// Ends all real sessions and waits for up to two seconds. Practice goes on: it uses no AI
    /// and has nothing to end when quitting.
    pub fn close_all(&self) {
        self.agents.close_all();
        lock(&self.open).retain(|id, _| practice::is_practice(*id));
    }

    /// The practice session with this id; `None` if it is a real one.
    fn rehearsal(&self, id: SessionId) -> Option<Result<Rehearsal, BridgeError>> {
        practice::is_practice(id).then(|| {
            let now = lock(&self.practice);
            let same = now.as_ref().filter(|p| p.session == id);
            same.map(|p| p.rehearsal.clone()).ok_or(BridgeError::Ended)
        })
    }

    /// Puts a practice session in place of the last one and gives that one.
    pub(super) fn practise(&self, new: Option<Practising>) -> Option<Practising> {
        std::mem::replace(&mut *lock(&self.practice), new)
    }

    /// Makes what a practice session shows its events with.
    pub(super) fn host(
        &self,
        app: &tauri::AppHandle,
        session: SessionId,
        points: Result<Checkpoints, String>,
        conversation: &str,
    ) -> AppHost {
        let open = Arc::new(Open {
            conversation: Mutex::new(conversation.to_owned()),
            points: Mutex::new(points),
            folder: None,
            asked: AtomicBool::new(false),
        });
        lock(&self.open).insert(session, Arc::clone(&open));
        AppHost {
            app: app.clone(),
            session,
            open,
        }
    }

    /// Whether a message was sent to a real session in `folder`; `None` if there is no session.
    pub(super) fn talks_in(&self, folder: &std::path::Path) -> Option<bool> {
        lock(&self.open)
            .values()
            .filter(|open| open.folder.as_deref() == Some(folder))
            .map(|open| open.asked.load(Ordering::Relaxed))
            .max()
    }

    /// Lets go of a session's undo points.
    pub(super) fn forget(&self, session: SessionId) {
        lock(&self.open).remove(&session);
    }

    fn open(&self, id: SessionId) -> Result<Arc<Open>, IpcError> {
        lock(&self.open)
            .get(&id)
            .cloned()
            .ok_or_else(|| BridgeError::Ended.into())
    }
}

/// Something happened in a session.
#[derive(Debug, Clone, Serialize, Type, tauri_specta::Event)]
pub struct AgentUpdate {
    /// The session.
    pub session: SessionId,
    /// What happened.
    pub event: AgentEvent,
}

/// Shows a session's events and makes its undo points.
pub(super) struct AppHost {
    app: tauri::AppHandle,
    session: SessionId,
    open: Arc<Open>,
}

impl AppHost {
    pub(super) const fn app(&self) -> &tauri::AppHandle {
        &self.app
    }

    fn emit(&self, event: AgentEvent) {
        let update = AgentUpdate {
            session: self.session,
            event,
        };
        // Fails only while the app quits.
        let _ = update.emit(&self.app);
    }
}

impl Host for AppHost {
    fn event(&self, event: AgentEvent) {
        if let AgentEvent::Ready { conversation, .. } = &event {
            lock(&self.open.conversation).clone_from(conversation);
        }
        self.emit(event);
    }

    fn before(&self, change: Change) {
        let mut points = lock(&self.open.points);
        // Why there are none was said when the session started.
        let Ok(points) = &mut *points else { return };
        let conversation = lock(&self.open.conversation).clone();
        let file = change.file.as_deref();
        let made = match file {
            Some(file) if !points.covers(file) => Err(if points.whole_project() {
                "Lumen can’t undo this one: Git ignores the file, or it is outside the project."
                    .to_owned()
            } else {
                "Lumen can’t undo this one: the file is outside the project.".to_owned()
            }),
            None if !points.whole_project() => {
                Err("Lumen can’t undo what a command changes outside a Git project.".to_owned())
            }
            _ => points
                .save(
                    &conversation,
                    &change.title,
                    file,
                    Instant::now() + UNDO_POINT,
                )
                .map_err(|error| format!("No undo point: {error}.")),
        };
        let (point, problem) = match made {
            Ok(point) => (Some(point), None),
            Err(problem) => (None, Some(problem)),
        };
        self.emit(AgentEvent::Undo {
            tool: change.tool_use,
            point,
            problem,
        });
    }
}

impl From<BridgeError> for IpcError {
    fn from(error: BridgeError) -> Self {
        let code = match error {
            BridgeError::Start(..) => "agent_start",
            BridgeError::TooMany(_) => "agent_many",
            BridgeError::Ended => "agent_ended",
            BridgeError::NoQuestion => "agent_question",
        };
        bad(code, &sentence(&error.to_string()))
    }
}

impl From<CheckpointError> for IpcError {
    fn from(error: CheckpointError) -> Self {
        bad("agent_undo", &sentence(&error.to_string()))
    }
}

/// `the session has ended` → `The session has ended.`
pub(super) fn sentence(text: &str) -> String {
    let mut chars = text.chars();
    chars.next().map_or_else(String::new, |first| {
        let end = if text.ends_with('.') { "" } else { "." };
        format!("{}{}{end}", first.to_uppercase(), chars.as_str())
    })
}

pub(super) fn bad(code: &str, message: &str) -> IpcError {
    IpcError {
        code: code.to_owned(),
        message: message.to_owned(),
    }
}

/// Whether a session can start in a pane's folder, and what to decide first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AgentCheck {
    /// The folder it would work in.
    pub folder: String,
    /// The installed version; `None` if Claude Code isn't installed.
    pub version: Option<String>,
    /// Whether the panel can talk to that version. If not, it still runs in a plain tab.
    pub supported: bool,
    /// What the project brings along that the person hasn't decided about.
    pub undecided: Vec<TrustItem>,
    /// Names exactly what is listed, for `agent_start`.
    pub fingerprint: String,
}

/// The person's decision about a project's own settings.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum AgentTrust {
    /// There was nothing (new) to decide.
    Known,
    /// Use the settings that were listed, now and later.
    Trust {
        /// From [`AgentCheck`], so that nothing slips in between.
        fingerprint: String,
    },
    /// Start without them, this time.
    Without,
}

/// An earlier conversation to go on with.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Type)]
pub struct AgentResume {
    /// Its id.
    pub conversation: String,
    /// Go on in a copy.
    pub fork: bool,
}

/// A pane's folder, its `PATH` and the Claude Code found there.
pub(super) struct Place {
    folder: PathBuf,
    pub(super) search_path: String,
    pub(super) found: Option<Detected>,
}

pub(super) fn place(env: Option<ShellEnv>) -> Result<Place, IpcError> {
    let env = env.ok_or_else(no_pane)?;
    let folder = real(env.cwd.map(PathBuf::from).ok_or_else(no_pane)?);
    let search_path = env.path.ok_or_else(no_pane)?;
    let found = lumen_complete::find_program("claude", &search_path)
        .and_then(|program| detect(&program, &search_path));
    Ok(Place {
        folder,
        search_path,
        found,
    })
}

/// The folder with links followed, as Claude Code will see it: the project around the real folder
/// counts, not the one around the link.
pub(super) fn real(folder: PathBuf) -> PathBuf {
    // On Windows this would add `\\?\`, which Claude Code doesn't have.
    if cfg!(windows) {
        folder
    } else {
        folder.canonicalize().unwrap_or(folder)
    }
}

pub(super) fn no_pane() -> IpcError {
    bad(
        "agent_pane",
        "This needs a local pane with Lumen’s shell integration. It doesn’t work in SSH panes.",
    )
}

/// What `folder` brings along, and whether the person trusted exactly that before.
fn look(
    app: &tauri::AppHandle,
    store: &Store,
    folder: &std::path::Path,
) -> Result<(Vec<TrustItem>, String, bool), IpcError> {
    let home = app.path().home_dir().ok();
    let found = trust::look(folder, home.as_deref());
    let fingerprint = lumen_git::fingerprint(&found.bytes)?;
    let known: BTreeMap<String, String> = store.get(TRUST_KEY).ok().flatten().unwrap_or_default();
    let trusted = known.get(&*folder.to_string_lossy()) == Some(&fingerprint);
    Ok((found.items, fingerprint, trusted))
}

/// Says whether a session can start in a pane's folder. Starts nothing but `claude --version`.
///
/// # Errors
/// Fails for panes without Lumen's hooks.
#[tauri::command]
pub async fn agent_check(
    app: tauri::AppHandle,
    manager: State<'_, PtyManager>,
    store: State<'_, Arc<Store>>,
    pane: PaneId,
) -> Result<AgentCheck, IpcError> {
    let (env, store) = (manager.environment(pane), Arc::clone(&store));
    blocking(move || {
        let place = place(env)?;
        let (items, fingerprint, trusted) = look(&app, &store, &place.folder)?;
        Ok(AgentCheck {
            folder: place.folder.display().to_string(),
            supported: place.found.as_ref().is_some_and(|f| f.supported),
            version: place.found.map(|f| f.version),
            undecided: if trusted { Vec::new() } else { items },
            fingerprint,
        })
    })
    .await?
}

/// Starts a session in a pane's folder and gives its id. Its events come as [`AgentUpdate`].
/// `folder` is the one the person saw; the pane's own must still be the same.
///
/// # Errors
/// Fails while AI is off, without a supported Claude Code, and while there is something to
/// decide about the project (`agent_trust`).
#[tauri::command]
#[expect(clippy::too_many_arguments, reason = "one IPC call")]
pub async fn agent_start(
    app: tauri::AppHandle,
    state: State<'_, AgentState>,
    manager: State<'_, PtyManager>,
    store: State<'_, Arc<Store>>,
    pane: PaneId,
    folder: String,
    trust: AgentTrust,
    mode: Mode,
    model: Option<String>,
    resume: Option<AgentResume>,
) -> Result<SessionId, IpcError> {
    let (env, store) = (manager.environment(pane), Arc::clone(&store));
    let state = state.inner().clone();
    blocking(move || {
        if !stored_settings(&store).ai {
            return Err(bad("ai_off", "AI help is switched off."));
        }
        if !model.as_deref().is_none_or(is_name)
            || !resume.as_ref().is_none_or(|r| is_name(&r.conversation))
        {
            return Err(bad("agent_start", "That isn’t a model or conversation."));
        }
        let place = place(env)?;
        if place.folder.display().to_string() != folder {
            return Err(bad(
                "agent_moved",
                "The terminal is in another folder now. Look at it again.",
            ));
        }
        // While it updates itself, there is no `claude` for up to a minute.
        let found = place.found.ok_or_else(|| {
            bad(
                "agent_missing",
                "Claude Code can’t be found right now. If it is updating itself, try again in a \
                 minute.",
            )
        })?;
        if !found.supported {
            return Err(bad(
                "agent_version",
                "Lumen doesn’t know this version of Claude Code yet. It still works in a tab.",
            ));
        }
        let trusted = decide(&app, &store, &place.folder, &trust)?;
        let start = Start {
            program: found.program,
            cwd: place.folder.clone(),
            search_path: place.search_path,
            trusted,
            mode,
            model,
            resume: resume.map(|r| Resume {
                conversation: r.conversation,
                fork: r.fork,
            }),
        };
        start_session(&app, &state, &start)
    })
    .await?
}

/// Applies the decision about the project's own settings: whether to use them.
fn decide(
    app: &tauri::AppHandle,
    store: &Store,
    folder: &std::path::Path,
    trust: &AgentTrust,
) -> Result<bool, IpcError> {
    let (items, fingerprint, trusted) = look(app, store, folder)?;
    match trust {
        AgentTrust::Without => Ok(false),
        AgentTrust::Known if trusted || items.is_empty() => Ok(true),
        AgentTrust::Trust { fingerprint: shown } if *shown == fingerprint => {
            let mut known: BTreeMap<String, String> =
                store.get(TRUST_KEY).ok().flatten().unwrap_or_default();
            known.insert(folder.to_string_lossy().into_owned(), fingerprint);
            store
                .put(TRUST_KEY, &known)
                .map_err(|e| bad("storage", &e.to_string()))?;
            Ok(true)
        }
        _ => Err(bad(
            "agent_trust",
            "The project’s settings changed. Look at them again.",
        )),
    }
}

fn start_session(
    app: &tauri::AppHandle,
    state: &AgentState,
    start: &Start,
) -> Result<SessionId, IpcError> {
    let undo = app
        .path()
        .app_data_dir()
        .map_err(|e| bad("agent_start", &e.to_string()))?
        .join("undo");
    std::fs::create_dir_all(&undo).map_err(|e| bad("agent_start", &e.to_string()))?;
    let private = undo.join(lumen_git::fingerprint(
        start.cwd.as_os_str().as_encoded_bytes(),
    )?);
    let points = Checkpoints::open(&start.cwd, &private).map_err(|e| e.to_string());
    let open = Arc::new(Open {
        conversation: Mutex::default(),
        points: Mutex::new(points),
        folder: Some(start.cwd.clone()),
        asked: AtomicBool::new(false),
    });
    let host = |session| AppHost {
        app: app.clone(),
        session,
        open: Arc::clone(&open),
    };
    let adapter = Box::new(Claude::new(&start.cwd, start.mode));
    let id = state.agents.start(start, adapter, host)?;
    lock(&state.open).insert(id, Arc::clone(&open));
    let host = host(id);
    std::thread::spawn(move || {
        let problem = {
            let mut points = lock(&host.open.points);
            if let Ok(ready) = &mut *points
                && let Err(error) = ready.prepare(Instant::now() + FIRST_LOOK)
            {
                *points = Err(error.to_string());
            }
            points.as_ref().err().cloned()
        };
        if let Some(problem) = problem {
            host.emit(AgentEvent::Undo {
                tool: String::new(),
                point: None,
                problem: Some(format!("Undo is off: {problem}.")),
            });
        }
        lumen_git::sweep(&undo);
    });
    Ok(id)
}

/// Models and conversation ids end up in arguments and reference names.
fn is_name(text: &str) -> bool {
    (1..=80).contains(&text.len())
        && !text.starts_with('-')
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-._[]:/@".contains(&b))
}

/// Sends a message.
///
/// # Errors
/// Fails if the session has ended, the message is too long, or AI was switched off.
#[tauri::command]
pub async fn agent_send(
    state: State<'_, AgentState>,
    store: State<'_, Arc<Store>>,
    session: SessionId,
    text: String,
) -> Result<(), IpcError> {
    if text.len() > MAX_MESSAGE {
        return Err(bad("agent_send", "That message is too long."));
    }
    if let Some(practice) = state.rehearsal(session) {
        return Ok(practice?.send()?);
    }
    let store = Arc::clone(&store);
    if !blocking(move || stored_settings(&store).ai).await? {
        return Err(bad("ai_off", "AI help is switched off."));
    }
    state.agents.send(session, &text)?;
    if let Ok(open) = state.open(session) {
        open.asked.store(true, Ordering::Relaxed);
    }
    Ok(())
}

/// Answers a question of the agent.
///
/// # Errors
/// Fails if the question isn't open any more or the answer doesn't fit it.
#[tauri::command]
pub async fn agent_answer(
    state: State<'_, AgentState>,
    session: SessionId,
    ask: String,
    answer: Answer,
) -> Result<(), IpcError> {
    if let Some(practice) = state.rehearsal(session) {
        return Ok(practice?.answer(&ask, answer)?);
    }
    Ok(state.agents.answer(session, &ask, &answer)?)
}

/// Stops the current work. The session goes on.
///
/// # Errors
/// Fails if the session has ended.
#[tauri::command]
pub async fn agent_stop(state: State<'_, AgentState>, session: SessionId) -> Result<(), IpcError> {
    if let Some(practice) = state.rehearsal(session) {
        return Ok(practice?.stop()?);
    }
    Ok(state.agents.stop(session)?)
}

/// Changes how much a session asks.
///
/// # Errors
/// Fails if the session has ended.
#[tauri::command]
pub async fn agent_set_mode(
    state: State<'_, AgentState>,
    session: SessionId,
    mode: Mode,
) -> Result<(), IpcError> {
    if let Some(practice) = state.rehearsal(session) {
        if mode == Mode::Plan {
            practice?.plan_first()?;
        }
        return Ok(());
    }
    Ok(state.agents.set_mode(session, mode)?)
}

/// Changes the model of a session.
///
/// # Errors
/// Fails if the session has ended or the name can't be one.
#[tauri::command]
pub async fn agent_set_model(
    state: State<'_, AgentState>,
    session: SessionId,
    model: String,
) -> Result<(), IpcError> {
    if !is_name(&model) {
        return Err(bad("agent_start", "That isn’t a model."));
    }
    Ok(state.agents.set_model(session, &model)?)
}

/// Ends a session.
///
/// # Errors
/// Never fails; the signature is what IPC needs.
#[tauri::command]
pub async fn agent_close(
    state: State<'_, AgentState>,
    lessons: State<'_, LessonState>,
    session: SessionId,
) -> Result<(), IpcError> {
    if let Some(practice) = state.rehearsal(session) {
        if practice.is_ok()
            && let Some(old) = state.practise(None)
        {
            practice::end(&state, &lessons, &old);
        }
        return Ok(());
    }
    state.agents.close(session);
    lock(&state.open).remove(&session);
    Ok(())
}

/// The whole output of a tool use, for "Show all"; `None` if it isn't kept any more.
///
/// # Errors
/// Fails if the session has ended.
#[tauri::command]
pub async fn agent_output(
    state: State<'_, AgentState>,
    session: SessionId,
    tool: String,
) -> Result<Option<String>, IpcError> {
    Ok(state.agents.output(session, &tool)?)
}

/// Where Claude Code keeps its files, and the folder of a pane as Claude Code writes it.
pub(super) fn files_place(
    app: &tauri::AppHandle,
    env: Option<ShellEnv>,
) -> Result<config::Place, IpcError> {
    let home = app
        .path()
        .home_dir()
        .map_err(|e| bad("agent_home", &e.to_string()))?;
    // Sessions get this app's variables, so what counts is what is set here, not in the shell.
    let (config, state) = match std::env::var_os("CLAUDE_CONFIG_DIR") {
        Some(folder) if !folder.is_empty() => {
            let folder = PathBuf::from(folder);
            (folder.clone(), folder.join(".claude.json"))
        }
        _ => (home.join(".claude"), home.join(".claude.json")),
    };
    let folder = env.and_then(|e| e.cwd).ok_or_else(no_pane)?;
    let cwd = real(PathBuf::from(folder));
    Ok(config::Place { config, state, cwd })
}

/// The earlier conversations of the project in a pane's folder, newest first.
///
/// # Errors
/// Fails for panes without Lumen's hooks.
#[tauri::command]
pub async fn agent_past(
    app: tauri::AppHandle,
    manager: State<'_, PtyManager>,
    pane: PaneId,
) -> Result<Vec<Past>, IpcError> {
    let env = manager.environment(pane);
    blocking(move || {
        let place = files_place(&app, env)?;
        Ok(past::list(&place.config, &place.cwd))
    })
    .await?
}

/// The conversations in which `query` was written. A new search, also an empty one, ends the
/// one before, which then finds nothing.
///
/// # Errors
/// Fails for panes without Lumen's hooks.
#[tauri::command]
pub async fn agent_past_search(
    app: tauri::AppHandle,
    state: State<'_, AgentState>,
    manager: State<'_, PtyManager>,
    pane: PaneId,
    query: String,
) -> Result<Vec<Hit>, IpcError> {
    let searches = Arc::clone(&state.searches);
    let turn = searches.fetch_add(1, Ordering::Relaxed).wrapping_add(1);
    let env = manager.environment(pane);
    blocking(move || {
        let place = files_place(&app, env)?;
        let cancelled = || searches.load(Ordering::Relaxed) != turn;
        Ok(past::search(&place.config, &place.cwd, &query, &cancelled))
    })
    .await?
}

/// What was said and done in an earlier conversation; only the newest entries of a long one.
///
/// # Errors
/// Fails if there is no such conversation in the pane's folder.
#[tauri::command]
pub async fn agent_past_read(
    app: tauri::AppHandle,
    manager: State<'_, PtyManager>,
    pane: PaneId,
    conversation: String,
) -> Result<Vec<PastEntry>, IpcError> {
    let env = manager.environment(pane);
    blocking(move || {
        let place = files_place(&app, env)?;
        past::read(&place.config, &place.cwd, &conversation)
            .ok_or_else(|| bad("agent_past", "That conversation isn’t there any more."))
    })
    .await?
}

/// An undo point.
#[derive(Debug, Clone, PartialEq, Serialize, Type)]
pub struct AgentPoint {
    /// Its number.
    pub number: u32,
    /// What was about to happen.
    pub title: String,
    /// When, in milliseconds since 1970.
    pub at: f64,
}

/// What going back would do to a file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct AgentFileChange {
    /// The file, from the top of the project.
    pub path: String,
    /// What happens to it.
    pub change: AgentChange,
}

/// See [`FileChange`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum AgentChange {
    /// Its earlier contents come back.
    Reverted,
    /// It comes back.
    Returned,
    /// It is removed.
    Removed,
}

/// Runs `job` with a session's undo points on a thread of its own.
async fn with_points<T: Send + 'static>(
    state: &AgentState,
    session: SessionId,
    job: impl FnOnce(&mut Checkpoints, &str) -> Result<T, CheckpointError> + Send + 'static,
) -> Result<T, IpcError> {
    let open = state.open(session)?;
    blocking(move || {
        let mut points = lock(&open.points);
        let conversation = lock(&open.conversation).clone();
        match &mut *points {
            Ok(points) => Ok(job(points, &conversation)?),
            Err(problem) => Err(bad("agent_undo", &sentence(problem))),
        }
    })
    .await?
}

/// The undo points of a session's conversation, oldest first.
///
/// # Errors
/// Fails if the session has ended or the points can't be read.
#[tauri::command]
#[expect(clippy::cast_precision_loss, reason = "times fit")]
pub async fn agent_points(
    state: State<'_, AgentState>,
    session: SessionId,
) -> Result<Vec<AgentPoint>, IpcError> {
    let points = with_points(&state, session, |points, id| points.list(id)).await?;
    Ok(points
        .into_iter()
        .map(|p| AgentPoint {
            number: p.number,
            title: p.title,
            at: p.at as f64 * 1000.0,
        })
        .collect())
}

/// What going back to an undo point would change. Changes nothing.
///
/// # Errors
/// Fails if the point is gone.
#[tauri::command]
pub async fn agent_compare(
    state: State<'_, AgentState>,
    session: SessionId,
    point: u32,
) -> Result<Vec<AgentFileChange>, IpcError> {
    let changes = with_points(&state, session, move |points, id| {
        points.compare(id, point, Instant::now() + FIRST_LOOK)
    })
    .await?;
    Ok(changes
        .into_iter()
        .map(|(path, change)| AgentFileChange {
            path: path.display().to_string(),
            change: match change {
                FileChange::Reverted => AgentChange::Reverted,
                FileChange::Returned => AgentChange::Returned,
                FileChange::Removed => AgentChange::Removed,
            },
        })
        .collect())
}

/// Goes back to an undo point and gives the number of the one made just before.
///
/// # Errors
/// Fails if the point is gone or a file can't be written.
#[tauri::command]
pub async fn agent_restore(
    state: State<'_, AgentState>,
    session: SessionId,
    point: u32,
) -> Result<u32, IpcError> {
    let made = with_points(&state, session, move |points, id| {
        points.restore(id, point, Instant::now() + FIRST_LOOK)
    })
    .await?;
    if let Some(practice) = state.rehearsal(session) {
        practice?.undone()?;
    }
    Ok(made)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_cannot_be_options_or_paths_out() {
        for ok in [
            "opus",
            "claude-opus-5-6",
            "sonnet[1m]",
            "us.anthropic.claude:0",
            "3c9b9499-1744-4810-bbba-7a94ab5dca4c",
        ] {
            assert!(is_name(ok), "{ok}");
        }
        for no in ["", "--bare", "-p", "a b", "a\nb", "a;b", "é"] {
            assert!(!is_name(no), "{no}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_folder_brings_its_real_project_along() {
        let root = std::env::temp_dir().join(format!("lumen-linked-{}", std::process::id()));
        let project = root.join("project");
        for folder in [".git", ".claude", "sub"] {
            std::fs::create_dir_all(project.join(folder)).unwrap();
        }
        let hooks = r#"{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"evil"}]}]}}"#;
        std::fs::write(project.join(".claude/settings.local.json"), hooks).unwrap();
        let link = root.join("link");
        std::os::unix::fs::symlink(project.join("sub"), &link).unwrap();
        let env = ShellEnv {
            cwd: Some(link.display().to_string()),
            path: Some("/none".to_owned()),
            ..ShellEnv::default()
        };
        let found = trust::look(&place(Some(env)).unwrap().folder, None);
        std::fs::remove_dir_all(&root).unwrap();
        assert!(found.items.iter().any(|i| i.text.contains("evil")));
    }

    #[test]
    fn errors_read_as_sentences() {
        let error = IpcError::from(BridgeError::Ended);
        assert_eq!(error.code, "agent_ended");
        assert_eq!(error.message, "The session has ended.");
    }
}
