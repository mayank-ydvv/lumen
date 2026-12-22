//! Branch names for autocomplete.

use git2::{BranchType, Repository};
use std::path::Path;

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
