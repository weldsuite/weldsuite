//! The finding tools of WeldAgent (`merge_list_findings`, `merge_get_finding`,
//! `merge_update_finding`) and WeldConnect's `merge.update_finding`, called
//! from [`crate::across`] after it has checked the member's permission
//! (`merge_security:read`; `merge_security:triage` for the update).
//!
//! What an agent sees of a finding leaves out the secret fingerprint always,
//! and for a secret finding the preview and snippet too: a model has no use
//! for them.

use sea_orm::sea_query::NullOrdering;
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, Order, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::{Map, Value, json};
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::validation::{Issues, Number, Presence};
use weldsuite_schema::tenant::{merge_findings, merge_repositories};

use super::across_triage::{TriageInput, TriageRefusal, triage};
use crate::PendingEvent;
use crate::db::{ilike, like_pattern};

const KINDS: [&str; 5] = ["dependency", "secret", "code", "config", "licence"];
const SEVERITIES: [&str; 5] = ["critical", "high", "medium", "low", "unknown"];
const STATUSES: [&str; 3] = ["open", "fixed", "dismissed"];

/// Findings a list returns at most, and by default.
const MAX_LIMIT: u64 = 50;
const DEFAULT_LIMIT: u64 = 25;

/// A finding as an agent or a workflow sees it: the row without
/// `secretHmac`, and for a secret without its preview and snippet.
pub(crate) fn finding_dto(finding: &merge_findings::Model) -> Value {
    let mut value = serde_json::to_value(finding).unwrap_or(Value::Null);
    if let Some(fields) = value.as_object_mut() {
        fields.remove("secretHmac");
        if finding.kind == "secret" {
            fields.remove("secretPreview");
            fields.remove("snippet");
        }
    }
    value
}

/// A finding as the member routes and the release detail show it: the row
/// without the secret fingerprint, with its repository.
pub(crate) fn member_dto(
    finding: &merge_findings::Model,
    repository: &merge_repositories::Model,
) -> Value {
    let mut value = serde_json::to_value(finding).unwrap_or(Value::Null);
    if let Some(fields) = value.as_object_mut() {
        fields.remove("secretHmac");
        fields.insert(
            "repository".to_owned(),
            json!({
                "id": repository.id,
                "fullName": repository.full_name,
                "provider": repository.provider,
                "url": repository.url,
            }),
        );
    }
    value
}

/// What the list tool asks for.
#[derive(Debug, Default, PartialEq)]
pub(crate) struct ListInput {
    pub(crate) repository_id: Option<String>,
    pub(crate) kinds: Vec<String>,
    pub(crate) severities: Vec<String>,
    pub(crate) statuses: Vec<String>,
    pub(crate) known_exploited: Option<bool>,
    pub(crate) q: Option<String>,
    pub(crate) limit: u64,
    pub(crate) offset: u64,
}

/// A value that is one string, a comma list or an array of strings.
fn strings_of(value: Option<&Value>) -> Vec<String> {
    match value {
        Some(Value::String(list)) => list
            .split(',')
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty())
            .collect(),
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect(),
        _ => Vec::new(),
    }
}

/// The values of `key` that are not one of `allowed`, as an issue.
fn only(issues: &mut Issues, key: &str, values: &[String], allowed: &[&str]) {
    if values.iter().any(|v| !allowed.contains(&v.as_str())) {
        issues.custom(key, &format!("Expected one of {}", allowed.join(", ")));
    }
}

#[allow(clippy::cast_precision_loss, reason = "MAX_LIMIT is 50")]
pub(crate) fn read_list_input(issues: &mut Issues, fields: &Map<String, Value>) -> ListInput {
    let kinds = strings_of(fields.get("kind"));
    let severities = strings_of(fields.get("severity"));
    let statuses = strings_of(fields.get("status"));
    only(issues, "kind", &kinds, &KINDS);
    only(issues, "severity", &severities, &SEVERITIES);
    only(issues, "status", &statuses, &STATUSES);
    let limit = issues
        .whole_number(
            fields,
            "limit",
            Presence::Optional,
            Number {
                min: Some(1.0),
                max: Some(MAX_LIMIT as f64),
                ..Number::default()
            },
        )
        .into_option()
        .and_then(|n| u64::try_from(n).ok())
        .unwrap_or(DEFAULT_LIMIT);
    let offset = issues
        .whole_number(
            fields,
            "offset",
            Presence::Optional,
            Number {
                min: Some(0.0),
                ..Number::default()
            },
        )
        .into_option()
        .and_then(|n| u64::try_from(n).ok())
        .unwrap_or(0);
    ListInput {
        repository_id: issues
            .text(fields, "repositoryId", Presence::Nullish, Some(1), None)
            .into_option(),
        kinds,
        severities,
        statuses: if statuses.is_empty() {
            vec!["open".to_owned()]
        } else {
            statuses
        },
        known_exploited: issues
            .boolean(fields, "knownExploited", Presence::Optional)
            .into_option(),
        q: issues
            .text(fields, "q", Presence::Nullish, Some(1), Some(200))
            .into_option(),
        limit,
        offset,
    }
}

