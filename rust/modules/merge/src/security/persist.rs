//! A scan's results into the tenant: dependencies and findings upserted by
//! fingerprint, the lifecycle (fixed, reopened, dismissal expiry), SLA due
//! dates, the scan row.
//!
//! The lifecycle is [`plan`], a pure function from what the table holds and
//! what the scan saw to a list of [`Change`]s; [`persist_findings`] runs it.
//!
//! - A finding seen for the first time is `open`, with `sla_due_at` from the
//!   policy's `sla_days`.
//! - Seen again: `last_seen` moves. A `fixed` finding that comes back, and a
//!   dismissal past `dismissed_until`, reopen.
//! - A full default-branch scan marks `open` findings it no longer sees as
//!   `fixed`, but only for kinds the scan actually ran, and never secrets
//!   (deleting a secret from the code doesn't fix it; rotating it does, which
//!   is `revoked`).

use std::collections::{HashMap, HashSet};

use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, ExprTrait, FromQueryResult, QueryFilter,
    QueryOrder, QuerySelect,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use time::OffsetDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::generate_id;
use weldsuite_merge_scan::Kind;
use weldsuite_merge_scan::sbom::Component;
use weldsuite_schema::tenant::{
    merge_dependencies, merge_findings, merge_repositories, merge_scans,
};

use super::candidate::{Candidate, counts_json};
use super::model::scan_status;
use super::policy::Policy;
use crate::PendingEvent;

/// The most rows one insert carries (Postgres allows 65,535 parameters).
const CHUNK: usize = 200;

/// Scan rows are kept this long, except each repository's latest.
pub(crate) const SCAN_RETENTION_DAYS: i64 = 90;

// ── The lifecycle ───────────────────────────────────────────────────────────

/// A finding the table holds, as much of it as the lifecycle needs.
#[derive(Debug, Clone, PartialEq, FromQueryResult)]
pub(crate) struct Existing {
    pub(crate) id: String,
    pub(crate) fingerprint: String,
    pub(crate) kind: String,
    pub(crate) status: String,
    pub(crate) dismissed_until: Option<OffsetDateTime>,
    pub(crate) severity: String,
    pub(crate) known_exploited: bool,
    pub(crate) epss_percentile: Option<f64>,
    pub(crate) fixed_versions: Value,
    pub(crate) title: String,
    pub(crate) rule_id: String,
    pub(crate) package_name: Option<String>,
}

/// What a scan does to the table.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Rules<'a> {
    pub(crate) now: OffsetDateTime,
    /// A full default-branch scan (or a rematch): what it no longer sees is
    /// fixed.
    pub(crate) mark_fixed: bool,
    /// The kinds the scan ran successfully.
    pub(crate) fix_kinds: &'a [Kind],
}

/// One step of the plan.
#[derive(Debug, PartialEq)]
pub(crate) enum Change<'a> {
    Create(&'a Candidate),
    /// `why`: `regression` (it was fixed) or `dismissal_expired`.
    Reopen {
        existing: &'a Existing,
        candidate: &'a Candidate,
        why: &'static str,
    },
    /// The advisory or rule data moved. `notable`: the severity, the KEV
    /// flag or the fixed versions changed (an `updated` event); otherwise it
    /// is only fresher scores.
    Refresh {
        existing: &'a Existing,
        candidate: &'a Candidate,
        notable: bool,
    },
    Touch(&'a Existing),
    Fix(&'a Existing),
}

fn versions(value: &Value) -> Vec<&str> {
    value
        .as_array()
        .map(|list| list.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default()
}

fn notable(existing: &Existing, candidate: &Candidate) -> bool {
    existing.severity != candidate.severity.as_str()
        || existing.known_exploited != candidate.known_exploited
        || versions(&existing.fixed_versions)
            != candidate
                .fixed_versions
                .iter()
                .map(String::as_str)
                .collect::<Vec<_>>()
}

fn minor(existing: &Existing, candidate: &Candidate) -> bool {
    match (existing.epss_percentile, candidate.epss_percentile) {
        (Some(before), Some(after)) => (before - after).abs() >= 0.01,
        (None, Some(_)) => true,
        _ => false,
    }
}

fn expired(existing: &Existing, now: OffsetDateTime) -> bool {
    existing.dismissed_until.is_some_and(|until| until <= now)
}

/// The lifecycle: what the table holds against what the scan saw.
pub(crate) fn plan<'a>(
    existing: &'a [Existing],
    candidates: &'a [Candidate],
    rules: &Rules<'_>,
) -> Vec<Change<'a>> {
    let by_fingerprint: HashMap<&str, &Existing> = existing
        .iter()
        .map(|row| (row.fingerprint.as_str(), row))
        .collect();
    let mut changes = Vec::new();
    for candidate in candidates {
        let Some(&row) = by_fingerprint.get(candidate.fingerprint.as_str()) else {
            changes.push(Change::Create(candidate));
            continue;
        };
        let change = match row.status.as_str() {
            "fixed" => Change::Reopen {
                existing: row,
                candidate,
                why: "regression",
            },
            "dismissed" if expired(row, rules.now) => Change::Reopen {
                existing: row,
                candidate,
                why: "dismissal_expired",
            },
            _ if notable(row, candidate) => Change::Refresh {
                existing: row,
                candidate,
                notable: true,
            },
            _ if minor(row, candidate) => Change::Refresh {
                existing: row,
                candidate,
                notable: false,
            },
            _ => Change::Touch(row),
        };
        changes.push(change);
    }
    if rules.mark_fixed {
        let seen: HashSet<&str> = candidates
            .iter()
            .map(|candidate| candidate.fingerprint.as_str())
            .collect();
        for row in existing {
            let Some(kind) = Kind::parse(&row.kind) else {
                continue;
            };
            if kind == Kind::Secret
                || !rules.fix_kinds.contains(&kind)
                || seen.contains(row.fingerprint.as_str())
            {
                continue;
            }
            let gone =
                row.status == "open" || (row.status == "dismissed" && expired(row, rules.now));
            if gone {
                changes.push(Change::Fix(row));
            }
        }
    }
    changes
}

// ── Running it ──────────────────────────────────────────────────────────────

/// What a scan did to a repository's findings.
#[derive(Debug, Default)]
pub(crate) struct Persisted {
    /// `merge_findings.id`s the scan created or reopened (at most
    /// [`MAX_LISTED`]).
    pub(crate) opened: Vec<String>,
    pub(crate) fixed: Vec<String>,
    pub(crate) created: usize,
    pub(crate) reopened: usize,
    pub(crate) updated: usize,
    pub(crate) fixed_count: usize,
    /// `counts` for the scan row: the open findings the scan saw.
    pub(crate) counts: Value,
    /// The entity events, to publish.
    pub(crate) events: Vec<PendingEvent>,
}

/// How many ids a [`Persisted`] lists.
pub(crate) const MAX_LISTED: usize = 1000;

/// What [`persist_findings`] needs to know.
pub(crate) struct Input<'a> {
    pub(crate) repository_id: &'a str,
    pub(crate) scan_id: &'a str,
    pub(crate) candidates: &'a [Candidate],
    /// `dependency_key` to `merge_dependencies.id`, to link dependency
    /// findings.
    pub(crate) dependency_ids: &'a HashMap<String, String>,
    pub(crate) policy: &'a Policy,
    pub(crate) mark_fixed: bool,
    pub(crate) fix_kinds: &'a [Kind],
    /// Move `last_seen` of what was seen (not for a rematch: no scan saw the
    /// code).
    pub(crate) touch: bool,
    pub(crate) now: OffsetDateTime,
}

