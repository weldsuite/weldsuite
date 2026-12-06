//! `GET /security/findings`, `GET /security/findings/:id`,
//! `PATCH /security/findings/:id` (triage) and `POST /security/findings/bulk`
//! (dismiss, reopen).
//!
//! Owner: agent C (merge backend core). Issues from a finding and the AI
//! explanation are agent F's (`across`).

use std::fmt::Write as _;
use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::IntoResponse;
use axum::routing::{get, patch, post};
use http::HeaderMap;
use sea_orm::sea_query::{Expr, NullOrdering};
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, Order, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use weldsuite_catalogs::permission_keys::{MERGE_SECURITY_READ, MERGE_SECURITY_TRIAGE};
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::Data;
use weldsuite_kit::validation::{Field, Issues, Presence};
use weldsuite_merge_scan::{Kind, Severity};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{
    merge_findings, merge_issues, merge_pull_requests, merge_repositories, merge_scans, merge_teams,
};

use super::dto::{
    Window, finding_dto, query_bool, query_choices, query_text, ref_of, repository_refs,
    scan_summary, window,
};
use super::model::{finding_status, resolution};
use super::persist::{Facts, finding_event};
use super::policy::Policy;
use crate::db::{Row, ilike, instant, json_row, like_pattern, opt_text, text};
use crate::{
    Answer, Caller, MergeState, PendingEvent, Refusal, page, publish, validate, validate_query,
};

const NOTE_MAX: usize = 2000;
const BULK_MAX: usize = 500;
const STATUSES: [&str; 3] = [
    finding_status::OPEN,
    finding_status::FIXED,
    finding_status::DISMISSED,
];
const SEVERITIES: [&str; 5] = ["critical", "high", "medium", "low", "unknown"];
const KINDS: [&str; 5] = ["dependency", "secret", "code", "config", "licence"];

/// This part's routes, relative to `/api/merge`.
pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<MergeState>
where
    Q: PermissionQueries + 'static,
{
    let read = || gate.require([MERGE_SECURITY_READ]);
    let triage = || gate.require([MERGE_SECURITY_TRIAGE]);
    Router::new()
        .route("/security/findings", get(list).route_layer(read()))
        .route(
            "/security/findings/{id}",
            get(detail)
                .route_layer(read())
                .merge(patch(update).route_layer(triage())),
        )
        .route("/security/findings/bulk", post(bulk).route_layer(triage()))
}

// ── Triage rules (pure) ─────────────────────────────────────────────────────

/// What a triage request asks for, validated against the finding's kind.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Triage {
    Dismiss {
        resolution: String,
        note: Option<String>,
        until: Option<OffsetDateTime>,
    },
    Reopen,
}

/// Whether a resolution may be given to a finding of `kind`: `revoked` is a
/// rotated secret.
pub(crate) fn resolution_fits(resolution: &str, kind: &str) -> bool {
    resolution != resolution::REVOKED || kind == Kind::Secret.as_str()
}

/// Why a dismissal was refused: the route answers 400 with it, the agent and
/// workflow surfaces hand it back as the refusal text.
pub(crate) const NEEDS_RESOLUTION: &str = "A dismissal needs a resolution";
pub(crate) const REVOKED_FOR_SECRETS: &str = "The resolution \"revoked\" is for secrets only";
pub(crate) const UNTIL_IN_THE_PAST: &str = "dismissedUntil must be in the future";
pub(crate) const UNTIL_NOT_A_DATE: &str = "dismissedUntil must be an ISO date and time";

/// Reads a `dismissedUntil`: an ISO time after `now`.
pub(crate) fn future_instant(
    iso: &str,
    now: OffsetDateTime,
) -> Result<OffsetDateTime, &'static str> {
    match instant(iso) {
        Ok(at) if at > now => Ok(at),
        Ok(_) => Err(UNTIL_IN_THE_PAST),
        Err(_) => Err(UNTIL_NOT_A_DATE),
    }
}

