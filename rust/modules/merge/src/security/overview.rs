//! `GET /security/overview`: open findings by severity and kind, the scanned
//! repositories ranked by risk, SLA breaches, a 30-day trend and what the
//! install can scan.
//!
//! Owner: agent C (merge backend core).

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

use axum::Router;
use axum::extract::{RawQuery, State};
use axum::response::IntoResponse;
use axum::routing::get;
use sea_orm::sea_query::{Asterisk, Expr, Func};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use time::{Date, OffsetDateTime};
use weldsuite_catalogs::permission_keys::MERGE_SECURITY_READ;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::Data;
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{merge_findings, merge_repositories, merge_scans};

use super::dto::{finding_dto, query_text, ref_of, repository_ref, repository_refs, scan_summary};
use super::matching;
use super::model::finding_status;
use crate::db::{Row, json_row, now_at, text};
use crate::{Answer, Caller, MergeState, validate_query};

/// Breaches listed in the overview.
const BREACHES_SHOWN: u64 = 20;
/// Days the trend covers.
const TREND_DAYS: i64 = 30;

/// This part's routes, relative to `/api/merge`.
pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<MergeState>
where
    Q: PermissionQueries + 'static,
{
    Router::new().route(
        "/security/overview",
        get(overview).route_layer(gate.require([MERGE_SECURITY_READ])),
    )
}

// ── Aggregation (pure) ──────────────────────────────────────────────────────

/// Findings per severity.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Severities {
    critical: i64,
    high: i64,
    medium: i64,
    low: i64,
    unknown: i64,
}

impl Severities {
    pub(crate) fn add(&mut self, severity: &str, count: i64) {
        match severity {
            "critical" => self.critical += count,
            "high" => self.high += count,
            "medium" => self.medium += count,
            "low" => self.low += count,
            _ => self.unknown += count,
        }
    }

    pub(crate) fn total(self) -> i64 {
        self.critical + self.high + self.medium + self.low + self.unknown
    }

    fn json(self) -> Value {
        json!({
            "critical": self.critical,
            "high": self.high,
            "medium": self.medium,
            "low": self.low,
            "unknown": self.unknown,
        })
    }
}

/// What a repository's open findings add up to.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(crate) struct RepositoryTotals {
    severities: Severities,
    known_exploited: i64,
}

/// `(repository, severity, knownExploited, count)` rows into per-repository
/// totals.
pub(crate) fn repository_totals(
    rows: &[(String, String, bool, i64)],
) -> HashMap<String, RepositoryTotals> {
    let mut totals: HashMap<String, RepositoryTotals> = HashMap::new();
    for (repository, severity, known, count) in rows {
        let entry = totals.entry(repository.clone()).or_default();
        entry.severities.add(severity, *count);
        if *known {
            entry.known_exploited += *count;
        }
    }
    totals
}

/// `(kind, severity, count)` rows into the per-kind breakdown and the total.
pub(crate) fn kind_totals(
    rows: &[(String, String, i64)],
) -> (BTreeMap<String, Severities>, Severities) {
    let mut by_kind: BTreeMap<String, Severities> = BTreeMap::new();
    let mut all = Severities::default();
    for (kind, severity, count) in rows {
        by_kind
            .entry(kind.clone())
            .or_default()
            .add(severity, *count);
        all.add(severity, *count);
    }
    (by_kind, all)
}

/// `YYYY-MM-DD`.
pub(crate) fn day_key(date: Date) -> String {
    format!(
        "{:04}-{:02}-{:02}",
        date.year(),
        u8::from(date.month()),
        date.day()
    )
}

/// The last [`TREND_DAYS`] days up to `today`, oldest first, zero where
/// nothing happened.
pub(crate) fn trend(
    today: Date,
    opened: &HashMap<String, i64>,
    fixed: &HashMap<String, i64>,
) -> Vec<Value> {
    (0..TREND_DAYS)
        .rev()
        .filter_map(|ago| today.checked_sub(time::Duration::days(ago)))
        .map(|date| {
            let key = day_key(date);
            json!({
                "date": key,
                "opened": opened.get(&key).copied().unwrap_or(0),
                "fixed": fixed.get(&key).copied().unwrap_or(0),
            })
        })
        .collect()
}

