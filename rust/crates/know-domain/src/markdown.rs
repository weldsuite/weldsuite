//! A page's blocks as Markdown and back, for whoever reads and writes pages as
//! text: the public API and the assistants connected over MCP. Tables, code,
//! links, emphasis, checklists and nesting survive both ways.
//!
//! [`edit`] changes a passage and parses only the blocks it touches, so the
//! rest of the page (its live blocks, its colours) stays as it was.

use pulldown_cmark::{Alignment, CodeBlockKind, Event, Options, Parser, Tag, TagEnd};
use serde_json::{Map, Value, json};

/// The marks that wrap text, outermost first. Code is apart: the editor allows
/// no other mark on it.
const MARKS: [(&str, &str); 3] = [("bold", "**"), ("italic", "*"), ("strike", "~~")];

// ── Markdown to blocks ───────────────────────────────────────────────────────

/// Blocks as the editor stores them.
#[must_use]
pub fn parse(text: &str) -> Vec<Value> {
    let options =
        Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS;
    let mut reader = Reader {
        events: Parser::new_ext(text, options).peekable(),
    };
    reader.blocks(None)
}

/// A block with inline text.
#[allow(clippy::needless_pass_by_value)] // the parts become the block
fn text_block(kind: &str, props: Value, content: Vec<Value>, children: Vec<Value>) -> Value {
    json!({ "type": kind, "props": props, "content": content, "children": children })
}

struct Reader<'a> {
    events: std::iter::Peekable<Parser<'a>>,
}

/// The inline text being read: its runs, and the marks that are open.
#[derive(Default)]
struct Inline {
    runs: Vec<Value>,
    open: [usize; MARKS.len()],
}

impl Inline {
    fn push(&mut self, text: &str, code: bool) {
        if text.is_empty() {
            return;
        }
        let mut styles = Map::new();
        if code {
            styles.insert("code".into(), json!(true));
        } else {
            for ((name, _), open) in MARKS.iter().zip(self.open) {
                if open > 0 {
                    styles.insert((*name).into(), json!(true));
                }
            }
        }
        let styles = Value::Object(styles);
        if let Some(last) = self.runs.last_mut()
            && last["type"] == "text"
            && last["styles"] == styles
        {
            let joined = format!("{}{text}", last["text"].as_str().unwrap_or_default());
            last["text"] = json!(joined);
            return;
        }
        self.runs
            .push(json!({ "type": "text", "text": text, "styles": styles }));
    }

    fn is_empty(&self) -> bool {
        self.runs.is_empty()
    }

    /// The runs without white space at either end.
    fn finish(mut self) -> Vec<Value> {
        if let Some(first) = self.runs.first_mut()
            && let Some(text) = first["text"].as_str()
        {
            first["text"] = json!(text.trim_start());
        }
        if let Some(last) = self.runs.last_mut()
            && let Some(text) = last["text"].as_str()
        {
            last["text"] = json!(text.trim_end());
        }
        self.runs.retain(|run| run["text"] != "");
        self.runs
    }
}