/// `{ findings, hasMore }`: knownExploited first, then severity, EPSS and
/// recency, like the member list.
pub(crate) async fn list_findings(db: &PgPool, input: &ListInput) -> Result<Value, DbErr> {
    let mut select = merge_findings::Entity::find()
        .filter(merge_findings::Column::DeletedAt.is_null())
        .filter(merge_findings::Column::Status.is_in(input.statuses.clone()))
        .filter(
            merge_findings::Column::RepositoryId.in_subquery(
                sea_orm::sea_query::Query::select()
                    .column(merge_repositories::Column::Id)
                    .from(merge_repositories::Entity)
                    .and_where(merge_repositories::Column::DeletedAt.is_null())
                    .to_owned(),
            ),
        );
    if let Some(repository_id) = &input.repository_id {
        select = select.filter(merge_findings::Column::RepositoryId.eq(repository_id));
    }
    if !input.kinds.is_empty() {
        select = select.filter(merge_findings::Column::Kind.is_in(input.kinds.clone()));
    }
    if !input.severities.is_empty() {
        select = select.filter(merge_findings::Column::Severity.is_in(input.severities.clone()));
    }
    if let Some(exploited) = input.known_exploited {
        select = select.filter(merge_findings::Column::KnownExploited.eq(exploited));
    }
    if let Some(q) = &input.q {
        let pattern = like_pattern(q);
        select = select.filter(
            Condition::any()
                .add(ilike(merge_findings::Column::Title, &pattern))
                .add(ilike(merge_findings::Column::PackageName, &pattern))
                .add(ilike(merge_findings::Column::RuleId, &pattern))
                .add(ilike(merge_findings::Column::FilePath, &pattern)),
        );
    }
    let rows = select
        .order_by_desc(merge_findings::Column::KnownExploited)
        .order_by_desc(merge_findings::Column::SeverityRank)
        .order_by_with_nulls(
            merge_findings::Column::EpssPercentile,
            Order::Desc,
            NullOrdering::Last,
        )
        .order_by_desc(merge_findings::Column::LastSeenAt)
        .order_by_asc(merge_findings::Column::Id)
        .offset(input.offset)
        .limit(input.limit + 1)
        .all(&orm(db))
        .await?;
    let has_more = u64::try_from(rows.len()).unwrap_or(u64::MAX) > input.limit;
    let findings: Vec<Value> = rows
        .iter()
        .take(usize::try_from(input.limit).unwrap_or(usize::MAX))
        .map(|finding| {
            let mut dto = finding_dto(finding);
            // A list stays short: the code and the advisory text are in the detail.
            if let Some(fields) = dto.as_object_mut() {
                for heavy in ["snippet", "details", "summary"] {
                    fields.remove(heavy);
                }
            }
            dto
        })
        .collect();
    Ok(json!({ "findings": findings, "hasMore": has_more }))
}

/// The finding with its repository's name, or `None`.
pub(crate) async fn get_finding(db: &PgPool, id: &str) -> Result<Option<Value>, DbErr> {
    let Some(finding) = merge_findings::Entity::find_by_id(id.to_owned())
        .one(&orm(db))
        .await?
        .filter(|finding| finding.deleted_at.is_none())
    else {
        return Ok(None);
    };
    let repository = merge_repositories::Entity::find_by_id(finding.repository_id.clone())
        .one(&orm(db))
        .await?;
    let mut dto = finding_dto(&finding);
    if let Some(fields) = dto.as_object_mut() {
        fields.insert(
            "repository".to_owned(),
            repository.map_or(Value::Null, |repository| {
                json!({
                    "id": repository.id,
                    "fullName": repository.full_name,
                    "provider": repository.provider,
                    "url": repository.url,
                })
            }),
        );
    }
    Ok(Some(dto))
}

/// `{ findingId }`.
pub(crate) fn read_finding_ref(issues: &mut Issues, fields: &Map<String, Value>) -> String {
    issues
        .text(fields, "findingId", Presence::Required, Some(1), None)
        .into_option()
        .unwrap_or_default()
}

/// A triage done for a tool or an action: the finding as it is now and the
/// events to publish, or why not.
pub(crate) async fn update_finding(
    db: &PgPool,
    input: &TriageInput,
    user_id: &str,
) -> Result<Result<(Value, Vec<PendingEvent>), String>, DbErr> {
    Ok(match triage(db, input, user_id).await? {
        Ok((finding, events)) => Ok((finding_dto(&finding), events)),
        Err(TriageRefusal::NotFound) => Err(format!("Finding {} was not found", input.finding_id)),
        Err(TriageRefusal::Invalid(message)) => Err(message.to_owned()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[allow(clippy::needless_pass_by_value, reason = "tests pass json! literals")]
    fn read(value: Value) -> (ListInput, bool) {
        let fields = value.as_object().cloned().unwrap_or_default();
        let mut issues = Issues::default();
        let input = read_list_input(&mut issues, &fields);
        (input, issues.finish().is_ok())
    }

    #[test]
    fn a_list_defaults_to_open_findings() {
        let (input, ok) = read(json!({}));
        assert!(ok);
        assert_eq!(input.statuses, ["open"]);
        assert_eq!(input.limit, DEFAULT_LIMIT);
    }

    #[test]
    fn lists_come_as_text_or_arrays_and_are_checked() {
        let (input, ok) =
            read(json!({ "severity": "critical,high", "kind": ["secret"], "limit": 10 }));
        assert!(ok);
        assert_eq!(input.severities, ["critical", "high"]);
        assert_eq!(input.kinds, ["secret"]);
        assert_eq!(input.limit, 10);
        assert!(!read(json!({ "severity": "dire" })).1);
        assert!(!read(json!({ "limit": 500 })).1);
    }
}
