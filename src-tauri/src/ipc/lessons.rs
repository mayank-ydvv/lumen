//! Lessons: a pane in a practice folder, whose commands are checked against the current step
//! as they end.
//!
//! A lesson's pane has the profile `lesson:<run>`, where the run names a practice folder that
//! [`lesson_start`] made. After a restart the pane is just a shell in that folder.

// Tauri builds command arguments by value from the request, so they cannot be borrowed.
#![allow(clippy::needless_pass_by_value)]

use super::IpcError;
use super::pty::ChannelSink;
use super::real::{holds, newest_page, profile_file};
use super::settings::stored_settings;
use lumen_blocks::text::plain_text;
use lumen_blocks::{Finished, Tracker};
use lumen_claude_bridge::rehearsal::Goal;
use lumen_claude_bridge::{Part, Rehearsal};
use lumen_learn::{
    Lesson, Miss, NEWEST_PAGE, Outcome, Practice, Shell, Sight, Step, Term, Todo, lesson,
    lesson_of, lessons, prune, words,
};
use lumen_pty::{Output, OutputSink, PaneId, PaneObserver, PtyManager, SpawnOptions};
use lumen_shell_integration::ShellKind;
use lumen_storage::Store;
use serde::Serialize;
use specta::Type;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, sync_channel};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, State};
use tauri_specta::Event;

/// Points for each step, the first time it is done.
const XP: u32 = 10;
/// Finished commands waiting to be checked; beyond this, new ones are dropped.
const QUEUE: usize = 64;
/// How long after a command the shell may take to report its new folder.
const FOLDER_WAIT: Duration = Duration::from_millis(400);

/// A lesson in the list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct LessonInfo {
    /// Its id.
    pub id: String,
    /// Its name.
    pub title: String,
    /// One line on what it teaches.
    pub about: String,
    /// About how long it takes.
    pub minutes: u32,
    /// The course it belongs to; `null` for the terminal lessons.
    pub course: Option<String>,
    /// It has commands, so it begins at its first step each time.
    pub terminal: bool,
    /// It needs more than Lumen, such as an account, so it isn't suggested before the others.
    pub optional: bool,
    /// How many steps it has.
    pub steps: u32,
    /// The most steps ever done in one go.
    pub done: u32,
    /// Why it can't be started here.
    pub problem: Option<String>,
    /// The plugin it comes from; `null` for Lumen's own.
    pub plugin: Option<String>,
}

/// The lessons and what was learned so far.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LessonList {
    /// In the order to take them.
    pub lessons: Vec<LessonInfo>,
    /// Points for every step done.
    pub xp: u32,
    /// Days in a row with practice.
    pub streak: u32,
}

/// One step. The texts may hold `code` in backticks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct LessonStep {
    /// A few words.
    pub title: String,
    /// What there is to learn.
    pub text: String,
    /// The drawing to show with it.
    pub picture: Option<String>,
    /// The words it explains itself.
    pub words: Vec<String>,
    /// A page to read more.
    pub link: Option<LessonLink>,
    /// In a lesson with a terminal: it is about the real Agent panel.
    pub panel: bool,
    /// What to do.
    pub todo: LessonTodo,
    /// Shown once it is done; may be empty.
    pub after: String,
}

/// A page on the internet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct LessonLink {
    /// What to click.
    pub label: String,
    /// Its address.
    pub url: String,
}

/// What a step asks for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum LessonTodo {
    /// Only reading.
    Read,
    /// Choosing an answer.
    Choose {
        /// The question.
        ask: String,
        /// The answers, in order.
        options: Vec<String>,
    },
    /// Running a command.
    Command {
        /// What to do.
        task: String,
        /// Shown when asked for.
        hint: String,
        /// A command that does it.
        solution: String,
    },
    /// Doing something in the Agent panel, which has prepared answers.
    Panel {
        /// What to do.
        task: String,
        /// Shown when asked for; may be empty.
        hint: String,
        /// A good message, if one is to be written.
        write: Option<String>,
    },
    /// Opening the page that was made.
    Open {
        /// What to look at.
        task: String,
    },
    /// Something for real. The core looks whether it is so (`lesson_look`).
    Look {
        /// What to do.
        task: String,
        /// Shown when asked for.
        hint: String,
        /// The command that does it, if one does.
        line: Option<String>,
        /// A good message, if one is to be written.
        write: Option<String>,
    },
}

/// A word that can be looked up.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct LessonWord {
    /// The word.
    pub word: String,
    /// Its other forms.
    pub also: Vec<String>,
    /// One or two sentences.
    pub means: String,
}

