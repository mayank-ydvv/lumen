//! Undo points: the files of a project as they were at one moment, byte for byte.
//!
//! In a Git project they are commits without parents under `refs/lumen/checkpoints/`, which the
//! user's branches, staging area, history and normal pushes never touch. File contents are
//! stored as they are on disk: Git's own line-ending and large-file conversions would not give
//! the same bytes back. Elsewhere the same commits go into a private repository of Lumen's, and
//! hold only the files a tool was about to edit.

use git2::{
    Delta, DiffFile, DiffOptions, ErrorCode, FileMode, ObjectType, Odb, Oid, Repository, Signature,
    Status, StatusOptions,
};
use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsStr;
use std::fs::{self, Metadata};
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

/// Most undo points kept per conversation.
const MAX_POINTS: usize = 200;
/// Undo points older than this are dropped.
const MAX_AGE: Duration = Duration::from_hours(30 * 24);
/// Projects with more files get no undo points.
const MAX_FILES: usize = 100_000;
/// Larger files are left out.
const MAX_FILE: u64 = 64 * 1024 * 1024;
/// A file changed this recently could change again without its time showing it.
const FRESH: Duration = Duration::from_secs(2);
const REFS: &str = "refs/lumen/checkpoints";
/// Stand in for contents in a tree, as entries of the kind Git uses for submodules, whose ids it
/// never looks up. The file exists but isn't saved: too large or not readable.
const LEFT_OUT: [u8; 20] = *b"lumen: not saved....";
/// Outside Git: a tool named the file, but it didn't exist.
const ABSENT: [u8; 20] = *b"lumen: no such file.";

/// Why there is no undo point.
#[derive(Debug, thiserror::Error)]
pub enum CheckpointError {
    /// Too many files, or saving them took too long.
    #[error("this project is too large for undo points")]
    TooLarge,
    /// Git refused, for example because the project belongs to someone else.
    #[error("{0}")]
    Git(String),
    /// A file could not be read or written.
    #[error("{0}: {1}")]
    File(String, std::io::Error),
    /// The undo point was dropped or never existed.
    #[error("that undo point no longer exists")]
    Missing,
}

impl From<git2::Error> for CheckpointError {
    fn from(error: git2::Error) -> Self {
        Self::Git(error.message().to_owned())
    }
}

type Result<T> = std::result::Result<T, CheckpointError>;

/// One undo point.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Checkpoint {
    /// Its number in the conversation.
    pub number: u32,
    /// What was about to happen.
    pub title: String,
    /// When, in seconds since 1970.
    pub at: i64,
}

/// What going back does to a file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileChange {
    /// Its earlier contents come back.
    Reverted,
    /// It was deleted since and comes back.
    Returned,
    /// It didn't exist then and is removed.
    Removed,
}

/// What a file looked like when it was last read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Stamp {
    modified: Option<SystemTime>,
    changed: (i64, i64),
    size: u64,
    mode: u32,
}

#[derive(Debug, Clone, Copy)]
struct Saved {
    stamp: Stamp,
    blob: Oid,
    /// Old enough that the same stamp means the same contents.
    settled: bool,
}

/// The undo points of one project folder.
#[derive(Debug)]
pub struct Checkpoints {
    /// The folder the files belong to.
    root: PathBuf,
    /// Where the commits are.
    store: PathBuf,
    /// Outside Git: the files tools were about to edit. `None` in a Git project.
    files: Option<BTreeSet<Vec<u8>>>,
    saved: BTreeMap<Vec<u8>, Saved>,
}

impl Checkpoints {
    /// For the project around `dir`. Outside Git, `private` is the folder for the private
    /// repository, made when first needed.
    ///
    /// # Errors
    /// If Git refuses the project.
    pub fn open(dir: &Path, private: &Path) -> Result<Self> {
        let found = match Repository::discover(dir) {
            Ok(repo) => repo
                .workdir()
                .map(|root| (root.to_owned(), repo.path().to_owned())),
            Err(error) if error.code() == ErrorCode::NotFound => None,
            Err(error) => return Err(error.into()),
        };
        let (root, store, files) = match found {
            Some((root, store)) => (root, store, None),
            None => (dir.to_owned(), private.to_owned(), Some(BTreeSet::new())),
        };
        let root = root
            .canonicalize()
            .map_err(|e| CheckpointError::File(root.display().to_string(), e))?;
        Ok(Self {
            root,
            store,
            files,
            saved: BTreeMap::new(),
        })
    }

