//! `GET /security/settings` and `PUT /security/settings`: the workspace's
//! scanning policy (one row), with defaults while there is none.
//!
//! Owner: agent C (merge backend core).

use std::collections::BTreeMap;
use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::response::IntoResponse;
use axum::routing::{get, put};
use http::HeaderMap;
use sea_orm::sea_query::Expr;
use sea_orm::{ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::permission_keys::{MERGE_SECURITY_MANAGE, MERGE_SECURITY_READ};
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::validation::{Issues, Presence, Text};
use weldsuite_kit::{Data, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{merge_connections, merge_repositories, merge_security_settings};

use super::policy::{LICENCE_MODES, Policy, defaults_json, settings_row};
use super::report;
use super::scans::{TurnOnError, turn_on};
use crate::credentials::adapter_context;
use crate::db::{Row, json_row, now_at, text};
use crate::issues::diff_fields;
use crate::repositories::repository_event;
use crate::teams::find_team;
use crate::{Answer, Caller, MergeState, PendingEvent, Refusal, publish, validate};

const KINDS: [&str; 5] = ["dependency", "secret", "code", "config", "licence"];
/// Severities a gate or an auto-issue can be set to.
const GATE_SEVERITIES: [&str; 4] = ["critical", "high", "medium", "low"];
const LIST_MAX: usize = 100;
const GLOB_MAX: usize = 200;
const SLA_MAX_DAYS: u64 = 3650;
const FIELDS: [&str; 17] = [
    "prScans",
    "prFailSeverity",
    "failOnError",
    "scanForkPullRequests",
    "ignoreDevDependenciesInPr",
    "allRepositories",
    "enabledKinds",
    "ignorePaths",
    "disabledRules",
    "licenceAllow",
    "licenceDeny",
    "licenceMode",
    "autoIssueSeverity",
    "autoIssueTeamId",
    "slaDays",
    "storeSnippets",
    "updatedByUserId",
];

/// This part's routes, relative to `/api/merge`.
pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<MergeState>
where
    Q: PermissionQueries + 'static,
{
    Router::new().route(
        "/security/settings",
        get(read)
            .route_layer(gate.require([MERGE_SECURITY_READ]))
            .merge(put(write).route_layer(gate.require([MERGE_SECURITY_MANAGE]))),
    )
}

// ── Validation (pure) ───────────────────────────────────────────────────────

/// `^[A-Za-z0-9.+-]{1,64}$`: an SPDX-ish licence id.
pub(crate) fn licence_id_ok(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'+' | b'-'))
}

/// `slaDays`: severities to days (1..=3650), or null for no SLA.
pub(crate) fn parse_sla(value: &Value) -> Result<BTreeMap<String, u32>, String> {
    let Some(map) = value.as_object() else {
        return Err("slaDays must be an object".to_owned());
    };
    let mut out = BTreeMap::new();
    for (severity, days) in map {
        if !GATE_SEVERITIES.contains(&severity.as_str()) {
            return Err(format!("slaDays has no severity \"{severity}\""));
        }
        match days {
            Value::Null => {}
            other => {
                let days = other
                    .as_u64()
                    .filter(|days| (1..=SLA_MAX_DAYS).contains(days))
                    .and_then(|days| u32::try_from(days).ok())
                    .ok_or_else(|| {
                        format!("slaDays.{severity} must be a whole number of days from 1 to {SLA_MAX_DAYS}, or null")
                    })?;
                out.insert(severity.clone(), days);
            }
        }
    }
    Ok(out)
}