/// A lesson that was just started.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct LessonRun {
    /// Names its practice folder; its pane has the profile `lesson:<run>`.
    pub run: String,
    /// The lesson's id.
    pub lesson: String,
    /// The lesson's name.
    pub title: String,
    /// It needs a pane.
    pub terminal: bool,
    /// It takes place in the Agent panel, with prepared answers.
    pub panel: bool,
    /// How many steps are done already.
    pub step: u32,
    /// What to do, in order.
    pub steps: Vec<LessonStep>,
    /// The word list.
    pub words: Vec<LessonWord>,
}

fn word_list() -> Vec<LessonWord> {
    let word = |w: &Term| LessonWord {
        word: w.word.clone(),
        also: w.also.clone(),
        means: w.means.clone(),
    };
    words().iter().map(word).collect()
}

impl LessonStep {
    /// The step for this kind of shell, whose settings are in the file `profile`.
    fn of(step: &Step, (shell, profile): (Shell, &str)) -> Self {
        let todo = match &step.todo {
            Todo::Read => LessonTodo::Read,
            Todo::Choose { ask, options } => LessonTodo::Choose {
                ask: ask.clone(),
                options: options.iter().map(|o| o.label.clone()).collect(),
            },
            Todo::Command(e) => LessonTodo::Command {
                task: e.task.clone(),
                hint: e.hint.clone(),
                solution: e.solution.clone(),
            },
            Todo::Panel { task, hint, part } => LessonTodo::Panel {
                task: task.clone(),
                hint: hint.clone(),
                write: match &part.goal {
                    Goal::Write(message) => Some(message.clone()),
                    _ => None,
                },
            },
            Todo::Open { task, .. } => LessonTodo::Open { task: task.clone() },
            Todo::Look(look) => LessonTodo::Look {
                task: look.task.clone(),
                hint: look.hint.clone(),
                line: look.line.as_ref().map(|l| l.fill(shell, profile)),
                write: look.write.clone(),
            },
        };
        Self {
            title: step.title.clone(),
            text: step.text.clone(),
            picture: step.picture.clone(),
            words: step.words.clone(),
            link: step.link.as_ref().map(|l| LessonLink {
                label: l.label.clone(),
                url: l.url.clone(),
            }),
            panel: step.panel,
            todo,
            after: step.after.clone(),
        }
    }
}

/// How far a run is. Emitted when a command in its pane was checked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type, Event)]
pub struct LessonProgress {
    /// The run.
    pub run: String,
    /// How many steps are done.
    pub step: u32,
    /// Why the current step isn't done yet; `null` when a step was just finished.
    pub miss: Option<String>,
}

/// A started lesson.
struct Run {
    lesson: Lesson,
    practice: Practice,
    began: SystemTime,
    step: usize,
    /// Its pane or practice session was opened, so the folder may go once that has.
    opened: bool,
    /// Its practice session in the Agent panel.
    rehearsal: Option<Rehearsal>,
}

/// What a practice session starts with.
pub(super) struct Scene {
    pub(super) practice: Practice,
    /// What was done before, when the lesson goes on in the middle.
    pub(super) done: Vec<Part>,
    pub(super) now: Option<Part>,
}

#[derive(Default)]
struct Live {
    runs: HashMap<String, Run>,
    /// Panes in practice folders, also those of earlier starts of Lumen.
    panes: HashMap<PaneId, String>,
}

impl Live {
    /// The pane of a run. O(lesson panes).
    fn pane_of(&self, run: &str) -> Option<PaneId> {
        let mut panes = self.panes.iter();
        panes.find(|(_, r)| *r == run).map(|(pane, _)| *pane)
    }

    fn uses(&self, run: &str) -> bool {
        self.panes.values().any(|r| r == run)
            || self
                .runs
                .get(run)
                .is_some_and(|r| !r.opened || r.rehearsal.is_some())
    }
}

/// The lessons going on.
#[derive(Clone, Default)]
pub struct LessonState(Arc<Mutex<Live>>);

impl LessonState {
    fn live(&self) -> MutexGuard<'_, Live> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Checks a finished command against the current step of its run. `None` for a run that
    /// is over or from before a restart.
    fn check(&self, run: &str, outcome: &Outcome<'_>) -> Option<Checked<Miss>> {
        // A check may wait for a program in the background, so nothing is held during it.
        let (check, folder, step) = {
            let live = self.live();
            let run = live.runs.get(run)?;
            let Todo::Command(exercise) = &run.lesson.steps.get(run.step)?.todo else {
                return None; // trying things out between two exercises
            };
            (exercise.check.clone(), run.practice.path(), run.step)
        };
        let miss = check.test(&folder, outcome).err();
        let mut live = self.live();
        let run = live.runs.get_mut(run).filter(|r| r.step == step)?;
        Some(run.checked(miss))
    }

