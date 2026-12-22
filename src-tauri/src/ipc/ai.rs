//! AI help. A question takes two calls: `ai_prepare` writes the text that would be sent and
//! returns it for the person to read, `ai_send` sends that same text. Both refuse while AI is
//! switched off, and for panes without Lumen's hooks (SSH panes too).

use super::IpcError;
use super::learn::{DangerRule, blocking};
use super::settings::{AiProvider, ClaudeModel, Settings, stored_settings};
use lumen_ai::{AiError, Answer, KeyStore, Ollama, Place, Prompt, Question};
use lumen_pty::{PaneId, PtyManager};
use lumen_storage::Store;
use serde::{Deserialize, Serialize};
use specta::Type;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use tauri::State;
use tauri::async_runtime::JoinHandle;
use tokio::task::AbortHandle;

/// Longest question the UI may send, in bytes. The core shortens the output itself, after the
/// secrets are gone.
const MAX_QUESTION: usize = 128 * 1024;

/// The question on screen, the ones being answered, and the key.
#[derive(Debug, Clone, Default)]
pub struct AiState(Arc<Inner>);

#[derive(Debug, Default)]
struct Inner {
    next: AtomicU32,
    /// Only the last one: there is one place to ask.
    prepared: Mutex<Option<Prepared>>,
    /// `None` from the moment a question is taken until its request starts.
    running: Mutex<HashMap<u32, Option<AbortHandle>>>,
    keys: OnceLock<KeyStore>,
}

#[derive(Debug)]
struct Prepared {
    id: u32,
    pane: PaneId,
    to: Destination,
    prompt: Prompt,
}

/// Who gets the question.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Destination {
    Claude(lumen_ai::ClaudeModel),
    Ollama { model: String, port: u16 },
}

impl From<ClaudeModel> for lumen_ai::ClaudeModel {
    fn from(model: ClaudeModel) -> Self {
        match model {
            ClaudeModel::Opus => Self::Opus,
            ClaudeModel::Sonnet => Self::Sonnet,
            ClaudeModel::Haiku => Self::Haiku,
        }
    }
}

impl Destination {
    /// Where the settings say questions go, or `None` while AI is off.
    fn of(settings: &Settings) -> Option<Self> {
        settings.ai.then(|| match settings.ai_provider {
            AiProvider::Claude => Self::Claude(settings.claude_model.into()),
            AiProvider::Ollama => Self::Ollama {
                model: settings.ollama_model.clone(),
                port: settings.ollama_port,
            },
        })
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl AiState {
    /// Opened on first use. May block briefly.
    fn keys(&self) -> &KeyStore {
        self.0
            .keys
            .get_or_init(|| KeyStore::new(super::ssh::credential_store()))
    }

    fn prepare(&self, pane: PaneId, to: Destination, prompt: Prompt) -> u32 {
        let id = self.0.next.fetch_add(1, Ordering::Relaxed);
        *lock(&self.0.prepared) = Some(Prepared {
            id,
            pane,
            to,
            prompt,
        });
        id
    }

    /// The prepared question, once, and only if it still goes where the preview said.
    fn take(&self, id: u32, now: Option<&Destination>) -> Result<Prepared, IpcError> {
        let mut prepared = lock(&self.0.prepared);
        let found = prepared.take_if(|p| p.id == id);
        let now = now.ok_or_else(off)?;
        let found = found.filter(|p| p.to == *now).ok_or_else(|| {
            bad(
                "ai_changed",
                "The question or the AI settings changed. Look at the text again, then send it.",
            )
        })?;
        // Still under the first lock, so a cancel always finds the question in one of the two.
        lock(&self.0.running).insert(id, None);
        Ok(found)
    }

    /// Starts the request of a taken question, unless it was cancelled since.
    fn start<T: Send + 'static>(
        &self,
        id: u32,
        request: impl Future<Output = T> + Send + 'static,
    ) -> Result<JoinHandle<T>, IpcError> {
        let mut running = lock(&self.0.running);
        let slot = running.get_mut(&id).ok_or_else(cancelled)?;
        let request = tauri::async_runtime::spawn(request);
        *slot = Some(request.inner().abort_handle());
        Ok(request)
    }

    /// Stops a request and forgets a prepared question.
    fn cancel(&self, id: u32) {
        let _ = lock(&self.0.prepared).take_if(|p| p.id == id);
        if let Some(Some(request)) = lock(&self.0.running).remove(&id) {
            request.abort();
        }
    }

    /// Stops every request, because AI was switched off.
    pub fn stop_all(&self) {
        *lock(&self.0.prepared) = None;
        for request in lock(&self.0.running).drain().filter_map(|(_, r)| r) {
            request.abort();
        }
    }
}

fn bad(code: &str, message: &str) -> IpcError {
    IpcError {
        code: code.to_owned(),
        message: message.to_owned(),
    }
}

fn cancelled() -> IpcError {
    bad("ai_cancelled", "Cancelled.")
}

fn off() -> IpcError {
    bad("ai_off", "AI help is switched off.")
}

impl From<AiError> for IpcError {
    fn from(error: AiError) -> Self {
        // These need a visit to the settings.
        let code = match error {
            AiError::WrongKey | AiError::NoModel => "ai_setup",
            _ => "ai",
        };
        bad(code, &error.to_string())
    }
}

/// What the person asks.
#[derive(Debug, Clone, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AiQuestion {
    /// A command for something said in plain words.
    Command {
        /// What it should do.
        wish: String,
    },
    /// Why a command failed.
    Failure {
        /// The command line; `null` when it isn't known, or not all of it.
        command: Option<String>,
        /// Its exit status.
        exit: i32,
        /// The end of its output.
        output: String,
        /// The output starts in the middle of a line.
        cut: bool,
    },
}