/// What a request changes. `None`: left as it is.
#[derive(Debug, Default)]
#[allow(
    clippy::option_option,
    reason = "absent, null and set are three different requests"
)]
struct Patch {
    pr_scans: Option<bool>,
    pr_fail_severity: Option<String>,
    fail_on_error: Option<bool>,
    scan_fork_pull_requests: Option<bool>,
    ignore_dev_dependencies_in_pr: Option<bool>,
    all_repositories: Option<bool>,
    enabled_kinds: Option<Vec<String>>,
    ignore_paths: Option<Vec<String>>,
    disabled_rules: Option<Vec<String>>,
    licence_allow: Option<Vec<String>>,
    licence_deny: Option<Vec<String>>,
    licence_mode: Option<String>,
    auto_issue_severity: Option<Option<String>>,
    auto_issue_team_id: Option<Option<String>>,
    sla_days: Option<BTreeMap<String, u32>>,
    store_snippets: Option<bool>,
}

fn globs(issues: &mut Issues, fields: &Map<String, Value>, key: &str) -> Option<Vec<String>> {
    issues
        .list(
            fields,
            key,
            Presence::Optional,
            None,
            Some(LIST_MAX),
            |issues, item| issues.item_text(item, Text::trimmed(Some(1), Some(GLOB_MAX))),
        )
        .into_option()
}

fn licences(issues: &mut Issues, fields: &Map<String, Value>, key: &str) -> Option<Vec<String>> {
    issues
        .list(
            fields,
            key,
            Presence::Optional,
            None,
            Some(LIST_MAX),
            |issues, item| {
                let id = issues.item_text(item, Text::trimmed(Some(1), Some(64)))?;
                if licence_id_ok(&id) {
                    Some(id)
                } else {
                    issues.custom_here(
                        "A licence id has letters, digits, \".\", \"+\" and \"-\" only",
                    );
                    None
                }
            },
        )
        .into_option()
}

fn read_patch(issues: &mut Issues, fields: &Map<String, Value>) -> Patch {
    let nullable_choice = |issues: &mut Issues, key: &str| {
        let field = issues.text(fields, key, Presence::Nullish, None, None);
        match field {
            weldsuite_kit::validation::Field::Absent => None,
            weldsuite_kit::validation::Field::Null => Some(None),
            weldsuite_kit::validation::Field::Set(value) => {
                if GATE_SEVERITIES.contains(&value.as_str()) {
                    Some(Some(value))
                } else {
                    issues.custom(key, &format!("{key} must be critical, high, medium or low"));
                    None
                }
            }
        }
    };
    let sla_days = match fields.get("slaDays") {
        None => None,
        Some(value) => match parse_sla(value) {
            Ok(days) => Some(days),
            Err(message) => {
                issues.custom("slaDays", &message);
                None
            }
        },
    };
    Patch {
        pr_scans: issues
            .boolean(fields, "prScans", Presence::Optional)
            .into_option(),
        pr_fail_severity: issues
            .choice(
                fields,
                "prFailSeverity",
                Presence::Optional,
                &GATE_SEVERITIES,
            )
            .into_option(),
        fail_on_error: issues
            .boolean(fields, "failOnError", Presence::Optional)
            .into_option(),
        scan_fork_pull_requests: issues
            .boolean(fields, "scanForkPullRequests", Presence::Optional)
            .into_option(),
        ignore_dev_dependencies_in_pr: issues
            .boolean(fields, "ignoreDevDependenciesInPr", Presence::Optional)
            .into_option(),
        all_repositories: issues
            .boolean(fields, "allRepositories", Presence::Optional)
            .into_option(),
        enabled_kinds: issues
            .list(
                fields,
                "enabledKinds",
                Presence::Optional,
                None,
                Some(KINDS.len()),
                |issues, item| issues.item_choice(item, &KINDS),
            )
            .into_option()
            .map(|kinds| {
                let mut unique: Vec<String> = Vec::new();
                for kind in kinds {
                    if !unique.contains(&kind) {
                        unique.push(kind);
                    }
                }
                unique
            }),
        ignore_paths: globs(issues, fields, "ignorePaths"),
        disabled_rules: globs(issues, fields, "disabledRules"),
        licence_allow: licences(issues, fields, "licenceAllow"),
        licence_deny: licences(issues, fields, "licenceDeny"),
        licence_mode: issues
            .choice(fields, "licenceMode", Presence::Optional, &LICENCE_MODES)
            .into_option(),
        auto_issue_severity: nullable_choice(issues, "autoIssueSeverity"),
        auto_issue_team_id: {
            let field = issues.text(
                fields,
                "autoIssueTeamId",
                Presence::Nullish,
                Some(1),
                Some(30),
            );
            match field {
                weldsuite_kit::validation::Field::Absent => None,
                weldsuite_kit::validation::Field::Null => Some(None),
                weldsuite_kit::validation::Field::Set(team) => Some(Some(team)),
            }
        },
        sla_days,
        store_snippets: issues
            .boolean(fields, "storeSnippets", Presence::Optional)
            .into_option(),
    }
}