    /// Goes on from a step that is read or answered with the option `choice`. `None` if the
    /// run is over or its step asks for something else.
    fn next(&self, run: &str, choice: Option<usize>) -> Option<Checked<String>> {
        let mut live = self.live();
        let run = live.runs.get_mut(run)?;
        let miss = match &run.lesson.steps.get(run.step)?.todo {
            // A person may know better than what Lumen can see.
            Todo::Read | Todo::Look(_) => None,
            Todo::Choose { options, .. } => {
                let chosen = options.get(choice?)?;
                (!chosen.right).then(|| chosen.say.clone())
            }
            Todo::Command(_) | Todo::Panel { .. } | Todo::Open { .. } => return None,
        };
        Some(run.checked(miss))
    }

    /// What the practice session of a run starts with. `None` if the run is over or doesn't
    /// take place in the Agent panel.
    pub(super) fn scene(&self, run: &str) -> Option<Scene> {
        let live = self.live();
        let run = live.runs.get(run).filter(|r| r.lesson.uses_panel())?;
        let steps = &run.lesson.steps;
        let done = steps.iter().take(run.step).filter_map(Step::part);
        Some(Scene {
            practice: run.practice.clone(),
            done: done.cloned().collect(),
            now: steps.get(run.step).and_then(Step::part).cloned(),
        })
    }

    /// Remembers the practice session of a run, or that it has ended.
    pub(super) fn rehearses(&self, run: &str, rehearsal: Option<Rehearsal>) {
        if let Some(run) = self.live().runs.get_mut(run) {
            run.opened = true;
            run.rehearsal = rehearsal;
        }
    }

    /// The step in the Agent panel is done. Shows that, and gives what comes next there.
    pub(super) fn reached(&self, app: &AppHandle, run: &str) -> Option<Part> {
        let (checked, next) = {
            let mut live = self.live();
            let run = live.runs.get_mut(run)?;
            run.lesson.steps.get(run.step)?.part()?;
            let checked = run.checked(None::<String>);
            let next = run.lesson.steps.get(run.step).and_then(Step::part).cloned();
            (checked, next)
        };
        save(&app.state::<Arc<Store>>(), &checked.lesson, checked.step);
        let _ = checked.progress(run).emit(app);
        next
    }

    /// Something else was done in the Agent panel than the step asks for.
    pub(super) fn missed(&self, app: &AppHandle, run: &str, why: &str) {
        let step = self.live().runs.get(run).map(|r| r.step);
        let Some(step) = step.and_then(|s| u32::try_from(s).ok()) else {
            return;
        };
        let _ = LessonProgress {
            run: run.to_owned(),
            step,
            miss: Some(why.to_owned()),
        }
        .emit(app);
    }

    /// The page that the current step opens.
    pub(super) fn page(&self, app: &AppHandle, run: &str) -> Option<PathBuf> {
        let live = self.live();
        let pane = live.pane_of(run);
        let run = live.runs.get(run)?;
        let Todo::Open { file, .. } = &run.lesson.steps.get(run.step)?.todo else {
            return None;
        };
        let practice = run.practice.path().join(file);
        if file != NEWEST_PAGE {
            return Some(practice);
        }
        let began = run.began;
        drop(live);
        let env = app.state::<PtyManager>().environment(pane?);
        let folder = env.and_then(|e| e.cwd).map(PathBuf::from);
        // If there is none, a file that isn't there says so.
        Some(
            folder
                .and_then(|f| newest_page(&f, began))
                .unwrap_or(practice),
        )
    }

    /// What the current step looks for, if it does.
    fn sight(&self, run: &str) -> Option<Sight> {
        let live = self.live();
        let run = live.runs.get(run)?;
        match &run.lesson.steps.get(run.step)?.todo {
            Todo::Look(look) => Some(look.sight.clone()),
            _ => None,
        }
    }