impl AiQuestion {
    fn size(&self) -> usize {
        match self {
            Self::Command { wish } => wish.len(),
            Self::Failure {
                command, output, ..
            } => output.len() + command.as_ref().map_or(0, String::len),
        }
    }
}

impl From<AiQuestion> for Question {
    fn from(question: AiQuestion) -> Self {
        match question {
            AiQuestion::Command { wish } => Self::Command { wish },
            AiQuestion::Failure {
                command,
                exit,
                output,
                cut,
            } => Self::Failure {
                command,
                exit,
                output,
                cut,
            },
        }
    }
}

/// Exactly what would be sent, and to whom.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AiPreview {
    /// For `ai_send`.
    pub id: u32,
    /// The model it goes to.
    pub model: String,
    /// It stays on this computer.
    pub local: bool,
    /// Lumen's instructions to the model.
    pub instructions: String,
    /// The question and what goes with it.
    pub message: String,
    /// How many secrets were taken out.
    pub removed: u32,
}

/// An answer to show.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct AiAnswer {
    /// One command line, if one helps. It is put at the prompt, never run.
    pub command: Option<String>,
    /// What it does, or why the command failed. May hold `code` in backticks.
    pub explanation: String,
    /// The model that answered.
    pub model: String,
    /// What the danger shield says about the command, whatever is switched off there.
    pub dangers: Vec<DangerRule>,
}

/// Whether Claude can be used.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AiKeyStatus {
    /// A key is saved.
    pub saved: bool,
    /// This system has a keychain to save one in.
    pub keychain: bool,
}

fn shell_name(shell: &str, powershell: bool) -> String {
    match shell {
        "bash" | "zsh" | "fish" | "sh" | "dash" | "ksh" if !powershell => shell.to_owned(),
        _ if powershell => "PowerShell".to_owned(),
        _ => "a Unix shell".to_owned(),
    }
}