impl Reader<'_> {
    /// The blocks up to `end`. Text that stands on its own (a tight list item)
    /// is a paragraph.
    fn blocks(&mut self, end: Option<TagEnd>) -> Vec<Value> {
        let mut out = Vec::new();
        while let Some(event) = self.events.peek() {
            if let Event::End(tag) = event {
                let stop = Some(*tag) == end;
                self.events.next();
                if stop {
                    break;
                }
                continue;
            }
            if is_inline(event) {
                let content = self.inline(None);
                out.extend(paragraph(content));
                continue;
            }
            match self.events.next() {
                Some(Event::Start(tag)) => self.block(tag, &mut out),
                Some(Event::Rule) => {
                    out.push(json!({ "type": "divider", "props": {}, "children": [] }));
                }
                Some(Event::Html(html)) => out.extend(plain_paragraph(&html)),
                _ => {}
            }
        }
        out
    }

    fn block(&mut self, tag: Tag<'_>, out: &mut Vec<Value>) {
        let end = tag.to_end();
        match tag {
            Tag::Paragraph => {
                let content = self.inline(Some(end));
                out.extend(paragraph(content));
            }
            Tag::Heading { level, .. } => {
                let content = self.inline(Some(end));
                out.push(text_block(
                    "heading",
                    json!({ "level": level as usize }),
                    content,
                    Vec::new(),
                ));
            }
            Tag::BlockQuote(_) => {
                let (content, children) = self.lead(end);
                out.push(text_block("quote", json!({}), content, children));
            }
            Tag::CodeBlock(kind) => {
                let language = match &kind {
                    CodeBlockKind::Fenced(info) => info.split_whitespace().next().unwrap_or("text"),
                    CodeBlockKind::Indented => "text",
                }
                .to_owned();
                let code = self.text_until(end);
                let code = code.strip_suffix('\n').unwrap_or(&code);
                let run = json!([{ "type": "text", "text": code, "styles": {} }]);
                out.push(json!({
                    "type": "codeBlock",
                    "props": { "language": language },
                    "content": if code.is_empty() { json!([]) } else { run },
                    "children": [],
                }));
            }
            Tag::HtmlBlock => {
                let html = self.text_until(end);
                out.extend(plain_paragraph(&html));
            }
            Tag::List(start) => self.list(start, out),
            Tag::Table(alignments) => out.push(self.table(&alignments)),
            other => {
                let end = other.to_end();
                out.extend(self.blocks(Some(end)));
            }
        }
    }

    /// What opens a container (a list item, a quote) is its own text, and the
    /// rest the blocks under it.
    fn lead(&mut self, end: TagEnd) -> (Vec<Value>, Vec<Value>) {
        let mut inner = self.blocks(Some(end));
        if inner
            .first()
            .is_some_and(|first| first["type"] == "paragraph")
        {
            let first = inner.remove(0);
            let content = first["content"].as_array().cloned().unwrap_or_default();
            return (content, inner);
        }
        (Vec::new(), inner)
    }

    fn list(&mut self, start: Option<u64>, out: &mut Vec<Value>) {
        let mut number = start;
        while let Some(event) = self.events.next() {
            match event {
                Event::End(TagEnd::List(_)) => break,
                Event::Start(Tag::Item) => {
                    let mut checked = None;
                    // In a loose list the box is inside the item's paragraph.
                    if let Some(Event::TaskListMarker(done)) = self.events.peek() {
                        checked = Some(*done);
                        self.events.next();
                    }
                    let (mut content, children) = self.lead(TagEnd::Item);
                    if checked.is_none()
                        && content.first().is_some_and(|run| run["task"].is_boolean())
                    {
                        checked = content.remove(0)["task"].as_bool();
                    }
                    let (kind, props) = match (checked, number) {
                        (Some(done), _) => ("checkListItem", json!({ "checked": done })),
                        (None, Some(at)) if Some(at) == start && at != 1 => {
                            ("numberedListItem", json!({ "start": at }))
                        }
                        (None, Some(_)) => ("numberedListItem", json!({})),
                        (None, None) => ("bulletListItem", json!({})),
                    };
                    out.push(text_block(kind, props, content, children));
                    number = number.map(|at| at + 1);
                }
                _ => {}
            }
        }
    }

    fn table(&mut self, alignments: &[Alignment]) -> Value {
        let mut rows = Vec::new();
        let mut cells = Vec::new();
        while let Some(event) = self.events.next() {
            match event {
                Event::End(TagEnd::Table) => break,
                Event::End(TagEnd::TableHead | TagEnd::TableRow) => {
                    rows.push(json!({ "cells": std::mem::take(&mut cells) }));
                }
                Event::Start(Tag::TableCell) => {
                    let alignment = match alignments.get(cells.len()) {
                        Some(Alignment::Center) => "center",
                        Some(Alignment::Right) => "right",
                        _ => "left",
                    };
                    let content = self.inline(Some(TagEnd::TableCell));
                    cells.push(json!({
                        "type": "tableCell",
                        "content": content,
                        "props": {
                            "colspan": 1,
                            "rowspan": 1,
                            "backgroundColor": "default",
                            "textColor": "default",
                            "textAlignment": alignment,
                        },
                    }));
                }
                _ => {}
            }
        }
        json!({
            "type": "table",
            "props": { "textColor": "default" },
            "content": {
                "type": "tableContent",
                "columnWidths": vec![Value::Null; alignments.len()],
                "headerRows": 1,
                "rows": rows,
            },
            "children": [],
        })
    }

    /// Inline text up to `end`, or up to the next thing that is none.
    fn inline(&mut self, end: Option<TagEnd>) -> Vec<Value> {
        let mut inline = Inline::default();
        while let Some(event) = self.events.peek() {
            if end.is_none() && !is_inline(event) {
                break;
            }
            let Some(event) = self.events.next() else {
                break;
            };
            match event {
                Event::End(tag) if Some(tag) == end => break,
                Event::Text(text) => inline.push(&text, false),
                Event::Code(text) => inline.push(&text, true),
                Event::InlineHtml(html) | Event::Html(html) => {
                    let tag = html.trim_matches(['<', '>', '/', ' ']).to_ascii_lowercase();
                    inline.push(if tag == "br" { "\n" } else { &html }, false);
                }
                Event::SoftBreak => inline.push(" ", false),
                Event::HardBreak => inline.push("\n", false),
                Event::TaskListMarker(done) => inline.runs.push(json!({ "task": done })),
                Event::Start(Tag::Strong) => inline.open[0] += 1,
                Event::End(TagEnd::Strong) => inline.open[0] = inline.open[0].saturating_sub(1),
                Event::Start(Tag::Emphasis) => inline.open[1] += 1,
                Event::End(TagEnd::Emphasis) => inline.open[1] = inline.open[1].saturating_sub(1),
                Event::Start(Tag::Strikethrough) => inline.open[2] += 1,
                Event::End(TagEnd::Strikethrough) => {
                    inline.open[2] = inline.open[2].saturating_sub(1);
                }
                Event::Start(Tag::Link { dest_url, .. }) => {
                    let content = self.label(TagEnd::Link, inline.open);
                    inline.runs.push(json!({
                        "type": "link",
                        "href": dest_url.as_ref(),
                        "content": content,
                    }));
                }
                Event::Start(Tag::Image { dest_url, .. }) => {
                    let alt = plain(&self.label(TagEnd::Image, [0; MARKS.len()]));
                    inline
                        .runs
                        .push(json!({ "image": dest_url.as_ref(), "alt": alt }));
                }
                _ => {}
            }
        }
        inline.finish()
    }

    /// A link's text. The editor can't make code a link, and the link says
    /// more than the code.
    fn label(&mut self, end: TagEnd, open: [usize; MARKS.len()]) -> Vec<Value> {
        let mut label = Inline {
            open,
            ..Inline::default()
        };
        for event in self.events.by_ref() {
            match event {
                Event::End(tag) if tag == end => break,
                Event::Text(text) | Event::Code(text) => label.push(&text, false),
                Event::SoftBreak | Event::HardBreak => label.push(" ", false),
                Event::Start(Tag::Strong) => label.open[0] += 1,
                Event::End(TagEnd::Strong) => label.open[0] = label.open[0].saturating_sub(1),
                Event::Start(Tag::Emphasis) => label.open[1] += 1,
                Event::End(TagEnd::Emphasis) => label.open[1] = label.open[1].saturating_sub(1),
                _ => {}
            }
        }
        label.runs
    }

    fn text_until(&mut self, end: TagEnd) -> String {
        let mut out = String::new();
        for event in self.events.by_ref() {
            match event {
                Event::End(tag) if tag == end => break,
                Event::Text(text) | Event::Html(text) => out.push_str(&text),
                _ => {}
            }
        }
        out
    }
}