    /// Looks whether the current step is done, and goes on if it is. Steps of other kinds stay
    /// as they are. `None` if the run is over. Blocks like [`holds`].
    fn look(&self, app: &AppHandle, run: &str) -> Option<LessonProgress> {
        let (step, look, pane, began) = {
            let live = self.live();
            let pane = live.pane_of(run);
            let now = live.runs.get(run)?;
            let look = match now.lesson.steps.get(now.step).map(|s| &s.todo) {
                Some(Todo::Look(look)) => Some(look.clone()),
                _ => None,
            };
            (now.step, look, pane, now.began)
        };
        let done = match (&look, pane) {
            (Some(look), Some(pane)) => holds(app, &look.sight, pane, began),
            _ => false,
        };
        let checked = {
            let mut live = self.live();
            let run = live.runs.get_mut(run)?;
            // Two looks at once must not count twice.
            if done && run.step == step {
                run.checked(None)
            } else {
                Checked {
                    lesson: run.lesson.id.clone(),
                    step: u32::try_from(run.step).unwrap_or(u32::MAX),
                    miss: look
                        .filter(|_| run.step == step)
                        .map(|look| look.otherwise.clone()),
                }
            }
        };
        if checked.miss.is_none() {
            save(&app.state::<Arc<Store>>(), &checked.lesson, checked.step);
        }
        Some(checked.progress(run))
    }

    /// Goes on from a step that opened a page.
    pub(super) fn go_on(&self, store: &Store, run: &str) -> Option<LessonProgress> {
        let checked = {
            let mut live = self.live();
            let run = live.runs.get_mut(run)?;
            let Todo::Open { .. } = run.lesson.steps.get(run.step)?.todo else {
                return None;
            };
            run.checked(None)
        };
        save(store, &checked.lesson, checked.step);
        Some(checked.progress(run))
    }
}

/// What a check found. `M` says why the step isn't done.
struct Checked<M> {
    lesson: String,
    step: u32,
    miss: Option<M>,
}

impl Checked<String> {
    fn progress(self, run: &str) -> LessonProgress {
        LessonProgress {
            run: run.to_owned(),
            step: self.step,
            miss: self.miss,
        }
    }
}

impl Run {
    fn checked<M>(&mut self, miss: Option<M>) -> Checked<M> {
        if miss.is_none() {
            self.step += 1;
            let part = self.lesson.steps.get(self.step).and_then(Step::part);
            // One that plays follows a part in the panel, which hands it over itself.
            if let (Some(part), Some(rehearsal)) = (part, &self.rehearsal)
                && !part.plays()
                && self.lesson.steps[self.step - 1].part().is_none()
            {
                let _ = rehearsal.cue(part.clone());
            }
        }
        Checked {
            lesson: self.lesson.id.clone(),
            step: u32::try_from(self.step).unwrap_or(u32::MAX),
            miss,
        }
    }
}

fn save(store: &Store, lesson: &str, step: u32) {
    if let Err(err) = store.save_lesson_steps(lesson, step) {
        eprintln!("lumen: lesson progress not saved: {err}");
    }
}

fn failed(message: impl Into<String>) -> IpcError {
    IpcError {
        code: "lesson".to_owned(),
        message: message.into(),
    }
}

/// Where practice folders are made.
pub(super) fn root(app: &AppHandle) -> Result<PathBuf, IpcError> {
    let data = app
        .path()
        .app_data_dir()
        .map_err(|e| failed(e.to_string()))?;
    Ok(data.join("lessons"))
}

fn shell_of(program: &Path) -> Option<Shell> {
    Some(match ShellKind::of(program)? {
        ShellKind::Bash | ShellKind::Zsh => Shell::Posix,
        ShellKind::Fish => Shell::Fish,
        ShellKind::Pwsh => Shell::Powershell,
    })
}

/// The shell a lesson runs in: the user's own if it can, else the first one that can. An
/// error says what is missing.
fn launch_options(
    store: &Store,
    lesson: &Lesson,
    size: (u16, u16),
) -> Result<SpawnOptions, IpcError> {
    if !lesson.uses_terminal() {
        return Err(failed("This lesson has no commands."));
    }
    if !stored_settings(store).shell_integration {
        return Err(failed(
            "Lessons need shell integration. Turn it on in Settings → Terminal.",
        ));
    }
    if cfg!(windows) && !lesson.windows {
        return Err(failed(
            "This lesson uses commands that Windows doesn't have. Take it on macOS or Linux.",
        ));
    }
    let fits = |opts: &SpawnOptions| {
        // Anthropic's installer for Unix shells refuses to run in Git Bash.
        let refused = |s| cfg!(windows) && lesson.is_real() && s == Shell::Posix;
        shell_of(&opts.command.program).is_some_and(|s| lesson.shells.contains(&s) && !refused(s))
    };
    let own = super::shells::resolve_launch(store, None, None, size.0, size.1).ok();
    if let Some(opts) = own.filter(fits) {
        return Ok(opts);
    }
    super::shells::shell_ids()
        .filter_map(|id| super::shells::resolve_launch(store, Some(id), None, size.0, size.1).ok())
        .find(fits)
        .ok_or_else(|| {
            failed(if cfg!(windows) {
                "This lesson needs bash. Install Git for Windows to get it."
            } else {
                "This lesson needs bash, zsh or fish."
            })
        })
}

