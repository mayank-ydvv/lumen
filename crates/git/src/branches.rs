//! Branches, for autocomplete and the Git panel.

use crate::GitError;
use crate::overview::open;
use git2::{BranchType, Repository};
use lumen_diff::hidden::visible;
use serde::Serialize;
use specta::Type;
use std::path::Path;

/// A branch that one can go to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Branch {
    /// Its name.
    pub name: String,
    /// The name for the screen, with hidden characters written out.
    pub shown: String,
    /// It is checked out.
    pub current: bool,
    /// Only a remote has it so far.
    pub remote: bool,
}

/// The branches of the repository around `dir`, the last used ones first. O(branches), bounded.
///
/// # Errors
/// Fails outside a repository.
pub fn branch_list(dir: &Path) -> Result<Vec<Branch>, GitError> {
    let repo = open(dir)?;
    let mut local = Vec::new();
    for (branch, _) in repo
        .branches(Some(BranchType::Local))?
        .filter_map(Result::ok)
    {
        let Ok(name) = branch.name() else { continue };
        let commit = branch.get().peel_to_commit();
        let time = commit.map_or(0, |c| c.time().seconds());
        local.push((!branch.is_head(), std::cmp::Reverse(time), name.to_owned()));
    }
    local.sort();
    let known = local.len();
    let names = local
        .into_iter()
        .map(|(other, _, name)| (name, !other, false));
    // `branches` gives the local ones first, in its own order.
    let remote = branches(dir).into_iter().skip(known);
    let remote = remote.map(|name| (name, false, true));
    let all = names.chain(remote).take(LIMIT);
    Ok(all
        .map(|(name, current, remote)| Branch {
            shown: visible(&name).into_owned(),
            name,
            current,
            remote,
        })
        .collect())
}

/// Most names returned; a repository can have thousands of remote branches.
const LIMIT: usize = 500;

/// Local branches of the repository around `dir`, then the ones only on a remote (without
/// the remote's name: `git switch name` finds them). Empty outside a repository.
/// O(branches), bounded.
#[must_use]
pub fn branches(dir: &Path) -> Vec<String> {
    let Ok(repo) = Repository::discover(dir) else {
        return Vec::new();
    };
    let mut names: Vec<String> = Vec::new();
    for kind in [BranchType::Local, BranchType::Remote] {
        let Ok(list) = repo.branches(Some(kind)) else {
            continue;
        };
        let known: std::collections::HashSet<String> = names.iter().cloned().collect();
        let found = list
            .filter_map(Result::ok)
            .take(LIMIT)
            .filter_map(|(branch, _)| {
                let name = branch.name().ok()?.to_owned();
                match kind {
                    BranchType::Local => Some(name),
                    BranchType::Remote => name.split_once('/').map(|(_, n)| n.to_owned()),
                }
            })
            .filter(|n| n != "HEAD" && !known.contains(n));
        names.extend(found);
    }
    names.dedup();
    names.truncate(LIMIT);
    names
}