fn fit(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

fn fit_opt(text: Option<&String>, max: usize) -> Option<String> {
    text.map(|text| fit(text, max))
}

/// What a finding event says about the finding.
pub(crate) struct Facts<'a> {
    pub(crate) repository_id: &'a str,
    pub(crate) kind: &'a str,
    pub(crate) severity: &'a str,
    pub(crate) status: &'a str,
    pub(crate) rule_id: &'a str,
    pub(crate) title: &'a str,
    pub(crate) scan_id: &'a str,
    pub(crate) known_exploited: bool,
    pub(crate) package_name: Option<&'a str>,
}

pub(crate) fn finding_event(action: &'static str, id: &str, facts: &Facts<'_>) -> PendingEvent {
    // No snippet and no secret: the finding's identity and risk only.
    PendingEvent::new(
        "merge_finding",
        action,
        id,
        json!({
            "id": id,
            "repositoryId": facts.repository_id,
            "kind": facts.kind,
            "severity": facts.severity,
            "status": facts.status,
            "ruleId": facts.rule_id,
            "title": facts.title,
            "scanId": facts.scan_id,
            "knownExploited": facts.known_exploited,
            "packageName": facts.package_name,
        }),
    )
}

fn new_row(
    candidate: &Candidate,
    input: &Input<'_>,
    id: String,
    introduced_by: Option<&String>,
) -> merge_findings::ActiveModel {
    let now = input.now;
    let policy = input.policy;
    merge_findings::ActiveModel {
        id: Set(id),
        repository_id: Set(input.repository_id.to_owned()),
        kind: Set(candidate.kind.as_str().to_owned()),
        fingerprint: Set(candidate.fingerprint.clone()),
        rule_id: Set(fit(&candidate.rule_id, 300)),
        aliases: Set(json!(candidate.aliases)),
        title: Set(fit(&candidate.title, 500)),
        summary: Set(candidate.summary.clone()),
        severity: Set(candidate.severity.as_str().to_owned()),
        severity_rank: Set(i16::from(candidate.severity.rank())),
        cvss_score: Set(candidate.cvss_score),
        cvss_vector: Set(fit_opt(candidate.cvss_vector.as_ref(), 200)),
        epss: Set(candidate.epss),
        epss_percentile: Set(candidate.epss_percentile),
        known_exploited: Set(candidate.known_exploited),
        purl: Set(fit_opt(candidate.purl.as_ref(), 1000)),
        package_name: Set(fit_opt(candidate.package_name.as_ref(), 300)),
        installed_version: Set(fit_opt(candidate.installed_version.as_ref(), 300)),
        fixed_versions: Set(json!(candidate.fixed_versions)),
        dependency_id: Set(candidate
            .dependency_key
            .as_ref()
            .and_then(|key| input.dependency_ids.get(key))
            .cloned()),
        from_range: Set(candidate.from_range),
        dependency_scope: Set(candidate.dependency_scope.clone()),
        file_path: Set(fit_opt(candidate.file_path.as_ref(), 1000)),
        start_line: Set(candidate.start_line),
        end_line: Set(candidate.end_line),
        snippet: Set(candidate
            .snippet
            .clone()
            .filter(|_| policy.store_snippets && candidate.kind != Kind::Secret)),
        secret_preview: Set(fit_opt(candidate.secret_preview.as_ref(), 20)),
        secret_hmac: Set(candidate.secret_hmac.clone()),
        tags: Set(json!(candidate.tags)),
        details: Set(candidate.details.clone()),
        status: Set("open".to_owned()),
        introduced_by_pull_request_id: Set(introduced_by.cloned()),
        first_seen_scan_id: Set(input.scan_id.to_owned()),
        last_seen_scan_id: Set(input.scan_id.to_owned()),
        first_seen_at: Set(now),
        last_seen_at: Set(now),
        sla_due_at: Set(policy.sla_due(candidate.severity, now)),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    }
}