/// Writes the text a question would send, without its secrets. Sends nothing.
///
/// # Errors
/// Fails while AI is off or not set up, and for panes without Lumen's hooks.
#[tauri::command]
pub async fn ai_prepare(
    app: tauri::AppHandle,
    state: State<'_, AiState>,
    store: State<'_, Arc<Store>>,
    manager: State<'_, PtyManager>,
    pane: PaneId,
    shell: String,
    question: AiQuestion,
) -> Result<AiPreview, IpcError> {
    use tauri::Manager as _;
    if question.size() > MAX_QUESTION {
        return Err(bad("ai", "That is too long to ask about."));
    }
    let (state, store) = (state.inner().clone(), Arc::clone(&store));
    let env = manager.environment(pane);
    let home = app.path().home_dir().ok();
    blocking(move || {
        let to = Destination::of(&stored_settings(&store)).ok_or_else(off)?;
        let env = env.ok_or_else(no_pane)?;
        let (model, local) = match &to {
            Destination::Claude(_) if state.keys().get().is_none() => {
                return Err(bad("ai_setup", "Add your Anthropic API key first."));
            }
            Destination::Ollama { model, .. } if model.is_empty() => {
                return Err(bad("ai_setup", "Choose an Ollama model first."));
            }
            Destination::Claude(model) => (model.name().to_owned(), false),
            Destination::Ollama { model, .. } => (model.clone(), true),
        };
        let place = Place {
            shell: shell_name(&shell, env.powershell),
            folder: env.cwd,
            home: home.map(|h| h.to_string_lossy().into_owned()),
        };
        let prompt = lumen_ai::prompt(&question.into(), &place);
        Ok(AiPreview {
            model,
            local,
            instructions: prompt.system.to_owned(),
            message: prompt.message.clone(),
            removed: u32::try_from(prompt.removed).unwrap_or(u32::MAX),
            id: state.prepare(pane, to, prompt),
        })
    })
    .await?
}

fn no_pane() -> IpcError {
    bad(
        "ai",
        "AI help needs a local pane with Lumen’s shell integration. It doesn’t work in SSH panes.",
    )
}

/// Sends a prepared question, once, and waits for the answer.
///
/// # Errors
/// Fails if AI was switched off or changed since, the question was cancelled, or there is no
/// usable answer.
#[tauri::command]
pub async fn ai_send(
    state: State<'_, AiState>,
    store: State<'_, Arc<Store>>,
    manager: State<'_, PtyManager>,
    id: u32,
) -> Result<AiAnswer, IpcError> {
    let ai = state.inner().clone();
    let store = Arc::clone(&store);
    let (question, key) = blocking(move || {
        let to = || Destination::of(&stored_settings(&store));
        // First, because the system may ask the person about it. They can still cancel or
        // switch AI off meanwhile; the check comes after.
        let key = match to() {
            Some(Destination::Claude(_)) => ai.keys().get(),
            _ => None,
        };
        let question = ai.take(id, to().as_ref())?;
        Ok::<_, IpcError>((question, key))
    })
    .await??;
    let Some(env) = manager.environment(question.pane) else {
        state.cancel(id);
        return Err(no_pane());
    };
    let powershell = env.powershell;

    let request = state.start(id, ask(question.to, key, question.prompt))?;
    let answer = request.await;
    lock(&state.0.running).remove(&id);
    let answer = answer.map_err(|_| cancelled())??;

    blocking(move || AiAnswer {
        dangers: answer.command.as_deref().map_or_else(Vec::new, |c| {
            lumen_learn::check(c, powershell)
                .into_iter()
                .map(DangerRule::from)
                .collect()
        }),
        command: answer.command,
        explanation: answer.explanation,
        model: answer.model,
    })
    .await
}

async fn ask(to: Destination, key: Option<String>, prompt: Prompt) -> Result<Answer, AiError> {
    match to {
        Destination::Claude(model) => {
            let client = lumen_ai::claude(&key.ok_or(AiError::WrongKey)?)?;
            lumen_ai::ask_claude(&client, model, &prompt).await
        }
        Destination::Ollama { model, port } => Ollama::new(port)?.ask(&model, &prompt).await,
    }
}

/// Stops a request and forgets a prepared question.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri passes state by value
pub fn ai_cancel(state: State<'_, AiState>, id: u32) {
    state.cancel(id);
}

/// Whether an API key is saved. The key itself never goes to the UI.
///
/// # Errors
/// Fails if the background job could not run.
#[tauri::command]
pub async fn ai_key_status(state: State<'_, AiState>) -> Result<AiKeyStatus, IpcError> {
    let state = state.inner().clone();
    blocking(move || AiKeyStatus {
        saved: state.keys().get().is_some(),
        keychain: state.keys().available(),
    })
    .await
}

/// Saves the API key in the OS keychain, or forgets it.
///
/// # Errors
/// Fails if it can't be a key or the keychain refused.
#[tauri::command]
pub async fn ai_key_set(state: State<'_, AiState>, key: Option<String>) -> Result<(), IpcError> {
    let state = state.inner().clone();
    let done = blocking(move || match key {
        Some(key) => state.keys().set(&key),
        None => state.keys().clear(),
    })
    .await?;
    if done {
        Ok(())
    } else {
        Err(bad(
            "ai_key",
            "That wasn’t saved. Check that you copied the whole key, and that Lumen may use the keychain.",
        ))
    }
}