    /// For a folder that isn't a Git project, without looking for one around it.
    ///
    /// # Errors
    /// If there is no such folder.
    pub fn outside_git(dir: &Path, private: &Path) -> Result<Self> {
        Ok(Self {
            root: dir
                .canonicalize()
                .map_err(|e| CheckpointError::File(dir.display().to_string(), e))?,
            store: private.to_owned(),
            files: Some(BTreeSet::new()),
            saved: BTreeMap::new(),
        })
    }

    /// Whether whole projects are saved, or only files that a tool names (outside Git).
    #[must_use]
    pub const fn whole_project(&self) -> bool {
        self.files.is_none()
    }

    /// Reads all files once, so that later undo points only look at what changed, and drops old
    /// undo points.
    ///
    /// # Errors
    /// If the project is too large to be done by `deadline`.
    pub fn prepare(&mut self, deadline: Instant) -> Result<()> {
        if !self.store.exists() {
            return Ok(());
        }
        let repo = self.repo()?;
        let oldest = seconds(SystemTime::now() - MAX_AGE);
        for reference in repo.references_glob(&format!("{REFS}/*"))? {
            let mut reference = reference?;
            if reference.peel_to_commit()?.time().seconds() < oldest {
                reference.delete()?;
            }
        }
        if self.whole_project() {
            self.snapshot(&repo, deadline)?;
        }
        Ok(())
    }

    /// Saves the files as they are now, before `file` (or anything, if `None`) changes. Gives
    /// the number of the undo point; if nothing changed since the last one, that one's.
    /// O(files) checks, plus reading what changed.
    ///
    /// # Errors
    /// If the project is too large to be done by `deadline`, or a file can't be saved.
    pub fn save(
        &mut self,
        conversation: &str,
        title: &str,
        file: Option<&Path>,
        deadline: Instant,
    ) -> Result<u32> {
        let repo = self.repo()?;
        if let Some(file) = file
            && let Some(name) = self.name_of(file)
            && let Some(files) = &mut self.files
        {
            files.insert(name);
        }
        let tree = self.snapshot(&repo, deadline)?;
        commit(&repo, conversation, title, tree)
    }

    /// Whether undo points hold `file`: not for files outside the project or ignored by Git.
    #[must_use]
    pub fn covers(&self, file: &Path) -> bool {
        let Some(name) = self.name_of(file) else {
            return false;
        };
        if !self.whole_project() {
            return true;
        }
        let Ok(repo) = self.repo() else {
            return false;
        };
        let path = path_of(&name);
        let tracked = repo
            .index()
            .is_ok_and(|index| index.get_path(&path, 0).is_some());
        tracked || !repo.is_path_ignored(&path).unwrap_or(true)
    }

    /// The undo points of a conversation, oldest first.
    ///
    /// # Errors
    /// If the repository can't be read.
    pub fn list(&self, conversation: &str) -> Result<Vec<Checkpoint>> {
        if !self.store.exists() {
            return Ok(Vec::new());
        }
        list(&self.repo()?, conversation)
    }

    /// What going back to an undo point would change now, by path.
    ///
    /// # Errors
    /// If the undo point is gone or the files can't be compared by `deadline`.
    pub fn compare(
        &mut self,
        conversation: &str,
        number: u32,
        deadline: Instant,
    ) -> Result<Vec<(PathBuf, FileChange)>> {
        let repo = self.repo()?;
        let now = self.snapshot(&repo, deadline)?;
        let then = self.target(&repo, conversation, number)?;
        let changes = changes(&repo, now, then)?;
        Ok(changes
            .into_iter()
            .map(|(name, change)| (path_of(&name), change.kind))
            .collect())
    }

    /// Goes back to an undo point. Makes one of its own first and gives its number, so going
    /// back can be undone too. Branches and the staging area stay as they are.
    ///
    /// # Errors
    /// If the undo point is gone or a file can't be written. Files already written stay.
    pub fn restore(&mut self, conversation: &str, number: u32, deadline: Instant) -> Result<u32> {
        let repo = self.repo()?;
        let then = self.target(&repo, conversation, number)?;
        let now = self.snapshot(&repo, deadline)?;
        let title = format!("Going back to step {number}");
        let own = commit(&repo, conversation, &title, now)?;
        let changes = changes(&repo, now, then)?;
        // Removals first: a file may have to make place for a folder.
        for (name, _) in changes
            .iter()
            .filter(|(_, c)| c.kind == FileChange::Removed)
        {
            self.remove(name)?;
        }
        for (name, change) in &changes {
            if change.kind != FileChange::Removed {
                let blob = repo.find_blob(change.blob)?;
                self.write(name, change.mode, blob.content())?;
            }
        }
        Ok(own)
    }

