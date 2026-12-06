//! WeldMerge's security data, read-only: `/v1/merge/findings`,
//! `/v1/merge/scans`, and a repository's SBOM (`CycloneDX` 1.6 or SPDX 2.3) and
//! VEX. Every route needs the scope `merge_security:read` (a member's key: the
//! permission of that name) and the workspace flag `weldmerge-security`; with
//! the flag off, or without the request's flag layer, the routes answer 404
//! as unknown endpoints do.
//!
//! Lists are cursor-paged by id, newest first (`cursor`, `limit` 1..200), as
//! the other object groups are. A finding never carries `secretHmac`, and a
//! secret finding's value was never stored: at most its first and last four
//! characters.

use axum::Extension;
use axum::Router;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use http::{StatusCode, header};
use sea_orm::sea_query::Query;
use sea_orm::{
    ColumnTrait, Condition, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use time::OffsetDateTime;
use weldsuite_catalogs::flags::WELDMERGE_SECURITY;
use weldsuite_db::orm;
use weldsuite_kit::ApiError;
use weldsuite_kit::validation::{Issues, query_values};
use weldsuite_merge_scan::sbom::CanonicalSbom;
use weldsuite_pipeline::Flags;
use weldsuite_ports::FileStore;
use weldsuite_schema::tenant::{merge_findings, merge_repositories, merge_scans};

use crate::ExternalApiState;
use crate::crud::{Answer, Caller, Fail, ok};
use crate::list::{ListQuery, Page, search_any};
use crate::session::not_found;
use crate::simple::scoped;

type S = State<ExternalApiState>;

const SCOPE: &str = "merge_security:read";

const KINDS: [&str; 5] = ["dependency", "secret", "code", "config", "licence"];
const SEVERITIES: [&str; 5] = ["critical", "high", "medium", "low", "unknown"];
const STATUSES: [&str; 3] = ["open", "fixed", "dismissed"];
const SCAN_STATUSES: [&str; 7] = [
    "queued",
    "running",
    "succeeded",
    "partial",
    "failed",
    "skipped",
    "canceled",
];

/// The merge security routes.
pub(crate) fn routes(router: Router<ExternalApiState>) -> Router<ExternalApiState> {
    router
        .route("/merge/findings", scoped(get(list_findings), SCOPE))
        .route("/merge/findings/{id}", scoped(get(get_finding), SCOPE))
        .route("/merge/scans", scoped(get(list_scans), SCOPE))
        .route("/merge/scans/{id}", scoped(get(get_scan), SCOPE))
        .route(
            "/merge/repositories/{id}/sbom",
            scoped(get(export_sbom), SCOPE),
        )
        .route(
            "/merge/repositories/{id}/vex",
            scoped(get(export_vex), SCOPE),
        )
}

/// The routes answer 404 without the flag.
async fn require_flag(flags: Option<&Flags>) -> Result<(), Fail> {
    if let Some(flags) = flags
        && flags.is_on(WELDMERGE_SECURITY).await
    {
        return Ok(());
    }
    Err(ApiError::new(
        StatusCode::NOT_FOUND,
        "NOT_FOUND",
        "The requested endpoint does not exist",
    )
    .into())
}

type FlagsExt = Option<Extension<Flags>>;

// ── Shapes ──────────────────────────────────────────────────────────────────

fn repository_ref(repository: &merge_repositories::Model) -> Value {
    json!({
        "id": repository.id,
        "fullName": repository.full_name,
        "provider": repository.provider,
        "url": repository.url,
    })
}

/// A finding as the API answers it: the row without `secretHmac`, with its
/// repository.
fn finding_json(
    finding: &merge_findings::Model,
    repository: Option<&merge_repositories::Model>,
) -> Value {
    let mut value = serde_json::to_value(finding).unwrap_or(Value::Null);
    if let Some(fields) = value.as_object_mut() {
        fields.remove("secretHmac");
        // API clients and LLMs get no part of a leaked secret.
        if finding.kind == "secret" {
            fields.remove("secretPreview");
            fields.remove("snippet");
        }
        fields.insert(
            "repository".to_owned(),
            repository.map_or(Value::Null, repository_ref),
        );
    }
    value
}

fn scan_json(scan: &merge_scans::Model, repository: Option<&merge_repositories::Model>) -> Value {
    let mut value = serde_json::to_value(scan).unwrap_or(Value::Null);
    if let Some(fields) = value.as_object_mut() {
        fields.insert(
            "repository".to_owned(),
            repository.map_or(Value::Null, repository_ref),
        );
    }
    value
}

async fn repositories_of(
    db: &weldsuite_db::PgPool,
    ids: Vec<String>,
) -> Result<Vec<merge_repositories::Model>, Fail> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(merge_repositories::Entity::find()
        .filter(merge_repositories::Column::Id.is_in(ids))
        .all(&orm(db))
        .await?)
}