/// The row's columns as values, to merge a patch into.
#[derive(Debug, Clone, PartialEq)]
#[allow(
    clippy::struct_excessive_bools,
    reason = "one flag per settings column"
)]
struct Values {
    pr_scans: bool,
    pr_fail_severity: String,
    fail_on_error: bool,
    scan_fork_pull_requests: bool,
    ignore_dev_dependencies_in_pr: bool,
    all_repositories: bool,
    enabled_kinds: Vec<String>,
    ignore_paths: Vec<String>,
    disabled_rules: Vec<String>,
    licence_allow: Vec<String>,
    licence_deny: Vec<String>,
    licence_mode: String,
    auto_issue_severity: Option<String>,
    auto_issue_team_id: Option<String>,
    sla_days: BTreeMap<String, u32>,
    store_snippets: bool,
}

impl Values {
    fn of(policy: &Policy) -> Self {
        Self {
            pr_scans: policy.pr_scans,
            pr_fail_severity: policy.pr_fail_severity.as_str().to_owned(),
            fail_on_error: policy.fail_on_error,
            scan_fork_pull_requests: policy.scan_fork_pull_requests,
            ignore_dev_dependencies_in_pr: policy.ignore_dev_dependencies_in_pr,
            all_repositories: policy.all_repositories,
            enabled_kinds: policy
                .enabled_kinds
                .iter()
                .map(|kind| kind.as_str().to_owned())
                .collect(),
            ignore_paths: policy.ignore_paths.clone(),
            disabled_rules: policy.disabled_rules.clone(),
            licence_allow: policy.licence_allow.clone(),
            licence_deny: policy.licence_deny.clone(),
            licence_mode: if policy.licence_fail {
                "fail"
            } else {
                "report"
            }
            .to_owned(),
            auto_issue_severity: policy
                .auto_issue_severity
                .map(|severity| severity.as_str().to_owned()),
            auto_issue_team_id: policy.auto_issue_team_id.clone(),
            sla_days: policy
                .sla_days
                .iter()
                .map(|(severity, days)| (severity.as_str().to_owned(), *days))
                .collect(),
            store_snippets: policy.store_snippets,
        }
    }

    fn apply(&mut self, patch: Patch) {
        if let Some(value) = patch.pr_scans {
            self.pr_scans = value;
        }
        if let Some(value) = patch.pr_fail_severity {
            self.pr_fail_severity = value;
        }
        if let Some(value) = patch.fail_on_error {
            self.fail_on_error = value;
        }
        if let Some(value) = patch.scan_fork_pull_requests {
            self.scan_fork_pull_requests = value;
        }
        if let Some(value) = patch.ignore_dev_dependencies_in_pr {
            self.ignore_dev_dependencies_in_pr = value;
        }
        if let Some(value) = patch.all_repositories {
            self.all_repositories = value;
        }
        if let Some(value) = patch.enabled_kinds {
            self.enabled_kinds = value;
        }
        if let Some(value) = patch.ignore_paths {
            self.ignore_paths = value;
        }
        if let Some(value) = patch.disabled_rules {
            self.disabled_rules = value;
        }
        if let Some(value) = patch.licence_allow {
            self.licence_allow = value;
        }
        if let Some(value) = patch.licence_deny {
            self.licence_deny = value;
        }
        if let Some(value) = patch.licence_mode {
            self.licence_mode = value;
        }
        if let Some(value) = patch.auto_issue_severity {
            self.auto_issue_severity = value;
        }
        if let Some(value) = patch.auto_issue_team_id {
            self.auto_issue_team_id = value;
        }
        if let Some(value) = patch.sla_days {
            self.sla_days = value;
        }
        if let Some(value) = patch.store_snippets {
            self.store_snippets = value;
        }
    }
}