/// The existing findings of a repository, as the lifecycle needs them.
pub(crate) async fn load_existing(
    db: &PgPool,
    repository_id: &str,
) -> Result<Vec<Existing>, DbErr> {
    use merge_findings::Column;
    merge_findings::Entity::find()
        .select_only()
        .columns([
            Column::Id,
            Column::Fingerprint,
            Column::Kind,
            Column::Status,
            Column::DismissedUntil,
            Column::Severity,
            Column::KnownExploited,
            Column::EpssPercentile,
            Column::FixedVersions,
            Column::Title,
            Column::RuleId,
            Column::PackageName,
        ])
        .filter(Column::RepositoryId.eq(repository_id))
        .filter(Column::DeletedAt.is_null())
        .into_model::<Existing>()
        .all(&orm(db))
        .await
}

/// Recent pull request scans' introduced fingerprints, newest first win:
/// the pull request a new default-branch finding came in with.
async fn introduced_by_pull_requests(
    db: &PgPool,
    repository_id: &str,
    now: OffsetDateTime,
) -> Result<HashMap<String, String>, DbErr> {
    use merge_scans::Column;
    let rows: Vec<(Option<String>, Option<Value>)> = merge_scans::Entity::find()
        .select_only()
        .columns([Column::PullRequestId, Column::Introduced])
        .filter(Column::RepositoryId.eq(repository_id))
        .filter(Column::PullRequestId.is_not_null())
        .filter(Column::Introduced.is_not_null())
        .filter(Column::Status.is_in([scan_status::SUCCEEDED, scan_status::PARTIAL]))
        .filter(Column::CreatedAt.gt(now - time::Duration::days(30)))
        .filter(Column::DeletedAt.is_null())
        .order_by_desc(Column::CreatedAt)
        .limit(200)
        .into_tuple()
        .all(&orm(db))
        .await?;
    let mut map = HashMap::new();
    for (pull_request, introduced) in rows {
        let (Some(pull_request), Some(Value::Array(items))) = (pull_request, introduced) else {
            continue;
        };
        for item in items {
            if let Some(fingerprint) = item.get("fingerprint").and_then(Value::as_str) {
                map.entry(fingerprint.to_owned())
                    .or_insert_with(|| pull_request.clone());
            }
        }
    }
    Ok(map)
}

fn push_limited(list: &mut Vec<String>, id: &str) {
    if list.len() < MAX_LISTED {
        list.push(id.to_owned());
    }
}

