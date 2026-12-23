//! The agent's Markdown as data, so no HTML ever reaches the UI. Text that is still arriving is
//! parsed again only from its last unfinished block on.

use pulldown_cmark::{CodeBlockKind, Event, Options, Parser, Tag, TagEnd};
use serde::Serialize;
use specta::Type;
use std::ops::Range;

/// Open lists, items and quotes; anything nested deeper is flattened, so a hostile text can't
/// build a structure too deep to walk.
const MAX_OPEN: usize = 16;

/// A piece of formatted text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Block {
    /// A paragraph.
    Text {
        /// Its text.
        spans: Vec<Span>,
    },
    /// A heading.
    Heading {
        /// 1 to 6.
        level: u8,
        /// Its text.
        spans: Vec<Span>,
    },
    /// A block of code.
    Code {
        /// The language named, if any.
        language: String,
        /// The code.
        text: String,
    },
    /// A list.
    List {
        /// The first number of a numbered list.
        start: Option<u32>,
        /// Its items.
        items: Vec<Vec<Block>>,
    },
    /// A quote.
    Quote {
        /// What is quoted.
        blocks: Vec<Block>,
    },
    /// A table; the first row is its head.
    Table {
        /// Rows of cells.
        rows: Vec<Vec<Vec<Span>>>,
    },
    /// A line across.
    Rule,
}

/// Text in one style.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Span {
    /// The text.
    pub text: String,
    /// Bold.
    pub bold: bool,
    /// Italic.
    pub italic: bool,
    /// Code.
    pub code: bool,
    /// Where a link leads. The UI opens only web addresses.
    pub link: Option<String>,
}

/// Parses a whole text. O(length).
#[must_use]
pub fn parse(text: &str) -> Vec<Block> {
    parse_ranges(text)
        .into_iter()
        .map(|(block, _)| block)
        .collect()
}

/// Text that is still arriving.
#[derive(Debug, Default)]
pub struct Streaming {
    tail: String,
}

impl Streaming {
    /// Adds text.
    pub fn push(&mut self, text: &str) {
        self.tail.push_str(text);
    }

    /// The blocks finished since the last call, and what is still being written. Only whole
    /// lines can finish a block: half a line may still turn out to be something else. O(length
    /// of the unfinished block), because everything before it is let go.
    pub fn take(&mut self) -> (Vec<Block>, Vec<Block>) {
        let lines = self.tail.rfind('\n').map_or(0, |at| at + 1);
        let mut blocks = parse_ranges(&self.tail[..lines]);
        let start = blocks.pop().map_or(0, |(_, range)| range.start);
        if !blocks.is_empty() {
            self.tail.drain(..start);
        }
        let done = blocks.into_iter().map(|(block, _)| block).collect();
        (done, parse(&self.tail))
    }

    /// The blocks that `take` hasn't given as finished yet, once no more text comes.
    #[must_use]
    pub fn finish(mut self) -> Vec<Block> {
        let (mut done, tail) = self.take();
        done.extend(tail);
        done
    }
}

/// What is being filled.
enum Open {
    Item(Vec<Block>),
    List(Option<u32>, Vec<Vec<Block>>),
    Quote(Vec<Block>),
}

#[derive(Default)]
struct Builder {
    done: Vec<(Block, Range<usize>)>,
    open: Vec<Open>,
    spans: Vec<Span>,
    style: Span,
    code: Option<(String, String)>,
    rows: Vec<Vec<Vec<Span>>>,
}

fn parse_ranges(text: &str) -> Vec<(Block, Range<usize>)> {
    let options = Options::ENABLE_TABLES | Options::ENABLE_TASKLISTS;
    let mut builder = Builder::default();
    for (event, range) in Parser::new_ext(text, options).into_offset_iter() {
        builder.event(event, range);
    }
    builder.done
}

