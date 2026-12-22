//! "Did you mean…": the closest known names to a mistyped one.

use std::collections::HashMap;

/// Longest name indexed or looked up, in characters; keeps every comparison cheap.
const MAX_NAME: usize = 64;

/// Damerau–Levenshtein distance: insertions, deletions, substitutions and swaps of
/// neighbours each cost 1. This is the unrestricted form, a true metric, which the tree
/// relies on. O(a × b).
#[must_use]
pub fn distance(a: &str, b: &str) -> usize {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let width = b.len() + 2;
    let far = a.len() + b.len();
    let mut d = vec![0; (a.len() + 2) * width];
    let at = |i: usize, j: usize| i * width + j;
    d[at(0, 0)] = far;
    for i in 0..=a.len() {
        d[at(i + 1, 0)] = far;
        d[at(i + 1, 1)] = i;
    }
    for j in 0..=b.len() {
        d[at(0, j + 1)] = far;
        d[at(1, j + 1)] = j;
    }
    let mut last_row: HashMap<char, usize> = HashMap::new();
    for i in 1..=a.len() {
        let mut last_col = 0;
        for j in 1..=b.len() {
            let row = last_row.get(&b[j - 1]).copied().unwrap_or(0);
            let col = last_col;
            let cost = usize::from(a[i - 1] != b[j - 1]);
            if cost == 0 {
                last_col = j;
            }
            d[at(i + 1, j + 1)] = (d[at(i, j)] + cost)
                .min(d[at(i + 1, j)] + 1)
                .min(d[at(i, j + 1)] + 1)
                .min(d[at(row, col)] + (i - row - 1) + 1 + (j - col - 1));
        }
        last_row.insert(a[i - 1], i);
    }
    d[at(a.len() + 1, b.len() + 1)]
}

/// How many edits still count as a typo: short names are too easy to hit by accident.
fn allowed(name: &str) -> usize {
    match name.chars().count() {
        0 | 1 => 0,
        2..=4 => 1,
        _ => 2,
    }
}

#[derive(Debug)]
struct Node {
    name: String,
    children: Vec<(usize, usize)>,
}

/// A BK-tree over names: each child hangs at its distance from the parent, so a search
/// skips whole branches by the triangle inequality.
#[derive(Debug, Default)]
pub struct TypoTree {
    nodes: Vec<Node>,
}

impl TypoTree {
    /// Average O(n log n) comparisons.
    pub fn new<S: Into<String>>(names: impl IntoIterator<Item = S>) -> Self {
        let mut tree = Self::default();
        for name in names {
            tree.insert(name.into());
        }
        tree
    }

    fn insert(&mut self, name: String) {
        if name.is_empty() || name.chars().count() > MAX_NAME {
            return;
        }
        let new = self.nodes.len();
        let mut at = 0;
        while at < new {
            let d = distance(&self.nodes[at].name, &name);
            if d == 0 {
                return;
            }
            let Some(&(_, child)) = self.nodes[at].children.iter().find(|(key, _)| *key == d)
            else {
                self.nodes[at].children.push((d, new));
                break;
            };
            at = child;
        }
        self.nodes.push(Node {
            name,
            children: Vec::new(),
        });
    }

    /// Up to `limit` names close to `name`, best first. Average sub-linear in the names.
    #[must_use]
    pub fn closest(&self, name: &str, limit: usize) -> Vec<&str> {
        let max = allowed(name);
        if max == 0 || self.nodes.is_empty() || name.chars().count() > MAX_NAME {
            return Vec::new();
        }
        let mut found = Vec::new();
        let mut open = vec![0];
        while let Some(at) = open.pop() {
            let node = &self.nodes[at];
            let d = distance(&node.name, name);
            if d > 0 && d <= max {
                found.push((d, node.name.as_str()));
            }
            open.extend(
                node.children
                    .iter()
                    .filter(|(key, _)| key.abs_diff(d) <= max)
                    .map(|&(_, child)| child),
            );
        }
        sort_by_likeness(name, &mut found);
        found.into_iter().take(limit).map(|(_, n)| n).collect()
    }
}

/// The closest of `names` to `name`, or `None` when nothing is close. For short lists that
/// are looked at once, such as a folder. O(names).
pub fn closest_of<'a>(name: &str, names: impl IntoIterator<Item = &'a str>) -> Option<&'a str> {
    let max = allowed(name);
    let mut found: Vec<_> = names
        .into_iter()
        .filter(|n| n.chars().count() <= MAX_NAME)
        .map(|n| (distance(n, name), n))
        .filter(|(d, _)| *d > 0 && *d <= max)
        .collect();
    sort_by_likeness(name, &mut found);
    found.first().map(|(_, n)| *n)
}

/// Fewest edits first; then the same letters in another order, the longest shared start,
/// and the alphabet.
fn sort_by_likeness(name: &str, found: &mut [(usize, &str)]) {
    let letters = |s: &str| {
        let mut c: Vec<char> = s.chars().collect();
        c.sort_unstable();
        c
    };
    let own = letters(name);
    found.sort_by_cached_key(|&(d, n)| {
        let shared = name
            .chars()
            .zip(n.chars())
            .take_while(|(a, b)| a == b)
            .count();
        (
            d,
            letters(n) != own,
            std::cmp::Reverse(shared),
            n.to_owned(),
        )
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn distances() {
        for (a, b, d) in [
            ("python", "pyhton", 1),
            ("ca", "abc", 2), // the restricted form says 3
            ("", "abc", 3),
            ("git", "git", 0),
            ("kitten", "sitting", 3),
        ] {
            assert_eq!(distance(a, b), d, "{a} {b}");
            assert_eq!(distance(b, a), d, "{b} {a}");
        }
    }

    #[test]
    fn suggests_the_likeliest_name() {
        let tree = TypoTree::new([
            "python3",
            "python",
            "pyftsubset",
            "git",
            "gtr",
            "ls",
            "sl2",
            "docker",
            "node",
        ]);
        assert_eq!(tree.closest("pyhton", 2), ["python", "python3"]);
        assert_eq!(tree.closest("gti", 3), ["git", "gtr"]);
        assert_eq!(tree.closest("dcoker", 1), ["docker"]);
        assert_eq!(tree.closest("git", 1), [""; 0]); // one letter off "gtr" is two edits
        assert_eq!(tree.closest("x", 3), [""; 0]);
        assert_eq!(tree.closest("kubectl", 3), [""; 0]);
    }

    #[test]
    fn the_tree_finds_what_a_full_scan_finds() {
        // Pseudo-random three-to-seven-letter names over a small alphabet, so many are close.
        let mut seed = 7u32;
        let mut next = move |n: u32| {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (seed >> 16) % n
        };
        let mut names: Vec<String> = (0..300)
            .map(|_| {
                let len = 3 + next(5);
                (0..len)
                    .map(|_| ['a', 'b', 'c', 'd'][next(4) as usize])
                    .collect()
            })
            .collect();
        names.sort_unstable();
        names.dedup();
        let tree = TypoTree::new(names.iter().cloned());
        for name in &names {
            let mut scan: Vec<_> = names
                .iter()
                .filter(|n| (1..=allowed(name)).contains(&distance(n, name)))
                .map(String::as_str)
                .collect();
            let mut found = tree.closest(name, usize::MAX);
            scan.sort_unstable();
            found.sort_unstable();
            assert_eq!(found, scan);
        }
    }
}