/// Runs the lifecycle for one repository: inserts, reopens, refreshes,
/// touches and fixes, and the events for them (published by the caller after
/// the write).
pub(crate) async fn persist_findings(db: &PgPool, input: &Input<'_>) -> Result<Persisted, DbErr> {
    use merge_findings::Column;
    let existing = load_existing(db, input.repository_id).await?;
    let rules = Rules {
        now: input.now,
        mark_fixed: input.mark_fixed,
        fix_kinds: input.fix_kinds,
    };
    let changes = plan(&existing, input.candidates, &rules);
    let conn = orm(db);
    let mut out = Persisted::default();
    let repository_id = input.repository_id;
    let scan_id = input.scan_id;
    let now = input.now;

    // What was seen and stays as it is: `last_seen` moves in bulk.
    let mut touched: Vec<String> = Vec::new();
    let mut inserts: Vec<(String, &Candidate)> = Vec::new();
    let introduced_by = if changes.iter().any(|c| matches!(c, Change::Create(_))) {
        introduced_by_pull_requests(db, repository_id, now).await?
    } else {
        HashMap::new()
    };
    let mut fixes: Vec<&Existing> = Vec::new();
    // Dismissed findings don't count as open.
    let dismissed: HashSet<&str> = existing
        .iter()
        .filter(|row| row.status == "dismissed")
        .map(|row| row.fingerprint.as_str())
        .collect();
    let mut reopened_fingerprints: HashSet<&str> = HashSet::new();

    for change in &changes {
        match change {
            Change::Create(candidate) => {
                inserts.push((generate_id("mfd"), candidate));
            }
            Change::Touch(row) => touched.push(row.id.clone()),
            Change::Refresh {
                existing: row,
                candidate,
                notable,
            } => {
                let mut update = merge_findings::Entity::update_many()
                    .col_expr(Column::Severity, Expr::value(candidate.severity.as_str()))
                    .col_expr(
                        Column::SeverityRank,
                        Expr::value(i16::from(candidate.severity.rank())),
                    )
                    .col_expr(Column::CvssScore, Expr::value(candidate.cvss_score))
                    .col_expr(
                        Column::CvssVector,
                        Expr::value(candidate.cvss_vector.clone()),
                    )
                    .col_expr(Column::Epss, Expr::value(candidate.epss))
                    .col_expr(
                        Column::EpssPercentile,
                        Expr::value(candidate.epss_percentile),
                    )
                    .col_expr(
                        Column::KnownExploited,
                        Expr::value(candidate.known_exploited),
                    )
                    .col_expr(
                        Column::FixedVersions,
                        Expr::value(json!(candidate.fixed_versions)),
                    )
                    .col_expr(Column::UpdatedAt, Expr::value(now));
                if input.touch {
                    update = update
                        .col_expr(Column::LastSeenScanId, Expr::value(scan_id))
                        .col_expr(Column::LastSeenAt, Expr::value(now));
                }
                update
                    .filter(Column::Id.eq(row.id.as_str()))
                    .exec(&conn)
                    .await?;
                if *notable {
                    out.updated += 1;
                    out.events.push(finding_event(
                        "updated",
                        &row.id,
                        &Facts {
                            repository_id,
                            kind: &row.kind,
                            severity: candidate.severity.as_str(),
                            status: &row.status,
                            rule_id: &row.rule_id,
                            title: &row.title,
                            scan_id,
                            known_exploited: candidate.known_exploited,
                            package_name: row.package_name.as_deref(),
                        },
                    ));
                }
            }
            Change::Reopen {
                existing: row,
                candidate,
                why: _,
            } => {
                merge_findings::Entity::update_many()
                    .col_expr(Column::Status, Expr::value("open"))
                    .col_expr(Column::Resolution, Expr::value(None::<String>))
                    .col_expr(Column::ResolutionNote, Expr::value(None::<String>))
                    .col_expr(Column::DismissedUntil, Expr::value(None::<OffsetDateTime>))
                    .col_expr(Column::TriagedByUserId, Expr::value(None::<String>))
                    .col_expr(Column::TriagedAt, Expr::value(None::<OffsetDateTime>))
                    .col_expr(Column::FixedAt, Expr::value(None::<OffsetDateTime>))
                    .col_expr(Column::Severity, Expr::value(candidate.severity.as_str()))
                    .col_expr(
                        Column::SeverityRank,
                        Expr::value(i16::from(candidate.severity.rank())),
                    )
                    .col_expr(
                        Column::KnownExploited,
                        Expr::value(candidate.known_exploited),
                    )
                    .col_expr(
                        Column::FixedVersions,
                        Expr::value(json!(candidate.fixed_versions)),
                    )
                    .col_expr(
                        Column::SlaDueAt,
                        Expr::value(input.policy.sla_due(candidate.severity, now)),
                    )
                    .col_expr(Column::LastSeenScanId, Expr::value(scan_id))
                    .col_expr(Column::LastSeenAt, Expr::value(now))
                    .col_expr(Column::UpdatedAt, Expr::value(now))
                    .filter(Column::Id.eq(row.id.as_str()))
                    .exec(&conn)
                    .await?;
                out.reopened += 1;
                push_limited(&mut out.opened, &row.id);
                reopened_fingerprints.insert(row.fingerprint.as_str());
                out.events.push(finding_event(
                    "reopened",
                    &row.id,
                    &Facts {
                        repository_id,
                        kind: &row.kind,
                        severity: candidate.severity.as_str(),
                        status: "open",
                        rule_id: &row.rule_id,
                        title: &row.title,
                        scan_id,
                        known_exploited: candidate.known_exploited,
                        package_name: row.package_name.as_deref(),
                    },
                ));
            }
            Change::Fix(row) => fixes.push(row),
        }
    }

    if input.touch {
        for chunk in touched.chunks(1000) {
            merge_findings::Entity::update_many()
                .col_expr(Column::LastSeenScanId, Expr::value(scan_id))
                .col_expr(Column::LastSeenAt, Expr::value(now))
                .filter(Column::Id.is_in(chunk.iter().cloned()))
                .exec(&conn)
                .await?;
        }
    }

    // Only the rows this insert wrote count: a concurrent scan may have
    // inserted the same fingerprint first (`DO NOTHING`), and that row is not
    // ours to announce.
    let mut inserted_ids: HashSet<String> = HashSet::new();
    for chunk in inserts.chunks(CHUNK) {
        let rows: Vec<merge_findings::ActiveModel> = chunk
            .iter()
            .map(|(id, candidate)| {
                new_row(
                    candidate,
                    input,
                    id.clone(),
                    introduced_by.get(&candidate.fingerprint),
                )
            })
            .collect();
        let written = merge_findings::Entity::insert_many(rows)
            .on_conflict(
                OnConflict::columns([Column::RepositoryId, Column::Fingerprint])
                    .target_and_where(Expr::col(Column::DeletedAt).is_null())
                    .do_nothing()
                    .to_owned(),
            )
            .exec_with_returning_keys(&conn)
            .await?;
        inserted_ids.extend(written);
    }
    for (id, candidate) in keep_inserted(&inserts, &inserted_ids) {
        out.created += 1;
        push_limited(&mut out.opened, id);
        out.events.push(finding_event(
            "created",
            id,
            &Facts {
                repository_id,
                kind: candidate.kind.as_str(),
                severity: candidate.severity.as_str(),
                status: "open",
                rule_id: &candidate.rule_id,
                title: &candidate.title,
                scan_id,
                known_exploited: candidate.known_exploited,
                package_name: candidate.package_name.as_deref(),
            },
        ));
    }

    for chunk in fixes.chunks(1000) {
        merge_findings::Entity::update_many()
            .col_expr(Column::Status, Expr::value("fixed"))
            .col_expr(Column::FixedAt, Expr::value(now))
            .col_expr(Column::UpdatedAt, Expr::value(now))
            .filter(Column::Id.is_in(chunk.iter().map(|row| row.id.clone())))
            .exec(&conn)
            .await?;
    }
    for row in &fixes {
        out.fixed_count += 1;
        push_limited(&mut out.fixed, &row.id);
        out.events.push(finding_event(
            "fixed",
            &row.id,
            &Facts {
                repository_id,
                kind: &row.kind,
                severity: &row.severity,
                status: "fixed",
                rule_id: &row.rule_id,
                title: &row.title,
                scan_id,
                known_exploited: row.known_exploited,
                package_name: row.package_name.as_deref(),
            },
        ));
    }

    out.counts = counts_json(input.candidates.iter().filter(|candidate| {
        !dismissed.contains(candidate.fingerprint.as_str())
            || reopened_fingerprints.contains(candidate.fingerprint.as_str())
    }));
    Ok(out)
}