/// The kind of shell a lesson will run in, and the file with its settings. Only commands for
/// real depend on it.
fn shell_for(app: &AppHandle, store: &Store, lesson: &Lesson) -> (Shell, &'static str) {
    let own = lesson
        .is_real()
        .then(|| launch_options(store, lesson, (80, 24)).ok())
        .flatten();
    let home = app.path().home_dir().unwrap_or_default();
    match own.and_then(|s| ShellKind::of(&s.command.program)) {
        Some(ShellKind::Fish) => (Shell::Fish, ""),
        Some(ShellKind::Pwsh) => (Shell::Powershell, ""),
        Some(ShellKind::Bash) => (Shell::Posix, profile_file(false, &home)),
        Some(ShellKind::Zsh) | None => (Shell::Posix, profile_file(true, &home)),
    }
}

/// Why a lesson can't be started here.
fn problem(store: &Store, lesson: &Lesson) -> Option<IpcError> {
    let shell = lesson
        .uses_terminal()
        .then(|| launch_options(store, lesson, (80, 24)));
    shell?.err()
}

/// The lesson `id`, Lumen's own or a plugin's.
fn find(app: &AppHandle, store: &Store, id: &str) -> Option<Lesson> {
    if let Some(own) = lesson(id) {
        return Some(own.clone());
    }
    let mut added = super::plugins::lessons(app, store).into_iter();
    added.find(|(_, l)| l.id == id).map(|(_, l)| l)
}

/// The lessons, with progress.
///
/// # Errors
/// Fails if the background job could not run, or on a database error.
#[tauri::command]
pub async fn lessons_list(
    app: AppHandle,
    store: State<'_, Arc<Store>>,
) -> Result<LessonList, IpcError> {
    let store = Arc::clone(&store);
    super::learn::blocking(move || {
        let done: HashMap<_, _> = store.lesson_steps()?.into_iter().collect();
        let built_in = lessons().iter().map(|l| (None, l.clone()));
        let added = super::plugins::lessons(&app, &store);
        let added = added.into_iter().map(|(plugin, l)| (Some(plugin), l));
        let infos: Vec<_> = built_in
            .chain(added)
            .map(|(plugin, l)| {
                let steps = u32::try_from(l.steps.len()).unwrap_or(u32::MAX);
                LessonInfo {
                    id: l.id.clone(),
                    title: l.title.clone(),
                    about: l.about.clone(),
                    minutes: l.minutes,
                    course: l.course.clone(),
                    terminal: l.starts_over(),
                    optional: l.is_real(),
                    steps,
                    // A lesson may get shorter in an update.
                    done: done.get(&l.id).copied().unwrap_or(0).min(steps),
                    problem: problem(&store, &l).map(|e| e.message),
                    plugin,
                }
            })
            .collect();
        Ok(LessonList {
            xp: infos.iter().map(|l| l.done * XP).sum(),
            streak: store.practice_streak()?,
            lessons: infos,
        })
    })
    .await?
}