fn is_inline(event: &Event<'_>) -> bool {
    matches!(
        event,
        Event::Text(_)
            | Event::Code(_)
            | Event::InlineHtml(_)
            | Event::SoftBreak
            | Event::HardBreak
            | Event::TaskListMarker(_)
            | Event::Start(
                Tag::Strong
                    | Tag::Emphasis
                    | Tag::Strikethrough
                    | Tag::Link { .. }
                    | Tag::Image { .. }
            )
            | Event::End(TagEnd::Strong | TagEnd::Emphasis | TagEnd::Strikethrough)
    )
}

/// A paragraph, or the picture it holds. A picture inside a sentence becomes a
/// link: the editor has pictures as blocks only.
fn paragraph(mut content: Vec<Value>) -> Option<Value> {
    if let [only] = content.as_slice()
        && let Some(url) = only["image"].as_str()
    {
        return Some(json!({
            "type": "image",
            "props": { "url": url, "name": only["alt"], "caption": "" },
            "children": [],
        }));
    }
    for run in &mut content {
        if let Some(url) = run["image"].as_str() {
            let alt = run["alt"]
                .as_str()
                .filter(|alt| !alt.is_empty())
                .unwrap_or(url);
            *run = json!({
                "type": "link",
                "href": url,
                "content": [{ "type": "text", "text": alt, "styles": {} }],
            });
        }
    }
    (!content.is_empty()).then(|| text_block("paragraph", json!({}), content, Vec::new()))
}

