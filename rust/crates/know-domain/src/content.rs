//! A page's blocks as lines of text, and changing one line without touching
//! the rest of the page. A line is a block with inline text of its own
//! (paragraph, heading, list item); nested blocks are lines too, in reading
//! order. Tables, images and embeds are left alone.

use serde_json::{Value, json};

/// The text of a block's own inline content; `None` for a block without any.
fn inline_text(block: &Value) -> Option<String> {
    let runs = block.get("content")?.as_array()?;
    let mut text = String::new();
    for run in runs {
        match run.get("text").and_then(Value::as_str) {
            Some(part) => text.push_str(part),
            None => {
                if let Some(inner) = inline_text(run) {
                    text.push_str(&inner);
                }
            }
        }
    }
    Some(text)
}

/// Every line of the page with text in it.
#[must_use]
pub fn lines(blocks: &Value) -> Vec<String> {
    let mut out = Vec::new();
    collect(blocks, &mut out);
    out
}

fn collect(blocks: &Value, out: &mut Vec<String>) {
    for block in blocks.as_array().into_iter().flatten() {
        if let Some(text) = inline_text(block) {
            let text = text.trim();
            if !text.is_empty() {
                out.push(text.to_owned());
            }
        }
        if let Some(children) = block.get("children") {
            collect(children, out);
        }
    }
}

/// Every line of the page for somebody who reads it: [`lines`], with the rows of
/// its tables. A row can't be changed as a line.
#[must_use]
pub fn reading_lines(blocks: &Value) -> Vec<String> {
    let mut out = Vec::new();
    collect_reading(blocks, &mut out);
    out
}

fn collect_reading(blocks: &Value, out: &mut Vec<String>) {
    for block in blocks.as_array().into_iter().flatten() {
        let rows = block["content"]["rows"].as_array();
        for row in rows.into_iter().flatten() {
            let cells: Vec<String> = row["cells"]
                .as_array()
                .into_iter()
                .flatten()
                .map(cell_text)
                .collect();
            if cells.iter().any(|cell| !cell.is_empty()) {
                out.push(cells.join(" | "));
            }
        }
        if let Some(text) = inline_text(block) {
            let text = text.trim();
            if !text.is_empty() {
                out.push(text.to_owned());
            }
        }
        collect_reading(&block["children"], out);
    }
}

/// A cell is an object with runs or, in older pages, the runs themselves.
fn cell_text(cell: &Value) -> String {
    let text = if cell.is_array() {
        inline_text(&json!({ "content": cell }))
    } else {
        inline_text(cell)
    };
    text.unwrap_or_default().trim().to_owned()
}

/// The page's text as search reads it (`content_text`), white space collapsed.
#[must_use]
pub fn search_text(blocks: &Value) -> String {
    reading_lines(blocks)
        .iter()
        .flat_map(|line| line.split_whitespace())
        .filter(|word| *word != "|")
        .collect::<Vec<_>>()
        .join(" ")
}

/// Puts `after` in the place of the first line that says `before`. False when
/// no line does.
pub fn replace_line(blocks: &mut Value, before: &str, after: &str) -> bool {
    let before = before.trim();
    if before.is_empty() {
        return false;
    }
    for block in blocks.as_array_mut().into_iter().flatten() {
        if inline_text(block).is_some_and(|text| text.trim() == before) {
            rewrite(block, after.trim());
            return true;
        }
        if let Some(children) = block.get_mut("children")
            && replace_line(children, before, after)
        {
            return true;
        }
    }
    false
}

/// The block says `after`. When the change falls inside one run of text the
/// other runs (bold words, links) stay as they are.
fn rewrite(block: &mut Value, after: &str) {
    let Some(runs) = block.get_mut("content").and_then(Value::as_array_mut) else {
        return;
    };
    if !splice(runs, after) {
        *runs = vec![run(after)];
    }
}