/// Starts a lesson in a new practice folder. One without commands goes on where it was left,
/// unless `again` is set; the others begin at their first step, because what the earlier ones
/// made is gone. Folders of earlier runs that no pane uses are deleted.
///
/// # Errors
/// Fails for an unknown lesson, one that can't run here, or if the folder can't be made.
#[tauri::command]
pub async fn lesson_start(
    app: AppHandle,
    store: State<'_, Arc<Store>>,
    state: State<'_, LessonState>,
    id: String,
    again: bool,
) -> Result<LessonRun, IpcError> {
    let (store, state, root) = (Arc::clone(&store), state.inner().clone(), root(&app)?);
    super::learn::blocking(move || {
        let lesson = find(&app, &store, &id).ok_or_else(|| failed("There is no such lesson."))?;
        if let Some(problem) = problem(&store, &lesson) {
            return Err(problem);
        }
        let terminal = lesson.uses_terminal();
        let step = if lesson.starts_over() || again {
            0
        } else {
            let done = store.lesson_steps()?.into_iter().find(|(l, _)| *l == id);
            let done = done.map_or(0, |(_, n)| n);
            // A finished one is taken again from the start.
            let done = usize::try_from(done).unwrap_or(usize::MAX);
            if done < lesson.steps.len() {
                lesson.resume_at(done)
            } else {
                0
            }
        };
        let now = SystemTime::now();
        let age = now.duration_since(UNIX_EPOCH).unwrap_or_default();
        let number = u64::try_from(age.as_millis()).unwrap_or(u64::MAX);

        let shell = shell_for(&app, &store, &lesson);
        let steps = lesson.steps.iter().map(|s| LessonStep::of(s, shell));
        let steps = steps.collect();

        let mut live = state.live();
        let unused: Vec<_> = live
            .runs
            .keys()
            .filter(|r| !live.uses(r))
            .cloned()
            .collect();
        for run in unused {
            live.runs.remove(&run);
        }
        prune(&root, |run| live.uses(run));
        let practice = Practice::create(&root, &lesson, number)
            .map_err(|e| failed(format!("The practice folder could not be made: {e}")))?;
        let run = practice.run.clone();
        live.runs.insert(
            run.clone(),
            Run {
                lesson: lesson.clone(),
                practice,
                began: now,
                step,
                // Without any of these, nothing has to be kept for later.
                opened: !terminal && !lesson.uses_panel(),
                rehearsal: None,
            },
        );
        Ok(LessonRun {
            run,
            lesson: lesson.id.clone(),
            title: lesson.title.clone(),
            terminal,
            panel: lesson.uses_panel(),
            step: u32::try_from(step).unwrap_or_default(),
            steps,
            words: word_list(),
        })
    })
    .await?
}

/// Goes on from a step that only had to be read, or answers a question with the option
/// `choice`.
///
/// # Errors
/// Fails if the run is over or its step asks for something else.
#[tauri::command]
pub async fn lesson_next(
    store: State<'_, Arc<Store>>,
    state: State<'_, LessonState>,
    run: String,
    choice: Option<u32>,
) -> Result<LessonProgress, IpcError> {
    let choice = choice.and_then(|c| usize::try_from(c).ok());
    let checked = state
        .next(&run, choice)
        .ok_or_else(|| failed("This lesson has ended. Start it again."))?;
    if checked.miss.is_none() {
        let (store, lesson) = (Arc::clone(&store), checked.lesson.clone());
        let step = checked.step;
        super::learn::blocking(move || save(&store, &lesson, step)).await?;
    }
    Ok(checked.progress(&run))
}

/// Looks whether the current step of a lesson that is for real is done, and goes on if it is.
///
/// # Errors
/// Fails if the run is over.
#[tauri::command]
pub async fn lesson_look(
    app: AppHandle,
    state: State<'_, LessonState>,
    run: String,
) -> Result<LessonProgress, IpcError> {
    let state = state.inner().clone();
    super::learn::blocking(move || state.look(&app, &run))
        .await?
        .ok_or_else(|| failed("This lesson has ended. Start it again."))
}

/// How to start the pane of `run`: the lesson's shell in its practice folder (`cwd`, a
/// restored pane's folder, if that is inside it). `None` when the folder is gone, which is
/// normal for a pane from an earlier start of Lumen.
pub(crate) fn launch(
    app: &AppHandle,
    store: &Store,
    run: &str,
    cwd: Option<&str>,
    size: (u16, u16),
) -> Option<SpawnOptions> {
    let practice = Practice::find(&root(app).ok()?, run)?;
    let lesson = find(app, store, lesson_of(run)?)?;
    let mut opts = launch_options(store, &lesson, size).ok()?;
    let start = practice.path();
    let inside = cwd
        .map(PathBuf::from)
        .filter(|dir| dir.is_dir() && is_inside(dir, &start));
    opts.cwd = Some(inside.unwrap_or(start));
    // What is done for real uses the person's own Git settings.
    if !lesson.is_real() {
        opts.env.extend(practice.env());
    }
    Some(opts)
}

fn is_inside(dir: &Path, folder: &Path) -> bool {
    matches!((dir.canonicalize(), folder.canonicalize()), (Ok(a), Ok(b)) if a.starts_with(&b))
}

/// Passes a lesson pane's output on, and its finished commands to the checker thread.
pub(crate) struct LessonSink {
    pane: PaneId,
    inner: ChannelSink,
    tracker: Mutex<Option<Tracker>>,
    state: LessonState,
}

