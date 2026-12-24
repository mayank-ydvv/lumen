//! What the start page and the line at the bottom of the window say about this computer. It is
//! read here and only shown: nothing is kept or sent.

use super::IpcError;
use serde::Serialize;
use specta::Type;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, TryLockError};
use std::time::{Duration, Instant};
use sysinfo::{Disk, DiskRefreshKind, Disks, MemoryRefreshKind, System};
use tauri::{AppHandle, Manager, State};

/// Longest wait for a reading; a disk on a dead network can hang.
const LIMIT: Duration = Duration::from_secs(2);
/// How long the free space on the disk is used again: it changes slowly and takes longest.
const DISK_AGE: Duration = Duration::from_secs(30);

/// Between readings: use of the processor is the difference to the one before.
#[derive(Default)]
pub struct ComputerState {
    system: Arc<Mutex<Option<System>>>,
    disk: Arc<Mutex<DiskReading>>,
}

/// The disk with the home folder, and its free space when last asked.
#[derive(Default)]
struct DiskReading {
    disk: Option<Disk>,
    read: Option<(Instant, u64)>,
}

/// This computer, for the start page. What the system doesn't tell is `null`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ComputerFacts {
    /// Name of the person's account.
    pub user: Option<String>,
    /// Name of the computer, without its domain.
    pub host: Option<String>,
    /// The operating system and its version.
    pub system: Option<String>,
    /// What kind of computer it is.
    pub model: Option<String>,
    /// Name of the processor.
    pub processor: Option<String>,
    /// Bytes of memory.
    pub memory: f64,
    /// Seconds since it was started.
    pub up_for: Option<f64>,
}

/// How busy the computer is.
#[derive(Debug, Clone, PartialEq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ComputerLoad {
    /// Percent of the processor in use since the last reading; `null` the first time.
    pub processor: Option<f32>,
    /// Bytes of memory in use.
    pub memory_used: f64,
    /// Bytes of memory.
    pub memory: f64,
    /// Bytes free on the disk with the home folder.
    pub disk_free: Option<f64>,
}

#[allow(clippy::cast_precision_loss)] // far below 2^53
const fn bytes(n: u64) -> f64 {
    n as f64
}

/// `text` without surrounding space; `None` when nothing is left.
fn said(text: &str) -> Option<String> {
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_owned())
}

/// `studio.local` is `studio` in a prompt too.
fn short_host(host: &str) -> Option<String> {
    said(host.split('.').next()?)
}

fn user() -> Option<String> {
    ["USER", "USERNAME"]
        .iter()
        .find_map(|name| said(&std::env::var(name).ok()?))
}

/// The name in a line of `ioreg` such as `"product-name" = <"MacBook Air (13-inch, M4, 2025)">`,
/// without what is in brackets. O(n).
#[cfg(any(target_os = "macos", test))]
fn mac_name(printed: &str) -> Option<String> {
    let line = printed.lines().find(|l| l.contains("\"product-name\""))?;
    let name = line.split("<\"").nth(1)?.split("\">").next()?;
    said(name.split(" (").next()?)
}

/// `MacBook Air` where the system tells only `Mac16,12`.
#[cfg(target_os = "macos")]
fn model() -> Option<String> {
    use lumen_tools::{Keep, Tool};
    let ioreg = Tool {
        program: PathBuf::from("/usr/sbin/ioreg"),
        search_path: String::new(),
        folder: PathBuf::from("/"),
    };
    let args = ["-rd1", "-n", "product"];
    let answer = ioreg.run(
        &args,
        &[],
        b"",
        Keep::Start(64 * 1024),
        Duration::from_secs(1),
    );
    answer
        .ok()
        .and_then(|a| mac_name(&String::from_utf8_lossy(&a.output)))
        .or_else(|| said(&sysinfo::Product::name().ok()?))
}

#[cfg(not(target_os = "macos"))]
fn model() -> Option<String> {
    said(&sysinfo::Product::name().ok()?)
}

fn facts() -> ComputerFacts {
    let mut facts = ComputerFacts {
        user: user(),
        host: System::host_name().ok().and_then(|h| short_host(&h)),
        system: System::long_os_version().ok().and_then(|s| said(&s)),
        model: model(),
        up_for: System::uptime().ok().map(bytes),
        ..ComputerFacts::default()
    };
    if let Ok(mut system) = System::new() {
        system.refresh_cpu_usage();
        system.refresh_memory_specifics(MemoryRefreshKind::nothing().with_ram());
        facts.processor = system.cpus().first().and_then(|c| said(c.brand()));
        facts.memory = bytes(system.total_memory());
    }
    facts
}

/// Reads processor and memory, and leaves `system` for the next time.
fn load(system: &mut Option<System>) -> Option<ComputerLoad> {
    let first = system.is_none();
    if first {
        *system = System::new().ok();
    }
    let system = system.as_mut()?;
    system.refresh_cpu_usage();
    system.refresh_memory_specifics(MemoryRefreshKind::nothing().with_ram());
    Some(ComputerLoad {
        processor: (!first).then(|| system.global_cpu_usage()),
        memory_used: bytes(system.used_memory()),
        memory: bytes(system.total_memory()),
        disk_free: None,
    })
}