/// Repositories by critical, then high, then name.
pub(crate) fn rank_repositories(entries: &mut [(Value, RepositoryTotals)]) {
    entries.sort_by(|(a, left), (b, right)| {
        right
            .severities
            .critical
            .cmp(&left.severities.critical)
            .then(right.severities.high.cmp(&left.severities.high))
            .then_with(|| {
                let name = |entry: &Value| {
                    entry["repository"]["fullName"]
                        .as_str()
                        .unwrap_or("")
                        .to_owned()
                };
                name(a).cmp(&name(b))
            })
    });
}

// ── Queries ─────────────────────────────────────────────────────────────────

fn count() -> sea_orm::sea_query::SimpleExpr {
    Expr::from(Func::count(Expr::col(Asterisk)))
}

fn open_findings(repository: Option<&str>) -> sea_orm::Select<merge_findings::Entity> {
    use merge_findings::Column;
    let mut select = merge_findings::Entity::find()
        .filter(Column::Status.eq(finding_status::OPEN))
        .filter(Column::DeletedAt.is_null());
    if let Some(repository) = repository {
        select = select.filter(Column::RepositoryId.eq(repository));
    }
    select
}

async fn by_day(
    db: &PgPool,
    column: &str,
    since: OffsetDateTime,
    repository: Option<&str>,
) -> Result<HashMap<String, i64>, DbErr> {
    use merge_findings::Column;
    let day = Expr::cust(format!(
        "to_char(\"{column}\" AT TIME ZONE 'UTC', 'YYYY-MM-DD')"
    ));
    let timestamp = if column == "fixed_at" {
        Column::FixedAt
    } else {
        Column::FirstSeenAt
    };
    let mut select = merge_findings::Entity::find()
        .select_only()
        .column_as(day.clone(), "day")
        .column_as(count(), "n")
        .filter(timestamp.gte(since))
        .filter(Column::DeletedAt.is_null());
    if let Some(repository) = repository {
        select = select.filter(Column::RepositoryId.eq(repository));
    }
    let rows: Vec<(String, i64)> = select.group_by(day).into_tuple().all(&orm(db)).await?;
    Ok(rows.into_iter().collect())
}

async fn last_scans(db: &PgPool, ids: &[String]) -> Result<HashMap<String, Value>, DbErr> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows = merge_scans::Entity::find()
        .filter(merge_scans::Column::Id.is_in(ids.iter().cloned()))
        .all(&orm(db))
        .await?;
    let mut out = HashMap::new();
    for row in rows {
        let row = json_row(serde_json::to_value(row))?;
        out.insert(text(&row, "id").to_owned(), scan_summary(&row));
    }
    Ok(out)
}

