//! Finding tools by what they do: compact mode's `search_tools` and
//! `run_code`'s `weld.search` ([`crate::compact`], ADR API-020).
//!
//! The index is the member's own tool list, the one `tools/list` gives at
//! `/mcp/full`: the house tools their role may use and this server serves,
//! then their WeldApps tools. Ranking is BM25 over each tool's name, title,
//! description and app, with plurals folded and everyday words
//! ("contact", "deal", "find") mapped to the catalog's.

use std::collections::HashMap;

use http::request::Parts;
use serde_json::{Map, Value, json};

use crate::annotations::runs_when_asked;
use crate::call::is_read_only;
use crate::catalog::{Tool, catalog};
use crate::permissions::can_use_scope;
use crate::rpc::grants_of;
use crate::{McpSession, McpState, user_apps};

/// How many tools a search gives when the caller doesn't say.
pub(crate) const DEFAULT_LIMIT: usize = 8;
/// The most a search gives.
pub(crate) const MAX_LIMIT: usize = 20;

/// A tool the member can call.
#[derive(Debug, Clone)]
pub(crate) struct Entry {
    /// As `tools/list` gives it.
    pub(crate) definition: Value,
    /// Its permission scope (`leads:read`), or the WeldApps scope.
    scope: String,
    /// Whether `WeldAgent` makes this change without asking the person to
    /// confirm first ([`runs_when_asked`]).
    pub(crate) runs_when_asked: bool,
}

impl Entry {
    fn house(tool: &Tool) -> Self {
        Self {
            definition: tool.definition.clone(),
            scope: tool.scope.clone(),
            runs_when_asked: runs_when_asked(
                &tool.name,
                &tool.method,
                &tool.definition["annotations"],
            ),
        }
    }

    fn text(&self, key: &str) -> &str {
        self.definition
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or_default()
    }

    pub(crate) fn name(&self) -> &str {
        self.text("name")
    }

    /// Whether it only reads: its `readOnlyHint`, which every house tool
    /// sets from its HTTP method and every WeldApps tool from its action's.
    pub(crate) fn read_only(&self) -> bool {
        is_read_only(&self.definition)
    }

    /// What a search shows: the name, whether it reads or writes, what it
    /// does and its input schema, without what only clients need.
    pub(crate) fn summary(&self) -> Value {
        let mut schema = self
            .definition
            .get("inputSchema")
            .cloned()
            .unwrap_or_else(|| json!({ "type": "object" }));
        if let Some(object) = schema.as_object_mut() {
            object.remove("$schema");
            if object.get("additionalProperties") == Some(&Value::Bool(false)) {
                object.remove("additionalProperties");
            }
        }
        json!({
            "name": self.name(),
            "access": if self.read_only() { "read" } else { "write" },
            "description": self.text("description"),
            "inputSchema": schema,
        })
    }
}

/// The tools the member can call, in `tools/list`'s order.
pub(crate) async fn available(state: &McpState, session: &McpSession, parts: &Parts) -> Vec<Entry> {
    let grants = grants_of(session);
    let mut entries = Vec::new();
    for tool in &catalog().tools {
        if can_use_scope(&grants, &tool.scope) && state.serves(tool).await {
            entries.push(Entry::house(tool));
        }
    }
    if can_use_scope(&grants, user_apps::SCOPE) {
        for tool in user_apps::registered(state, session, parts).await {
            entries.push(Entry {
                definition: tool.definition(),
                scope: user_apps::SCOPE.to_owned(),
                runs_when_asked: tool.updates(),
            });
        }
    }
    entries
}

/// One tool the member can call, by its exact name.
pub(crate) async fn find(
    state: &McpState,
    session: &McpSession,
    parts: &Parts,
    name: &str,
) -> Option<Entry> {
    let grants = grants_of(session);
    if let Some(tool) = catalog().tool(name) {
        return (can_use_scope(&grants, &tool.scope) && state.serves(tool).await)
            .then(|| Entry::house(tool));
    }
    available(state, session, parts)
        .await
        .into_iter()
        .find(|entry| entry.name() == name)
}