// ── Routes ──────────────────────────────────────────────────────────────────

/// The workspace's first active GitHub connection: Checks permission is the
/// installation's.
async fn github_checks(state: &MergeState, caller: &Caller) -> Value {
    let connection = merge_connections::Entity::find()
        .filter(merge_connections::Column::Provider.eq("github"))
        .filter(merge_connections::Column::Status.eq("active"))
        .filter(merge_connections::Column::DeletedAt.is_null())
        .order_by_asc(merge_connections::Column::CreatedAt)
        .one(&orm(&caller.db))
        .await;
    let connection = match connection {
        Ok(Some(row)) => json_row(serde_json::to_value(row)).ok(),
        _ => None,
    };
    let Some(connection) = connection else {
        return Value::Null;
    };
    let ctx = match adapter_context(&caller.db, state, &caller.overrides, &connection, None).await {
        Ok(ctx) => ctx,
        Err(error) => {
            tracing::warn!(
                ?error,
                "merge security: the GitHub connection has no context"
            );
            return Value::Null;
        }
    };
    match report::checks_permission(&ctx).await {
        Ok(permission) => permission.map_or(Value::Null, Value::from),
        Err(error) => {
            tracing::warn!(?error, "merge security: the checks permission is unknown");
            Value::Null
        }
    }
}

async fn settings_json(state: &MergeState, caller: &Caller, row: Option<Row>) -> Value {
    let mut settings = row.unwrap_or_else(defaults_json);
    let checks = github_checks(state, caller).await;
    if let Some(fields) = settings.as_object_mut() {
        fields.insert("githubChecks".to_owned(), checks);
    }
    settings
}

/// `GET /security/settings`.
async fn read(State(state): State<MergeState>, caller: Caller) -> Answer {
    let row = settings_row(&caller.db).await?;
    Ok(Data(settings_json(&state, &caller, row).await).into_response())
}

/// `PUT /security/settings`.
async fn write(
    State(state): State<MergeState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let patch = validate(&headers, &body, |issues, fields| {
        let patch = read_patch(issues, fields);
        if fields.is_empty() {
            issues.custom_root("Nothing to update");
        }
        patch
    })?;
    let db = &caller.db;
    if let Some(Some(team)) = &patch.auto_issue_team_id
        && find_team(db, team).await?.is_none()
    {
        return Err(Refusal::bad_request(
            "autoIssueTeamId: the team does not exist",
        ));
    }
    let before = settings_row(db).await?;
    let current = before
        .as_ref()
        .map_or_else(Policy::default, Policy::from_row);
    let was_all = current.all_repositories;
    let mut values = Values::of(&current);
    values.apply(patch);
    let (_, now) = now_at();
    let after = save(db, before.as_ref(), &values, &caller.user_id, now).await?;
    let mut events = vec![settings_event(before.as_ref(), &after)];
    if values.all_repositories && !was_all {
        events.extend(enable_everywhere(&state, &caller).await);
    }
    publish(&state, &caller.events, events);
    Ok(Data(settings_json(&state, &caller, Some(after)).await).into_response())
}

fn settings_event(before: Option<&Row>, after: &Row) -> PendingEvent {
    let old = before.cloned().unwrap_or_else(defaults_json);
    PendingEvent::new(
        "merge_security_settings",
        "updated",
        text(after, "id"),
        json!({ "id": after["id"], "updatedByUserId": after["updatedByUserId"] }),
    )
    .with_changes(diff_fields(&old, after, &FIELDS))
}