/// HTML is no part of a page: it stays as the text it is.
fn plain_paragraph(text: &str) -> Option<Value> {
    let mut inline = Inline::default();
    inline.push(text.trim(), false);
    (!inline.is_empty()).then(|| text_block("paragraph", json!({}), inline.runs, Vec::new()))
}

// ── blocks to Markdown ───────────────────────────────────────────────────────

/// The page as Markdown. A block Markdown has no form for (a live block) is a
/// comment that names it.
#[must_use]
pub fn render(blocks: &Value) -> String {
    let blocks = blocks.as_array().map_or(&[][..], Vec::as_slice);
    join(blocks, &pieces(blocks))
}

fn kind(block: &Value) -> &str {
    block["type"].as_str().unwrap_or_default()
}

fn list_kind(block: &Value) -> Option<u8> {
    match kind(block) {
        "bulletListItem" | "checkListItem" | "toggleListItem" => Some(0),
        "numberedListItem" => Some(1),
        _ => None,
    }
}

/// What stands between two blocks: items of one list follow each other.
fn gap(before: &Value, after: &Value) -> &'static str {
    match (list_kind(before), list_kind(after)) {
        (Some(a), Some(b)) if a == b => "\n",
        _ => "\n\n",
    }
}

/// Each block as Markdown. A numbered item counts on from the one before it.
fn pieces(blocks: &[Value]) -> Vec<String> {
    let mut number = 0;
    blocks
        .iter()
        .map(|block| {
            number = if kind(block) == "numberedListItem" {
                match block["props"]["start"].as_u64() {
                    Some(start) if number == 0 => start,
                    _ => number + 1,
                }
            } else {
                0
            };
            piece(block, number)
        })
        .collect()
}

fn join(blocks: &[Value], pieces: &[String]) -> String {
    let mut out = String::new();
    let mut before: Option<&Value> = None;
    for (block, piece) in blocks.iter().zip(pieces) {
        if piece.is_empty() {
            continue;
        }
        if let Some(before) = before {
            out.push_str(gap(before, block));
        }
        out.push_str(piece);
        before = Some(block);
    }
    out
}