/// A dismissal of a finding of `kind`: the resolution is required and has to
/// fit the kind. Shared by the route and the agent and workflow surfaces.
pub(crate) fn dismissal(
    kind: &str,
    resolution: Option<String>,
    note: Option<String>,
    until: Option<OffsetDateTime>,
) -> Result<Triage, &'static str> {
    let Some(resolution) = resolution else {
        return Err(NEEDS_RESOLUTION);
    };
    if !resolution_fits(&resolution, kind) {
        return Err(REVOKED_FOR_SECRETS);
    }
    Ok(Triage::Dismiss {
        resolution,
        note,
        until,
    })
}

/// The event a triage causes, from the state before and after.
pub(crate) fn triage_event_action(
    before_status: &str,
    before_resolution: Option<&str>,
    triage: &Triage,
) -> Option<&'static str> {
    match triage {
        Triage::Dismiss { resolution, .. } => {
            if before_status == finding_status::DISMISSED {
                // Only the details moved.
                Some(if before_resolution == Some(resolution.as_str()) {
                    "updated"
                } else {
                    "dismissed"
                })
            } else {
                Some("dismissed")
            }
        }
        Triage::Reopen => (before_status != finding_status::OPEN).then_some("reopened"),
    }
}

fn dismissed_until(
    issues: &mut Issues,
    fields: &Map<String, Value>,
    now: OffsetDateTime,
) -> Field<OffsetDateTime> {
    let raw = issues.text(fields, "dismissedUntil", Presence::Nullish, None, None);
    match raw {
        Field::Absent => Field::Absent,
        Field::Null => Field::Null,
        Field::Set(iso) => match future_instant(&iso, now) {
            Ok(at) => Field::Set(at),
            Err(message) => {
                issues.custom("dismissedUntil", message);
                Field::Absent
            }
        },
    }
}

fn resolution_field(issues: &mut Issues, fields: &Map<String, Value>) -> Field<String> {
    issues.choice(fields, "resolution", Presence::Optional, &resolution::ALL)
}

fn note_field(issues: &mut Issues, fields: &Map<String, Value>) -> Field<String> {
    issues.text(fields, "note", Presence::Nullish, None, Some(NOTE_MAX))
}

// ── Reading ─────────────────────────────────────────────────────────────────

