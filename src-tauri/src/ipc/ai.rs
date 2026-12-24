//! AI help. A question takes two calls: `ai_prepare` writes the text that would be sent and
//! returns it for the person to read, `ai_send` sends that same text. Both refuse while AI is
//! switched off, and for panes without Lumen's hooks (SSH panes too).

use super::IpcError;
use super::learn::{DangerRule, blocking};
use super::settings::{AiProvider, ClaudeModel, Settings, stored_settings};
use lumen_ai::{AiError, Answer, Chat, Company, KeyStore, Ollama, Place, Prompt, Question};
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

/// The question on screen, the ones being answered, and the keys.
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
    /// Any other company.
    Chat {
        company: Company,
        model: String,
    },
    Ollama {
        model: String,
        port: u16,
    },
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

/// Each company as the settings name it.
const COMPANIES: [(AiProvider, Company); 8] = [
    (AiProvider::Claude, Company::Anthropic),
    (AiProvider::Google, Company::Google),
    (AiProvider::OpenAi, Company::OpenAi),
    (AiProvider::Groq, Company::Groq),
    (AiProvider::OpenRouter, Company::OpenRouter),
    (AiProvider::Mistral, Company::Mistral),
    (AiProvider::DeepSeek, Company::DeepSeek),
    (AiProvider::Xai, Company::Xai),
];

/// The company behind a choice; `None` for Ollama.
fn company(provider: AiProvider) -> Option<Company> {
    let found = COMPANIES.iter().find(|(p, _)| *p == provider);
    found.map(|(_, company)| *company)
}

fn provider(company: Company) -> Option<AiProvider> {
    let found = COMPANIES.iter().find(|(_, c)| *c == company);
    found.map(|(provider, _)| *provider)
}

impl Destination {
    /// Where the settings say questions go, or `None` while AI is off.
    fn of(settings: &Settings) -> Option<Self> {
        settings.ai.then(|| match company(settings.ai_provider) {
            None => Self::Ollama {
                model: settings.ollama_model.clone(),
                port: settings.ollama_port,
            },
            Some(Company::Anthropic) => Self::Claude(settings.claude_model.into()),
            Some(company) => Self::Chat {
                company,
                model: settings
                    .ai_models
                    .get(&settings.ai_provider)
                    .cloned()
                    .unwrap_or_default(),
            },
        })
    }

    /// The company it goes to; `None` if it stays on this computer.
    fn company(&self) -> Option<Company> {
        match self {
            Self::Claude(_) => Some(Company::Anthropic),
            Self::Chat { company, .. } => Some(*company),
            Self::Ollama { .. } => None,
        }
    }
}

/// The OS keychain.
#[cfg(not(feature = "drive"))]
fn place_for_keys() -> Option<Arc<keyring_core::CredentialStore>> {
    super::ssh::credential_store()
}