impl Builder {
    fn event(&mut self, event: Event<'_>, range: Range<usize>) {
        match event {
            Event::Start(tag) => self.start(tag),
            Event::End(tag) => self.end(tag, range),
            Event::Text(text) | Event::Html(text) | Event::InlineHtml(text) => {
                match &mut self.code {
                    Some((_, code)) => code.push_str(&text),
                    None => self.text(&text, false),
                }
            }
            Event::Code(text) | Event::InlineMath(text) | Event::DisplayMath(text) => {
                self.text(&text, true);
            }
            Event::SoftBreak => self.text(" ", false),
            Event::HardBreak => self.text("\n", false),
            Event::Rule => self.block(Block::Rule, range),
            Event::TaskListMarker(done) => self.text(if done { "☑ " } else { "☐ " }, false),
            Event::FootnoteReference(name) => self.text(&name, false),
        }
    }

    fn text(&mut self, text: &str, code: bool) {
        let mut span = self.style.clone();
        span.code = code;
        match self.spans.last_mut() {
            Some(last)
                if (last.bold, last.italic, last.code, &last.link)
                    == (span.bold, span.italic, span.code, &span.link) =>
            {
                last.text.push_str(text);
            }
            _ => {
                text.clone_into(&mut span.text);
                self.spans.push(span);
            }
        }
    }

    fn start(&mut self, tag: Tag<'_>) {
        match tag {
            Tag::CodeBlock(kind) => {
                self.flush();
                let language = match kind {
                    CodeBlockKind::Fenced(info) => {
                        info.split_whitespace().next().unwrap_or("").to_owned()
                    }
                    CodeBlockKind::Indented => String::new(),
                };
                self.code = Some((language, String::new()));
            }
            // A tight item's text comes without a paragraph, so it may still be waiting here.
            Tag::List(start) => {
                self.flush();
                let start = start.map(|n| u32::try_from(n).unwrap_or(u32::MAX));
                self.open.push(Open::List(start, Vec::new()));
            }
            Tag::Item => self.open.push(Open::Item(Vec::new())),
            Tag::BlockQuote(_) => {
                self.flush();
                self.open.push(Open::Quote(Vec::new()));
            }
            Tag::Strong => self.style.bold = true,
            Tag::Emphasis => self.style.italic = true,
            Tag::Link { dest_url, .. } | Tag::Image { dest_url, .. } => {
                self.style.link = Some(dest_url.into_string());
            }
            Tag::TableHead | Tag::TableRow => self.rows.push(Vec::new()),
            _ => {}
        }
    }

    fn end(&mut self, tag: TagEnd, range: Range<usize>) {
        match tag {
            TagEnd::Paragraph | TagEnd::HtmlBlock => {
                let spans = std::mem::take(&mut self.spans);
                self.block(Block::Text { spans }, range);
            }
            TagEnd::Heading(level) => {
                let spans = std::mem::take(&mut self.spans);
                let level = level as u8;
                self.block(Block::Heading { level, spans }, range);
            }
            TagEnd::CodeBlock => {
                if let Some((language, text)) = self.code.take() {
                    self.block(Block::Code { language, text }, range);
                }
            }
            TagEnd::Item => {
                self.flush();
                if let Some(Open::Item(blocks)) = self.open.pop()
                    && let Some(Open::List(_, items)) = self.open.last_mut()
                {
                    items.push(blocks);
                }
            }
            TagEnd::List(_) => {
                if let Some(Open::List(start, items)) = self.open.pop() {
                    if self.open.len() < MAX_OPEN {
                        self.block(Block::List { start, items }, range);
                    } else {
                        for block in items.into_iter().flatten() {
                            self.block(block, range.clone());
                        }
                    }
                }
            }
            TagEnd::BlockQuote(_) => {
                self.flush();
                if let Some(Open::Quote(blocks)) = self.open.pop() {
                    if self.open.len() < MAX_OPEN {
                        self.block(Block::Quote { blocks }, range);
                    } else {
                        for block in blocks {
                            self.block(block, range.clone());
                        }
                    }
                }
            }
            TagEnd::Strong => self.style.bold = false,
            TagEnd::Emphasis => self.style.italic = false,
            TagEnd::Link | TagEnd::Image => self.style.link = None,
            TagEnd::TableCell => {
                let spans = std::mem::take(&mut self.spans);
                if let Some(row) = self.rows.last_mut() {
                    row.push(spans);
                }
            }
            TagEnd::Table => {
                let rows = std::mem::take(&mut self.rows);
                self.block(Block::Table { rows }, range);
            }
            _ => {}
        }
    }