pub(crate) async fn find_finding(db: &PgPool, id: &str) -> Result<Option<Row>, DbErr> {
    merge_findings::Entity::find_by_id(id.to_owned())
        .filter(merge_findings::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?
        .map(|row| json_row(serde_json::to_value(row)))
        .transpose()
}

async fn dtos(db: &PgPool, rows: &[Row]) -> Result<Vec<Value>, DbErr> {
    let ids: Vec<String> = rows
        .iter()
        .map(|row| text(row, "repositoryId").to_owned())
        .collect();
    let refs = repository_refs(db, &ids).await?;
    Ok(rows
        .iter()
        .map(|row| finding_dto(row, ref_of(&refs, text(row, "repositoryId"))))
        .collect())
}

/// `GET /security/findings`.
async fn list(caller: Caller, RawQuery(query): RawQuery) -> Answer {
    use merge_findings::Column;
    struct Filters {
        repository: Option<String>,
        team: Option<String>,
        kinds: Option<Vec<String>>,
        severities: Option<Vec<String>>,
        statuses: Option<Vec<String>>,
        q: Option<String>,
        known_exploited: Option<bool>,
        window: Window,
    }
    let filters = validate_query(query.as_deref(), |issues, fields| Filters {
        repository: query_text(issues, fields, "repositoryId"),
        team: query_text(issues, fields, "teamId"),
        kinds: query_choices(issues, fields, "kind", &KINDS),
        severities: query_choices(issues, fields, "severity", &SEVERITIES),
        statuses: query_choices(issues, fields, "status", &STATUSES),
        q: query_text(issues, fields, "q"),
        known_exploited: query_bool(issues, fields, "knownExploited"),
        window: window(issues, fields, 50, 100),
    })?;
    let db = &caller.db;
    let conn = orm(db);
    let mut select = merge_findings::Entity::find().filter(Column::DeletedAt.is_null());
    if let Some(repository) = &filters.repository {
        select = select.filter(Column::RepositoryId.eq(repository.as_str()));
    }
    if let Some(team) = &filters.team {
        let repositories: Vec<String> = merge_repositories::Entity::find()
            .select_only()
            .column(merge_repositories::Column::Id)
            .filter(merge_repositories::Column::TeamId.eq(team.as_str()))
            .filter(merge_repositories::Column::DeletedAt.is_null())
            .into_tuple()
            .all(&conn)
            .await?;
        select = select.filter(Column::RepositoryId.is_in(repositories));
    }
    if let Some(kinds) = filters.kinds {
        select = select.filter(Column::Kind.is_in(kinds));
    }
    if let Some(severities) = filters.severities {
        select = select.filter(Column::Severity.is_in(severities));
    }
    let statuses = filters
        .statuses
        .unwrap_or_else(|| vec![finding_status::OPEN.to_owned()]);
    select = select.filter(Column::Status.is_in(statuses));
    if let Some(known) = filters.known_exploited {
        select = select.filter(Column::KnownExploited.eq(known));
    }
    if let Some(q) = &filters.q {
        let pattern = like_pattern(q);
        select = select.filter(
            Condition::any()
                .add(ilike(Column::Title, &pattern))
                .add(ilike(Column::RuleId, &pattern))
                .add(ilike(Column::PackageName, &pattern))
                .add(ilike(Column::FilePath, &pattern)),
        );
    }
    let window = filters.window;
    let fetched = select
        .order_by_desc(Column::KnownExploited)
        .order_by_desc(Column::SeverityRank)
        .order_by_with_nulls(Column::EpssPercentile, Order::Desc, NullOrdering::Last)
        .order_by_desc(Column::LastSeenAt)
        .order_by_asc(Column::Id)
        .offset(window.offset)
        .limit(window.limit + 1)
        .all(&conn)
        .await?;
    let cursor = window.next_cursor(fetched.len());
    let has_more = cursor.is_some();
    let rows = fetched
        .into_iter()
        .take(usize::try_from(window.limit).unwrap_or(usize::MAX))
        .map(|row| json_row(serde_json::to_value(row)))
        .collect::<Result<Vec<Row>, DbErr>>()?;
    Ok(page(dtos(db, &rows).await?, has_more, cursor))
}

/// The link to the finding's code at the commit it was seen in, on the
/// providers that have one.
pub(crate) fn provider_url(
    provider: &str,
    repository_url: &str,
    sha: &str,
    path: &str,
    start_line: Option<i64>,
    end_line: Option<i64>,
) -> Option<String> {
    if sha.is_empty() || path.is_empty() || repository_url.is_empty() {
        return None;
    }
    let base = repository_url.trim_end_matches('/');
    let path = encode_path(path);
    let lines = |single: &str, range: &dyn Fn(i64, i64) -> String| match (start_line, end_line) {
        (Some(start), Some(end)) if end > start => range(start, end),
        (Some(start), _) => single.replace("{}", &start.to_string()),
        _ => String::new(),
    };
    match provider {
        "github" => Some(format!(
            "{base}/blob/{sha}/{path}{}",
            lines("#L{}", &|start, end| format!("#L{start}-L{end}"))
        )),
        "gitlab" => Some(format!(
            "{base}/-/blob/{sha}/{path}{}",
            lines("#L{}", &|start, end| format!("#L{start}-{end}"))
        )),
        "bitbucket" => Some(format!(
            "{base}/src/{sha}/{path}{}",
            lines("#lines-{}", &|start, end| format!("#lines-{start}:{end}"))
        )),
        _ => None,
    }
}

/// Percent-encodes a repository path, keeping its slashes.
fn encode_path(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    for byte in path.trim_start_matches('/').bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' | b'/' => {
                out.push(char::from(byte));
            }
            other => {
                let _ = write!(out, "%{other:02X}");
            }
        }
    }
    out
}

async fn scan_summary_of(db: &PgPool, id: Option<String>) -> Result<Value, DbErr> {
    let Some(id) = id else {
        return Ok(Value::Null);
    };
    let row = merge_scans::Entity::find_by_id(id)
        .one(&orm(db))
        .await?
        .map(|row| json_row(serde_json::to_value(row)))
        .transpose()?;
    Ok(row.as_ref().map_or(Value::Null, scan_summary))
}

async fn introduced_by(db: &PgPool, id: Option<String>) -> Result<Value, DbErr> {
    let Some(id) = id else {
        return Ok(Value::Null);
    };
    let row = merge_pull_requests::Entity::find_by_id(id)
        .one(&orm(db))
        .await?;
    Ok(row.map_or(Value::Null, |pull| {
        json!({ "id": pull.id, "number": pull.number, "title": pull.title, "url": pull.url })
    }))
}