/// `GET /security/overview`.
async fn overview(
    State(state): State<MergeState>,
    caller: Caller,
    RawQuery(query): RawQuery,
) -> Answer {
    use merge_findings::Column;
    let repository_filter = validate_query(query.as_deref(), |issues, fields| {
        query_text(issues, fields, "repositoryId")
    })?;
    let filter = repository_filter.as_deref();
    let db = &caller.db;
    let conn = orm(db);
    let (_, now) = now_at();

    let by_kind_rows: Vec<(String, String, i64)> = open_findings(filter)
        .select_only()
        .column(Column::Kind)
        .column(Column::Severity)
        .column_as(count(), "n")
        .group_by(Column::Kind)
        .group_by(Column::Severity)
        .into_tuple()
        .all(&conn)
        .await?;
    let (by_kind, totals) = kind_totals(&by_kind_rows);
    let repository_rows: Vec<(String, String, bool, i64)> = open_findings(filter)
        .select_only()
        .column(Column::RepositoryId)
        .column(Column::Severity)
        .column(Column::KnownExploited)
        .column_as(count(), "n")
        .group_by(Column::RepositoryId)
        .group_by(Column::Severity)
        .group_by(Column::KnownExploited)
        .into_tuple()
        .all(&conn)
        .await?;
    let per_repository = repository_totals(&repository_rows);
    let known_exploited: i64 = per_repository.values().map(|t| t.known_exploited).sum();
    let breached: i64 = open_findings(filter)
        .select_only()
        .column_as(count(), "n")
        .filter(Column::SlaDueAt.lt(now))
        .into_tuple()
        .one(&conn)
        .await?
        .unwrap_or(0);

    let mut repositories = merge_repositories::Entity::find()
        .filter(merge_repositories::Column::SecurityScan.eq(true))
        .filter(merge_repositories::Column::DeletedAt.is_null());
    if let Some(repository) = filter {
        repositories = repositories.filter(merge_repositories::Column::Id.eq(repository));
    }
    let repositories = repositories
        .all(&conn)
        .await?
        .into_iter()
        .map(|row| json_row(serde_json::to_value(row)))
        .collect::<Result<Vec<Row>, DbErr>>()?;
    let scan_ids: Vec<String> = repositories
        .iter()
        .filter_map(|row| row.get("securityLastScanId")?.as_str().map(str::to_owned))
        .collect();
    let scans = last_scans(db, &scan_ids).await?;
    let mut ranked: Vec<(Value, RepositoryTotals)> = repositories
        .iter()
        .map(|row| {
            let totals = per_repository
                .get(text(row, "id"))
                .copied()
                .unwrap_or_default();
            let last_scan = row
                .get("securityLastScanId")
                .and_then(Value::as_str)
                .and_then(|id| scans.get(id))
                .cloned()
                .unwrap_or(Value::Null);
            let entry = json!({
                "repository": repository_ref(row),
                "securityScan": true,
                "open": totals.severities.total(),
                "critical": totals.severities.critical,
                "high": totals.severities.high,
                "knownExploited": totals.known_exploited,
                "lastScan": last_scan,
            });
            (entry, totals)
        })
        .collect();
    rank_repositories(&mut ranked);

    let overdue = open_findings(filter)
        .filter(Column::SlaDueAt.lt(now))
        .order_by_desc(Column::KnownExploited)
        .order_by_desc(Column::SeverityRank)
        .order_by_asc(Column::SlaDueAt)
        .order_by_asc(Column::Id)
        .limit(BREACHES_SHOWN)
        .all(&conn)
        .await?
        .into_iter()
        .map(|row| json_row(serde_json::to_value(row)))
        .collect::<Result<Vec<Row>, DbErr>>()?;
    let ids: Vec<String> = overdue
        .iter()
        .map(|row| text(row, "repositoryId").to_owned())
        .collect();
    let refs = repository_refs(db, &ids).await?;
    let sla_overdue: Vec<Value> = overdue
        .iter()
        .map(|row| finding_dto(row, ref_of(&refs, text(row, "repositoryId"))))
        .collect();

    let since = now - time::Duration::days(TREND_DAYS);
    let opened = by_day(db, "first_seen_at", since, filter).await?;
    let fixed = by_day(db, "fixed_at", since, filter).await?;

    let scanned = scanned_count(db).await?;
    let scanning = scanning(&state, scanned).await;
    let body = json!({
        "totals": {
            "open": totals.total(),
            "critical": totals.critical,
            "high": totals.high,
            "medium": totals.medium,
            "low": totals.low,
            "unknown": totals.unknown,
            "knownExploited": known_exploited,
            "slaBreached": breached,
        },
        "byKind": by_kind
            .into_iter()
            .map(|(kind, severities)| (kind, severities.json()))
            .collect::<serde_json::Map<_, _>>(),
        "repositories": ranked.into_iter().map(|(entry, _)| entry).collect::<Vec<_>>(),
        "slaBreaches": sla_overdue,
        "trend": trend(now.date(), &opened, &fixed),
        "scanning": scanning,
    });
    Ok(Data(body).into_response())
}