async fn save(
    db: &PgPool,
    before: Option<&Row>,
    values: &Values,
    user_id: &str,
    now: time::OffsetDateTime,
) -> Result<Row, DbErr> {
    use merge_security_settings::Column;
    let conn = orm(db);
    let sla = json!(values.sla_days);
    if let Some(row) = before {
        {
            let rows = merge_security_settings::Entity::update_many()
                .col_expr(Column::PrScans, Expr::value(values.pr_scans))
                .col_expr(
                    Column::PrFailSeverity,
                    Expr::value(values.pr_fail_severity.clone()),
                )
                .col_expr(Column::FailOnError, Expr::value(values.fail_on_error))
                .col_expr(
                    Column::ScanForkPullRequests,
                    Expr::value(values.scan_fork_pull_requests),
                )
                .col_expr(
                    Column::IgnoreDevDependenciesInPr,
                    Expr::value(values.ignore_dev_dependencies_in_pr),
                )
                .col_expr(
                    Column::AllRepositories,
                    Expr::value(values.all_repositories),
                )
                .col_expr(
                    Column::EnabledKinds,
                    Expr::value(json!(values.enabled_kinds)),
                )
                .col_expr(Column::IgnorePaths, Expr::value(json!(values.ignore_paths)))
                .col_expr(
                    Column::DisabledRules,
                    Expr::value(json!(values.disabled_rules)),
                )
                .col_expr(
                    Column::LicenceAllow,
                    Expr::value(json!(values.licence_allow)),
                )
                .col_expr(Column::LicenceDeny, Expr::value(json!(values.licence_deny)))
                .col_expr(
                    Column::LicenceMode,
                    Expr::value(values.licence_mode.clone()),
                )
                .col_expr(
                    Column::AutoIssueSeverity,
                    Expr::value(values.auto_issue_severity.clone()),
                )
                .col_expr(
                    Column::AutoIssueTeamId,
                    Expr::value(values.auto_issue_team_id.clone()),
                )
                .col_expr(Column::SlaDays, Expr::value(sla))
                .col_expr(Column::StoreSnippets, Expr::value(values.store_snippets))
                .col_expr(Column::UpdatedByUserId, Expr::value(user_id.to_owned()))
                .col_expr(Column::UpdatedAt, Expr::value(now))
                .filter(Column::Id.eq(text(row, "id")))
                .exec_with_returning(&conn)
                .await?;
            let saved = rows
                .into_iter()
                .next()
                .ok_or_else(|| DbErr::RecordNotFound("merge_security_settings".to_owned()))?;
            json_row(serde_json::to_value(saved))
        }
    } else {
        {
            let saved =
                merge_security_settings::Entity::insert(merge_security_settings::ActiveModel {
                    id: Set(generate_id("mss")),
                    pr_scans: Set(values.pr_scans),
                    pr_fail_severity: Set(values.pr_fail_severity.clone()),
                    fail_on_error: Set(values.fail_on_error),
                    scan_fork_pull_requests: Set(values.scan_fork_pull_requests),
                    ignore_dev_dependencies_in_pr: Set(values.ignore_dev_dependencies_in_pr),
                    all_repositories: Set(values.all_repositories),
                    enabled_kinds: Set(json!(values.enabled_kinds)),
                    ignore_paths: Set(json!(values.ignore_paths)),
                    disabled_rules: Set(json!(values.disabled_rules)),
                    licence_allow: Set(json!(values.licence_allow)),
                    licence_deny: Set(json!(values.licence_deny)),
                    licence_mode: Set(values.licence_mode.clone()),
                    auto_issue_severity: Set(values.auto_issue_severity.clone()),
                    auto_issue_team_id: Set(values.auto_issue_team_id.clone()),
                    sla_days: Set(sla),
                    store_snippets: Set(values.store_snippets),
                    updated_by_user_id: Set(Some(user_id.to_owned())),
                    created_at: Set(now),
                    updated_at: Set(now),
                })
                .exec_with_returning(&conn)
                .await?;
            json_row(serde_json::to_value(saved))
        }
    }
}