async fn linked_issue(db: &PgPool, id: Option<String>) -> Result<Value, DbErr> {
    let Some(id) = id else {
        return Ok(Value::Null);
    };
    let conn = orm(db);
    let Some(issue) = merge_issues::Entity::find_by_id(id).one(&conn).await? else {
        return Ok(Value::Null);
    };
    let team = merge_teams::Entity::find_by_id(issue.team_id.clone())
        .one(&conn)
        .await?;
    let key = team.map_or_else(
        || issue.number.to_string(),
        |team| format!("{}-{}", team.key, issue.number),
    );
    Ok(json!({ "id": issue.id, "key": key, "title": issue.title, "status": issue.status }))
}

/// `GET /security/findings/:id`.
async fn detail(caller: Caller, Path(id): Path<String>) -> Answer {
    let db = &caller.db;
    let Some(row) = find_finding(db, &id).await? else {
        return Err(Refusal::not_found("Finding", Some(&id)));
    };
    let mut finding = dtos(db, std::slice::from_ref(&row))
        .await?
        .into_iter()
        .next()
        .unwrap_or(Value::Null);
    let first = scan_summary_of(db, opt_text(&row, "firstSeenScanId")).await?;
    let last = scan_summary_of(db, opt_text(&row, "lastSeenScanId")).await?;
    let provider_url = match (
        opt_text(&row, "filePath"),
        last.get("commitSha").and_then(Value::as_str),
        finding.get("repository"),
    ) {
        (Some(path), Some(sha), Some(repository)) => provider_url(
            repository
                .get("provider")
                .and_then(Value::as_str)
                .unwrap_or(""),
            repository.get("url").and_then(Value::as_str).unwrap_or(""),
            sha,
            &path,
            row.get("startLine").and_then(Value::as_i64),
            row.get("endLine").and_then(Value::as_i64),
        ),
        _ => None,
    };
    let introduced = introduced_by(db, opt_text(&row, "introducedByPullRequestId")).await?;
    let issue = linked_issue(db, opt_text(&row, "issueId")).await?;
    if let Some(fields) = finding.as_object_mut() {
        fields.insert("firstSeenScan".to_owned(), first);
        fields.insert("lastSeenScan".to_owned(), last);
        fields.insert("introducedByPullRequest".to_owned(), introduced);
        fields.insert("issue".to_owned(), issue);
        fields.insert("providerUrl".to_owned(), json!(provider_url));
    }
    Ok(Data(finding).into_response())
}

// ── Triage ──────────────────────────────────────────────────────────────────