fn unique(ids: impl Iterator<Item = String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for id in ids {
        if !out.contains(&id) {
            out.push(id);
        }
    }
    out
}

/// Repositories that are not deleted, as a condition on `repository_id`.
fn live_repositories() -> sea_orm::sea_query::SelectStatement {
    Query::select()
        .column(merge_repositories::Column::Id)
        .from(merge_repositories::Entity)
        .and_where(merge_repositories::Column::DeletedAt.is_null())
        .to_owned()
}

/// A query value as a list: one value or a comma list.
fn list_of(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_str)
        .map(|text| {
            text.split(',')
                .map(|part| part.trim().to_owned())
                .filter(|part| !part.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

fn check_values(issues: &mut Issues, key: &str, values: &[String], allowed: &[&str]) {
    if values
        .iter()
        .any(|value| !allowed.contains(&value.as_str()))
    {
        issues.custom(key, &format!("Expected one of {}", allowed.join(", ")));
    }
}

fn invalid(issues: Issues) -> Result<(), Fail> {
    issues.finish().map_err(|bad| Fail(bad.into_response()))
}

// ── Findings ────────────────────────────────────────────────────────────────

/// The filters of `GET /v1/merge/findings`.
#[derive(Debug, Default)]
struct FindingFilters {
    repository_id: Option<String>,
    kinds: Vec<String>,
    severities: Vec<String>,
    statuses: Vec<String>,
    known_exploited: Option<bool>,
    q: Option<String>,
}

fn read_finding_filters(issues: &mut Issues, raw: Option<&str>) -> (FindingFilters, ListQuery) {
    let fields = query_values(raw);
    let kinds = list_of(fields.get("kind"));
    let severities = list_of(fields.get("severity"));
    let mut statuses = list_of(fields.get("status"));
    check_values(issues, "kind", &kinds, &KINDS);
    check_values(issues, "severity", &severities, &SEVERITIES);
    check_values(issues, "status", &statuses, &STATUSES);
    if statuses.is_empty() {
        statuses.push("open".to_owned());
    }
    let known_exploited = match fields.get("knownExploited").and_then(Value::as_str) {
        None | Some("") => None,
        Some("true") => Some(true),
        Some("false") => Some(false),
        Some(_) => {
            issues.custom("knownExploited", "Expected true or false");
            None
        }
    };
    let text = |key: &str| {
        fields
            .get(key)
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty())
            .map(str::to_owned)
    };
    let filters = FindingFilters {
        repository_id: text("repositoryId"),
        kinds,
        severities,
        statuses,
        known_exploited,
        q: text("q").map(|q| q.chars().take(200).collect()),
    };
    (filters, ListQuery::read(issues, raw))
}

fn findings_condition(filters: &FindingFilters) -> Condition {
    let mut condition = Condition::all()
        .add(merge_findings::Column::DeletedAt.is_null())
        .add(merge_findings::Column::RepositoryId.in_subquery(live_repositories()))
        .add(merge_findings::Column::Status.is_in(filters.statuses.clone()));
    if let Some(repository_id) = &filters.repository_id {
        condition = condition.add(merge_findings::Column::RepositoryId.eq(repository_id));
    }
    if !filters.kinds.is_empty() {
        condition = condition.add(merge_findings::Column::Kind.is_in(filters.kinds.clone()));
    }
    if !filters.severities.is_empty() {
        condition =
            condition.add(merge_findings::Column::Severity.is_in(filters.severities.clone()));
    }
    if let Some(exploited) = filters.known_exploited {
        condition = condition.add(merge_findings::Column::KnownExploited.eq(exploited));
    }
    if let Some(q) = &filters.q {
        condition = condition.add(search_any(
            &[
                merge_findings::Column::Title,
                merge_findings::Column::PackageName,
                merge_findings::Column::RuleId,
                merge_findings::Column::FilePath,
            ],
            q,
        ));
    }
    condition
}

async fn list_findings(caller: Caller, flags: FlagsExt, RawQuery(raw): RawQuery) -> Answer {
    require_flag(flags.as_ref().map(|f| &f.0)).await?;
    let mut issues = Issues::default();
    let (filters, query) = read_finding_filters(&mut issues, raw.as_deref());
    invalid(issues)?;
    let db = orm(&caller.db);
    let condition = findings_condition(&filters);
    let mut page_condition = condition.clone();
    if let Some(cursor) = &query.cursor {
        page_condition = page_condition.add(merge_findings::Column::Id.lt(cursor));
    }
    let rows = merge_findings::Entity::find()
        .filter(page_condition)
        .order_by_desc(merge_findings::Column::Id)
        .limit(u64::try_from(query.limit + 1).unwrap_or(1))
        .all(&db)
        .await?;
    let total = merge_findings::Entity::find()
        .filter(condition)
        .count(&db)
        .await?;
    let repositories = repositories_of(
        &caller.db,
        unique(rows.iter().map(|f| f.repository_id.clone())),
    )
    .await?;
    let values: Vec<Value> = rows
        .iter()
        .map(|finding| {
            let repository = repositories.iter().find(|r| r.id == finding.repository_id);
            finding_json(finding, repository)
        })
        .collect();
    Ok(Page::of(
        values,
        i64::try_from(total).unwrap_or(i64::MAX),
        query.limit,
    )
    .respond())
}

async fn get_finding(caller: Caller, flags: FlagsExt, Path(id): Path<String>) -> Answer {
    require_flag(flags.as_ref().map(|f| &f.0)).await?;
    let Some(finding) = merge_findings::Entity::find_by_id(id.clone())
        .one(&orm(&caller.db))
        .await?
        .filter(|finding| finding.deleted_at.is_none())
    else {
        return Err(not_found("Finding", &id).into());
    };
    let repository = merge_repositories::Entity::find_by_id(finding.repository_id.clone())
        .one(&orm(&caller.db))
        .await?
        .filter(|repository| repository.deleted_at.is_none());
    if repository.is_none() {
        return Err(not_found("Finding", &id).into());
    }
    ok(finding_json(&finding, repository.as_ref()))
}

// ── Scans ───────────────────────────────────────────────────────────────────

fn scans_condition(issues: &mut Issues, raw: Option<&str>) -> (Condition, ListQuery) {
    let fields = query_values(raw);
    let statuses = list_of(fields.get("status"));
    check_values(issues, "status", &statuses, &SCAN_STATUSES);
    let mut condition = Condition::all()
        .add(merge_scans::Column::DeletedAt.is_null())
        .add(merge_scans::Column::RepositoryId.in_subquery(live_repositories()));
    for (key, column) in [
        ("repositoryId", merge_scans::Column::RepositoryId),
        ("pullRequestId", merge_scans::Column::PullRequestId),
    ] {
        if let Some(value) = fields
            .get(key)
            .and_then(Value::as_str)
            .filter(|v| !v.is_empty())
        {
            condition = condition.add(column.eq(value));
        }
    }
    if !statuses.is_empty() {
        condition = condition.add(merge_scans::Column::Status.is_in(statuses));
    }
    (condition, ListQuery::read(issues, raw))
}

async fn list_scans(caller: Caller, flags: FlagsExt, RawQuery(raw): RawQuery) -> Answer {
    require_flag(flags.as_ref().map(|f| &f.0)).await?;
    let mut issues = Issues::default();
    let (condition, query) = scans_condition(&mut issues, raw.as_deref());
    invalid(issues)?;
    let db = orm(&caller.db);
    let mut page_condition = condition.clone();
    if let Some(cursor) = &query.cursor {
        page_condition = page_condition.add(merge_scans::Column::Id.lt(cursor));
    }
    let rows = merge_scans::Entity::find()
        .filter(page_condition)
        .order_by_desc(merge_scans::Column::Id)
        .limit(u64::try_from(query.limit + 1).unwrap_or(1))
        .all(&db)
        .await?;
    let total = merge_scans::Entity::find()
        .filter(condition)
        .count(&db)
        .await?;
    let repositories = repositories_of(
        &caller.db,
        unique(rows.iter().map(|s| s.repository_id.clone())),
    )
    .await?;
    let values: Vec<Value> = rows
        .iter()
        .map(|scan| {
            let repository = repositories.iter().find(|r| r.id == scan.repository_id);
            scan_json(scan, repository)
        })
        .collect();
    Ok(Page::of(
        values,
        i64::try_from(total).unwrap_or(i64::MAX),
        query.limit,
    )
    .respond())
}

async fn get_scan(caller: Caller, flags: FlagsExt, Path(id): Path<String>) -> Answer {
    require_flag(flags.as_ref().map(|f| &f.0)).await?;
    let Some(scan) = merge_scans::Entity::find_by_id(id.clone())
        .one(&orm(&caller.db))
        .await?
        .filter(|scan| scan.deleted_at.is_none())
    else {
        return Err(not_found("Scan", &id).into());
    };
    let repository = merge_repositories::Entity::find_by_id(scan.repository_id.clone())
        .one(&orm(&caller.db))
        .await?
        .filter(|repository| repository.deleted_at.is_none());
    if repository.is_none() {
        return Err(not_found("Scan", &id).into());
    }
    ok(scan_json(&scan, repository.as_ref()))
}

// ── Exports ─────────────────────────────────────────────────────────────────

async fn live_repository(caller: &Caller, id: &str) -> Result<merge_repositories::Model, Fail> {
    merge_repositories::Entity::find_by_id(id.to_owned())
        .one(&orm(&caller.db))
        .await?
        .filter(|repository| repository.deleted_at.is_none())
        .ok_or_else(|| not_found("Repository", id).into())
}

/// A UUID-shaped serial that is stable per scan.
fn serial_of(scan_id: &str) -> String {
    let digest = hex::encode(Sha256::digest(scan_id.as_bytes()));
    format!(
        "{}-{}-{}-{}-{}",
        &digest[0..8],
        &digest[8..12],
        &digest[12..16],
        &digest[16..20],
        &digest[20..32]
    )
}

fn file_stem(full_name: &str) -> String {
    full_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect()
}

fn attachment(body: &Value, content_type: &'static str, filename: &str) -> Response {
    (
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, content_type.to_owned()),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename=\"{filename}\""),
            ),
        ],
        body.to_string(),
    )
        .into_response()
}

