//! The help center for the default WeldAgent (ADR AGENT-018): the guides of
//! help.weldsuite.eu (`apps/web/docs/src/content`), exported to
//! `rust/catalogs/help-guides.json` by `pnpm rust:catalogs`, searched here so
//! the side panel can say where a setting is and how a feature works, with a
//! link to the guide.
//!
//! Each guide comes cut at its `##` headings; a search ranks those parts
//! (BM25 over the guide's title, the part's heading, the app and the text)
//! and gives the best ones with their link.

use std::collections::HashMap;
use std::sync::LazyLock;

use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Debug, Deserialize)]
struct Catalog {
    site: String,
    guides: Vec<Guide>,
}

#[derive(Debug, Deserialize)]
struct Guide {
    /// `/settings/activity-log`.
    path: String,
    /// The help site's sidebar section: `WeldCRM`, `Settings`.
    app: String,
    title: String,
    description: String,
    sections: Vec<Section>,
}

#[derive(Debug, Deserialize)]
struct Section {
    /// The heading's id on the page; `None` for the text before the first heading.
    id: Option<String>,
    title: Option<String>,
    /// Markdown; links to other guides are paths on the help site.
    text: String,
}

static CATALOG: LazyLock<Catalog> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../../catalogs/help-guides.json"))
        .expect("help-guides.json matches Catalog (checked by the tests)")
});

/// How many parts a search gives when the model doesn't say, and the most.
pub(super) const DEFAULT_RESULTS: usize = 4;
pub(super) const MAX_RESULTS: usize = 8;
/// The most characters of one part in a search's answer.
const SECTION_MAX_CHARS: usize = 2_500;
/// The most characters of a whole guide.
const GUIDE_MAX_CHARS: usize = 16_000;

/// One searchable part: which guide and section, and its weighted words.
struct Document {
    guide: usize,
    section: usize,
    words: HashMap<String, f64>,
    length: f64,
}

struct Index {
    documents: Vec<Document>,
    /// How many documents hold each word.
    holding: HashMap<String, usize>,
    average_length: f64,
}

static INDEX: LazyLock<Index> = LazyLock::new(|| {
    let mut documents = Vec::new();
    for (g, guide) in CATALOG.guides.iter().enumerate() {
        for (s, section) in guide.sections.iter().enumerate() {
            let mut words: HashMap<String, f64> = HashMap::new();
            let mut add = |text: &str, weight: f64| {
                for word in words_of(text) {
                    *words.entry(word).or_insert(0.0) += weight;
                }
            };
            add(&guide.title, 3.0);
            add(&guide.app, 2.0);
            add(&guide.description, if s == 0 { 1.5 } else { 0.5 });
            add(section.title.as_deref().unwrap_or_default(), 2.5);
            add(&section.text, 1.0);
            let length = words.values().sum();
            documents.push(Document {
                guide: g,
                section: s,
                words,
                length,
            });
        }
    }
    let mut holding: HashMap<String, usize> = HashMap::new();
    for document in &documents {
        for word in document.words.keys() {
            *holding.entry(word.clone()).or_insert(0) += 1;
        }
    }
    #[allow(
        clippy::cast_precision_loss,
        reason = "about a thousand parts, far inside f64's exact integers"
    )]
    let average_length =
        (documents.iter().map(|d| d.length).sum::<f64>() / documents.len().max(1) as f64).max(1.0);
    Index {
        documents,
        holding,
        average_length,
    }
});

const K1: f64 = 1.2;
const B: f64 = 0.75;

/// Words that say nothing about which guide.
const STOP_WORDS: &[&str] = &[
    "a",
    "an",
    "the",
    "of",
    "for",
    "to",
    "in",
    "on",
    "at",
    "by",
    "with",
    "and",
    "or",
    "my",
    "our",
    "from",
    "about",
    "that",
    "this",
    "which",
    "what",
    "how",
    "where",
    "when",
    "why",
    "can",
    "do",
    "does",
    "is",
    "are",
    "i",
    "me",
    "we",
    "it",
    "be",
    "want",
    "need",
    "some",
    "any",
    "there",
    "weldsuite",
    "use",
];

/// Words for the same thing, as the guides word them. A query word in a group
/// also finds the group's other words, at a lower weight.
const SYNONYMS: &[&[&str]] = &[
    &["user", "member", "teammate", "people", "seat"],
    &[
        "setting",
        "configure",
        "configuration",
        "preference",
        "adjust",
    ],
    &["permission", "role", "access", "admin", "owner"],
    &[
        "price",
        "plan",
        "billing",
        "credit",
        "subscription",
        "invoice",
    ],
    &["delete", "remove"],
    &["add", "create", "new"],
    &["change", "edit", "update"],
    &["email", "mail", "mailbox", "inbox"],
    &["contact", "person", "company", "customer"],
    &["deal", "opportunity", "pipeline"],
    &["ticket", "helpdesk", "support"],
    &["task", "project"],
    &["meeting", "call", "video"],
    &["signature", "sign", "esign"],
    &["ai", "agent", "assistant"],
    &["activity", "audit", "log"],
];