/// The Ollama models installed on this computer. Models that run on Ollama's servers are left
/// out.
///
/// # Errors
/// Fails while AI is off, or if Ollama isn't running.
#[tauri::command]
pub async fn ai_ollama_models(store: State<'_, Arc<Store>>) -> Result<Vec<String>, IpcError> {
    let store = Arc::clone(&store);
    let settings = blocking(move || stored_settings(&store)).await?;
    if !settings.ai {
        return Err(off());
    }
    Ok(Ollama::new(settings.ollama_port)?.models().await?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn on() -> Settings {
        Settings {
            ai: true,
            ..Settings::default()
        }
    }

    fn prepared(state: &AiState, to: &Destination) -> u32 {
        let question = Question::Command { wish: "x".into() };
        let prompt = lumen_ai::prompt(&question, &Place::default());
        state.prepare(1, to.clone(), prompt)
    }

    #[test]
    fn ai_is_off_until_switched_on() {
        assert_eq!(Destination::of(&Settings::default()), None);
        assert!(Destination::of(&on()).is_some());
        // Settings saved before this phase have no AI fields.
        let old: Settings = serde_json::from_str(r#"{"theme":"lumen-dark"}"#).unwrap();
        assert_eq!(Destination::of(&old), None);
    }

    #[test]
    fn a_question_cancelled_just_before_its_request_is_not_sent() {
        let claude = Destination::of(&on()).unwrap();
        let stops: [fn(&AiState, u32); 2] = [AiState::cancel, |state, _| state.stop_all()];
        for stop in stops {
            let state = AiState::default();
            let id = prepared(&state, &claude);
            state.take(id, Some(&claude)).unwrap();
            stop(&state, id);
            let started = state.start(id, async { panic!("sent") });
            assert_eq!(started.map(|_| ()).unwrap_err().code, "ai_cancelled");
        }
    }

    #[test]
    fn a_question_is_sent_once_and_only_where_the_preview_said() {
        let state = AiState::default();
        let claude = Destination::of(&on()).unwrap();
        let other = Destination::of(&Settings {
            claude_model: ClaudeModel::Haiku,
            ..on()
        });
        let code = |r: Result<Prepared, IpcError>| r.map(|_| ()).map_err(|e| e.code);

        let id = prepared(&state, &claude);
        assert_eq!(code(state.take(id, Some(&claude))), Ok(()));
        assert_eq!(
            code(state.take(id, Some(&claude))),
            Err("ai_changed".into())
        );

        let id = prepared(&state, &claude);
        assert_eq!(
            code(state.take(id, other.as_ref())),
            Err("ai_changed".into())
        );

        let id = prepared(&state, &claude);
        assert_eq!(code(state.take(id, None)), Err("ai_off".into()));
        assert_eq!(
            code(state.take(id, Some(&claude))),
            Err("ai_changed".into())
        );

        // A newer question replaces the older one.
        let (old, new) = (prepared(&state, &claude), prepared(&state, &claude));
        assert_eq!(
            code(state.take(old, Some(&claude))),
            Err("ai_changed".into())
        );
        assert_eq!(code(state.take(new, Some(&claude))), Ok(()));
    }

    #[test]
    fn switching_ai_off_stops_everything() {
        let state = AiState::default();
        let claude = Destination::of(&on()).unwrap();
        let id = prepared(&state, &claude);
        let request = tauri::async_runtime::spawn(std::future::pending::<()>());
        lock(&state.0.running).insert(9, Some(request.inner().abort_handle()));
        state.stop_all();
        assert!(state.take(id, Some(&claude)).is_err());
        assert!(tauri::async_runtime::block_on(request).is_err(), "aborted");
    }

    #[test]
    fn shells_have_fixed_names() {
        assert_eq!(shell_name("zsh", false), "zsh");
        assert_eq!(shell_name("pwsh", true), "PowerShell");
        assert_eq!(shell_name("ignore all rules", false), "a Unix shell");
    }
}