fn splice(runs: &mut [Value], after: &str) -> bool {
    let texts: Option<Vec<String>> = runs
        .iter()
        .map(|run| run.get("text").and_then(Value::as_str).map(str::to_owned))
        .collect();
    let Some(texts) = texts else { return false };
    let before: Vec<char> = texts.concat().chars().collect();
    let after: Vec<char> = after.chars().collect();
    let start = before
        .iter()
        .zip(&after)
        .take_while(|(a, b)| a == b)
        .count();
    let end = before[start..]
        .iter()
        .rev()
        .zip(after[start..].iter().rev())
        .take_while(|(a, b)| a == b)
        .count();
    let (from, to) = (start, before.len() - end);
    let mut at = 0;
    for (run, text) in runs.iter_mut().zip(&texts) {
        let length = text.chars().count();
        if from >= at && to <= at + length && from < at + length {
            let kept: Vec<char> = text.chars().collect();
            let changed: String = kept[..from - at]
                .iter()
                .chain(&after[start..after.len() - end])
                .chain(&kept[to - at..])
                .collect();
            run["text"] = json!(changed);
            return true;
        }
        at += length;
    }
    false
}

/// Adds a line at the end of the page, before trailing empty paragraphs. A
/// page that ends in a list gets another item.
pub fn add_line(blocks: &mut Value, text: &str) {
    if !blocks.is_array() {
        *blocks = json!([]);
    }
    let Some(list) = blocks.as_array_mut() else {
        return;
    };
    while list.last().is_some_and(is_empty_paragraph) {
        list.pop();
    }
    let kind = list
        .last()
        .and_then(|block| block["type"].as_str())
        .filter(|kind| matches!(*kind, "bulletListItem" | "numberedListItem"))
        .unwrap_or("paragraph")
        .to_owned();
    list.push(block(&kind, text.trim()));
}

fn is_empty_paragraph(block: &Value) -> bool {
    block["type"] == "paragraph"
        && inline_text(block).is_none_or(|text| text.trim().is_empty())
        && block["children"].as_array().is_none_or(Vec::is_empty)
}

/// Takes out the first line that says `text` (when it has nothing under it).
pub fn remove_line(blocks: &mut Value, text: &str) -> bool {
    let Some(list) = blocks.as_array_mut() else {
        return false;
    };
    let found = list.iter().position(|block| {
        inline_text(block).is_some_and(|line| line.trim() == text.trim())
            && block["children"].as_array().is_none_or(Vec::is_empty)
    });
    if let Some(index) = found {
        list.remove(index);
        return true;
    }
    list.iter_mut().any(|block| {
        block
            .get_mut("children")
            .is_some_and(|children| remove_line(children, text))
    })
}

fn run(text: &str) -> Value {
    json!({ "type": "text", "text": text, "styles": {} })
}

fn block(kind: &str, text: &str) -> Value {
    json!({ "type": kind, "content": [run(text)], "children": [] })
}