impl LessonSink {
    /// Starts the checker thread of a pane in `run`'s folder. It ends with the pane.
    pub(crate) fn new(app: &AppHandle, pane: PaneId, run: &str, inner: ChannelSink) -> Self {
        let state = app.state::<LessonState>().inner().clone();
        {
            let mut live = state.live();
            live.panes.insert(pane, run.to_owned());
            if let Some(run) = live.runs.get_mut(run) {
                run.opened = true;
            }
        }
        let (done, commands) = sync_channel(QUEUE);
        let checker = {
            let (app, state, run) = (app.clone(), state.clone(), run.to_owned());
            move || check_commands(&app, &state, pane, &run, &commands)
        };
        let started = std::thread::Builder::new()
            .name("lesson".into())
            .spawn(checker);
        if let Err(err) = started {
            eprintln!("lumen: lesson not checked: {err}");
        }
        Self {
            pane,
            inner,
            tracker: Mutex::new(Some(Tracker::new(done))),
            state,
        }
    }

    fn tracker(&self) -> MutexGuard<'_, Option<Tracker>> {
        self.tracker.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl OutputSink for LessonSink {
    fn on_output(&self, out: Output) {
        if let Some(tracker) = self.tracker().as_mut() {
            tracker.output(&out);
        }
        self.inner.on_output(out);
    }

    fn on_exit(&self, code: Option<u32>) {
        // Dropping the tracker closes the queue, which ends the thread.
        drop(self.tracker().take());
        self.state.live().panes.remove(&self.pane);
        self.inner.on_exit(code);
    }
}

fn check_commands(
    app: &AppHandle,
    state: &LessonState,
    pane: PaneId,
    run: &str,
    commands: &Receiver<Finished>,
) {
    for command in commands {
        let mut output = plain_text(&command.head);
        if let Some(tail) = &command.tail {
            output.push_str(&plain_text(tail));
        }
        let ended = Instant::now();
        if let Some(sight) = state.sight(run) {
            // The shell reports its folder and `PATH` just after the command's end.
            let late = matches!(sight, Sight::Inside(_) | Sight::Reachable);
            let mut found = state.look(app, run);
            while late
                && ended.elapsed() <= FOLDER_WAIT
                && found.as_ref().is_some_and(|f| f.miss.is_some())
            {
                std::thread::sleep(Duration::from_millis(20));
                found = state.look(app, run);
            }
            if let Some(found) = found {
                let _ = found.emit(app);
            }
            continue;
        }
        let checked = loop {
            let cwd = app
                .state::<PtyManager>()
                .environment(pane)
                .and_then(|e| e.cwd);
            let outcome = Outcome {
                command: &command.command,
                exit: command.exit_code,
                output: &output,
                cwd: cwd.as_deref().map(Path::new),
            };
            let checked = state.check(run, &outcome);
            // The shell reports its folder just after the command's end.
            let waiting = matches!(&checked, Some(c) if matches!(c.miss, Some(Miss::Folder(_))));
            if !waiting || ended.elapsed() > FOLDER_WAIT {
                break checked;
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        let Some(checked) = checked else { continue };
        if checked.miss.is_none() {
            save(&app.state::<Arc<Store>>(), &checked.lesson, checked.step);
        }
        let _ = LessonProgress {
            run: run.to_owned(),
            step: checked.step,
            miss: checked.miss.map(|m| m.describe()),
        }
        .emit(app);
    }
}

#[cfg(test)]
#[path = "rehearsed.rs"]
mod rehearsed;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_step_counts_once_and_only_when_done() {
        let root = std::env::temp_dir().join(format!("lumen-ipc-lesson-{}", std::process::id()));
        let lesson = lesson("files").unwrap();
        let practice = Practice::create(&root, lesson, 1).unwrap();
        let (folder, run) = (practice.path(), practice.run.clone());
        let state = LessonState::default();
        state.live().runs.insert(
            run.clone(),
            Run {
                lesson: lesson.clone(),
                practice,
                began: SystemTime::now(),
                step: 0,
                opened: false,
                rehearsal: None,
            },
        );
        let outcome = Outcome {
            command: "",
            exit: Some(0),
            output: "",
            cwd: None,
        };
        let missed = state.check(&run, &outcome).unwrap();
        assert_eq!((missed.step, missed.miss.is_some()), (0, true));
        std::fs::create_dir(folder.join("projects")).unwrap();
        let done = state.check(&run, &outcome).unwrap();
        assert_eq!((done.step, done.miss), (1, None));
        assert!(state.check(&run, &outcome).unwrap().miss.is_some());
        assert!(state.check("files-2", &outcome).is_none());

        // The folder stays while it is needed.
        assert!(state.live().uses(&run), "its pane is still to come");
        state.live().runs.get_mut(&run).unwrap().opened = true;
        assert!(!state.live().uses(&run));
        state.live().panes.insert(7, run.clone());
        assert!(state.live().uses(&run));
        std::fs::remove_dir_all(root).unwrap();
    }

    fn look_name(sight: &Sight) -> &'static str {
        match sight {
            Sight::Ai => "ai",
            Sight::Session => "session",
            Sight::Asked => "asked",
            Sight::Page => "page",
            _ => "line",
        }
    }

    /// The course for the UI's mock core, so that the browser tests go through the real one.
    #[test]
    fn export_course() {
        let course: Vec<_> = lessons()
            .iter()
            .filter(|l| l.course.is_some())
            .map(|l| {
                let events = super::rehearsed::events(l);
                let says = |s: &Step| match &s.todo {
                    Todo::Choose { options, .. } => options
                        .iter()
                        .map(|o| (!o.right).then(|| o.say.clone()))
                        .collect(),
                    _ => Vec::new(),
                };
                let goal = |s: &Step| match &s.todo {
                    Todo::Look(look) => Some(look_name(&look.sight).to_owned()),
                    _ => s.part().map(|p| super::rehearsed::name(&p.goal).to_owned()),
                };
                serde_json::json!({
                    "id": l.id, "title": l.title, "about": l.about, "minutes": l.minutes,
                    "course": l.course, "terminal": l.uses_terminal(), "startsOver": l.starts_over(), "panel": l.uses_panel(),
                    "optional": l.is_real(),
                    "steps": l.steps.iter()
                        .map(|s| LessonStep::of(s, (Shell::Posix, ".zshrc"))).collect::<Vec<_>>(),
                    // Why each option is wrong; `null` for the right one.
                    "wrong": l.steps.iter().map(says).collect::<Vec<_>>(),
                    // What the panel shows in each step, once it is that step's turn.
                    "events": events,
                    "goals": l.steps.iter().map(goal).collect::<Vec<_>>(),
                    "otherwise": l.steps.iter()
                        .map(|s| match &s.todo {
                            Todo::Look(look) => Some(&look.otherwise),
                            _ => s.part().map(|p| &p.otherwise),
                        })
                        .collect::<Vec<_>>(),
                })
            })
            .collect();
        let file = serde_json::json!({ "lessons": course, "words": word_list() });
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../ui/src/dev/course.json");
        std::fs::write(path, format!("{file:#}\n")).unwrap();
    }

    #[test]
    fn reading_and_answering_go_on_without_a_command() {
        let root = std::env::temp_dir().join(format!("lumen-ipc-read-{}", std::process::id()));
        let lesson = lesson("computer").unwrap();
        let practice = Practice::create(&root, lesson, 1).unwrap();
        let run = practice.run.clone();
        let state = LessonState::default();
        state.live().runs.insert(
            run.clone(),
            Run {
                lesson: lesson.clone(),
                practice,
                began: SystemTime::now(),
                step: 0,
                opened: true,
                rehearsal: None,
            },
        );
        let next = |choice| state.next(&run, choice).map(|c| (c.step, c.miss));
        assert_eq!(next(None), Some((1, None)));
        assert_eq!(next(None), None, "a question needs an answer");
        assert_eq!(next(Some(9)), None);
        let (step, miss) = next(Some(0)).unwrap();
        assert!(step == 1 && miss.unwrap().contains("screen"));
        assert_eq!(next(Some(1)), Some((2, None)));
        let outcome = Outcome {
            command: "",
            exit: Some(0),
            output: "",
            cwd: None,
        };
        assert!(state.check(&run, &outcome).is_none(), "no command is asked");
        assert!(problem(&Store::open_in_memory().unwrap(), lesson).is_none());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_shell_must_suit_the_lesson() {
        let store = Store::open_in_memory().unwrap();
        let id = if cfg!(windows) { "navigation" } else { "pipes" };
        let lesson = lesson(id).unwrap();
        let opts = launch_options(&store, lesson, (80, 24)).unwrap();
        assert!(
            lesson
                .shells
                .contains(&shell_of(&opts.command.program).unwrap())
        );
        let settings = super::super::settings::Settings {
            shell_integration: false,
            ..Default::default()
        };
        store.put("settings", &settings).unwrap();
        assert!(launch_options(&store, lesson, (80, 24)).is_err());
    }
}