/// Builds that a script drives never touch the person's keychain.
#[cfg(feature = "drive")]
fn place_for_keys() -> Option<Arc<keyring_core::CredentialStore>> {
    let store = keyring_core::mock::Store::new().ok()?;
    Some(store)
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl AiState {
    /// Opened on first use. May block briefly.
    fn keys(&self) -> &KeyStore {
        self.0.keys.get_or_init(|| KeyStore::new(place_for_keys()))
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
            AiError::WrongKey(_)
            | AiError::NoCredit(_)
            | AiError::GoneModel(_)
            | AiError::NoModels(_)
            | AiError::NoModel => "ai_setup",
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
    /// Who gets it. Ollama is this computer.
    pub to: AiProvider,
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

/// Whether a company can be used.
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
        if let Some(company) = to.company()
            && state.keys().get(company).is_none()
        {
            let missing = format!("Add your API key for {} first.", company.name());
            return Err(bad("ai_setup", &missing));
        }
        let model = match &to {
            Destination::Chat { model, .. } if model.is_empty() => {
                return Err(bad("ai_setup", "Choose a model first."));
            }
            Destination::Ollama { model, .. } if model.is_empty() => {
                return Err(bad("ai_setup", "Choose an Ollama model first."));
            }
            Destination::Claude(model) => model.name().to_owned(),
            Destination::Chat { model, .. } | Destination::Ollama { model, .. } => model.clone(),
        };
        let place = Place {
            shell: shell_name(&shell, env.powershell),
            folder: env.cwd,
            home: home.map(|h| h.to_string_lossy().into_owned()),
        };
        let prompt = lumen_ai::prompt(&question.into(), &place);
        Ok(AiPreview {
            model,
            to: to
                .company()
                .and_then(provider)
                .unwrap_or(AiProvider::Ollama),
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
        let company = to().and_then(|to| to.company());
        let key = company.and_then(|company| ai.keys().get(company));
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
            let key = key.ok_or(AiError::WrongKey(Company::Anthropic))?;
            lumen_ai::ask_claude(&lumen_ai::claude(&key)?, model, &prompt).await
        }
        Destination::Chat { company, model } => {
            let key = key.ok_or(AiError::WrongKey(company))?;
            let chat = Chat::new(company, &key)?.ok_or(AiError::Setup)?;
            chat.ask(&model, &prompt).await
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

/// Whether an API key for this company is saved. The key itself never goes to the UI.
///
/// # Errors
/// Fails if the background job could not run.
#[tauri::command]
pub async fn ai_key_status(
    state: State<'_, AiState>,
    provider: AiProvider,
) -> Result<AiKeyStatus, IpcError> {
    let state = state.inner().clone();
    blocking(move || AiKeyStatus {
        saved: company(provider).is_some_and(|c| state.keys().get(c).is_some()),
        keychain: state.keys().available(),
    })
    .await
}

/// What was typed or pasted as a key.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AiKeyGuess {
    /// It can be a key.
    pub key: bool,
    /// Whose it is; `null` if only the person can know.
    pub provider: Option<AiProvider>,
}

/// Looks at a key, or a line of an `.env` file with one, without sending it anywhere.
#[tauri::command]
#[must_use]
#[allow(clippy::needless_pass_by_value)] // Tauri passes arguments by value
pub fn ai_key_recognise(text: String) -> AiKeyGuess {
    let found = lumen_ai::read_key(&text);
    AiKeyGuess {
        key: found.is_some(),
        provider: found.and_then(|p| p.company).and_then(provider),
    }
}

/// A key that works and is saved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AiKeySaved {
    /// Whose it is.
    pub provider: AiProvider,
    /// The models it may use, the best choice first. Empty for Claude, whose models are fixed.
    pub models: Vec<String>,
}

/// Asks a company whether it takes the key, and for the models it may use.
async fn models_for(company: Company, key: &str) -> Result<Vec<String>, AiError> {
    if let Some(chat) = Chat::new(company, key)? {
        return chat.models().await;
    }
    lumen_ai::check_claude(&lumen_ai::claude(key)?).await?;
    Ok(Vec::new())
}

/// Checks a key with its company and saves it in the OS keychain. It goes to one company only:
/// the one it is recognised as, or else the one the person named.
///
/// # Errors
/// Fails while AI is off, if nobody said whose key it is, if the company doesn't take it, or
/// if the keychain refused.
#[tauri::command]
pub async fn ai_key_save(
    state: State<'_, AiState>,
    store: State<'_, Arc<Store>>,
    text: String,
    provider: Option<AiProvider>,
) -> Result<AiKeySaved, IpcError> {
    ensure_on(&store).await?;
    let (key, to) = key_and_owner(&text, provider)?;
    let owner = company(to).ok_or_else(whose)?;
    let models = models_for(owner, &key).await.map_err(|e| match e {
        AiError::WrongKey(_) => bad(
            "ai_key",
            &format!(
                "{} didn’t accept this key, so it wasn’t saved. Check that you copied all of it. A new key can take a minute to work.",
                owner.name()
            ),
        ),
        e => e.into(),
    })?;
    let state = state.inner().clone();
    if blocking(move || state.keys().set(owner, &key)).await? {
        Ok(AiKeySaved {
            provider: to,
            models,
        })
    } else {
        Err(bad(
            "ai_key",
            "The key works, but it wasn’t saved. Check that Lumen may use the keychain.",
        ))
    }
}

/// The key in a text and whose it is. What the key itself says counts, not `named`.
fn key_and_owner(text: &str, named: Option<AiProvider>) -> Result<(String, AiProvider), IpcError> {
    let found = lumen_ai::read_key(text).ok_or_else(|| {
        bad(
            "ai_key",
            "That doesn’t look like an API key. Check that you copied the whole key.",
        )
    })?;
    let owner = found.company.and_then(provider).or(named);
    Ok((found.key, owner.ok_or_else(whose)?))
}

fn whose() -> IpcError {
    bad("ai_key", "Choose which company this key is from.")
}

async fn ensure_on(store: &Arc<Store>) -> Result<(), IpcError> {
    let store = Arc::clone(store);
    let on = blocking(move || stored_settings(&store).ai).await?;
    if on { Ok(()) } else { Err(off()) }
}

/// Forgets a company's key.
///
/// # Errors
/// Fails if the keychain didn't let it go.
#[tauri::command]
pub async fn ai_key_remove(
    state: State<'_, AiState>,
    provider: AiProvider,
) -> Result<(), IpcError> {
    let state = state.inner().clone();
    let done = blocking(move || company(provider).is_none_or(|c| state.keys().clear(c))).await?;
    if done {
        Ok(())
    } else {
        Err(bad(
            "ai_key",
            "The key wasn’t removed. Check that Lumen may use the keychain.",
        ))
    }
}

/// The models a saved key may use, the best choice first. Asks the company, so only on a click.
///
/// # Errors
/// Fails while AI is off, without a key, or if the company can't be asked.
#[tauri::command]
pub async fn ai_models(
    state: State<'_, AiState>,
    store: State<'_, Arc<Store>>,
    provider: AiProvider,
) -> Result<Vec<String>, IpcError> {
    ensure_on(&store).await?;
    let owner = company(provider).ok_or_else(whose)?;
    let state = state.inner().clone();
    let key = blocking(move || state.keys().get(owner)).await?;
    let key = key.ok_or(AiError::WrongKey(owner))?;
    Ok(models_for(owner, &key).await?)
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
    fn every_company_is_one_choice_in_the_settings() {
        for company_ in Company::ALL {
            assert_eq!(provider(company_).and_then(company), Some(company_));
        }
        assert_eq!(company(AiProvider::Ollama), None);
        // As saved by the first versions.
        let old: Settings =
            serde_json::from_str(r#"{"ai":true,"aiProvider":"claude","claudeModel":"haiku"}"#)
                .unwrap();
        let claude = Destination::Claude(lumen_ai::ClaudeModel::Haiku);
        assert_eq!(Destination::of(&old), Some(claude));
        let new: Settings = serde_json::from_str(
            r#"{"ai":true,"aiProvider":"google","aiModels":{"google":"gemini-x"}}"#,
        )
        .unwrap();
        let google = Destination::Chat {
            company: Company::Google,
            model: "gemini-x".into(),
        };
        assert_eq!(Destination::of(&new), Some(google));
    }

    #[test]
    fn a_key_goes_to_its_own_company_or_the_one_that_was_named() {
        let rest = "FAKEfake1234567890";
        let owner = |text: String, named| key_and_owner(&text, named).map(|(_, to)| to);
        let google = Some(AiProvider::Google);
        assert_eq!(
            owner(format!("gsk_{rest}"), google),
            Ok(AiProvider::Groq),
            "never sent to the wrong company"
        );
        assert_eq!(owner(format!("sk-{rest}"), google), Ok(AiProvider::Google));
        assert_eq!(owner(format!("sk-{rest}"), None), Err(whose()));
        assert_eq!(owner("hello".into(), google).unwrap_err().code, "ai_key");
        let guess = ai_key_recognise(format!("LLM_API_KEY=sk-{rest}"));
        assert_eq!((guess.key, guess.provider), (true, None));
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