/// "Scan every repository" just turned on: turns scanning on for each
/// tracked repository, as far as the repository cap allows. Best effort:
/// one that cannot be switched on is skipped (and logged).
async fn enable_everywhere(state: &MergeState, caller: &Caller) -> Vec<PendingEvent> {
    let rows = merge_repositories::Entity::find()
        .filter(merge_repositories::Column::SecurityScan.eq(false))
        .filter(merge_repositories::Column::DeletedAt.is_null())
        .order_by_asc(merge_repositories::Column::FullName)
        .all(&orm(&caller.db))
        .await;
    let rows = match rows {
        Ok(rows) => rows,
        Err(error) => {
            tracing::warn!(%error, "merge security: the repositories could not be listed");
            return Vec::new();
        }
    };
    let mut events = Vec::new();
    for row in rows {
        let Ok(repository) = json_row(serde_json::to_value(row)) else {
            continue;
        };
        match turn_on(state, caller, &repository).await {
            Ok(updated) => events.push(repository_event(&updated, "updated")),
            Err(TurnOnError::Unavailable | TurnOnError::LimitReached(_)) => break,
            Err(TurnOnError::Failed(error)) => {
                tracing::warn!(?error, "merge security: scanning could not be turned on");
            }
        }
    }
    events
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn licence_ids_are_spdx_ish() {
        assert!(licence_id_ok("MIT"));
        assert!(licence_id_ok("Apache-2.0"));
        assert!(licence_id_ok("GPL-3.0+"));
        assert!(!licence_id_ok(""));
        assert!(!licence_id_ok("MIT OR Apache-2.0"));
        assert!(!licence_id_ok(&"a".repeat(65)));
        assert!(licence_id_ok(&"a".repeat(64)));
    }

    #[test]
    fn sla_days_are_whole_days_or_null() {
        let sla =
            parse_sla(&json!({ "critical": 7, "high": null, "medium": 90 })).unwrap_or_default();
        assert_eq!(sla.get("critical"), Some(&7));
        assert_eq!(sla.get("high"), None);
        assert_eq!(sla.len(), 2);
        assert!(parse_sla(&json!({ "critical": 0 })).is_err());
        assert!(parse_sla(&json!({ "critical": 3651 })).is_err());
        assert!(parse_sla(&json!({ "critical": 1.5 })).is_err());
        assert!(parse_sla(&json!({ "unknown": 5 })).is_err());
        assert!(parse_sla(&json!([1])).is_err());
        assert!(parse_sla(&json!({})).unwrap_or_default().is_empty());
    }

    #[test]
    fn a_patch_changes_only_what_it_names() {
        let mut values = Values::of(&Policy::default());
        let before = values.clone();
        values.apply(Patch {
            pr_scans: Some(false),
            auto_issue_severity: Some(Some("high".to_owned())),
            ..Patch::default()
        });
        assert!(!values.pr_scans);
        assert_eq!(values.auto_issue_severity.as_deref(), Some("high"));
        assert_eq!(values.pr_fail_severity, before.pr_fail_severity);
        assert_eq!(values.sla_days, before.sla_days);
        values.apply(Patch {
            auto_issue_severity: Some(None),
            ..Patch::default()
        });
        assert_eq!(values.auto_issue_severity, None);
    }

    #[test]
    fn the_defaults_round_trip_through_the_values() {
        let values = Values::of(&Policy::default());
        assert_eq!(values.licence_mode, "report");
        assert_eq!(values.enabled_kinds.len(), 5);
        assert_eq!(values.sla_days.get("high"), Some(&30));
    }

    #[test]
    fn the_event_lists_the_changed_fields() {
        let mut after = defaults_json();
        after["id"] = json!("mss_1");
        after["prScans"] = json!(false);
        let event = settings_event(None, &after);
        assert_eq!(event.entity_type, "merge_security_settings");
        let changes = event.changes.unwrap_or_default();
        assert!(changes.contains_key("prScans"));
        assert!(!changes.contains_key("failOnError"));
    }
}