/// The planned inserts the database actually wrote.
fn keep_inserted<'a, T>(
    planned: &'a [(String, T)],
    inserted: &HashSet<String>,
) -> impl Iterator<Item = &'a (String, T)> {
    planned.iter().filter(|(id, _)| inserted.contains(id))
}

// ── Dependencies ────────────────────────────────────────────────────────────

/// A package of the inventory with the licences it ended up with.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DependencyRow {
    pub(crate) component: Component,
    pub(crate) licences: Vec<String>,
    /// `lockfile` (declared) or `bundle` (`merge-vulndb`'s licence data).
    pub(crate) licence_source: Option<String>,
}

/// `merge_dependencies.dependency_key`: the SHA-256 of the manifest and the
/// purl (so a package in two manifests is two rows).
pub(crate) fn dependency_key(manifest_path: &str, purl: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(manifest_path.as_bytes());
    hasher.update([0u8]);
    hasher.update(purl.as_bytes());
    hex::encode(hasher.finalize())
}

/// Replaces a repository's inventory with this scan's: upserts by key and
/// removes what the scan no longer lists, unless `prune` is off (a scan that
/// left files out does not know what is gone). Answers `dependency_key` to id.
pub(crate) async fn replace_dependencies(
    db: &PgPool,
    repository_id: &str,
    scan_id: &str,
    now: OffsetDateTime,
    rows: &[DependencyRow],
    prune: bool,
) -> Result<HashMap<String, String>, DbErr> {
    use merge_dependencies::Column;
    let conn = orm(db);
    for chunk in rows.chunks(CHUNK) {
        let models: Vec<merge_dependencies::ActiveModel> = chunk
            .iter()
            .map(|row| {
                let component = &row.component;
                merge_dependencies::ActiveModel {
                    id: Set(generate_id("mdp")),
                    repository_id: Set(repository_id.to_owned()),
                    dependency_key: Set(dependency_key(&component.manifest_path, &component.purl)),
                    manifest_path: Set(fit(&component.manifest_path, 1000)),
                    ecosystem: Set(component.ecosystem.osv_name().to_owned()),
                    name: Set(fit(&component.name, 300)),
                    version: Set(fit(&component.version, 300)),
                    purl: Set(fit(&component.purl, 1000)),
                    direct: Set(component.direct),
                    scope: Set(component.scope.as_str().to_owned()),
                    from_range: Set(component.from_range),
                    licences: Set(json!(row.licences)),
                    licence_source: Set(row.licence_source.clone()),
                    first_seen_at: Set(now),
                    last_seen_scan_id: Set(scan_id.to_owned()),
                    created_at: Set(now),
                    updated_at: Set(now),
                    ..Default::default()
                }
            })
            .collect();
        merge_dependencies::Entity::insert_many(models)
            .on_conflict(
                OnConflict::columns([Column::RepositoryId, Column::DependencyKey])
                    .target_and_where(Expr::col(Column::DeletedAt).is_null())
                    .update_columns([
                        Column::ManifestPath,
                        Column::Ecosystem,
                        Column::Name,
                        Column::Version,
                        Column::Purl,
                        Column::Direct,
                        Column::Scope,
                        Column::FromRange,
                        Column::Licences,
                        Column::LicenceSource,
                        Column::LastSeenScanId,
                        Column::UpdatedAt,
                    ])
                    .to_owned(),
            )
            .exec_without_returning(&conn)
            .await?;
    }
    if prune {
        merge_dependencies::Entity::delete_many()
            .filter(Column::RepositoryId.eq(repository_id))
            .filter(Column::LastSeenScanId.ne(scan_id))
            .exec(&conn)
            .await?;
    }
    let keys: Vec<(String, String)> = merge_dependencies::Entity::find()
        .select_only()
        .columns([Column::DependencyKey, Column::Id])
        .filter(Column::RepositoryId.eq(repository_id))
        .filter(Column::DeletedAt.is_null())
        .into_tuple()
        .all(&conn)
        .await?;
    Ok(keys.into_iter().collect())
}

