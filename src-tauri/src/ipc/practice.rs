//! Practice in the Agent panel: a lesson's prepared answers in place of Claude Code.
//!
//! It needs no account and works with AI switched off, because nothing is sent and no program
//! runs. The UI names only a lesson's run; what is said and written comes from the lesson.

use super::IpcError;
use super::agent::{AgentState, AppHost, bad};
use super::learn::blocking;
use super::lessons::LessonState;
use lumen_claude_bridge::{
    AgentEvent, BridgeError, Change, Host, Pace, Part, Rehearsal, SessionId, Stage,
};
use lumen_git::Checkpoints;
use lumen_storage::Store;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use tauri::{Manager as _, State};

/// Real sessions count from 1 and never get here.
const FIRST: SessionId = 1 << 30;
static NEXT: AtomicU32 = AtomicU32::new(FIRST);

/// Whether a session is only practice.
pub(super) const fn is_practice(session: SessionId) -> bool {
    session >= FIRST
}

/// The practice session going on. A new one ends the one before.
#[derive(Debug)]
pub(super) struct Practising {
    pub(super) session: SessionId,
    pub(super) run: String,
    pub(super) rehearsal: Rehearsal,
}

struct PracticeHost {
    host: AppHost,
    run: String,
}

impl Host for PracticeHost {
    fn event(&self, event: AgentEvent) {
        self.host.event(event);
    }

    fn before(&self, change: Change) {
        self.host.before(change);
    }
}

impl Stage for PracticeHost {
    fn reached(&self) -> Option<Part> {
        let state = self.host.app().state::<LessonState>().inner().clone();
        state.reached(self.host.app(), &self.run)
    }

    fn missed(&self, why: &str) {
        let state = self.host.app().state::<LessonState>().inner().clone();
        state.missed(self.host.app(), &self.run, why);
    }
}

/// Starts the practice session of a lesson's run and gives its id. Its events come as
/// `AgentUpdate`, like those of a real session.
///
/// # Errors
/// Fails if the run is over or has nothing to do in the Agent panel.
#[tauri::command]
pub async fn agent_practice(
    app: tauri::AppHandle,
    agents: State<'_, AgentState>,
    lessons: State<'_, LessonState>,
    run: String,
) -> Result<SessionId, IpcError> {
    let (agents, lessons) = (agents.inner().clone(), lessons.inner().clone());
    blocking(move || {
        let scene = lessons
            .scene(&run)
            .ok_or_else(|| bad("lesson", "This lesson has ended. Start it again."))?;
        let failed = |e: std::io::Error| bad("lesson", &format!("Practice could not start: {e}"));
        let folder = scene.practice.path().canonicalize().map_err(failed)?;
        let points = Checkpoints::outside_git(&folder, &scene.practice.undo_store());
        let session = NEXT.fetch_add(1, Ordering::Relaxed);
        let host = agents.host(&app, session, points.map_err(|e| e.to_string()), "practice");
        let stage = PracticeHost {
            host,
            run: run.clone(),
        };
        let rehearsal = Rehearsal::start(&folder, &scene.done, scene.now, Pace::Lifelike, stage)
            .map_err(failed)?;
        lessons.rehearses(&run, Some(rehearsal.clone()));
        let old = agents.practise(Some(Practising {
            session,
            run,
            rehearsal,
        }));
        if let Some(old) = old {
            end(&agents, &lessons, &old);
        }
        Ok(session)
    })
    .await?
}

/// Ends a practice session that `AgentState` has let go of.
pub(super) fn end(agents: &AgentState, lessons: &LessonState, old: &Practising) {
    old.rehearsal.close();
    agents.forget(old.session);
    lessons.rehearses(&old.run, None);
}

/// Opens the page that the current step of a run is about in the browser, and goes on.
///
/// # Errors
/// Fails if the run is over, its step is about something else, or the page can't be opened.
#[tauri::command]
pub async fn lesson_open(
    app: tauri::AppHandle,
    store: State<'_, Arc<Store>>,
    state: State<'_, LessonState>,
    run: String,
) -> Result<super::lessons::LessonProgress, IpcError> {
    let (store, state) = (Arc::clone(&store), state.inner().clone());
    blocking(move || {
        let page = state
            .page(&app, &run)
            .ok_or_else(|| bad("lesson", "This lesson has ended. Start it again."))?;
        if !page.symlink_metadata().is_ok_and(|m| m.is_file()) {
            return Err(bad(
                "lesson",
                "The page isn’t there any more. Start the lesson over to go on.",
            ));
        }
        open::that_detached(&page)
            .map_err(|e| bad("lesson", &format!("The page could not be opened: {e}")))?;
        state
            .go_on(&store, &run)
            .ok_or_else(|| BridgeError::Ended.into())
    })
    .await?
}