    fn repo(&self) -> Result<Repository> {
        if !self.whole_project() && !self.store.exists() {
            return Ok(Repository::init_bare(&self.store)?);
        }
        Ok(Repository::open(&self.store)?)
    }

    /// The path below the project folder, in Git's form. `None` if it is somewhere else.
    fn name_of(&self, file: &Path) -> Option<Vec<u8>> {
        // The file may not exist yet, but its folder has to be the real one.
        let mut missing = Vec::new();
        let mut folder = file.parent()?;
        let folder = loop {
            if let Ok(real) = folder.canonicalize() {
                break real;
            }
            missing.push(folder.file_name()?);
            folder = folder.parent()?;
        };
        let mut below = folder.strip_prefix(&self.root).ok()?.to_owned();
        below.extend(missing.iter().rev());
        below.push(file.file_name()?);
        let name = bytes_of(&below)?;
        is_safe(&name).then_some(name)
    }

    /// Stores every file that changed since the last look and gives the tree of all of them.
    fn snapshot(&mut self, repo: &Repository, deadline: Instant) -> Result<Oid> {
        let names = match &self.files {
            Some(files) => files.iter().cloned().collect(),
            None => project_files(repo)?,
        };
        if names.len() > MAX_FILES {
            return Err(CheckpointError::TooLarge);
        }
        let mut saved = BTreeMap::new();
        for (at, name) in names.into_iter().enumerate() {
            if at % 64 == 0 && Instant::now() > deadline {
                return Err(CheckpointError::TooLarge);
            }
            let path = self.root.join(path_of(&name));
            let Ok(meta) = path.symlink_metadata() else {
                if !self.whole_project() {
                    saved.insert(name, Saved::marker(ABSENT)?);
                }
                continue;
            };
            let Some(stamp) = stamp(&meta) else {
                continue;
            };
            let known = self
                .saved
                .get(&name)
                .filter(|s| s.settled && s.stamp == stamp);
            let entry = if let Some(known) = known {
                *known
            } else {
                let settled = stamp
                    .modified
                    .and_then(|m| SystemTime::now().duration_since(m).ok())
                    .is_some_and(|age| age > FRESH);
                match contents(&path, &meta) {
                    Some(contents) => Saved {
                        stamp,
                        blob: repo.odb()?.write(ObjectType::Blob, &contents)?,
                        settled,
                    },
                    None => Saved::marker(LEFT_OUT)?,
                }
            };
            saved.insert(name, entry);
        }
        self.saved = saved;
        let entries: Vec<_> = self
            .saved
            .iter()
            .map(|(name, entry)| (name.as_slice(), entry))
            .collect();
        write_tree(&repo.odb()?, &entries, 0)
    }

    /// The tree to go back to. Outside Git a file is first saved when a tool names it, so for an
    /// older point its contents are those of the first later point that has it.
    fn target(&self, repo: &Repository, conversation: &str, number: u32) -> Result<Oid> {
        let tree = tree_of(repo, conversation, number)?;
        if self.whole_project() {
            return Ok(tree);
        }
        let mut index = git2::Index::new()?;
        for point in list(repo, conversation)?.iter().rev() {
            if point.number < number {
                break;
            }
            let mut newer = git2::Index::new()?;
            let tree = tree_of(repo, conversation, point.number)?;
            newer.read_tree(&repo.find_tree(tree)?)?;
            for entry in newer.iter() {
                index.add(&entry)?;
            }
        }
        Ok(index.write_tree_to(repo)?)
    }

    /// The real place of a file; an error if a folder on the way is a link, which could lead
    /// out of the project.
    fn place(&self, name: &[u8]) -> Result<PathBuf> {
        let path = self.root.join(path_of(name));
        let mut folder = path.parent();
        while let Some(at) = folder.filter(|at| *at != self.root) {
            if at.symlink_metadata().is_ok_and(|m| !m.is_dir()) {
                return Err(file_error(&path, "a folder on the way was replaced"));
            }
            folder = at.parent();
        }
        Ok(path)
    }