// ── The scan row ────────────────────────────────────────────────────────────

/// What a finished scan writes to its row. `None` leaves the column.
#[derive(Debug, Default)]
pub(crate) struct Finish {
    pub(crate) status: &'static str,
    pub(crate) error_code: Option<String>,
    pub(crate) error_message: Option<String>,
    pub(crate) mode: Option<&'static str>,
    pub(crate) scanners: Option<Value>,
    pub(crate) vulndb_version: Option<String>,
    pub(crate) sbom_file_id: Option<String>,
    pub(crate) counts: Option<Value>,
    pub(crate) introduced: Option<Value>,
    pub(crate) notes: Option<Value>,
    pub(crate) conclusion: Option<&'static str>,
    pub(crate) bytes_scanned: Option<i64>,
    pub(crate) files_scanned: Option<i32>,
}

/// Writes a scan's end state.
pub(crate) async fn finish_scan(
    db: &PgPool,
    scan_id: &str,
    finish: Finish,
    now: OffsetDateTime,
) -> Result<(), DbErr> {
    use merge_scans::Column;
    let mut update = merge_scans::Entity::update_many()
        .col_expr(Column::Status, Expr::value(finish.status))
        .col_expr(Column::FinishedAt, Expr::value(now))
        .col_expr(Column::UpdatedAt, Expr::value(now))
        .col_expr(Column::ErrorCode, Expr::value(finish.error_code))
        .col_expr(
            Column::ErrorMessage,
            Expr::value(finish.error_message.map(|message| fit(&message, 2000))),
        );
    if let Some(mode) = finish.mode {
        update = update.col_expr(Column::Mode, Expr::value(mode));
    }
    if let Some(scanners) = finish.scanners {
        update = update.col_expr(Column::Scanners, Expr::value(scanners));
    }
    if let Some(version) = finish.vulndb_version {
        update = update.col_expr(Column::VulndbVersion, Expr::value(fit(&version, 100)));
    }
    if let Some(file) = finish.sbom_file_id {
        update = update.col_expr(Column::SbomFileId, Expr::value(file));
    }
    if let Some(counts) = finish.counts {
        update = update.col_expr(Column::Counts, Expr::value(counts));
    }
    if let Some(introduced) = finish.introduced {
        update = update.col_expr(Column::Introduced, Expr::value(introduced));
    }
    if let Some(notes) = finish.notes {
        update = update.col_expr(Column::Notes, Expr::value(notes));
    }
    if let Some(conclusion) = finish.conclusion {
        update = update.col_expr(Column::Conclusion, Expr::value(conclusion));
    }
    if let Some(bytes) = finish.bytes_scanned {
        update = update.col_expr(Column::BytesScanned, Expr::value(bytes));
    }
    if let Some(files) = finish.files_scanned {
        update = update.col_expr(Column::FilesScanned, Expr::value(files));
    }
    update.filter(Column::Id.eq(scan_id)).exec(&orm(db)).await?;
    Ok(())
}

/// Whether the scan a repository points at was queued later than this one
/// (ties go by id, which sorts by creation too).
pub(crate) fn pointed_is_newer(
    pointed: (OffsetDateTime, &str),
    this: (OffsetDateTime, &str),
) -> bool {
    pointed.0 > this.0 || (pointed.0 == this.0 && pointed.1 > this.1)
}

/// What [`claim_repository`] found.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Claim {
    /// The repository now points at this scan; `previous` is what it
    /// pointed at before.
    Taken { previous: Option<String> },
    /// The repository points at a full scan queued later than this one:
    /// persisting this scan would put older data over newer.
    Superseded,
}