async fn scanned_count(db: &PgPool) -> Result<i64, DbErr> {
    let scanned = super::scans::scanned_repositories(db).await?;
    Ok(i64::try_from(scanned).unwrap_or(i64::MAX))
}

/// What the install can scan, and the vulnerability data it matches against.
async fn scanning(state: &MergeState, scanned: i64) -> Value {
    let Some(security) = &state.security else {
        return json!({
            "available": false,
            "vulndb": null,
            "scannedRepositories": scanned,
            "maxRepositories": 0,
        });
    };
    let vulndb = match &security.vulndb {
        Some(vulndb) => match matching::status(vulndb).await {
            Ok(status) => json!({ "version": status.version, "refreshedAt": status.refreshed_at }),
            Err(error) => {
                tracing::warn!(%error, "merge security: merge-vulndb status unavailable");
                Value::Null
            }
        },
        None => Value::Null,
    };
    json!({
        "available": security.scanner.is_some(),
        "vulndb": vulndb,
        "scannedRepositories": scanned,
        "maxRepositories": security.limits.max_repositories,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn severities_add_up_and_unknown_catches_the_rest() {
        let mut severities = Severities::default();
        severities.add("critical", 2);
        severities.add("high", 1);
        severities.add("weird", 4);
        assert_eq!(severities.total(), 7);
        assert_eq!(severities.json()["unknown"], 4);
    }

    #[test]
    fn kinds_and_repositories_aggregate() {
        let (by_kind, all) = kind_totals(&[
            ("dependency".to_owned(), "high".to_owned(), 3),
            ("dependency".to_owned(), "low".to_owned(), 1),
            ("secret".to_owned(), "critical".to_owned(), 2),
        ]);
        assert_eq!(all.total(), 6);
        assert_eq!(by_kind["dependency"].high, 3);
        assert_eq!(by_kind["secret"].critical, 2);
        let totals = repository_totals(&[
            ("r1".to_owned(), "high".to_owned(), true, 2),
            ("r1".to_owned(), "high".to_owned(), false, 5),
            ("r2".to_owned(), "low".to_owned(), false, 1),
        ]);
        assert_eq!(totals["r1"].severities.high, 7);
        assert_eq!(totals["r1"].known_exploited, 2);
        assert_eq!(totals["r2"].known_exploited, 0);
    }

    #[test]
    fn the_trend_covers_thirty_days_with_zeros() {
        let today = Date::from_calendar_date(2026, time::Month::December, 5).unwrap_or(Date::MIN);
        let opened = HashMap::from([("2026-12-05".to_owned(), 3), ("2026-11-06".to_owned(), 1)]);
        let fixed = HashMap::from([("2026-12-04".to_owned(), 2)]);
        let days = trend(today, &opened, &fixed);
        assert_eq!(days.len(), 30);
        assert_eq!(days[0]["date"], "2026-11-06");
        assert_eq!(days[0]["opened"], 1);
        assert_eq!(days[29]["date"], "2026-12-05");
        assert_eq!(days[29]["opened"], 3);
        assert_eq!(days[28]["fixed"], 2);
        assert_eq!(days[10]["opened"], 0);
    }

    #[test]
    fn repositories_rank_by_critical_then_high_then_name() {
        let entry = |name: &str, critical: i64, high: i64| {
            let mut totals = RepositoryTotals::default();
            totals.severities.critical = critical;
            totals.severities.high = high;
            (json!({ "repository": { "fullName": name } }), totals)
        };
        let mut entries = vec![
            entry("b", 0, 5),
            entry("a", 0, 5),
            entry("c", 1, 0),
            entry("d", 0, 9),
        ];
        rank_repositories(&mut entries);
        let order: Vec<&str> = entries
            .iter()
            .map(|(value, _)| value["repository"]["fullName"].as_str().unwrap_or(""))
            .collect();
        assert_eq!(order, ["c", "d", "a", "b"]);
    }
}