fn iso(at: OffsetDateTime) -> String {
    weldsuite_events::iso_timestamp(at)
}

/// `GET /v1/merge/repositories/:id/sbom?format=cyclonedx|spdx`: the SBOM of
/// the latest finished default-branch scan that stored one; 404 before that.
async fn export_sbom(
    State(state): S,
    caller: Caller,
    flags: FlagsExt,
    Path(id): Path<String>,
    RawQuery(raw): RawQuery,
) -> Answer {
    require_flag(flags.as_ref().map(|f| &f.0)).await?;
    let fields = query_values(raw.as_deref());
    let format = fields
        .get("format")
        .and_then(Value::as_str)
        .unwrap_or("cyclonedx")
        .to_owned();
    if !["cyclonedx", "spdx"].contains(&format.as_str()) {
        let mut issues = Issues::default();
        issues.custom("format", "Expected cyclonedx or spdx");
        invalid(issues)?;
    }
    let repository = live_repository(&caller, &id).await?;
    let scan = merge_scans::Entity::find()
        .filter(merge_scans::Column::RepositoryId.eq(&repository.id))
        .filter(merge_scans::Column::PullRequestId.is_null())
        .filter(merge_scans::Column::SbomFileId.is_not_null())
        .filter(merge_scans::Column::DeletedAt.is_null())
        .order_by_desc(merge_scans::Column::CreatedAt)
        .one(&orm(&caller.db))
        .await?;
    let Some(scan) = scan else {
        return Err(not_found("SBOM", &id).into());
    };
    let Some(files) = state.files.as_ref() else {
        return Err(ApiError::unavailable("File storage is not configured").into());
    };
    let key = format!(
        "merge-security/{}/{}/{}.cdx.json",
        caller.session.workspace_id, repository.id, scan.id
    );
    let stored = files
        .get(&key)
        .await
        .map_err(|error| {
            tracing::error!(%error, "external-api: reading an SBOM failed");
            Fail::from(ApiError::internal())
        })?
        .and_then(|object| serde_json::from_slice::<Value>(&object.bytes).ok());
    let Some(stored) = stored else {
        return Err(not_found("SBOM", &id).into());
    };
    let stem = file_stem(&repository.full_name);
    if format == "spdx" {
        let subject = format!(
            "{}@{}",
            repository.full_name,
            scan.commit_sha.as_deref().unwrap_or("HEAD")
        );
        let created = iso(scan.finished_at.unwrap_or(scan.queued_at));
        let document = CanonicalSbom::from_cyclonedx(&stored).to_spdx(
            &format!("https://weldsuite.eu/spdx/{}", serial_of(&scan.id)),
            &subject,
            &created,
        );
        return Ok(attachment(
            &document,
            "application/spdx+json",
            &format!("{stem}-sbom.spdx.json"),
        ));
    }
    Ok(attachment(
        &stored,
        "application/vnd.cyclonedx+json",
        &format!("{stem}-sbom.cdx.json"),
    ))
}