/// Points a repository at this full default-branch scan before its results
/// are persisted, unless it already points at one queued later. The swap is
/// conditional on the pointer being what was read, so two scans that finish
/// together cannot both pass: the older one is refused or the newer one
/// takes over.
pub(crate) async fn claim_repository(
    db: &PgPool,
    repository_id: &str,
    scan: (OffsetDateTime, &str),
    now: OffsetDateTime,
) -> Result<Claim, DbErr> {
    let conn = orm(db);
    for _ in 0..4 {
        let found: Option<Option<String>> = merge_repositories::Entity::find()
            .select_only()
            .column(merge_repositories::Column::SecurityLastScanId)
            .filter(merge_repositories::Column::Id.eq(repository_id))
            .into_tuple()
            .one(&conn)
            .await?;
        let Some(previous) = found else {
            return Err(DbErr::RecordNotFound("merge_repositories".to_owned()));
        };
        if let Some(pointed) = previous.as_deref().filter(|pointed| *pointed != scan.1) {
            let created: Option<OffsetDateTime> = merge_scans::Entity::find()
                .select_only()
                .column(merge_scans::Column::CreatedAt)
                .filter(merge_scans::Column::Id.eq(pointed))
                .into_tuple()
                .one(&conn)
                .await?;
            if created.is_some_and(|created| pointed_is_newer((created, pointed), scan)) {
                return Ok(Claim::Superseded);
            }
        }
        let mut update = merge_repositories::Entity::update_many()
            .col_expr(
                merge_repositories::Column::SecurityLastScanId,
                Expr::value(scan.1),
            )
            .col_expr(
                merge_repositories::Column::SecurityScannedAt,
                Expr::value(now),
            )
            .filter(merge_repositories::Column::Id.eq(repository_id));
        update = match &previous {
            Some(pointed) => {
                update.filter(merge_repositories::Column::SecurityLastScanId.eq(pointed.as_str()))
            }
            None => update.filter(merge_repositories::Column::SecurityLastScanId.is_null()),
        };
        if update.exec(&conn).await?.rows_affected == 1 {
            return Ok(Claim::Taken { previous });
        }
    }
    Err(DbErr::Custom(
        "merge_repositories.security_last_scan_id kept changing".to_owned(),
    ))
}

/// Gives the pointer back after a claimed scan failed to persist, unless a
/// newer scan has taken it since.
pub(crate) async fn release_repository(
    db: &PgPool,
    repository_id: &str,
    scan_id: &str,
    previous: Option<String>,
) -> Result<(), DbErr> {
    merge_repositories::Entity::update_many()
        .col_expr(
            merge_repositories::Column::SecurityLastScanId,
            Expr::value(previous),
        )
        .filter(merge_repositories::Column::Id.eq(repository_id))
        .filter(merge_repositories::Column::SecurityLastScanId.eq(scan_id))
        .exec(&orm(db))
        .await?;
    Ok(())
}

/// Scan rows older than the retention, except the repository's latest:
/// deleted when a scan ends.
pub(crate) async fn delete_expired_scans(
    db: &PgPool,
    repository_id: &str,
    latest_scan_id: Option<&str>,
    now: OffsetDateTime,
) -> Result<u64, DbErr> {
    use merge_scans::Column;
    let mut delete = merge_scans::Entity::delete_many()
        .filter(Column::RepositoryId.eq(repository_id))
        .filter(Column::CreatedAt.lt(now - time::Duration::days(SCAN_RETENTION_DAYS)))
        .filter(Column::Status.is_not_in([scan_status::QUEUED, scan_status::RUNNING]));
    if let Some(latest) = latest_scan_id {
        delete = delete.filter(Column::Id.ne(latest));
    }
    Ok(delete.exec(&orm(db)).await?.rows_affected)
}

/// Whether the scan row's status is one a scan ends in.
pub(crate) fn finished(status: &str) -> bool {
    scan_status::FINISHED.contains(&status)
}

#[cfg(test)]
mod tests {
    use weldsuite_merge_scan::Severity;

    use super::*;

    fn now() -> OffsetDateTime {
        OffsetDateTime::UNIX_EPOCH + time::Duration::days(100)
    }

    fn existing(fingerprint: &str, kind: &str, status: &str) -> Existing {
        Existing {
            id: format!("mfd_{fingerprint}"),
            fingerprint: fingerprint.to_owned(),
            kind: kind.to_owned(),
            status: status.to_owned(),
            dismissed_until: None,
            severity: "high".to_owned(),
            known_exploited: false,
            epss_percentile: Some(0.5),
            fixed_versions: json!(["1.2.3"]),
            title: "t".to_owned(),
            rule_id: "r".to_owned(),
            package_name: None,
        }
    }

    fn candidate(fingerprint: &str, kind: Kind) -> Candidate {
        let mut candidate =
            Candidate::new(kind, fingerprint.to_owned(), "r".to_owned(), "t".to_owned());
        candidate.severity = Severity::High;
        candidate.epss_percentile = Some(0.5);
        candidate.fixed_versions = vec!["1.2.3".to_owned()];
        candidate
    }