/// The tools that fit `query` best, at most `limit`, best first.
pub(crate) fn search<'a>(entries: &'a [Entry], query: &str, limit: usize) -> Vec<&'a Entry> {
    let exact = query.trim().to_lowercase().replace([' ', '-'], "_");
    let terms = query_terms(query);
    if terms.is_empty() {
        return Vec::new();
    }
    let documents: Vec<HashMap<String, f64>> = entries.iter().map(document).collect();
    let lengths: Vec<f64> = documents.iter().map(|doc| doc.values().sum()).collect();
    #[allow(
        clippy::cast_precision_loss,
        reason = "a few hundred tools, far inside f64's exact integers"
    )]
    let count = entries.len() as f64;
    let average = (lengths.iter().sum::<f64>() / count.max(1.0)).max(1.0);
    let mut scored: Vec<(f64, usize)> = documents
        .iter()
        .enumerate()
        .map(|(index, doc)| {
            let mut score = 0.0;
            for (term, weight) in &terms {
                let Some(&frequency) = doc.get(term) else {
                    continue;
                };
                #[allow(clippy::cast_precision_loss, reason = "as above")]
                let holding = documents.iter().filter(|d| d.contains_key(term)).count() as f64;
                let idf = (1.0 + (count - holding + 0.5) / (holding + 0.5)).ln();
                let norm = K1 * (1.0 - B + B * lengths[index] / average);
                score += weight * idf * frequency * (K1 + 1.0) / (frequency + norm);
            }
            if entries[index].name() == exact {
                score += 100.0;
            }
            (score, index)
        })
        .filter(|(score, _)| *score > 0.0)
        .collect();
    // Best first; the catalog's order among equals.
    scored.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
    scored
        .into_iter()
        .take(limit)
        .map(|(_, index)| &entries[index])
        .collect()
}

const K1: f64 = 1.2;
const B: f64 = 0.75;

/// A tool's words, weighted by where they stand.
fn document(entry: &Entry) -> HashMap<String, f64> {
    let mut words: HashMap<String, f64> = HashMap::new();
    let mut add = |text: &str, weight: f64| {
        for word in words_of(text) {
            *words.entry(word).or_insert(0.0) += weight;
        }
    };
    add(entry.name(), 3.0);
    add(entry.text("title"), 2.0);
    add(entry.text("description"), 1.0);
    add(app_words(&entry.scope), 1.0);
    words
}

/// The query's words and the catalog words they stand for, with weights.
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
            if group.contains(&word.as_str()) {
                for other in *group {
                    add(stem(other), 0.6);
                }
            }
        }
        add(word, 1.0);
    }
    terms
}

/// Lowercase words, split at anything not a letter or digit (`_` too), with
/// plurals folded.
fn words_of(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(|word| stem(&word.to_lowercase()))
        .collect()
}

/// A plural's singular, roughly: `activities` `activity`, `searches`
/// `search`, `leads` `lead`; short words, `-ss`, `-us` and `-is` stay.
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

/// Words that say nothing about which tool.
const STOP_WORDS: &[&str] = &[
    "a", "an", "the", "of", "for", "to", "in", "on", "at", "by", "with", "and", "or", "my", "our",
    "all", "from", "about", "that", "this", "which", "what", "how", "i", "me", "we", "it", "be",
    "want", "need", "some", "any",
];