fn piece(block: &Value, number: u64) -> String {
    let props = &block["props"];
    let prop = |name: &str| props[name].as_str().unwrap_or_default();
    let text = || inline_markdown(&block["content"]);
    let (head, indent) = match kind(block) {
        "heading" => {
            let level = props["level"].as_u64().unwrap_or(1).clamp(1, 6);
            let marks = "#".repeat(usize::try_from(level).unwrap_or(1));
            (format!("{marks} {}", text().replace("\\\n", " ")), 0)
        }
        "bulletListItem" | "toggleListItem" => (item("- ", &text()), 2),
        "checkListItem" => {
            let mark = if props["checked"] == true {
                "- [x] "
            } else {
                "- [ ] "
            };
            (item(mark, &text()), 2)
        }
        "numberedListItem" => {
            let mark = format!("{number}. ");
            (item(&mark, &text()), mark.len())
        }
        "quote" | "callout" => {
            let icon = prop("icon");
            let head = if icon.is_empty() {
                line_starts(&text())
            } else {
                format!("{icon} {}", text())
            };
            let inner = with_children(head, block, 0);
            return prefixed(&inner, "> ", "> ");
        }
        "codeBlock" => {
            let code = plain(block["content"].as_array().map_or(&[][..], Vec::as_slice));
            let fence = "`".repeat(longest_ticks(&code).max(2) + 1);
            let language = match prop("language") {
                "text" => "",
                language => language,
            };
            (format!("{fence}{language}\n{code}\n{fence}"), 0)
        }
        "table" => (table_markdown(&block["content"]), 0),
        "divider" => ("---".to_owned(), 0),
        "image" => (
            format!("![{}]({})", escape(prop("name")), target(prop("url"))),
            0,
        ),
        "embed" | "bookmark" | "video" | "audio" | "file" => {
            let url = prop("url");
            let name = [prop("name"), prop("title"), url]
                .into_iter()
                .find(|name| !name.is_empty())
                .unwrap_or_default();
            (format!("[{}]({})", escape(name), target(url)), 0)
        }
        "live" => (format!("<!-- live block: {} -->", prop("type")), 0),
        "tableOfContents" => ("<!-- table of contents -->".to_owned(), 0),
        _ => (line_starts(&text()), 0),
    };
    with_children(head, block, indent)
}

fn item(mark: &str, text: &str) -> String {
    // The box of a checklist is text, not indentation.
    let indent = mark.find('[').unwrap_or(mark.len());
    prefixed(&line_starts(text), mark, &" ".repeat(indent))
}

/// The blocks under a block, indented as far as its marker.
fn with_children(head: String, block: &Value, indent: usize) -> String {
    let children = block["children"].as_array().map_or(&[][..], Vec::as_slice);
    if children.is_empty() {
        return head;
    }
    let under = join(children, &pieces(children));
    let spaces = " ".repeat(indent);
    let under = prefixed(&under, &spaces, &spaces);
    if head.is_empty() {
        return under;
    }
    // An item that starts with something else than text: on the marker's line.
    if indent > 0 && head.ends_with(' ') {
        return format!("{head}{}", under.trim_start());
    }
    let between = match children.first() {
        Some(child) if list_kind(child).is_some() && list_kind(block).is_some() => "\n",
        _ => "\n\n",
    };
    format!("{head}{between}{under}")
}