    fn remove(&self, name: &[u8]) -> Result<()> {
        let path = self.place(name)?;
        match fs::remove_file(&path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                return Err(CheckpointError::File(path.display().to_string(), e));
            }
            _ => {}
        }
        // Folders that are empty now came with the file. Others can't be removed this way.
        let mut folder = path.parent();
        while let Some(at) = folder.filter(|at| *at != self.root) {
            if fs::remove_dir(at).is_err() {
                break;
            }
            folder = at.parent();
        }
        Ok(())
    }

    /// Writes a file next to its place and moves it there, so it is never half written.
    fn write(&self, name: &[u8], mode: FileMode, contents: &[u8]) -> Result<()> {
        let path = self.place(name)?;
        let failed = |e| CheckpointError::File(path.display().to_string(), e);
        let folder = path.parent().unwrap_or(&self.root);
        fs::create_dir_all(folder).map_err(failed)?;
        let part = folder.join(format!(".lumen-undo-{}", std::process::id()));
        let _ = fs::remove_file(&part);
        if mode == FileMode::Link {
            make_link(contents, &part).map_err(failed)?;
        } else {
            fs::write(&part, contents).map_err(failed)?;
            set_mode(&part, &path, mode).map_err(failed)?;
        }
        fs::rename(&part, &path).map_err(|e| {
            let _ = fs::remove_file(&part);
            failed(e)
        })
    }
}

/// Removes private repositories in `folder` that got no undo point for 30 days.
pub fn sweep(folder: &Path) {
    for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
        // Every new undo point adds a file here.
        let refs = entry.path().join("refs/lumen/checkpoints");
        let newest = fs::read_dir(refs)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| e.metadata().ok()?.modified().ok())
            .max();
        let old = newest.is_some_and(|at| at.elapsed().is_ok_and(|age| age > MAX_AGE));
        if old {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

/// A short text that differs for different `bytes`.
///
/// # Errors
/// If the bytes can't be hashed.
pub fn fingerprint(bytes: &[u8]) -> Result<String> {
    Ok(Oid::hash_object(ObjectType::Blob, bytes)?.to_string())
}

/// Makes an undo point of `tree`, unless the last one is the same, and drops the oldest.
fn commit(repo: &Repository, conversation: &str, title: &str, tree: Oid) -> Result<u32> {
    if !is_conversation(conversation) {
        return Err(CheckpointError::Missing);
    }
    let points = list(repo, conversation)?;
    if let Some(last) = points.last()
        && tree_of(repo, conversation, last.number)? == tree
    {
        return Ok(last.number);
    }
    let number = points.last().map_or(1, |p| p.number + 1);
    let who = Signature::now("Lumen", "undo@lumen.invalid")?;
    let tree = repo.find_tree(tree)?;
    let commit = repo.commit(None, &who, &who, title, &tree, &[])?;
    repo.reference(&reference(conversation, number), commit, true, "")?;
    for old in points
        .iter()
        .take((points.len() + 1).saturating_sub(MAX_POINTS))
    {
        repo.find_reference(&reference(conversation, old.number))?
            .delete()?;
    }
    Ok(number)
}

struct Target {
    kind: FileChange,
    mode: FileMode,
    blob: Oid,
}

impl Saved {
    fn marker(id: [u8; 20]) -> Result<Self> {
        Ok(Self {
            stamp: Stamp {
                modified: None,
                changed: (0, 0),
                size: 0,
                mode: u32::from(FileMode::Commit),
            },
            blob: Oid::from_bytes(&id)?,
            settled: false,
        })
    }
}

/// What turns the files of `now` into those of `then`. O(differences).
fn changes(repo: &Repository, now: Oid, then: Oid) -> Result<Vec<(Vec<u8>, Target)>> {
    let (now, then) = (repo.find_tree(now)?, repo.find_tree(then)?);
    let mut options = DiffOptions::new();
    options.include_typechange(true);
    let diff = repo.diff_tree_to_tree(Some(&now), Some(&then), Some(&mut options))?;
    let is = |file: &DiffFile<'_>, marker: [u8; 20]| file.id().as_bytes() == marker;
    let mut changes = Vec::new();
    for delta in diff.deltas() {
        let (old, new) = (delta.old_file(), delta.new_file());
        if is(&old, LEFT_OUT) || is(&new, LEFT_OUT) {
            continue;
        }
        let is_there = delta.status() != Delta::Added && !is(&old, ABSENT);
        let was_there = delta.status() != Delta::Deleted && !is(&new, ABSENT);
        let kind = match (is_there, was_there) {
            (true, true) => FileChange::Reverted,
            (false, true) => FileChange::Returned,
            (true, false) => FileChange::Removed,
            (false, false) => continue,
        };
        let Some(name) = new.path_bytes().or_else(|| old.path_bytes()) else {
            continue;
        };
        if is_safe(name) {
            let target = Target {
                kind,
                mode: new.mode(),
                blob: new.id(),
            };
            changes.push((name.to_owned(), target));
        }
    }
    Ok(changes)
}

fn file_error(path: &Path, why: &str) -> CheckpointError {
    CheckpointError::File(path.display().to_string(), std::io::Error::other(why))
}

fn seconds(time: SystemTime) -> i64 {
    time.duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_secs()).unwrap_or(i64::MAX))
}

