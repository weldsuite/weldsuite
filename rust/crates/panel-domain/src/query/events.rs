//! `events`: the event explorer, a project's raw events newest first. The
//! cursor names the last event of a page (its time and id), not an offset:
//! events keep arriving on top, and an offset would show some of them twice.

use std::sync::LazyLock;

use regex::Regex;

use super::activity::scalar_properties;
use super::context::PanelQueryContext;
use super::result_range::to_resolved_range;
use super::rows::{
    PanelError, PanelSqlExecutor, PanelSqlQuery, Row, Runner, to_iso, to_nullable_text, to_text,
};
use super::scope::{ScopeOptions, ScopeUse, event_match, events_scope, scope_needs};
use super::sql::{PanelQueryError, QueryResult, int, lit};
use super::time::{ResolvedRange, resolve_range};
use crate::js;
use crate::schemas::{EventsSpec, PanelEventRow, PanelEventsResult};

/// Most events on one page (and one more, to know whether there is a next).
const MAX_EVENTS_PAGE: i64 = 100;

const COLUMNS: [&str; 23] = [
    "event_id",
    "name",
    "ts",
    "person",
    "user_id",
    "session_id",
    "url",
    "path",
    "title",
    "referrer",
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "country",
    "region",
    "city",
    "device_type",
    "browser",
    "os",
    "el_text",
    "error_message",
    "lib",
    "properties",
];

static CURSOR: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?s)^t([0-9]{1,14})_(.{1,100})$").expect("a valid pattern"));

/// The event a page ended at: its time (epoch milliseconds) and id.
fn parse_cursor(cursor: Option<&str>) -> QueryResult<Option<(i64, String)>> {
    let Some(cursor) = cursor.filter(|c| !c.is_empty()) else {
        return Ok(None);
    };
    CURSOR
        .captures(cursor)
        .and_then(|caps| Some((caps[1].parse().ok()?, caps[2].to_owned())))
        .map(Some)
        .ok_or_else(|| PanelQueryError::new("Invalid cursor"))
}

/// An instant as a `TIMESTAMP` literal to the millisecond, as events are
/// stored (a cursor to the second would skip or repeat events).
fn ts_millis(millis: i64) -> String {
    let iso = js::iso_string(millis);
    format!(
        "TIMESTAMP '{}'",
        iso.trim_end_matches('Z').replacen('T', " ", 1)
    )
}

/// The statement of one page.
pub fn events_query(
    spec: &EventsSpec,
    ctx: &PanelQueryContext,
    range: &ResolvedRange,
) -> QueryResult<PanelSqlQuery> {
    let refs: Vec<&str> = spec.events.iter().flatten().map(String::as_str).collect();
    let filters = spec.base.filters.as_slice();
    let needs = scope_needs(
        ctx,
        &ScopeUse {
            filters: &[filters],
            events: &refs,
            ..ScopeUse::default()
        },
    )?;
    let scope = events_scope(
        ctx,
        range,
        range.bounds(),
        ScopeOptions::with_needs(Some(filters), &needs),
    )?;
    let mut extra = Vec::new();
    if !refs.is_empty() {
        let any = refs
            .iter()
            .map(|r| event_match(r, ctx, range, &scope.person))
            .collect::<QueryResult<Vec<_>>>()?;
        extra.push(format!("({})", any.join(" OR ")));
    }
    if let Some(distinct_id) = spec.distinct_id.as_deref().filter(|d| !d.is_empty()) {
        extra.push(format!("{} = {}", scope.person, lit(distinct_id)?));
    }
    let cursor = spec.cursor.as_ref().and_then(|c| c.as_deref());
    if let Some((millis, event_id)) = parse_cursor(cursor)? {
        let at = ts_millis(millis);
        extra.push(format!(
            "(e.ts < {at} OR (e.ts = {at} AND e.event_id < {}))",
            lit(&event_id)?
        ));
    }
    // The person's user id: their identity's, else the event's own.
    let user_id = if ctx.has_identified_users {
        "COALESCE(i.user_id, e.user_id)"
    } else {
        "e.user_id"
    };
    let sql = format!(
        "SELECT e.event_id AS event_id, e.name AS name, e.ts AS ts, {} AS person, {user_id} AS user_id, \
         e.session_id AS session_id, e.url AS url, e.path AS path, e.title AS title, e.referrer AS referrer, \
         e.utm_source AS utm_source, e.utm_medium AS utm_medium, e.utm_campaign AS utm_campaign, \
         e.country AS country, e.region AS region, e.city AS city, e.device_type AS device_type, \
         e.browser AS browser, e.os AS os, e.el_text AS el_text, e.error_message AS error_message, \
         e.lib AS lib, e.properties AS properties \
         FROM {} {} ORDER BY e.ts DESC, e.event_id DESC LIMIT {}",
        scope.person,
        scope.from,
        scope.where_sql(&extra),
        int(spec.limit + 1, MAX_EVENTS_PAGE + 1)?
    );
    Ok(PanelSqlQuery::new("events.list", sql, &COLUMNS))
}

/// `None` for a timestamp that is no date.
fn event_row_from(row: &Row) -> Option<PanelEventRow> {
    let text = |key: &str| to_nullable_text(row.get(key));
    Some(PanelEventRow {
        event_id: to_text(row.get("event_id")),
        name: to_text(row.get("name")),
        ts: to_iso(row.get("ts"))?,
        distinct_id: to_text(row.get("person")),
        user_id: text("user_id"),
        session_id: text("session_id"),
        url: text("url"),
        path: text("path"),
        title: text("title"),
        referrer: text("referrer"),
        utm_source: text("utm_source"),
        utm_medium: text("utm_medium"),
        utm_campaign: text("utm_campaign"),
        country: text("country"),
        region: text("region"),
        city: text("city"),
        device_type: text("device_type"),
        browser: text("browser"),
        os: text("os"),
        detail: text("error_message").or_else(|| text("el_text")),
        lib: text("lib"),
        properties: scalar_properties(row.get("properties")),
    })
}

/// Runs an `events` spec: one page, and the cursor of the next.
pub async fn run_events<E: PanelSqlExecutor + ?Sized>(
    spec: &EventsSpec,
    ctx: &PanelQueryContext,
    runner: &Runner<'_, E>,
) -> Result<PanelEventsResult, PanelError> {
    let range = resolve_range(&spec.base.date_range, &spec.base.timezone, ctx)?;
    let rows = runner.run_one(events_query(spec, ctx, &range)?).await?;
    let limit = usize::try_from(spec.limit).unwrap_or(0);
    let has_more = rows.len() > limit;
    let events = rows
        .iter()
        .take(limit)
        .map(|row| {
            event_row_from(row).ok_or_else(|| PanelError::Engine("Invalid time value".into()))
        })
        .collect::<Result<Vec<_>, _>>()?;
    let next_cursor = events.last().filter(|_| has_more).and_then(|last| {
        js::parse_iso(&last.ts).map(|millis| format!("t{millis}_{}", last.event_id))
    });
    Ok(PanelEventsResult {
        range: to_resolved_range(&range, None),
        events,
        has_more: next_cursor.is_some(),
        next_cursor,
    })
}