/// Words for the same thing, in their singular. A query word in a group
/// also finds the group's other words, at a lower weight.
const SYNONYMS: &[&[&str]] = &[
    &["contact", "person", "people", "individual"],
    &[
        "customer",
        "company",
        "client",
        "organization",
        "organisation",
        "business",
    ],
    &["deal", "opportunity"],
    &["lead", "prospect"],
    &["email", "mail", "inbox", "e"],
    &["ticket", "helpdesk", "support", "desk"],
    &["task", "todo", "issue", "card"],
    &["meeting", "event", "appointment", "calendar"],
    &["article", "page", "wiki", "knowledge", "doc", "brain"],
    &["file", "drive", "attachment", "folder"],
    &["chat", "channel", "dm"],
    &["domain", "dns", "website"],
    &["time", "hour", "timesheet"],
    &["post", "social", "tweet"],
    &["analytic", "metric", "report", "stat", "panel"],
    &["presentation", "slide", "deck"],
    &["bookkeeping", "accounting", "books", "ledger", "finance"],
    &["profit", "revenue", "earn", "sales", "income", "made"],
    &["cost", "expense", "spend", "spent"],
    &["unpaid", "owe", "overdue", "outstanding", "late"],
    &["bill", "purchase", "supplier"],
    &["stock", "inventory", "warehouse"],
    &["shop", "store", "webshop", "commerce"],
    &["discount", "offer", "sale"],
    &["vat", "tax", "btw"],
    &[
        "find", "search", "list", "lookup", "look", "query", "show", "get", "fetch", "read",
    ],
    &["add", "new", "create", "make"],
    &[
        "edit", "change", "modify", "update", "set", "rename", "move",
    ],
    &["remove", "delete", "erase", "drop"],
];

/// The app a scope belongs to, as words a query may name it by.
fn app_words(scope: &str) -> &'static str {
    let resource = scope.split(':').next().unwrap_or_default();
    match resource {
        "contacts" | "customers" | "leads" | "opportunities" | "activities" | "pipelines"
        | "pipeline_stages" | "quotes" => "crm weldcrm sales",
        "tickets" | "articles" | "conversations" => "desk welddesk helpdesk support",
        "knowledge" => "know weldknow wiki",
        "projects" | "tasks" | "task_comments" | "task_tags" | "sprints" | "milestones"
        | "goals" | "project_documents" | "project_files" | "project_labels"
        | "project_members" | "project_messages" | "project_sheets" | "time_entries" => {
            "flow weldflow project"
        }
        "whiteboards" => "board weldboard",
        "calendars" | "calendar_events" => "weldcalendar agenda",
        "files" | "folders" | "drive" => "welddrive",
        "settings" => "workspace member team",
        "webhooks" | "workflows" => "connect weldconnect automation",
        "domains" | "dns" => "host weldhost",
        "presentations" => "weldslides",
        "messages" => "weldchat chat",
        "banking" | "invoices" | "bills" | "reports" | "accounts" | "entities" => {
            "books weldbooks accounting bookkeeping"
        }
        "inventory" | "picklists" | "purchase_orders" | "suppliers" | "warehouses" => {
            "stash weldstash warehouse stock"
        }
        "orders" | "products" | "discounts" => "commerce weldcommerce shop webshop",
        "panel" => "weldpanel product analytics",
        "analytics" => "weldinsights insights kpi dashboard numbers crm mail stash forms sign",
        "merge_security" => "merge weldmerge security code",
        "user-apps" => "app weldapps",
        other if other.starts_with("mail_") => "weldmail email",
        other if other.starts_with("channel") || other.starts_with("chat_") => "weldchat",
        other if other.starts_with("social_") => "weldsocial",
        other if other.starts_with("reach_") => "weldreach outreach cold",
        other if other.starts_with("bound_") => "weldbound newsletter marketing",
        _ => "",
    }
}

/// `search_tools`' and `weld.search`'s arguments: a query or exact names,
/// and how many.
pub(crate) struct Request {
    pub(crate) query: String,
    pub(crate) names: Vec<String>,
    pub(crate) limit: usize,
}