/// `first` before the first line and `rest` before the others; an empty line
/// gets no trailing space.
fn prefixed(text: &str, first: &str, rest: &str) -> String {
    text.split('\n')
        .enumerate()
        .map(|(index, line)| {
            let prefix = if index == 0 { first } else { rest };
            if line.is_empty() && index > 0 {
                prefix.trim_end().to_owned()
            } else {
                format!("{prefix}{line}")
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn table_markdown(content: &Value) -> String {
    let empty = Vec::new();
    let rows = content["rows"].as_array().unwrap_or(&empty);
    let cells = |row: &Value| -> Vec<String> {
        row["cells"]
            .as_array()
            .unwrap_or(&empty)
            .iter()
            .map(|cell| {
                // A cell is an object, or in older pages its runs.
                let content = if cell.is_array() {
                    cell
                } else {
                    &cell["content"]
                };
                inline_markdown(content)
                    .replace("\\\n", "<br>")
                    .replace('|', "\\|")
            })
            .collect()
    };
    let line = |cells: Vec<String>| format!("| {} |", cells.join(" | "));
    let mut out = Vec::new();
    for (index, row) in rows.iter().enumerate() {
        out.push(line(cells(row)));
        if index == 0 {
            let marks = row["cells"]
                .as_array()
                .unwrap_or(&empty)
                .iter()
                .map(|cell| match cell["props"]["textAlignment"].as_str() {
                    Some("center") => ":---:".to_owned(),
                    Some("right") => "---:".to_owned(),
                    _ => "---".to_owned(),
                });
            out.push(line(marks.collect()));
        }
    }
    out.join("\n")
}

/// The text of inline runs, without any mark.
fn plain(runs: &[Value]) -> String {
    runs.iter()
        .map(|run| match run["text"].as_str() {
            Some(text) => text.to_owned(),
            None => plain(run["content"].as_array().map_or(&[][..], Vec::as_slice)),
        })
        .collect()
}

fn longest_ticks(text: &str) -> usize {
    text.split(|c| c != '`').map(str::len).max().unwrap_or(0)
}

/// A link's address; one with a space or a bracket needs the angle brackets.
fn target(url: &str) -> String {
    if url.contains([' ', '(', ')', '<', '>']) {
        format!("<{}>", url.replace('<', "\\<").replace('>', "\\>"))
    } else {
        url.to_owned()
    }
}

/// Writes inline runs, opening and closing a mark only where it changes.
#[derive(Default)]
struct Writer {
    out: String,
    /// The open marks, by their place in [`MARKS`], outermost first.
    open: Vec<usize>,
}

impl Writer {
    /// Closes the open marks from the first that is not wanted.
    fn close(&mut self, wanted: &[usize], floor: usize) {
        let keep = self
            .open
            .iter()
            .position(|mark| !wanted.contains(mark))
            .unwrap_or(self.open.len())
            .max(floor);
        if self.open.len() == keep {
            return;
        }
        // A mark can't close after a space.
        let end = self.out.trim_end_matches(' ').len();
        let spaces = self.out.split_off(end);
        while self.open.len() > keep {
            if let Some(mark) = self.open.pop() {
                self.out.push_str(MARKS[mark].1);
            }
        }
        self.out.push_str(&spaces);
    }

    fn open(&mut self, wanted: &[usize]) {
        for mark in wanted {
            if !self.open.contains(mark) {
                self.out.push_str(MARKS[*mark].1);
                self.open.push(*mark);
            }
        }
    }

    fn runs(&mut self, runs: &[Value], floor: usize) {
        for (index, run) in runs.iter().enumerate() {
            if run["type"] == "link" {
                let inner = run["content"].as_array().map_or(&[][..], Vec::as_slice);
                // What all of the link's text has goes around the link.
                let shared: Vec<usize> = (0..MARKS.len())
                    .filter(|mark| !inner.is_empty() && inner.iter().all(|run| has(run, *mark)))
                    .collect();
                self.close(&shared, floor);
                self.open(&shared);
                self.out.push('[');
                let inside = self.open.len();
                self.runs(inner, inside);
                self.close(&shared, inside);
                self.out.push_str("](");
                self.out
                    .push_str(&target(run["href"].as_str().unwrap_or_default()));
                self.out.push(')');
                continue;
            }
            let text = run["text"].as_str().unwrap_or_default();
            if text.is_empty() {
                continue;
            }
            if run["styles"]["code"] == true {
                // Code takes no mark of its own, but a bold sentence runs on
                // around it.
                let next = runs[index + 1..]
                    .iter()
                    .find(|run| run["styles"]["code"] != true);
                let on: Vec<usize> = self
                    .open
                    .iter()
                    .copied()
                    .filter(|mark| next.is_some_and(|run| has(run, *mark)))
                    .collect();
                self.close(&on, floor);
                let ticks = "`".repeat(longest_ticks(text) + 1);
                let pad = if text.starts_with('`') || text.ends_with('`') {
                    " "
                } else {
                    ""
                };
                let code = text.replace('\n', " ");
                for part in [&ticks, pad, &code, pad, &ticks] {
                    self.out.push_str(part);
                }
                continue;
            }
            let mut wanted: Vec<usize> = (0..MARKS.len()).filter(|mark| has(run, *mark)).collect();
            // The mark that runs on the longest goes around the others.
            wanted.sort_by_key(|mark| {
                let on = runs[index..]
                    .iter()
                    .take_while(|run| has(run, *mark) || run["styles"]["code"] == true);
                std::cmp::Reverse(on.count())
            });
            self.close(&wanted, floor);
            // A mark can't open before a space, nor around spaces alone.
            let words = text.trim_start_matches([' ', '\n']);
            let spaces = &text[..text.len() - words.len()];
            self.out.push_str(&spaces.replace('\n', "\\\n"));
            if !words.is_empty() {
                self.open(&wanted);
                self.out.push_str(&escape(words));
            }
        }
    }
}

fn has(run: &Value, mark: usize) -> bool {
    run["styles"][MARKS[mark].0] == true && run["styles"]["code"] != true
}

fn inline_markdown(content: &Value) -> String {
    let mut writer = Writer::default();
    match content {
        Value::String(text) => return escape(text),
        Value::Array(runs) => writer.runs(runs, 0),
        _ => {}
    }
    writer.close(&[], 0);
    writer.out
}

/// Text that reads as itself: only what Markdown would take for a mark is
/// escaped, so `snake_case` and `2 * 3` stay as they are.
fn escape(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    for (index, c) in chars.iter().copied().enumerate() {
        let before = index.checked_sub(1).map(|at| chars[at]);
        let after = chars.get(index + 1).copied();
        // The end of a run is not the end of the line: a mark may follow.
        let space = |c: Option<char>| c.is_some_and(char::is_whitespace);
        let word = |c: Option<char>| c.is_some_and(char::is_alphanumeric);
        let alone = space(before) && space(after);
        let marks = match c {
            '\n' => {
                out.push_str("\\\n");
                continue;
            }
            '\\' => after.is_none_or(|next| next.is_ascii_punctuation() || next == '\n'),
            '`' => true,
            // `a * b`, and `~5` for about five.
            '*' => !alone,
            '~' => !alone && after.is_none_or(|c| !c.is_ascii_digit()),
            '_' => !(alone || word(before) && word(after)),
            ']' => after.is_none_or(|next| matches!(next, '(' | '[' | ':')),
            '<' => after
                .is_some_and(|next| next.is_ascii_alphabetic() || matches!(next, '/' | '!' | '?')),
            '&' => {
                after.is_some_and(|next| next == '#' || next.is_ascii_alphabetic())
                    && chars[index..].iter().take(34).any(|c| *c == ';')
            }
            _ => false,
        };
        if marks {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// Escapes what would make a line of a paragraph something else: a heading, a
/// list, a quote, a divider.
fn line_starts(text: &str) -> String {
    text.split('\n')
        .map(|line| {
            let digits = line.chars().take_while(char::is_ascii_digit).count();
            let rest = &line[digits..];
            if (1..=9).contains(&digits)
                && rest.starts_with(['.', ')'])
                && rest[1..].chars().next().is_none_or(|c| c == ' ')
            {
                return format!("{}\\{rest}", &line[..digits]);
            }
            let opens = match line.chars().next() {
                Some('#') => line
                    .trim_start_matches('#')
                    .chars()
                    .next()
                    .is_none_or(|c| c == ' '),
                Some('-' | '+') => {
                    line[1..].chars().next().is_none_or(|c| c == ' ') || line.starts_with("---")
                }
                Some('*') => line[1..].starts_with(' '),
                Some('>' | '|' | '=') => true,
                _ => false,
            };
            if opens {
                format!("\\{line}")
            } else {
                line.to_owned()
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

// ── changing a passage ───────────────────────────────────────────────────────

/// Why a passage could not be changed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EditError {
    /// The page does not hold the text.
    NotFound,
    /// The page holds it this many times.
    Ambiguous(usize),
    /// It touches a block that Markdown can't hold, by its type.
    Fixed(String),
}

/// Puts `replace` in the place of the one passage that reads `find` in the
/// page's Markdown ([`render`]). Blocks outside it are not touched.
///
/// # Errors
/// [`EditError`]; the page is unchanged.
pub fn edit(blocks: &mut Vec<Value>, find: &str, replace: &str) -> Result<(), EditError> {
    let pieces = pieces(blocks);
    let text = join(blocks, &pieces);
    let find = find.replace("\r\n", "\n");
    if find.trim().is_empty() {
        return Err(EditError::NotFound);
    }
    let Some(at) = text.find(&find) else {
        return Err(EditError::NotFound);
    };
    let times = text.matches(&find).count();
    if times > 1 {
        return Err(EditError::Ambiguous(times));
    }
    let end = at + find.len();

    // Where each block's text is.
    let mut spans: Vec<(usize, usize)> = Vec::with_capacity(blocks.len());
    let mut from = 0;
    let mut before: Option<usize> = None;
    for (index, piece) in pieces.iter().enumerate() {
        if !piece.is_empty() {
            if let Some(before) = before {
                from += gap(&blocks[before], &blocks[index]).len();
            }
            before = Some(index);
        }
        spans.push((from, from + piece.len()));
        from += piece.len();
    }
    let touched = |(from, to): &(usize, usize)| *from < end && *to > at;
    let Some(mut first) = spans.iter().position(touched) else {
        return Err(EditError::NotFound);
    };
    let mut last = spans.iter().rposition(touched).unwrap_or(first);
    // A list is read as a whole: its numbers, and what belongs to an item.
    while first > 0
        && list_kind(&blocks[first]).is_some()
        && list_kind(&blocks[first - 1]) == list_kind(&blocks[first])
    {
        first -= 1;
    }
    while last + 1 < blocks.len()
        && list_kind(&blocks[last]).is_some()
        && list_kind(&blocks[last + 1]) == list_kind(&blocks[last])
    {
        last += 1;
    }
    if let Some(kind) = blocks[first..=last].iter().find_map(fixed) {
        return Err(EditError::Fixed(kind));
    }
    let (from, to) = (spans[first].0, spans[last].1);
    // The passage may take in the gap after the last block it touches.
    let passage = format!(
        "{}{replace}{}",
        &text[from..at.max(from)],
        &text[end.min(to)..to]
    );
    blocks.splice(first..=last, parse(&passage));
    Ok(())
}

/// The type of a block (or one under it) that would be lost as Markdown.
fn fixed(block: &Value) -> Option<String> {
    const WRITTEN: [&str; 10] = [
        "paragraph",
        "heading",
        "bulletListItem",
        "numberedListItem",
        "checkListItem",
        "quote",
        "codeBlock",
        "table",
        "divider",
        "image",
    ];
    if !WRITTEN.contains(&kind(block)) {
        return Some(kind(block).to_owned());
    }
    block["children"].as_array()?.iter().find_map(fixed)
}

// ── sections ─────────────────────────────────────────────────────────────────

/// The headings of a page's Markdown, as they stand in it.
#[must_use]
pub fn headings(blocks: &Value) -> Vec<String> {
    blocks
        .as_array()
        .into_iter()
        .flatten()
        .filter(|block| kind(block) == "heading")
        .map(|block| piece(block, 0))
        .collect()
}

/// The blocks from the first heading that says `title` up to the next heading
/// of its level or above.
#[must_use]
pub fn section(blocks: &Value, title: &str) -> Option<Value> {
    let blocks = blocks.as_array()?;
    let wanted = title.trim().trim_start_matches('#').trim().to_lowercase();
    let says = |block: &Value| {
        let runs = block["content"].as_array().map_or(&[][..], Vec::as_slice);
        plain(runs).trim().to_lowercase() == wanted
            || piece(block, 0)
                .trim_start_matches('#')
                .trim()
                .to_lowercase()
                == wanted
    };
    let level = |block: &Value| block["props"]["level"].as_u64().unwrap_or(1);
    let from = blocks
        .iter()
        .position(|block| kind(block) == "heading" && says(block))?;
    let length = blocks[from + 1..]
        .iter()
        .position(|block| kind(block) == "heading" && level(block) <= level(&blocks[from]))
        .unwrap_or(blocks.len() - from - 1);
    Some(Value::Array(blocks[from..=from + length].to_vec()))
}

#[cfg(test)]
#[path = "markdown_tests.rs"]
mod tests;
