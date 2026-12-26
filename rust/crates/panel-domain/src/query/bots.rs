//! `bots`: the visits filtered out as bots' (ADR PANEL-018), most recent
//! first, with why, and how many there were of each kind.
//!
//! Read from `bot_events_v1`, which holds nothing but bots' events, so it
//! needs none of the joins and exclusions of [`super::scope`] except the
//! erased ids. A visit is a session, or for a visitor without consent
//! everything of one day (the id they get lasts that long).

use super::context::PanelQueryContext;
use super::result_range::to_resolved_range;
use super::rows::{
    PanelError, PanelSqlExecutor, PanelSqlQuery, Row, Runner, to_iso, to_nullable_text, to_number,
    to_text,
};
use super::scope::{bot_events_table, only_erased, scope_conds};
use super::sql::{QueryResult, in_list, int, lit, parse_time_cursor, ts, ts_millis};
use super::time::{ResolvedRange, resolve_range};
use crate::js;
use crate::schemas::{BotsSpec, PanelBotReasonCount, PanelBotVisit, PanelBotsResult};

const MAX_VISITS_PAGE: i64 = 100;
/// The session, else the visitor.
const VISIT: &str = "COALESCE(b.session_id, b.anon_id)";

const VISIT_COLUMNS: [&str; 16] = [
    "visit",
    "session_id",
    "visitor",
    "user_id",
    "reason",
    "bot_name",
    "host",
    "entry_path",
    "country",
    "device_type",
    "browser",
    "os",
    "events",
    "pageviews",
    "started",
    "last_seen",
];

/// The project's bot events in the range.
fn conds(ctx: &PanelQueryContext, range: &ResolvedRange) -> QueryResult<Vec<String>> {
    let bounds = range.bounds();
    let mut conds = scope_conds(ctx, "b.")?;
    conds.push(format!("b.ts >= {}", ts(bounds.from)));
    conds.push(format!("b.ts < {}", ts(bounds.to)));
    let erased = only_erased(ctx)?;
    if !erased.is_empty() {
        let list = in_list(&erased)?;
        conds.push(format!("b.anon_id NOT IN {list}"));
        conds.push(format!("b.distinct_id NOT IN {list}"));
        conds.push(format!("COALESCE(b.user_id, '') NOT IN {list}"));
    }
    Ok(conds)
}

/// One page of visits.
fn visits_query(
    spec: &BotsSpec,
    ctx: &PanelQueryContext,
    range: &ResolvedRange,
) -> QueryResult<PanelSqlQuery> {
    let mut conds = conds(ctx, range)?;
    if let Some(reason) = spec.reason {
        conds.push(format!("b.reason = {}", lit(reason.as_str())?));
    }
    let after = parse_time_cursor(spec.cursor.as_ref().and_then(|c| c.as_deref()))?;
    let having = match after {
        Some((millis, visit)) => {
            let at = ts_millis(millis);
            format!(
                " HAVING (MAX(b.ts) < {at} OR (MAX(b.ts) = {at} AND {VISIT} < {}))",
                lit(&visit)?
            )
        }
        None => String::new(),
    };
    let latest = |column: &str| format!("LAST_VALUE(b.{column} ORDER BY b.ts, b.event_id)");
    let sql = format!(
        "SELECT {VISIT} AS visit, MAX(b.session_id) AS session_id, MAX(b.anon_id) AS visitor, \
         MAX(b.user_id) AS user_id, {} AS reason, MAX(b.bot_name) AS bot_name, {} AS host, \
         FIRST_VALUE(b.path ORDER BY b.ts, b.event_id) AS entry_path, MAX(b.country) AS country, \
         MAX(b.device_type) AS device_type, MAX(b.browser) AS browser, MAX(b.os) AS os, \
         COUNT(*) AS events, SUM(CASE WHEN b.name = '$pageview' THEN 1 ELSE 0 END) AS pageviews, \
         MIN(b.ts) AS started, MAX(b.ts) AS last_seen \
         FROM {} b WHERE {} GROUP BY {VISIT}{having} ORDER BY last_seen DESC, visit DESC LIMIT {}",
        latest("reason"),
        latest("host"),
        bot_events_table(),
        conds.join(" AND "),
        int(spec.limit + 1, MAX_VISITS_PAGE + 1)?
    );
    Ok(PanelSqlQuery::new("bots.visits", sql, &VISIT_COLUMNS))
}

/// How many visits and events each reason took, whatever the page shows.
fn reasons_query(ctx: &PanelQueryContext, range: &ResolvedRange) -> QueryResult<PanelSqlQuery> {
    let sql = format!(
        "SELECT b.reason AS reason, COUNT(DISTINCT {VISIT}) AS visits, COUNT(*) AS events \
         FROM {} b WHERE {} GROUP BY b.reason ORDER BY visits DESC, reason",
        bot_events_table(),
        conds(ctx, range)?.join(" AND ")
    );
    Ok(PanelSqlQuery::new(
        "bots.reasons",
        sql,
        &["reason", "visits", "events"],
    ))
}

/// `None` for a timestamp that is no date.
fn visit_from(row: &Row) -> Option<PanelBotVisit> {
    let text = |key: &str| to_nullable_text(row.get(key));
    let visitor = to_text(row.get("visitor"));
    Some(PanelBotVisit {
        id: to_text(row.get("visit")),
        session_id: text("session_id"),
        user_id: text("user_id"),
        lasting: !visitor.starts_with("ck_"),
        visitor_id: visitor,
        reason: to_text(row.get("reason")),
        bot_name: text("bot_name"),
        host: text("host"),
        entry_path: text("entry_path"),
        country: text("country"),
        device_type: text("device_type"),
        browser: text("browser"),
        os: text("os"),
        events: to_number(row.get("events")),
        pageviews: to_number(row.get("pageviews")),
        started_at: to_iso(row.get("started"))?,
        last_seen_at: to_iso(row.get("last_seen"))?,
    })
}

/// Runs a `bots` spec: one page, the cursor of the next and the counts.
pub async fn run_bots<E: PanelSqlExecutor + ?Sized>(
    spec: &BotsSpec,
    ctx: &PanelQueryContext,
    runner: &Runner<'_, E>,
) -> Result<PanelBotsResult, PanelError> {
    let range = resolve_range(&spec.date_range, &spec.timezone, ctx)?;
    let queries = [
        visits_query(spec, ctx, &range)?,
        reasons_query(ctx, &range)?,
    ];
    let answers = runner.run(&queries).await?;
    let rows = answers.first().map_or(&[][..], Vec::as_slice);
    let reasons = answers.get(1).map_or(&[][..], Vec::as_slice);
    let limit = usize::try_from(spec.limit).unwrap_or(0);
    let visits = rows
        .iter()
        .take(limit)
        .map(|row| visit_from(row).ok_or_else(|| PanelError::Engine("Invalid time value".into())))
        .collect::<Result<Vec<_>, _>>()?;
    let next_cursor = visits
        .last()
        .filter(|_| rows.len() > limit)
        .and_then(|last| {
            js::parse_iso(&last.last_seen_at).map(|millis| format!("t{millis}_{}", last.id))
        });
    Ok(PanelBotsResult {
        range: to_resolved_range(&range, None),
        reasons: reasons
            .iter()
            .map(|row| PanelBotReasonCount {
                reason: to_text(row.get("reason")),
                visits: to_number(row.get("visits")),
                events: to_number(row.get("events")),
            })
            .collect(),
        visits,
        has_more: next_cursor.is_some(),
        next_cursor,
    })
}