/// Conversation ids become part of a reference name.
fn is_conversation(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn reference(conversation: &str, number: u32) -> String {
    format!("{REFS}/{conversation}/{number}")
}

fn tree_of(repo: &Repository, conversation: &str, number: u32) -> Result<Oid> {
    if !is_conversation(conversation) {
        return Err(CheckpointError::Missing);
    }
    match repo.find_reference(&reference(conversation, number)) {
        Ok(reference) => Ok(reference.peel_to_commit()?.tree_id()),
        Err(error) if error.code() == ErrorCode::NotFound => Err(CheckpointError::Missing),
        Err(error) => Err(error.into()),
    }
}

fn list(repo: &Repository, conversation: &str) -> Result<Vec<Checkpoint>> {
    if !is_conversation(conversation) {
        return Ok(Vec::new());
    }
    let mut points = Vec::new();
    for reference in repo.references_glob(&format!("{REFS}/{conversation}/*"))? {
        let reference = reference?;
        let number = reference
            .name()
            .ok()
            .and_then(|n| n.rsplit('/').next()?.parse().ok());
        let Some(number) = number else { continue };
        let commit = reference.peel_to_commit()?;
        points.push(Checkpoint {
            number,
            title: String::from_utf8_lossy(commit.message_bytes()).into_owned(),
            at: commit.time().seconds(),
        });
    }
    points.sort_unstable_by_key(|p| p.number);
    Ok(points)
}

/// Every file Git knows or would offer to add, without ignored ones, submodules and
/// repositories inside this one.
fn project_files(repo: &Repository) -> Result<Vec<Vec<u8>>> {
    let index = repo.index()?;
    let mut names: Vec<Vec<u8>> = index
        .iter()
        .filter(|e| e.mode != u32::from(FileMode::Commit))
        .map(|e| e.path)
        .collect();
    let mut options = StatusOptions::new();
    options
        .show(git2::StatusShow::Workdir)
        .include_untracked(true)
        .recurse_untracked_dirs(true)
        .include_ignored(false)
        .update_index(false)
        .exclude_submodules(true);
    for entry in repo.statuses(Some(&mut options))?.iter() {
        // A name that ends in a slash is a repository of its own.
        if entry.status().contains(Status::WT_NEW) && !entry.path_bytes().ends_with(b"/") {
            names.push(entry.path_bytes().to_owned());
        }
    }
    names.sort_unstable();
    names.dedup();
    names.retain(|name| is_safe(name));
    Ok(names)
}

/// Only plain names below the folder, and never Git's own files.
fn is_safe(name: &[u8]) -> bool {
    let path = path_of(name);
    path != Path::new("")
        && path.components().all(|part| match part {
            Component::Normal(name) => !name.eq_ignore_ascii_case(".git"),
            _ => false,
        })
}

#[cfg(unix)]
fn path_of(name: &[u8]) -> PathBuf {
    use std::os::unix::ffi::OsStrExt;
    PathBuf::from(OsStr::from_bytes(name))
}

#[cfg(unix)]
#[expect(clippy::unnecessary_wraps, reason = "can fail on Windows")]
fn bytes_of(path: &Path) -> Option<Vec<u8>> {
    use std::os::unix::ffi::OsStrExt;
    Some(path.as_os_str().as_bytes().to_owned())
}

#[cfg(windows)]
fn path_of(name: &[u8]) -> PathBuf {
    PathBuf::from(OsStr::new(&*String::from_utf8_lossy(name)))
}

#[cfg(windows)]
fn bytes_of(path: &Path) -> Option<Vec<u8>> {
    Some(path.to_str()?.replace('\\', "/").into_bytes())
}

/// `None` for anything but files and links.
fn stamp(meta: &Metadata) -> Option<Stamp> {
    if !meta.is_file() && !meta.is_symlink() {
        return None;
    }
    #[cfg(unix)]
    let changed = {
        use std::os::unix::fs::MetadataExt;
        (meta.ctime(), meta.ctime_nsec())
    };
    #[cfg(not(unix))]
    let changed = (0, 0);
    Some(Stamp {
        modified: meta.modified().ok(),
        changed,
        size: meta.len(),
        mode: u32::from(mode_of(meta)),
    })
}

fn mode_of(meta: &Metadata) -> FileMode {
    if meta.is_symlink() {
        return FileMode::Link;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o100 != 0 {
            return FileMode::BlobExecutable;
        }
    }
    FileMode::Blob
}

/// The bytes of a file or the target of a link; `None` if it is too large or can't be read.
fn contents(path: &Path, meta: &Metadata) -> Option<Vec<u8>> {
    if meta.len() > MAX_FILE {
        None
    } else if meta.is_symlink() {
        bytes_of(&fs::read_link(path).ok()?)
    } else {
        fs::read(path).ok()
    }
}

/// Writes the tree of `files`, which are sorted and share a folder of `skip` bytes. Git's own
/// way looks up every file it names again, which takes ten times as long. O(files).
fn write_tree(odb: &Odb<'_>, files: &[(&[u8], &Saved)], skip: usize) -> Result<Oid> {
    let mut tree = Vec::new();
    let mut last: &[u8] = &[];
    let mut at = 0;
    while let Some((name, saved)) = files.get(at) {
        let below = &name[skip..];
        let mut add = |name: &[u8], mode: u32, id: Oid| {
            tree.extend_from_slice(format!("{mode:o} ").as_bytes());
            tree.extend_from_slice(name);
            tree.push(0);
            tree.extend_from_slice(id.as_bytes());
        };
        if let Some(end) = below.iter().position(|b| *b == b'/') {
            let folder = &name[..=skip + end];
            let length = files[at..].partition_point(|(name, _)| name.starts_with(folder));
            // A name can't be a file and a folder: outside Git a tool may have named both.
            if &below[..end] != last {
                let id = write_tree(odb, &files[at..at + length], folder.len())?;
                add(&below[..end], u32::from(FileMode::Tree), id);
            }
            at += length;
        } else {
            add(below, saved.stamp.mode, saved.blob);
            last = below;
            at += 1;
        }
    }
    Ok(odb.write(ObjectType::Tree, &tree)?)
}

#[cfg(unix)]
fn make_link(target: &[u8], at: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(path_of(target), at)
}

#[cfg(windows)]
fn make_link(target: &[u8], at: &Path) -> std::io::Result<()> {
    std::os::windows::fs::symlink_file(path_of(target), at)
}

/// Gives the new file the rights of the one it replaces, with the saved execute bit.
#[cfg(unix)]
fn set_mode(part: &Path, old: &Path, mode: FileMode) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let from = old
        .symlink_metadata()
        .ok()
        .filter(Metadata::is_file)
        .map_or_else(|| part.metadata(), Ok)?;
    let bits = from.permissions().mode() & 0o666;
    let bits = if mode == FileMode::BlobExecutable {
        bits | ((bits & 0o444) >> 2)
    } else {
        bits
    };
    fs::set_permissions(part, fs::Permissions::from_mode(bits))
}

