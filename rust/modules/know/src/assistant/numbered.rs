//! Pages as a model reads them when it may point at a line: every line has a
//! number (`p2.4`), so a proposal names a line that is there instead of
//! quoting it.

use std::fmt::Write as _;

use serde_json::Value;
use weldsuite_know_domain::content::lines;
use weldsuite_schema::tenant::knowledge_pages as pages;

use super::write::Edit;

const MAX_LINES: usize = 120;
const MAX_LINE: usize = 400;

pub(super) struct Numbered {
    pages: Vec<(pages::Model, Vec<String>)>,
}

impl Numbered {
    /// Locked pages are left out: nothing may change them.
    pub(super) fn new(found: Vec<pages::Model>) -> Self {
        Self {
            pages: found
                .into_iter()
                .filter(|page| !page.is_locked)
                .map(|page| {
                    let lines = lines(page.content_json.as_ref().unwrap_or(&Value::Null));
                    (page, lines)
                })
                .collect(),
        }
    }

    pub(super) fn is_empty(&self) -> bool {
        self.pages.is_empty()
    }

    pub(super) fn text(&self) -> String {
        if self.pages.is_empty() {
            return "(no pages)".to_owned();
        }
        let mut out = String::new();
        for (index, (page, lines)) in self.pages.iter().enumerate() {
            let number = index + 1;
            let _ = writeln!(out, "p{number} \"{}\"", page.title);
            for (at, line) in lines.iter().take(MAX_LINES).enumerate() {
                // A line that is cut can't be rewritten; it is only shown.
                let shown: String = line.chars().take(MAX_LINE).collect();
                let _ = writeln!(out, "p{number}.{} {shown}", at + 1);
            }
            out.push('\n');
        }
        out
    }

    /// The page and line of `p2.4`; the line is `None` for `p2.new`.
    pub(super) fn find(&self, reference: &str) -> Option<(&pages::Model, Option<&str>)> {
        let (page, line) = reference.trim().strip_prefix('p')?.split_once('.')?;
        let (page, lines) = self
            .pages
            .get(page.parse::<usize>().ok()?.checked_sub(1)?)?;
        if line == "new" {
            return Some((page, None));
        }
        let line = lines
            .iter()
            .take(MAX_LINES)
            .nth(line.parse::<usize>().ok()?.checked_sub(1)?)?;
        (line.chars().count() <= MAX_LINE).then_some((page, Some(line.as_str())))
    }

    /// The edit that makes the line at `reference` say `text`; `None` when
    /// there is no such line or it says that already.
    pub(super) fn edit(&self, reference: &str, text: &str) -> Option<Edit> {
        let (page, line) = self.find(reference)?;
        let text = text.trim();
        if text.is_empty() || line == Some(text) {
            return None;
        }
        Some(Edit {
            page_id: page.id.clone(),
            title: page.title.clone(),
            before: line.map(str::to_owned),
            after: Some(text.to_owned()),
        })
    }
}
