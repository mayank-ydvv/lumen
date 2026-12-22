//! Fuzzy ranking with match highlights.

use nucleo_matcher::pattern::{CaseMatching, Normalization, Pattern};
use nucleo_matcher::{Config, Matcher, Utf32Str};

/// An item that matched.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ranked {
    /// Its position in the list given to [`rank`].
    pub index: usize,
    /// Matched characters, as UTF-16 offsets (what JavaScript strings use), ascending.
    pub hits: Vec<u32>,
}

/// The items matching every word of `query`, best first; equal scores keep the given
/// order. An empty query matches everything, in order.
///
/// Complexity: O(total item length × query length) worst case, plus sorting the matches.
pub fn rank<S: AsRef<str>>(query: &str, items: &[S], limit: usize) -> Vec<Ranked> {
    let pattern = Pattern::parse(&literal(query), CaseMatching::Smart, Normalization::Smart);
    let mut matcher = Matcher::new(Config::DEFAULT);
    let mut chars = Vec::new();
    let mut scored: Vec<(u32, usize)> = items
        .iter()
        .enumerate()
        .filter_map(|(i, item)| {
            let text = Utf32Str::new(item.as_ref(), &mut chars);
            pattern.score(text, &mut matcher).map(|score| (score, i))
        })
        .collect();
    scored.sort_unstable_by_key(|&(score, i)| (std::cmp::Reverse(score), i));
    scored.truncate(limit);
    scored
        .into_iter()
        .map(|(_, index)| {
            let item = items[index].as_ref();
            let mut hits = Vec::new();
            pattern.indices(Utf32Str::new(item, &mut chars), &mut matcher, &mut hits);
            hits.sort_unstable();
            hits.dedup();
            Ranked {
                index,
                hits: utf16_offsets(item, &hits),
            }
        })
        .collect()
}

/// Escapes the characters that nucleo's pattern syntax gives a meaning (`^`, `$`, `!`, `'`
/// at a word's edges, and `\`), so the query is only ever text.
fn literal(query: &str) -> String {
    query
        .split_whitespace()
        .map(|word| {
            let mut out = String::with_capacity(word.len() + 2);
            if word.starts_with(['^', '!', '\'']) {
                out.push('\\');
            }
            match word.strip_suffix('$') {
                Some(start) => {
                    out.push_str(start);
                    out.push_str("\\$");
                }
                None => out.push_str(word),
            }
            out
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Character positions (graphemes, as nucleo counts them) to UTF-16 offsets. For text with
/// combining marks nucleo merges clusters; those items are highlighted only when the counts
/// agree. O(n).
fn utf16_offsets(item: &str, hits: &[u32]) -> Vec<u32> {
    if item.is_ascii() {
        return hits.to_vec();
    }
    let mut offsets = Vec::with_capacity(item.len());
    let mut at = 0u32;
    for c in item.chars() {
        offsets.push(at);
        at += u32::try_from(c.len_utf16()).unwrap_or(1);
    }
    let mut buf = Vec::new();
    if Utf32Str::new(item, &mut buf).len() != offsets.len() {
        return Vec::new();
    }
    hits.iter()
        .filter_map(|&h| offsets.get(h as usize).copied())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names<'a>(query: &str, items: &[&'a str]) -> Vec<&'a str> {
        rank(query, items, 10)
            .iter()
            .map(|r| items[r.index])
            .collect()
    }

    #[test]
    fn best_matches_come_first_and_misses_are_left_out() {
        let items = [
            "Open settings",
            "Split right",
            "Split down",
            "Search all tabs",
        ];
        assert_eq!(names("spl r", &items), ["Split right"]);
        assert_eq!(names("split", &items), ["Split right", "Split down"]);
        assert_eq!(names("", &items), items);
        assert_eq!(names("zzz", &items), [""; 0]);
        assert_eq!(rank("s", &items, 2).len(), 2);
    }

    #[test]
    fn highlights_are_utf16_offsets() {
        let hit = &rank("tab", &["🚀 new tab"], 1)[0];
        assert_eq!(hit.hits, [7, 8, 9]);
        assert_eq!(rank("new", &["new tab"], 1)[0].hits, [0, 1, 2]);
    }

    #[test]
    fn pattern_characters_are_plain_text() {
        let items = ["echo $HOME", "echo done!", "a^b", "cost $"];
        assert_eq!(names("$HOME", &items), ["echo $HOME"]);
        assert_eq!(names("!", &items), ["echo done!"]);
        assert_eq!(names("^b", &items), ["a^b"]);
        assert_eq!(names("cost $", &items), ["cost $"]);
    }
}