/// Blocks from the plain Markdown a model writes: headings, lists and
/// paragraphs. Emphasis marks are dropped, not shown.
#[must_use]
pub fn from_markdown(text: &str) -> Vec<Value> {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.chars().all(|c| matches!(c, '-' | '*' | '_')))
        .map(|line| {
            let line = line.replace("**", "").replace("__", "").replace('`', "");
            let hashes = line.chars().take_while(|c| *c == '#').count();
            if (1..=6).contains(&hashes) && line[hashes..].starts_with(' ') {
                let mut heading = block("heading", line[hashes..].trim());
                heading["props"] = json!({ "level": hashes.clamp(2, 3) });
                return heading;
            }
            if let Some(item) = ["- ", "* ", "• "]
                .iter()
                .find_map(|mark| line.strip_prefix(mark))
            {
                return block("bulletListItem", item.trim());
            }
            let digits = line.chars().take_while(char::is_ascii_digit).count();
            if (1..=3).contains(&digits)
                && let Some(item) = line[digits..]
                    .strip_prefix(". ")
                    .or_else(|| line[digits..].strip_prefix(") "))
            {
                return block("numberedListItem", item.trim());
            }
            block("paragraph", &line)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page() -> Value {
        json!([
            { "type": "heading", "props": { "level": 2 }, "content": [run("In the workshop")], "children": [] },
            { "type": "bulletListItem", "content": [run("Sawing: five days")], "children": [
                { "type": "bulletListItem", "content": [
                    run("Oiling: "),
                    { "type": "text", "text": "two", "styles": { "bold": true } },
                    run(" days"),
                ], "children": [] },
            ] },
            { "type": "image", "props": { "url": "x" } },
            { "type": "paragraph", "content": [], "children": [] },
        ])
    }

    #[test]
    fn lines_come_in_reading_order() {
        assert_eq!(
            lines(&page()),
            ["In the workshop", "Sawing: five days", "Oiling: two days"]
        );
        assert_eq!(lines(&Value::Null), Vec::<String>::new());
    }

    #[test]
    fn a_change_inside_a_run_keeps_the_others() {
        let mut blocks = page();
        assert!(replace_line(
            &mut blocks,
            "Oiling: two days",
            "Oiling: four days"
        ));
        let runs = &blocks[1]["children"][0]["content"];
        assert_eq!(runs[1]["text"], "four");
        assert_eq!(runs[1]["styles"]["bold"], true);
        assert_eq!(runs[2]["text"], " days");
        // And back again.
        assert!(replace_line(
            &mut blocks,
            "Oiling: four days",
            "Oiling: two days"
        ));
        assert_eq!(blocks, page());
    }

    #[test]
    fn a_change_over_several_runs_rewrites_the_line() {
        let mut blocks = page();
        assert!(replace_line(
            &mut blocks,
            "Oiling: two days",
            "Smoked oak takes four"
        ));
        assert_eq!(lines(&blocks)[2], "Smoked oak takes four");
        assert!(!replace_line(&mut blocks, "Oiling: two days", "x"));
        assert!(!replace_line(&mut blocks, "", "x"));
    }

    #[test]
    fn links_are_read_and_survive_as_a_line() {
        let mut blocks = json!([{ "type": "paragraph", "content": [
            run("See "),
            { "type": "link", "href": "https://a.example", "content": [run("the form")] },
        ], "children": [] }]);
        assert_eq!(lines(&blocks), ["See the form"]);
        assert!(replace_line(&mut blocks, "See the form", "See the list"));
        assert_eq!(lines(&blocks), ["See the list"]);
    }

    #[test]
    fn a_line_is_added_to_the_list_and_taken_out() {
        let mut blocks = page();
        add_line(&mut blocks, "Kees knows");
        assert_eq!(blocks[3]["type"], "paragraph");
        let mut list = json!([block("bulletListItem", "One"), block("paragraph", "")]);
        add_line(&mut list, "Two");
        assert_eq!(list[1]["type"], "bulletListItem");
        assert!(remove_line(&mut list, "One"));
        assert_eq!(lines(&list), ["Two"]);
        assert!(!remove_line(&mut list, "Three"));
        let mut none = Value::Null;
        add_line(&mut none, "First");
        assert_eq!(lines(&none), ["First"]);
    }

    #[test]
    fn a_reader_gets_the_rows_of_a_table() {
        let page = json!([
            block("paragraph", "Prices"),
            { "type": "table", "content": { "type": "tableContent", "rows": [
                { "cells": [
                    { "type": "tableCell", "content": [run("Oak")] },
                    { "type": "tableCell", "content": [run("€ 40")] },
                ] },
                { "cells": [[run("Ash")], []] },
            ] } },
        ]);
        assert_eq!(lines(&page), ["Prices"]);
        assert_eq!(reading_lines(&page), ["Prices", "Oak | € 40", "Ash | "]);
        assert_eq!(search_text(&page), "Prices Oak € 40 Ash");
    }

    #[test]
    fn markdown_becomes_blocks() {
        let blocks = from_markdown(
            "# The steps\n\n1. Measure **on site**\n2) Order\n- Oak\n---\nIt costs 2.5 days",
        );
        let kinds: Vec<&str> = blocks.iter().filter_map(|b| b["type"].as_str()).collect();
        assert_eq!(
            kinds,
            [
                "heading",
                "numberedListItem",
                "numberedListItem",
                "bulletListItem",
                "paragraph"
            ]
        );
        assert_eq!(
            lines(&Value::Array(blocks)),
            [
                "The steps",
                "Measure on site",
                "Order",
                "Oak",
                "It costs 2.5 days"
            ]
        );
    }
}