/// The `CycloneDX` 1.6 VEX of `findings` (the repository's `not_affected`
/// dismissals of dependency findings).
fn vex_document(
    full_name: &str,
    findings: &[merge_findings::Model],
    serial: &str,
    timestamp: &str,
) -> Value {
    let vulnerabilities: Vec<Value> = findings
        .iter()
        .map(|finding| {
            let mut analysis = json!({ "state": "not_affected" });
            if let (Some(note), Some(fields)) = (&finding.resolution_note, analysis.as_object_mut())
                && !note.is_empty()
            {
                fields.insert("detail".to_owned(), json!(note));
            }
            let purl = finding.purl.clone().unwrap_or_default();
            let mut affect = json!({ "ref": purl });
            if let (Some(version), Some(fields)) =
                (&finding.installed_version, affect.as_object_mut())
            {
                fields.insert(
                    "versions".to_owned(),
                    json!([{ "version": version, "status": "not_affected" }]),
                );
            }
            json!({
                "id": finding.rule_id,
                "source": {
                    "name": "OSV",
                    "url": format!("https://osv.dev/vulnerability/{}", finding.rule_id),
                },
                "analysis": analysis,
                "affects": [affect],
            })
        })
        .collect();
    json!({
        "bomFormat": "CycloneDX",
        "specVersion": "1.6",
        "serialNumber": format!("urn:uuid:{serial}"),
        "version": 1,
        "metadata": {
            "timestamp": timestamp,
            "tools": { "components": [{ "type": "application", "name": "WeldMerge" }] },
            "component": { "type": "application", "name": full_name, "bom-ref": "subject" },
        },
        "vulnerabilities": vulnerabilities,
    })
}