#[cfg(not(unix))]
#[expect(clippy::unnecessary_wraps, reason = "can fail on Unix")]
fn set_mode(_: &Path, _: &Path, _: FileMode) -> std::io::Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(PathBuf);

    impl Folder {
        fn new(name: &str) -> Self {
            let path =
                std::env::temp_dir().join(format!("lumen-undo-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(path.join("project")).unwrap();
            Self(path)
        }
        fn project(&self) -> PathBuf {
            self.0.join("project")
        }
        fn open(&self) -> Checkpoints {
            Checkpoints::open(&self.project(), &self.0.join("private")).unwrap()
        }
        fn write(&self, name: &str, contents: impl AsRef<[u8]>) {
            let path = self.project().join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, contents).unwrap();
        }
        fn read(&self, name: &str) -> Option<Vec<u8>> {
            fs::read(self.project().join(name)).ok()
        }
        fn git(&self) -> Repository {
            let repo = Repository::init(self.project()).unwrap();
            let mut config = repo.config().unwrap();
            // Git would change line endings; undo points must not.
            config.set_str("core.autocrlf", "true").unwrap();
            repo
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn soon() -> Instant {
        Instant::now() + Duration::from_secs(20)
    }

    #[test]
    fn a_git_project_comes_back_byte_for_byte_and_git_notices_nothing() {
        let folder = Folder::new("git");
        let repo = folder.git();
        folder.write(".gitignore", "secret.env\n");
        folder.write("windows.txt", "a\r\nb\nc\r\n");
        folder.write("binary", [0, 159, 146, 150, 13, 10]);
        folder.write("deep/er/gone.txt", "gone");
        folder.write("name with 'quotes' é.txt", "odd");
        folder.write("secret.env", "KEY=1");
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("windows.txt")).unwrap();
        index.write().unwrap();
        let staged = fs::read(repo.path().join("index")).unwrap();

        let mut points = folder.open();
        points.prepare(soon()).unwrap();
        assert!(points.whole_project());
        let file = folder.project().join("windows.txt");
        assert_eq!(points.save("c-1", "Edit", Some(&file), soon()).unwrap(), 1);
        // Nothing changed, so no second point.
        assert_eq!(points.save("c-1", "Again", None, soon()).unwrap(), 1);

        folder.write("windows.txt", "changed");
        folder.write("binary", "text");
        folder.write("new/file.txt", "new");
        folder.write("secret.env", "KEY=2");
        fs::remove_dir_all(folder.project().join("deep")).unwrap();
        fs::remove_file(folder.project().join("name with 'quotes' é.txt")).unwrap();
        assert_eq!(points.save("c-1", "ls", None, soon()).unwrap(), 2);

        let changes = points.compare("c-1", 1, soon()).unwrap();
        assert_eq!(changes.len(), 5, "{changes:?}");
        assert!(changes.contains(&("new/file.txt".into(), FileChange::Removed)));
        assert!(changes.contains(&("deep/er/gone.txt".into(), FileChange::Returned)));

        // The same state as point 2, so that one undoes the undo.
        assert_eq!(points.restore("c-1", 1, soon()).unwrap(), 2);
        assert_eq!(folder.read("windows.txt").unwrap(), b"a\r\nb\nc\r\n");
        assert_eq!(folder.read("binary").unwrap(), [0, 159, 146, 150, 13, 10]);
        assert_eq!(folder.read("deep/er/gone.txt").unwrap(), b"gone");
        assert_eq!(folder.read("name with 'quotes' é.txt").unwrap(), b"odd");
        assert!(!folder.project().join("new").exists());
        assert_eq!(
            folder.read("secret.env").unwrap(),
            b"KEY=2",
            "ignored files stay"
        );
        assert_eq!(points.compare("c-1", 1, soon()).unwrap(), []);

        points.restore("c-1", 2, soon()).unwrap();
        assert_eq!(folder.read("windows.txt").unwrap(), b"changed");
        assert_eq!(folder.read("deep/er/gone.txt"), None);

        assert_eq!(fs::read(repo.path().join("index")).unwrap(), staged);
        assert!(repo.head().is_err(), "no commit was made on a branch");
        assert!(points.covers(&file) && points.covers(&folder.project().join("not/yet")));
        assert!(!points.covers(&folder.project().join("secret.env")));
        assert!(!points.covers(&folder.0.join("outside")));
    }

    #[test]
    fn a_plain_folder_follows_only_the_files_a_tool_names() {
        let folder = Folder::new("plain");
        folder.write("a.txt", "a1");
        folder.write("b.txt", "b1");
        let mut points = folder.open();
        assert!(!points.whole_project());
        assert_eq!(points.list("c").unwrap(), []);
        let file = |name: &str| folder.project().join(name);
        points
            .save("c", "Edit a", Some(&file("a.txt")), soon())
            .unwrap();
        folder.write("a.txt", "a2");
        points
            .save("c", "Edit b", Some(&file("b.txt")), soon())
            .unwrap();
        folder.write("b.txt", "b2");
        points
            .save("c", "New", Some(&file("new/c.txt")), soon())
            .unwrap();
        folder.write("new/c.txt", "c1");

        // Point 1 was made before Lumen knew about b.txt; its old contents still come back.
        assert_eq!(points.restore("c", 1, soon()).unwrap(), 4);
        let now = |name| folder.read(name).map(|b| String::from_utf8(b).unwrap());
        assert_eq!(now("a.txt").unwrap(), "a1");
        assert_eq!(now("b.txt").unwrap(), "b1");
        assert_eq!(now("new/c.txt"), None);
        points.restore("c", 4, soon()).unwrap();
        assert_eq!(now("b.txt").unwrap(), "b2");
        assert_eq!(now("new/c.txt").unwrap(), "c1");
        assert!(!folder.project().join(".git").exists());
        let titles: Vec<_> = points
            .list("c")
            .unwrap()
            .into_iter()
            .map(|p| p.title)
            .collect();
        assert_eq!(titles[..3], ["Edit a", "Edit b", "New"]);
    }

    #[test]
    fn trees_are_the_ones_git_itself_would_write() {
        let folder = Folder::new("tree");
        let repo = folder.git();
        repo.config()
            .unwrap()
            .set_bool("core.autocrlf", false)
            .unwrap();
        for name in ["a", "a.b/c", "a-b", "b/a/x", "b/a.x", "b/a0", "b.c", "é/1"] {
            folder.write(name, name);
        }
        let mut points = folder.open();
        points.save("c", "all", None, soon()).unwrap();
        let mut index = repo.index().unwrap();
        index
            .add_all(["*"], git2::IndexAddOption::DEFAULT, None)
            .unwrap();
        assert_eq!(tree_of(&repo, "c", 1).unwrap(), index.write_tree().unwrap());
    }

    #[test]
    fn only_the_newest_points_stay_and_odd_ids_are_refused() {
        let folder = Folder::new("many");
        folder.git();
        let mut points = folder.open();
        for n in 0..MAX_POINTS + 3 {
            folder.write("a.txt", n.to_string());
            points.save("c", "step", None, soon()).unwrap();
        }
        let kept = points.list("c").unwrap();
        assert_eq!((kept.len(), kept[0].number), (MAX_POINTS, 4));
        assert!(matches!(
            points.restore("c", 1, soon()),
            Err(CheckpointError::Missing)
        ));
        for id in ["", "a/b", "../x", "*", "a b"] {
            assert!(points.save(id, "x", None, soon()).is_err(), "{id}");
        }
        assert!(matches!(
            points.save("c", "x", None, Instant::now()),
            Err(CheckpointError::TooLarge)
        ));
    }

    #[cfg(unix)]
    #[test]
    fn links_and_execute_bits_come_back_and_nothing_leaves_the_project() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let folder = Folder::new("links");
        folder.git();
        folder.write("run.sh", "#!/bin/sh\n");
        let run = folder.project().join("run.sh");
        fs::set_permissions(&run, fs::Permissions::from_mode(0o700)).unwrap();
        symlink("run.sh", folder.project().join("link")).unwrap();
        folder.write("dir/file", "inside");
        folder.write("locked", "x");
        let locked = folder.project().join("locked");
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
        let mut points = folder.open();
        points.save("c", "first", None, soon()).unwrap();

        fs::remove_file(&run).unwrap();
        fs::remove_file(folder.project().join("link")).unwrap();
        folder.write("link", "now a file");
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o600)).unwrap();
        points.restore("c", 1, soon()).unwrap();
        assert_ne!(run.metadata().unwrap().permissions().mode() & 0o100, 0);
        let link = fs::read_link(folder.project().join("link")).unwrap();
        assert_eq!(link, Path::new("run.sh"));
        // It could not be read then, so nothing is known about it and it is left alone.
        assert_eq!(folder.read("locked").unwrap(), b"x");

        // The folder became a link that leads out: going back must not write there. The link
        // itself was not there then, so it goes and the folder comes back.
        let outside = folder.0.join("outside");
        fs::create_dir_all(&outside).unwrap();
        fs::remove_dir_all(folder.project().join("dir")).unwrap();
        symlink(&outside, folder.project().join("dir")).unwrap();
        points.restore("c", 1, soon()).unwrap();
        assert_eq!(folder.read("dir/file").unwrap(), b"inside");
        assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
    }

    /// Run with `--ignored --nocapture` in a release build for the numbers in `docs/perf.md`.
    #[test]
    #[ignore = "a measurement"]
    fn ten_thousand_files() {
        let folder = Folder::new("large");
        let repo = folder.git();
        for n in 0..10_000 {
            let text = format!("line {n}\n").repeat(400);
            folder.write(&format!("d{}/s{}/f{n}.txt", n % 20, n % 7), text);
        }
        let mut index = repo.index().unwrap();
        index
            .add_all(["*"], git2::IndexAddOption::DEFAULT, None)
            .unwrap();
        index.write().unwrap();
        std::thread::sleep(FRESH);
        let mut points = folder.open();
        let time = |name: &str, points: &mut Checkpoints| {
            let started = Instant::now();
            points
                .save("c", name, None, Instant::now() + Duration::from_secs(60))
                .unwrap();
            println!("{name}: {:?}", started.elapsed());
        };
        time("first", &mut points);
        for name in ["nothing changed", "one file", "one file again"] {
            time(name, &mut points);
            folder.write("d1/s1/f1.txt", name);
        }
    }
}