/// Lowercase words with plurals folded, split at anything not a letter or digit.
fn words_of(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(|word| stem(&word.to_lowercase()))
        .collect()
}

/// A plural's singular, roughly (`activities` `activity`, `leads` `lead`).
fn stem(word: &str) -> String {
    if word.chars().count() <= 3 {
        return word.to_owned();
    }
    if let Some(base) = word.strip_suffix("ies") {
        return format!("{base}y");
    }
    for ending in ["sses", "xes", "ches", "shes"] {
        if word.ends_with(ending) {
            return word[..word.len() - 2].to_owned();
        }
    }
    if word.ends_with('s') && !["ss", "us", "is"].iter().any(|end| word.ends_with(end)) {
        return word[..word.len() - 1].to_owned();
    }
    word.to_owned()
}

/// The query's words and the guide words they stand for, with weights.
fn query_terms(query: &str) -> Vec<(String, f64)> {
    let mut terms: Vec<(String, f64)> = Vec::new();
    let mut add = |word: String, weight: f64| match terms.iter_mut().find(|(term, _)| *term == word)
    {
        Some(existing) => existing.1 = existing.1.max(weight),
        None => terms.push((word, weight)),
    };
    for word in words_of(query) {
        if STOP_WORDS.contains(&word.as_str()) {
            continue;
        }
        for group in SYNONYMS {
            if group.iter().any(|other| stem(other) == word) {
                for other in *group {
                    add(stem(other), 0.5);
                }
            }
        }
        add(word, 1.0);
    }
    terms
}

/// The parts that fit `query` best, best first, at most `limit`.
fn rank(query: &str, limit: usize) -> Vec<&'static Document> {
    let index = &*INDEX;
    let terms = query_terms(query);
    if terms.is_empty() {
        return Vec::new();
    }
    #[allow(clippy::cast_precision_loss, reason = "as in the index")]
    let count = index.documents.len() as f64;
    let mut scored: Vec<(f64, usize)> = index
        .documents
        .iter()
        .enumerate()
        .map(|(position, document)| {
            let mut score = 0.0;
            for (term, weight) in &terms {
                let Some(&frequency) = document.words.get(term) else {
                    continue;
                };
                #[allow(clippy::cast_precision_loss, reason = "as in the index")]
                let holding = index.holding.get(term).copied().unwrap_or(0) as f64;
                let idf = (1.0 + (count - holding + 0.5) / (holding + 0.5)).ln();
                let norm = K1 * (1.0 - B + B * document.length / index.average_length);
                score += weight * idf * frequency * (K1 + 1.0) / (frequency + norm);
            }
            (score, position)
        })
        .filter(|(score, _)| *score > 0.0)
        .collect();
    scored.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
    scored
        .into_iter()
        .take(limit)
        .map(|(_, position)| &index.documents[position])
        .collect()
}

/// The guide's address on the help site, with the part's anchor.
fn url(guide: &Guide, section: Option<&Section>) -> String {
    let path = if guide.path == "/" { "" } else { &guide.path };
    match section.and_then(|section| section.id.as_deref()) {
        Some(id) => format!("{}{path}#{id}", CATALOG.site),
        None => format!("{}{path}", CATALOG.site),
    }
}

/// The text with its links to other guides made full addresses, cut to `max`
/// characters at a line.
fn readable(text: &str, max: usize) -> String {
    let text = text.replace("](/", &format!("]({}/", CATALOG.site));
    if text.chars().count() <= max {
        return text;
    }
    let head: String = text.chars().take(max).collect();
    let head = head.rfind('\n').map_or(head.as_str(), |end| &head[..end]);
    format!("{head}\n… (more in the guide: read_help_page)")
}

/// `search_help`: the parts of the guides that fit `query`, best first.
pub(super) fn search(query: &str, limit: usize) -> Value {
    let found: Vec<Value> = rank(query, limit.clamp(1, MAX_RESULTS))
        .into_iter()
        .map(|document| {
            let guide = &CATALOG.guides[document.guide];
            let section = &guide.sections[document.section];
            json!({
                "guide": guide.title,
                "section": section.title,
                "app": guide.app,
                "url": url(guide, Some(section)),
                "path": guide.path,
                "text": readable(&section.text, SECTION_MAX_CHARS),
            })
        })
        .collect();
    if found.is_empty() {
        return json!({
            "results": [],
            "note": "No guide matches. Try other words, in English: the app's name and what the user wants to do.",
        });
    }
    json!({ "results": found })
}