/// Applies `triage` to the findings `ids`: the rows that change, the events.
/// Rows already in the requested state are left alone.
pub(crate) async fn apply(
    db: &PgPool,
    user_id: &str,
    ids: &[String],
    triage: &Triage,
) -> Result<(Vec<Row>, Vec<PendingEvent>), DbErr> {
    use merge_findings::Column;
    let conn = orm(db);
    let before: Vec<merge_findings::Model> = merge_findings::Entity::find()
        .filter(Column::Id.is_in(ids.iter().cloned()))
        .filter(Column::DeletedAt.is_null())
        .all(&conn)
        .await?;
    let policy = Policy::load(db).await?;
    let (_, now) = crate::db::now_at();
    let mut rows = Vec::new();
    let mut events = Vec::new();
    for old in before {
        let Some(action) = triage_event_action(&old.status, old.resolution.as_deref(), triage)
        else {
            continue;
        };
        let mut update = merge_findings::Entity::update_many()
            .col_expr(Column::TriagedByUserId, Expr::value(user_id.to_owned()))
            .col_expr(Column::TriagedAt, Expr::value(now))
            .col_expr(Column::UpdatedAt, Expr::value(now));
        let status = match triage {
            Triage::Dismiss {
                resolution,
                note,
                until,
            } => {
                update = update
                    .col_expr(Column::Status, Expr::value(finding_status::DISMISSED))
                    .col_expr(Column::Resolution, Expr::value(resolution.clone()))
                    .col_expr(Column::ResolutionNote, Expr::value(note.clone()))
                    .col_expr(Column::DismissedUntil, Expr::value(*until))
                    .col_expr(Column::FixedAt, Expr::value(None::<OffsetDateTime>));
                finding_status::DISMISSED
            }
            Triage::Reopen => {
                update = update
                    .col_expr(Column::Status, Expr::value(finding_status::OPEN))
                    .col_expr(Column::Resolution, Expr::value(None::<String>))
                    .col_expr(Column::ResolutionNote, Expr::value(None::<String>))
                    .col_expr(Column::DismissedUntil, Expr::value(None::<OffsetDateTime>))
                    .col_expr(Column::FixedAt, Expr::value(None::<OffsetDateTime>));
                if old.sla_due_at.is_none()
                    && let Some(severity) = Severity::parse(&old.severity)
                    && let Some(due) = policy.sla_due(severity, now)
                {
                    update = update.col_expr(Column::SlaDueAt, Expr::value(due));
                }
                finding_status::OPEN
            }
        };
        let updated = update
            .filter(Column::Id.eq(old.id.as_str()))
            .exec_with_returning(&conn)
            .await?;
        for row in updated {
            events.push(finding_event(
                action,
                &row.id,
                &Facts {
                    repository_id: &row.repository_id,
                    kind: &row.kind,
                    severity: &row.severity,
                    status,
                    rule_id: &row.rule_id,
                    title: &row.title,
                    scan_id: &row.last_seen_scan_id,
                    known_exploited: row.known_exploited,
                    package_name: row.package_name.as_deref(),
                },
            ));
            rows.push(json_row(serde_json::to_value(row))?);
        }
    }
    Ok((rows, events))
}

/// `PATCH /security/findings/:id`.
async fn update(
    State(state): State<MergeState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let (_, now) = crate::db::now_at();
    let (status, resolution, note, until) = validate(&headers, &body, |issues, fields| {
        // `fixed` is a scan's verdict: it is no choice here (400).
        let status = issues.choice(fields, "status", Presence::Required, &["open", "dismissed"]);
        (
            status,
            resolution_field(issues, fields),
            note_field(issues, fields),
            dismissed_until(issues, fields, now),
        )
    })?;
    let db = &caller.db;
    let Some(existing) = find_finding(db, &id).await? else {
        return Err(Refusal::not_found("Finding", Some(&id)));
    };
    let triage = match status.into_option().as_deref() {
        Some("dismissed") => dismissal(
            text(&existing, "kind"),
            resolution.into_option(),
            note.into_option(),
            until.into_option(),
        )
        .map_err(Refusal::bad_request)?,
        _ => Triage::Reopen,
    };
    let (rows, events) = apply(db, &caller.user_id, std::slice::from_ref(&id), &triage).await?;
    publish(&state, &caller.events, events);
    let row = match rows.into_iter().next() {
        Some(row) => row,
        // Already in that state: the finding as it is.
        None => existing,
    };
    let finding = dtos(db, std::slice::from_ref(&row))
        .await?
        .into_iter()
        .next()
        .unwrap_or(Value::Null);
    Ok(Data(finding).into_response())
}