/// `GET /v1/merge/repositories/:id/vex`.
async fn export_vex(caller: Caller, flags: FlagsExt, Path(id): Path<String>) -> Answer {
    require_flag(flags.as_ref().map(|f| &f.0)).await?;
    let repository = live_repository(&caller, &id).await?;
    let findings = merge_findings::Entity::find()
        .filter(merge_findings::Column::RepositoryId.eq(&repository.id))
        .filter(merge_findings::Column::Kind.eq("dependency"))
        .filter(merge_findings::Column::Status.eq("dismissed"))
        .filter(merge_findings::Column::Resolution.eq("not_affected"))
        .filter(merge_findings::Column::DeletedAt.is_null())
        .order_by_asc(merge_findings::Column::RuleId)
        .order_by_asc(merge_findings::Column::Id)
        .all(&orm(&caller.db))
        .await?;
    let now = OffsetDateTime::now_utc();
    let document = vex_document(
        &repository.full_name,
        &findings,
        &serial_of(&format!("vex:{}:{}", repository.id, findings.len())),
        &iso(now),
    );
    Ok(attachment(
        &document,
        "application/vnd.cyclonedx+json",
        &format!("{}-vex.cdx.json", file_stem(&repository.full_name)),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn finding(id: &str, secret: bool) -> merge_findings::Model {
        merge_findings::Model {
            id: id.to_owned(),
            repository_id: "mrp_1".to_owned(),
            kind: if secret { "secret" } else { "dependency" }.to_owned(),
            fingerprint: "fp".to_owned(),
            rule_id: "GHSA-1".to_owned(),
            aliases: json!([]),
            title: "t".to_owned(),
            summary: None,
            severity: "high".to_owned(),
            severity_rank: 3,
            cvss_score: None,
            cvss_vector: None,
            epss: None,
            epss_percentile: None,
            known_exploited: false,
            purl: Some("pkg:npm/lodash@4.17.0".to_owned()),
            package_name: Some("lodash".to_owned()),
            installed_version: Some("4.17.0".to_owned()),
            fixed_versions: json!([]),
            dependency_id: None,
            from_range: false,
            dependency_scope: None,
            file_path: None,
            start_line: None,
            end_line: None,
            snippet: None,
            secret_preview: None,
            secret_hmac: Some("hmac-value".to_owned()),
            tags: json!([]),
            details: json!({}),
            status: "dismissed".to_owned(),
            resolution: Some("not_affected".to_owned()),
            resolution_note: Some("we never call it".to_owned()),
            dismissed_until: None,
            triaged_by_user_id: None,
            triaged_at: None,
            issue_id: None,
            introduced_by_pull_request_id: None,
            first_seen_scan_id: "msc_1".to_owned(),
            last_seen_scan_id: "msc_1".to_owned(),
            first_seen_at: OffsetDateTime::UNIX_EPOCH,
            last_seen_at: OffsetDateTime::UNIX_EPOCH,
            fixed_at: None,
            sla_due_at: None,
            created_at: OffsetDateTime::UNIX_EPOCH,
            updated_at: OffsetDateTime::UNIX_EPOCH,
            deleted_at: None,
        }
    }

    #[test]
    fn a_finding_never_carries_the_secret_fingerprint() {
        let value = finding_json(&finding("mfd_1", true), None);
        assert!(value.get("secretHmac").is_none());
        assert_eq!(value["repository"], Value::Null);
        assert_eq!(value["id"], "mfd_1");
    }

    #[test]
    fn a_secret_finding_keeps_no_part_of_the_secret() {
        let mut secret = finding("mfd_1", true);
        secret.secret_preview = Some("ghp_ab****".to_owned());
        secret.snippet = Some("token = ghp_abcdef".to_owned());
        let value = finding_json(&secret, None);
        for key in ["secretHmac", "secretPreview", "snippet"] {
            assert!(value.get(key).is_none(), "{key}");
        }

        // A dependency finding keeps its snippet.
        let mut other = finding("mfd_2", false);
        other.snippet = Some("lodash".to_owned());
        assert_eq!(finding_json(&other, None)["snippet"], "lodash");
    }

    #[test]
    fn filters_read_lists_and_default_to_open() {
        let mut issues = Issues::default();
        let (filters, query) = read_finding_filters(
            &mut issues,
            Some("severity=critical,high&kind=secret&knownExploited=true&limit=10"),
        );
        assert!(issues.finish().is_ok());
        assert_eq!(filters.severities, ["critical", "high"]);
        assert_eq!(filters.statuses, ["open"]);
        assert_eq!(filters.known_exploited, Some(true));
        assert_eq!(query.limit, 10);

        let mut issues = Issues::default();
        read_finding_filters(&mut issues, Some("severity=dire&status=gone"));
        assert!(issues.finish().is_err());
    }

    #[test]
    fn the_vex_lists_the_not_affected_findings() {
        let doc = vex_document(
            "o/r",
            &[finding("mfd_1", false)],
            "s",
            "2026-12-05T00:00:00.000Z",
        );
        assert_eq!(doc["bomFormat"], "CycloneDX");
        assert_eq!(doc["specVersion"], "1.6");
        let vulnerability = &doc["vulnerabilities"][0];
        assert_eq!(vulnerability["id"], "GHSA-1");
        assert_eq!(vulnerability["analysis"]["state"], "not_affected");
        assert_eq!(vulnerability["analysis"]["detail"], "we never call it");
        assert_eq!(vulnerability["affects"][0]["ref"], "pkg:npm/lodash@4.17.0");
    }

    #[test]
    fn the_serial_is_uuid_shaped_and_stable() {
        let serial = serial_of("msc_1");
        assert_eq!(serial.len(), 36);
        assert_eq!(serial, serial_of("msc_1"));
        assert_eq!(file_stem("owner/repo.name"), "owner-repo.name");
    }
}