/// The disk `folder` is on: the one mounted closest above it. O(disks).
fn holds<'a>(mounts: impl Iterator<Item = &'a Path>, folder: &Path) -> Option<usize> {
    mounts
        .enumerate()
        .filter(|(_, mount)| folder.starts_with(mount))
        .max_by_key(|(_, mount)| mount.components().count())
        .map(|(i, _)| i)
}

impl DiskReading {
    /// Free bytes on the disk with `home`. Only the first time every disk is asked.
    fn free(&mut self, home: &Path) -> Option<u64> {
        if let Some((at, free)) = self.read
            && at.elapsed() < DISK_AGE
        {
            return Some(free);
        }
        let kind = DiskRefreshKind::nothing().with_storage();
        if let Some(disk) = &mut self.disk {
            disk.refresh_specifics(kind);
        } else {
            let mut disks: Vec<Disk> =
                Vec::from(Disks::new_with_refreshed_list_specifics(kind).ok()?);
            let at = holds(disks.iter().map(Disk::mount_point), home)?;
            self.disk = Some(disks.swap_remove(at));
        }
        let free = self.disk.as_ref()?.available_space();
        self.read = Some((Instant::now(), free));
        Some(free)
    }
}

/// Runs `job` on the state unless an earlier one still has it. `None` when it is busy, too slow
/// or lost.
async fn with<S: Send + 'static, T: Send + 'static>(
    state: &Arc<Mutex<S>>,
    job: impl FnOnce(&mut S) -> T + Send + 'static,
) -> Option<T> {
    let state = Arc::clone(state);
    let task = tauri::async_runtime::spawn_blocking(move || match state.try_lock() {
        Ok(mut state) => Some(job(&mut state)),
        Err(TryLockError::Poisoned(state)) => Some(job(&mut state.into_inner())),
        Err(TryLockError::WouldBlock) => None,
    });
    tokio::time::timeout(LIMIT, task).await.ok()?.ok()?
}

/// This computer, for the start page.
///
/// # Errors
/// Never: what can't be read is left out.
#[tauri::command]
pub async fn computer_facts() -> Result<ComputerFacts, IpcError> {
    let task = tauri::async_runtime::spawn_blocking(facts);
    Ok(match tokio::time::timeout(LIMIT, task).await {
        Ok(Ok(facts)) => facts,
        Ok(Err(_)) | Err(_) => ComputerFacts::default(),
    })
}

/// How busy the computer is, for the line at the bottom of the window; `null` while an earlier
/// reading is still going on.
///
/// # Errors
/// Never: what can't be read is left out.
#[tauri::command]
pub async fn computer_load(
    app: AppHandle,
    state: State<'_, ComputerState>,
) -> Result<Option<ComputerLoad>, IpcError> {
    let home = app.path().home_dir().ok();
    let free = async {
        let home: PathBuf = home?;
        with(&state.disk, move |disk| disk.free(&home)).await?
    };
    let (load, free) = tokio::join!(with(&state.system, load), free);
    Ok(load.flatten().map(|load| ComputerLoad {
        disk_free: free.map(bytes),
        ..load
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_shortened_as_people_say_them() {
        assert_eq!(short_host("studio.local").as_deref(), Some("studio"));
        assert_eq!(short_host("studio").as_deref(), Some("studio"));
        assert_eq!(short_host(""), None);
        let printed = "+-o product\n    \"product-name\" = <\"MacBook Air (13-inch, M4, 2025)\">\n";
        assert_eq!(mac_name(printed).as_deref(), Some("MacBook Air"));
        assert_eq!(mac_name("+-o product\n"), None);
    }

    #[test]
    fn the_closest_disk_holds_a_folder() {
        let at = |mounts: &[&str], folder| holds(mounts.iter().map(Path::new), Path::new(folder));
        assert_eq!(at(&["/", "/home", "/mnt/x"], "/home/ada"), Some(1));
        assert_eq!(at(&["/", "/homes"], "/home/ada"), Some(0));
        assert_eq!(at(&["/mnt/x"], "/home/ada"), None);
    }

    #[test]
    fn reads_this_computer() {
        let mut system = None;
        let first = load(&mut system).unwrap();
        assert_eq!(first.processor, None);
        assert!(first.memory_used > 0.0 && first.memory_used <= first.memory);
        std::thread::sleep(Duration::from_millis(250));
        let busy = load(&mut system).unwrap().processor.unwrap();
        assert!((0.0..=100.0).contains(&busy), "{busy}");

        let facts = facts();
        assert!(facts.system.is_some() && facts.memory > 0.0);

        let mut disk = DiskReading::default();
        let here = std::env::current_dir().unwrap();
        let free = disk.free(&here).unwrap();
        assert!(free > 0);
        assert_eq!(disk.free(&here), Some(free)); // the same reading, not a new one
    }

    #[test]
    fn a_reading_that_hangs_holds_up_nobody() {
        let state = Arc::new(Mutex::new(0));
        let held = Arc::clone(&state);
        let _busy = held.lock().unwrap();
        let read = with(&state, |n| *n);
        assert_eq!(tauri::async_runtime::block_on(read), None);
    }
}