    /// Puts a finished block where it belongs.
    fn block(&mut self, block: Block, range: Range<usize>) {
        match self.open.last_mut() {
            Some(Open::Item(blocks) | Open::Quote(blocks)) => blocks.push(block),
            Some(Open::List(_, items)) => items.push(vec![block]),
            None => self.done.push((block, range)),
        }
    }

    /// Text of a list item that has no paragraph of its own.
    fn flush(&mut self) {
        if !self.spans.is_empty() && !self.open.is_empty() {
            let spans = std::mem::take(&mut self.spans);
            self.block(Block::Text { spans }, 0..0);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "# Plan\n\nSome **bold** and `code` with a [link](https://a.b).\n\n\
        1. one\n2. two\n   - inner\n\n```rust\nfn a() {}\n\nlet b;\n```\n\n\
        | a | b |\n|---|---|\n| 1 | 2 |\n\n> quoted\n\n- [x] done\n\n---\n\n<b>raw</b> end";

    fn plain(text: &str) -> Span {
        Span {
            text: text.to_owned(),
            ..Span::default()
        }
    }

    #[test]
    fn reads_the_usual_blocks() {
        let blocks = parse(SAMPLE);
        assert_eq!(blocks.len(), 9, "{blocks:#?}");
        assert!(matches!(&blocks[0], Block::Heading { level: 1, .. }));
        let Block::Text { spans } = &blocks[1] else {
            panic!()
        };
        assert!(spans[1].bold && spans[3].code);
        assert_eq!(spans[5].link.as_deref(), Some("https://a.b"));
        let Block::List { start, items } = &blocks[2] else {
            panic!()
        };
        assert_eq!((*start, items.len()), (Some(1), 2));
        assert_eq!(
            items[0],
            [Block::Text {
                spans: vec![plain("one")]
            }]
        );
        assert!(matches!(&items[1][1], Block::List { start: None, .. }));
        assert_eq!(
            blocks[3],
            Block::Code {
                language: "rust".into(),
                text: "fn a() {}\n\nlet b;\n".into()
            }
        );
        let Block::Table { rows } = &blocks[4] else {
            panic!()
        };
        assert_eq!(rows[1][1], [plain("2")]);
        // HTML stays text.
        assert_eq!(
            blocks[8],
            Block::Text {
                spans: vec![plain("<b>raw</b> end")]
            }
        );
    }

    #[test]
    fn streaming_in_any_pieces_gives_the_same_blocks() {
        for size in 1..40 {
            let mut streaming = Streaming::default();
            let (mut all, mut last) = (Vec::new(), Vec::new());
            for piece in SAMPLE.as_bytes().chunks(size) {
                streaming.push(std::str::from_utf8(piece).unwrap());
                let (done, tail) = streaming.take();
                all.extend(done);
                last = tail;
            }
            all.extend(last);
            assert_eq!(all, parse(SAMPLE), "pieces of {size}");
        }
    }

    #[test]
    fn endless_nesting_is_flattened() {
        fn depth(blocks: &[Block]) -> usize {
            let inner = |block: &Block| match block {
                Block::Quote { blocks } => 1 + depth(blocks),
                Block::List { items, .. } => 1 + items.iter().map(|i| depth(i)).max().unwrap_or(0),
                _ => 0,
            };
            blocks.iter().map(inner).max().unwrap_or(0)
        }
        assert!(depth(&parse(&format!("{} deep", ">".repeat(5000)))) <= MAX_OPEN);
        assert!(depth(&parse(&"- ".repeat(5000))) <= MAX_OPEN);
    }
}