impl Request {
    pub(crate) fn from_arguments(arguments: &Map<String, Value>) -> Self {
        let limit = arguments
            .get("limit")
            .and_then(Value::as_u64)
            .and_then(|limit| usize::try_from(limit).ok())
            .unwrap_or(DEFAULT_LIMIT)
            .clamp(1, MAX_LIMIT);
        Self {
            query: arguments
                .get("query")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned(),
            names: arguments
                .get("names")
                .and_then(Value::as_array)
                .map(|names| {
                    names
                        .iter()
                        .filter_map(Value::as_str)
                        .map(str::to_owned)
                        .collect()
                })
                .unwrap_or_default(),
            limit,
        }
    }

    /// The tools asked for: the named ones in the order named, then the
    /// query's best. `missing`: names no tool has.
    pub(crate) fn answer<'a>(&self, entries: &'a [Entry]) -> (Vec<&'a Entry>, Vec<String>) {
        let mut found: Vec<&Entry> = Vec::new();
        let mut missing = Vec::new();
        for name in &self.names {
            match entries.iter().find(|entry| entry.name() == name) {
                Some(entry) => found.push(entry),
                None => missing.push(name.clone()),
            }
        }
        if !self.query.trim().is_empty() {
            for entry in search(entries, &self.query, self.limit) {
                if !found.iter().any(|seen| seen.name() == entry.name()) {
                    found.push(entry);
                }
            }
        }
        (found, missing)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every house tool, as a member with every permission sees them.
    fn everything() -> Vec<Entry> {
        catalog().tools.iter().map(Entry::house).collect()
    }

    fn top(query: &str, limit: usize) -> Vec<String> {
        let entries = everything();
        search(&entries, query, limit)
            .into_iter()
            .map(|entry| entry.name().to_owned())
            .collect()
    }

    #[test]
    fn plurals_fold() {
        assert_eq!(stem("activities"), "activity");
        assert_eq!(stem("searches"), "search");
        assert_eq!(stem("leads"), "lead");
        assert_eq!(stem("status"), "status");
        assert_eq!(stem("address"), "address");
        assert_eq!(stem("dns"), "dns");
    }

    #[test]
    fn everyday_words_find_the_catalog_s_tools() {
        for (query, expected) in [
            ("search leads", "search_leads"),
            ("find a contact by email", "search_contacts"),
            ("open deals", "search_opportunities"),
            ("create a task", "create_task"),
            ("delete dns record", "delete_dns_record"),
            ("calendar events this week", "search_calendar_events"),
            ("open a support ticket", "create_ticket"),
        ] {
            let found = top(query, 5);
            assert!(
                found.iter().any(|name| name == expected),
                "{query}: {found:?}"
            );
        }
    }

    #[test]
    fn an_exact_name_comes_first() {
        assert_eq!(
            top("get_lead", 3).first().map(String::as_str),
            Some("get_lead")
        );
    }

    #[test]
    fn nothing_is_found_for_nothing() {
        let none: Vec<String> = Vec::new();
        assert_eq!(top("", 5), none);
        assert_eq!(top("the of a", 5), none);
        assert_eq!(top("xyzzy plugh", 5), none);
    }

    #[test]
    fn a_summary_says_read_or_write_and_drops_client_fields() {
        let entries = everything();
        let request = Request {
            query: String::new(),
            names: vec![
                "search_leads".to_owned(),
                "delete_lead".to_owned(),
                "nope".to_owned(),
            ],
            limit: DEFAULT_LIMIT,
        };
        let (found, missing) = request.answer(&entries);
        assert_eq!(missing, vec!["nope".to_owned()]);
        let summaries: Vec<Value> = found.iter().map(|entry| entry.summary()).collect();
        assert_eq!(summaries[0]["name"], "search_leads");
        assert_eq!(summaries[0]["access"], "read");
        assert_eq!(summaries[1]["access"], "write");
        assert!(summaries[0]["inputSchema"].get("$schema").is_none());
        assert!(summaries[0].get("annotations").is_none());
    }
}