/// A guide's path from what the model gives: a path, or a full address,
/// with or without an anchor or a trailing slash.
fn path_of(given: &str) -> String {
    let given = given.trim();
    let given = given
        .strip_prefix(CATALOG.site.as_str())
        .unwrap_or(given)
        .split(['#', '?'])
        .next()
        .unwrap_or_default()
        .trim_end_matches('/');
    if given.starts_with('/') {
        given.to_owned()
    } else {
        format!("/{given}")
    }
}

/// `read_help_page`: a whole guide, its parts under their headings.
pub(super) fn read(path: &str) -> Result<Value, String> {
    let path = path_of(path);
    let Some(guide) = CATALOG.guides.iter().find(|guide| guide.path == path) else {
        return Err(format!(
            "No guide is at {path}. Find guides with search_help and use the path it gives."
        ));
    };
    let text = guide
        .sections
        .iter()
        .map(|section| match &section.title {
            Some(title) => format!("## {title}\n\n{}", section.text),
            None => section.text.clone(),
        })
        .collect::<Vec<_>>()
        .join("\n\n");
    Ok(json!({
        "guide": guide.title,
        "app": guide.app,
        "description": guide.description,
        "url": url(guide, None),
        "text": readable(&text, GUIDE_MAX_CHARS),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn top_paths(query: &str, limit: usize) -> Vec<String> {
        rank(query, limit)
            .into_iter()
            .map(|d| CATALOG.guides[d.guide].path.clone())
            .collect()
    }

    #[test]
    fn the_catalog_has_the_help_site_s_guides() {
        assert!(CATALOG.site.starts_with("https://"));
        assert!(CATALOG.guides.len() > 100);
        for guide in &CATALOG.guides {
            assert!(guide.path.starts_with('/'), "{}", guide.path);
            assert!(!guide.title.is_empty(), "{}", guide.path);
            assert!(!guide.sections.is_empty(), "{}", guide.path);
            for section in &guide.sections {
                assert!(
                    !section.text.contains("{%"),
                    "{}: a Markdoc tag",
                    guide.path
                );
            }
        }
        assert!(CATALOG.guides.iter().any(|guide| guide.path == "/"));
    }

    #[test]
    fn everyday_questions_find_their_guide() {
        for (query, app) in [
            ("invite a teammate to the workspace", "Settings"),
            ("send a document for electronic signature", "WeldSign"),
            ("who changed this record activity log", "Settings"),
            ("connect an email account", "WeldMail"),
        ] {
            let apps: Vec<&str> = rank(query, 3)
                .into_iter()
                .map(|d| CATALOG.guides[d.guide].app.as_str())
                .collect();
            assert!(apps.contains(&app), "{query}: {apps:?}");
        }
        assert!(top_paths("the of a", 3).is_empty());
        assert!(top_paths("xyzzy plugh", 3).is_empty());
    }

    #[test]
    fn a_result_links_to_its_part_of_the_guide() {
        let found = search("activity log streaming splunk", 2);
        let first = &found["results"][0];
        assert_eq!(first["path"], "/settings/activity-log");
        let url = first["url"].as_str().unwrap_or_default();
        assert!(url.starts_with(&format!("{}/settings/activity-log#", CATALOG.site)));
        assert!(search("xyzzy", 3)["note"].is_string());
    }

    #[test]
    fn a_guide_is_read_by_its_path_or_its_address() {
        let by_path = read("/settings/activity-log").ok().unwrap_or_default();
        assert_eq!(by_path["guide"], "Activity log");
        let text = by_path["text"].as_str().unwrap_or_default();
        assert!(text.contains("## "));
        // Links to other guides are full addresses.
        assert!(!text.contains("](/"));
        for given in [
            "settings/activity-log",
            "/settings/activity-log/",
            "https://help.weldsuite.eu/settings/activity-log#log-streaming",
        ] {
            assert_eq!(
                read(given).ok().unwrap_or_default()["guide"],
                "Activity log"
            );
        }
        assert!(read("/nope").is_err());
        assert_eq!(path_of("https://help.weldsuite.eu/"), "/");
    }

    #[test]
    fn plurals_fold_and_synonyms_widen() {
        assert_eq!(stem("settings"), "setting");
        assert_eq!(stem("activities"), "activity");
        let terms = query_terms("adjust members");
        assert!(terms.iter().any(|(t, w)| t == "user" && *w < 1.0));
        assert!(terms.iter().any(|(t, w)| t == "setting" && *w < 1.0));
        assert!(
            terms
                .iter()
                .any(|(t, w)| t == "member" && (*w - 1.0).abs() < f64::EPSILON)
        );
    }
}