    fn rules(mark_fixed: bool) -> Rules<'static> {
        Rules {
            now: now(),
            mark_fixed,
            fix_kinds: &[Kind::Dependency, Kind::Code, Kind::Secret],
        }
    }

    #[test]
    fn only_inserted_rows_are_kept() {
        let planned = vec![
            ("a".to_owned(), 1),
            ("b".to_owned(), 2),
            ("c".to_owned(), 3),
        ];
        let inserted: HashSet<String> = ["a".to_owned(), "c".to_owned()].into();
        let kept: Vec<&str> = keep_inserted(&planned, &inserted)
            .map(|(id, _)| id.as_str())
            .collect();
        assert_eq!(kept, ["a", "c"]);
        assert_eq!(keep_inserted(&planned, &HashSet::new()).count(), 0);
    }

    #[test]
    fn an_older_scan_does_not_replace_a_newer_pointer() {
        let early = now();
        let late = now() + time::Duration::minutes(5);
        assert!(pointed_is_newer((late, "mscn_2"), (early, "mscn_1")));
        assert!(!pointed_is_newer((early, "mscn_1"), (late, "mscn_2")));
        // The same instant: the later id wins, a scan never beats itself.
        assert!(pointed_is_newer((early, "mscn_2"), (early, "mscn_1")));
        assert!(!pointed_is_newer((early, "mscn_1"), (early, "mscn_1")));
    }

    #[test]
    fn a_new_fingerprint_is_created_and_a_known_one_touched() {
        let rows = [existing("a", "dependency", "open")];
        let seen = [
            candidate("a", Kind::Dependency),
            candidate("b", Kind::Dependency),
        ];
        let changes = plan(&rows, &seen, &rules(false));
        assert!(matches!(changes[0], Change::Touch(_)));
        assert!(matches!(changes[1], Change::Create(c) if c.fingerprint == "b"));
        assert_eq!(changes.len(), 2);
    }

    #[test]
    fn a_fixed_finding_that_comes_back_reopens() {
        let rows = [existing("a", "dependency", "fixed")];
        let seen = [candidate("a", Kind::Dependency)];
        let changes = plan(&rows, &seen, &rules(true));
        assert!(matches!(
            changes[0],
            Change::Reopen {
                why: "regression",
                ..
            }
        ));
        assert_eq!(changes.len(), 1);
    }

    #[test]
    fn a_dismissal_reopens_only_past_its_date() {
        let mut live = existing("a", "code", "dismissed");
        live.dismissed_until = Some(now() + time::Duration::days(1));
        let mut lapsed = existing("b", "code", "dismissed");
        lapsed.dismissed_until = Some(now() - time::Duration::days(1));
        let forever = existing("c", "code", "dismissed");
        let rows = [live, lapsed, forever];
        let seen = [
            candidate("a", Kind::Code),
            candidate("b", Kind::Code),
            candidate("c", Kind::Code),
        ];
        let changes = plan(&rows, &seen, &rules(false));
        assert!(matches!(changes[0], Change::Touch(_)));
        assert!(matches!(
            changes[1],
            Change::Reopen {
                why: "dismissal_expired",
                ..
            }
        ));
        assert!(matches!(changes[2], Change::Touch(_)));
    }

    #[test]
    fn what_a_full_scan_no_longer_sees_is_fixed_but_never_secrets() {
        let rows = [
            existing("dep", "dependency", "open"),
            existing("sec", "secret", "open"),
            existing("done", "dependency", "fixed"),
            existing("dismissed", "dependency", "dismissed"),
            existing("cfg", "config", "open"),
        ];
        let changes = plan(&rows, &[], &rules(true));
        let fixed: Vec<&str> = changes
            .iter()
            .filter_map(|change| match change {
                Change::Fix(row) => Some(row.fingerprint.as_str()),
                _ => None,
            })
            .collect();
        // `cfg` is a kind this scan did not run; the secret is never fixed;
        // a live dismissal and a fixed finding stay as they are.
        assert_eq!(fixed, vec!["dep"]);
        assert_eq!(plan(&rows, &[], &rules(false)).len(), 0);
    }

    #[test]
    fn a_lapsed_dismissal_that_is_gone_is_fixed() {
        let mut row = existing("a", "code", "dismissed");
        row.dismissed_until = Some(now() - time::Duration::days(1));
        let changes = plan(std::slice::from_ref(&row), &[], &rules(true));
        assert!(matches!(changes[0], Change::Fix(_)));
    }

    #[test]
    fn a_changed_severity_is_a_notable_refresh_and_a_moved_score_a_quiet_one() {
        let rows = [
            existing("a", "dependency", "open"),
            existing("b", "dependency", "open"),
        ];
        let mut worse = candidate("a", Kind::Dependency);
        worse.severity = Severity::Critical;
        let mut fresher = candidate("b", Kind::Dependency);
        fresher.epss_percentile = Some(0.9);
        let both = [worse, fresher];
        let changes = plan(&rows, &both, &rules(false));
        assert!(matches!(changes[0], Change::Refresh { notable: true, .. }));
        assert!(matches!(changes[1], Change::Refresh { notable: false, .. }));
    }

    #[test]
    fn an_unchanged_rematch_plans_only_touches() {
        let rows = [existing("a", "dependency", "open")];
        let seen = [candidate("a", Kind::Dependency)];
        let changes = plan(&rows, &seen, &rules(true));
        assert!(changes.iter().all(|c| matches!(c, Change::Touch(_))));
    }

    #[test]
    fn the_dependency_key_separates_manifests() {
        let a = dependency_key("a/package-lock.json", "pkg:npm/x@1");
        let b = dependency_key("b/package-lock.json", "pkg:npm/x@1");
        assert_ne!(a, b);
        assert_eq!(a.len(), 64);
        assert_eq!(a, dependency_key("a/package-lock.json", "pkg:npm/x@1"));
    }

    #[test]
    fn finished_statuses_are_the_ending_ones() {
        assert!(finished("failed"));
        assert!(finished("skipped"));
        assert!(!finished("running"));
        assert!(!finished("queued"));
    }
}