/// `POST /security/findings/bulk`.
async fn bulk(
    State(state): State<MergeState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let (_, now) = crate::db::now_at();
    let (ids, action, resolution, note, until) = validate(&headers, &body, |issues, fields| {
        (
            issues
                .list(
                    fields,
                    "ids",
                    Presence::Required,
                    Some(1),
                    Some(BULK_MAX),
                    |issues, item| {
                        issues.item_text(
                            item,
                            weldsuite_kit::validation::Text::length(Some(1), Some(30)),
                        )
                    },
                )
                .into_option()
                .unwrap_or_default(),
            issues.choice(fields, "action", Presence::Required, &["dismiss", "reopen"]),
            resolution_field(issues, fields),
            note_field(issues, fields),
            dismissed_until(issues, fields, now),
        )
    })?;
    let triage = match action.into_option().as_deref() {
        Some("dismiss") => {
            let Some(resolution) = resolution.into_option() else {
                return Err(Refusal::bad_request("A dismissal needs a resolution"));
            };
            if resolution == self::resolution::REVOKED {
                let kinds: Vec<String> = merge_findings::Entity::find()
                    .select_only()
                    .column(merge_findings::Column::Kind)
                    .filter(merge_findings::Column::Id.is_in(ids.iter().cloned()))
                    .filter(merge_findings::Column::DeletedAt.is_null())
                    .into_tuple()
                    .all(&orm(&caller.db))
                    .await?;
                if kinds.iter().any(|kind| !resolution_fits(&resolution, kind)) {
                    return Err(Refusal::bad_request(
                        "The resolution \"revoked\" is for secrets only",
                    ));
                }
            }
            Triage::Dismiss {
                resolution,
                note: note.into_option(),
                until: until.into_option(),
            }
        }
        _ => Triage::Reopen,
    };
    let (rows, events) = apply(&caller.db, &caller.user_id, &ids, &triage).await?;
    publish(&state, &caller.events, events);
    Ok(Data(json!({ "updated": rows.len() })).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dismiss(resolution: &str) -> Triage {
        Triage::Dismiss {
            resolution: resolution.to_owned(),
            note: None,
            until: None,
        }
    }

    #[test]
    fn revoked_is_for_secrets_only() {
        assert!(resolution_fits("revoked", "secret"));
        assert!(!resolution_fits("revoked", "dependency"));
        assert!(resolution_fits("false_positive", "dependency"));
        assert!(resolution_fits("wont_fix", "code"));
    }

    #[test]
    fn triage_events_follow_the_state_change() {
        let dismissed = dismiss("accepted_risk");
        assert_eq!(
            triage_event_action("open", None, &dismissed),
            Some("dismissed")
        );
        assert_eq!(
            triage_event_action("fixed", None, &dismissed),
            Some("dismissed")
        );
        assert_eq!(
            triage_event_action("dismissed", Some("accepted_risk"), &dismissed),
            Some("updated")
        );
        assert_eq!(
            triage_event_action("dismissed", Some("wont_fix"), &dismissed),
            Some("dismissed")
        );
        assert_eq!(
            triage_event_action("dismissed", None, &Triage::Reopen),
            Some("reopened")
        );
        assert_eq!(
            triage_event_action("fixed", None, &Triage::Reopen),
            Some("reopened")
        );
        assert_eq!(triage_event_action("open", None, &Triage::Reopen), None);
    }

    #[test]
    fn provider_links_point_at_the_commit_and_lines() {
        assert_eq!(
            provider_url(
                "github",
                "https://github.com/o/r",
                "abc",
                "src/a b.rs",
                Some(10),
                Some(12)
            )
            .as_deref(),
            Some("https://github.com/o/r/blob/abc/src/a%20b.rs#L10-L12")
        );
        assert_eq!(
            provider_url(
                "github",
                "https://github.com/o/r/",
                "abc",
                "x.rs",
                Some(4),
                None
            )
            .as_deref(),
            Some("https://github.com/o/r/blob/abc/x.rs#L4")
        );
        assert_eq!(
            provider_url(
                "gitlab",
                "https://gitlab.com/o/r",
                "abc",
                "x.rs",
                Some(1),
                Some(3)
            )
            .as_deref(),
            Some("https://gitlab.com/o/r/-/blob/abc/x.rs#L1-3")
        );
        assert_eq!(
            provider_url(
                "bitbucket",
                "https://bitbucket.org/o/r",
                "abc",
                "x.rs",
                Some(1),
                Some(3)
            )
            .as_deref(),
            Some("https://bitbucket.org/o/r/src/abc/x.rs#lines-1:3")
        );
        assert_eq!(
            provider_url(
                "azure_devops",
                "https://dev.azure.com/o",
                "abc",
                "x",
                None,
                None
            ),
            None
        );
        assert_eq!(provider_url("github", "", "abc", "x", None, None), None);
    }

    #[test]
    fn paths_are_encoded_per_character_but_keep_their_slashes() {
        assert_eq!(encode_path("/a/b c/ü.rs"), "a/b%20c/%C3%BC.rs");
    }

    #[test]
    fn the_filter_vocabularies_match_the_scanner_s() {
        for kind in Kind::ALL {
            assert!(KINDS.contains(&kind.as_str()));
        }
        for severity in Severity::DESCENDING {
            assert!(SEVERITIES.contains(&severity.as_str()));
        }
    }
}
