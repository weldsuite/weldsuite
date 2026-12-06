//! `GET /repositories/:id/dependencies`, `GET /repositories/:id/sbom` (`CycloneDX`
//! or SPDX) and `GET /repositories/:id/vex`.
//!
//! Owner: agent C (merge backend core).

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use http::{HeaderValue, StatusCode, header};
use sea_orm::sea_query::{Asterisk, Func};
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
    sea_query::Expr,
};
use serde_json::{Value, json};
use weldsuite_catalogs::permission_keys::MERGE_SECURITY_READ;
use weldsuite_db::{PgPool, orm};
use weldsuite_merge_scan::sbom::CanonicalSbom;
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{merge_dependencies, merge_findings};

use super::dto::{Window, query_bool, query_choices, query_text, window};
use super::model::{finding_status, resolution};
use super::sbom_store::{get_sbom, latest_sbom_scan, sbom_key, serial_of};
use crate::db::{Row, ilike, json_row, like_pattern, now_at, text};
use crate::repositories::find_repository;
use crate::{Answer, Caller, MergeState, Refusal, page, validate_query};

const ECOSYSTEMS: [&str; 8] = [
    "npm",
    "crates.io",
    "Maven",
    "PyPI",
    "Go",
    "Packagist",
    "RubyGems",
    "NuGet",
];
const SCOPES: [&str; 3] = ["runtime", "development", "unknown"];
const CYCLONEDX: &str = "application/vnd.cyclonedx+json";
const SPDX: &str = "application/spdx+json";

/// This part's routes, relative to `/api/merge`.
pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<MergeState>
where
    Q: PermissionQueries + 'static,
{
    let read = || gate.require([MERGE_SECURITY_READ]);
    Router::new()
        .route(
            "/repositories/{id}/dependencies",
            get(list).route_layer(read()),
        )
        .route("/repositories/{id}/sbom", get(sbom).route_layer(read()))
        .route("/repositories/{id}/vex", get(vex).route_layer(read()))
}

/// Open findings per dependency.
async fn open_findings(
    db: &PgPool,
    dependency_ids: &[String],
) -> Result<HashMap<String, i64>, DbErr> {
    if dependency_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<(Option<String>, i64)> = merge_findings::Entity::find()
        .select_only()
        .column(merge_findings::Column::DependencyId)
        .column_as(Expr::from(Func::count(Expr::col(Asterisk))), "count")
        .filter(merge_findings::Column::DependencyId.is_in(dependency_ids.iter().cloned()))
        .filter(merge_findings::Column::Status.eq(finding_status::OPEN))
        .filter(merge_findings::Column::DeletedAt.is_null())
        .group_by(merge_findings::Column::DependencyId)
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(id, count)| Some((id?, count)))
        .collect())
}

/// `GET /repositories/:id/dependencies`.
async fn list(caller: Caller, Path(id): Path<String>, RawQuery(query): RawQuery) -> Answer {
    use merge_dependencies::Column;
    struct Filters {
        q: Option<String>,
        ecosystems: Option<Vec<String>>,
        scopes: Option<Vec<String>>,
        direct: Option<bool>,
        window: Window,
    }
    let filters = validate_query(query.as_deref(), |issues, fields| Filters {
        q: query_text(issues, fields, "q"),
        ecosystems: query_choices(issues, fields, "ecosystem", &ECOSYSTEMS),
        scopes: query_choices(issues, fields, "scope", &SCOPES),
        direct: query_bool(issues, fields, "direct"),
        window: window(issues, fields, 50, 100),
    })?;
    let db = &caller.db;
    if find_repository(db, &id).await?.is_none() {
        return Err(Refusal::not_found("Repository", Some(&id)));
    }
    let mut select = merge_dependencies::Entity::find()
        .filter(Column::RepositoryId.eq(id.as_str()))
        .filter(Column::DeletedAt.is_null());
    if let Some(q) = &filters.q {
        let pattern = like_pattern(q);
        select = select.filter(
            Condition::any()
                .add(ilike(Column::Name, &pattern))
                .add(ilike(Column::Purl, &pattern)),
        );
    }
    if let Some(ecosystems) = filters.ecosystems {
        select = select.filter(Column::Ecosystem.is_in(ecosystems));
    }
    if let Some(scopes) = filters.scopes {
        select = select.filter(Column::Scope.is_in(scopes));
    }
    if let Some(direct) = filters.direct {
        select = select.filter(Column::Direct.eq(direct));
    }
    let window = filters.window;
    let fetched = select
        .order_by_asc(Column::ManifestPath)
        .order_by_asc(Column::Name)
        .order_by_asc(Column::Id)
        .offset(window.offset)
        .limit(window.limit + 1)
        .all(&orm(db))
        .await?;
    let cursor = window.next_cursor(fetched.len());
    let has_more = cursor.is_some();
    let rows = fetched
        .into_iter()
        .take(usize::try_from(window.limit).unwrap_or(usize::MAX))
        .map(|row| json_row(serde_json::to_value(row)))
        .collect::<Result<Vec<Row>, DbErr>>()?;
    let ids: Vec<String> = rows.iter().map(|row| text(row, "id").to_owned()).collect();
    let counts = open_findings(db, &ids).await?;
    let data = rows
        .into_iter()
        .map(|mut row| {
            let open = counts.get(text(&row, "id")).copied().unwrap_or(0);
            if let Some(fields) = row.as_object_mut() {
                fields.remove("deletedAt");
                fields.insert("openFindings".to_owned(), json!(open));
            }
            row
        })
        .collect();
    Ok(page(data, has_more, cursor))
}

/// `<repo>-sbom.cdx.json`: the repository's name made safe for a header.
pub(crate) fn download_name(full_name: &str, suffix: &str) -> String {
    let base: String = full_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') {
                c
            } else {
                '-'
            }
        })
        .collect();
    let base = base.trim_matches('-');
    format!(
        "{}{suffix}",
        if base.is_empty() { "repository" } else { base }
    )
}

fn file(content_type: &'static str, name: &str, document: &Value) -> Response {
    let body = serde_json::to_vec(document).unwrap_or_default();
    let mut response = (StatusCode::OK, body).into_response();
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
    if let Ok(disposition) = HeaderValue::from_str(&format!("attachment; filename=\"{name}\"")) {
        headers.insert(header::CONTENT_DISPOSITION, disposition);
    }
    response
}

/// The latest default-branch SBOM of a repository, as stored.
async fn stored_sbom(
    state: &MergeState,
    caller: &Caller,
    repository_id: &str,
) -> Result<Option<(String, Value, Option<String>)>, Refusal> {
    let Some(files) = state.security.as_ref().and_then(|s| s.files.as_ref()) else {
        return Ok(None);
    };
    let Some((scan_id, commit, _)) = latest_sbom_scan(&caller.db, repository_id).await? else {
        return Ok(None);
    };
    let key = sbom_key(&caller.workspace_id, repository_id, &scan_id);
    let document = get_sbom(files, &key).await.map_err(|error| {
        tracing::warn!(%error, repository_id, "merge security: the SBOM could not be read");
        crate::MergeError::Unexpected("the SBOM could not be read".to_owned())
    })?;
    Ok(document.map(|document| (scan_id, document, commit)))
}

/// `GET /repositories/:id/sbom?format=cyclonedx|spdx`.
async fn sbom(
    State(state): State<MergeState>,
    caller: Caller,
    Path(id): Path<String>,
    RawQuery(query): RawQuery,
) -> Answer {
    let format = validate_query(query.as_deref(), |issues, fields| {
        query_choices(issues, fields, "format", &["cyclonedx", "spdx"])
            .and_then(|formats| formats.into_iter().next())
    })?
    .unwrap_or_else(|| "cyclonedx".to_owned());
    let Some(repository) = find_repository(&caller.db, &id).await? else {
        return Err(Refusal::not_found("Repository", Some(&id)));
    };
    let Some((scan_id, document, commit)) = stored_sbom(&state, &caller, &id).await? else {
        return Err(Refusal::not_found("SBOM", Some(&id)));
    };
    let name = text(&repository, "fullName");
    if format == "spdx" {
        let subject = subject_of(name, commit.as_deref());
        let (created, _) = now_at();
        let spdx = CanonicalSbom::from_cyclonedx(&document).to_spdx(
            &format!("https://weldsuite.eu/spdx/{}", serial_of(&scan_id)),
            &subject,
            &created,
        );
        return Ok(file(SPDX, &download_name(name, "-sbom.spdx.json"), &spdx));
    }
    Ok(file(
        CYCLONEDX,
        &download_name(name, "-sbom.cdx.json"),
        &document,
    ))
}

/// What a document describes: `owner/repo@abcdef0`.
pub(crate) fn subject_of(full_name: &str, commit: Option<&str>) -> String {
    match commit {
        Some(sha) => format!("{full_name}@{}", &sha[..sha.len().min(12)]),
        None => full_name.to_owned(),
    }
}

/// One `not_affected` dismissal as the VEX states it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct VexEntry {
    pub(crate) id: String,
    pub(crate) aliases: Vec<String>,
    pub(crate) purl: String,
    pub(crate) detail: Option<String>,
}

/// The advisory's own page, for the ids the VEX source names.
fn advisory(id: &str) -> Value {
    if id.starts_with("CVE-") {
        json!({ "name": "NVD", "url": format!("https://nvd.nist.gov/vuln/detail/{id}") })
    } else if id.starts_with("GHSA-") {
        json!({ "name": "GitHub Advisory Database", "url": format!("https://github.com/advisories/{id}") })
    } else {
        json!({ "name": "OSV", "url": format!("https://osv.dev/vulnerability/{id}") })
    }
}

/// A `CycloneDX` 1.6 VEX document: each entry affects one component
/// (`purl`) and is `not_affected`.
pub(crate) fn vex_document(
    serial: &str,
    subject: &str,
    timestamp: &str,
    entries: &[VexEntry],
) -> Value {
    let vulnerabilities: Vec<Value> = entries
        .iter()
        .map(|entry| {
            let mut analysis = json!({ "state": "not_affected" });
            if let Some(detail) = &entry.detail {
                analysis["detail"] = json!(detail);
            }
            let mut vulnerability = json!({
                "id": entry.id,
                "source": advisory(&entry.id),
                "analysis": analysis,
                "affects": [{ "ref": entry.purl }],
            });
            if !entry.aliases.is_empty() {
                vulnerability["references"] = json!(
                    entry
                        .aliases
                        .iter()
                        .map(|alias| json!({ "id": alias, "source": advisory(alias) }))
                        .collect::<Vec<_>>()
                );
            }
            vulnerability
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
            "component": { "type": "application", "name": subject, "bom-ref": subject },
        },
        "vulnerabilities": vulnerabilities,
    })
}

/// `GET /repositories/:id/vex`.
async fn vex(caller: Caller, Path(id): Path<String>) -> Answer {
    use merge_findings::Column;
    let db = &caller.db;
    let Some(repository) = find_repository(db, &id).await? else {
        return Err(Refusal::not_found("Repository", Some(&id)));
    };
    let findings = merge_findings::Entity::find()
        .filter(Column::RepositoryId.eq(id.as_str()))
        .filter(Column::Kind.eq("dependency"))
        .filter(Column::Status.eq(finding_status::DISMISSED))
        .filter(Column::Resolution.eq(resolution::NOT_AFFECTED))
        .filter(Column::Purl.is_not_null())
        .filter(Column::DeletedAt.is_null())
        .order_by_asc(Column::RuleId)
        .order_by_asc(Column::Purl)
        .all(&orm(db))
        .await?;
    let entries: Vec<VexEntry> = findings
        .into_iter()
        .filter_map(|finding| {
            Some(VexEntry {
                id: finding.rule_id,
                aliases: finding
                    .aliases
                    .as_array()
                    .map(|aliases| {
                        aliases
                            .iter()
                            .filter_map(|alias| alias.as_str().map(str::to_owned))
                            .collect()
                    })
                    .unwrap_or_default(),
                purl: finding.purl?,
                detail: finding.resolution_note,
            })
        })
        .collect();
    let (timestamp, _) = now_at();
    let subject = text(&repository, "fullName");
    let document = vex_document(&serial_of(&id), subject, &timestamp, &entries);
    Ok(file(
        CYCLONEDX,
        &download_name(subject, "-vex.cdx.json"),
        &document,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn download_names_are_header_safe() {
        assert_eq!(
            download_name("octo/hello world", "-sbom.cdx.json"),
            "octo-hello-world-sbom.cdx.json"
        );
        assert_eq!(
            download_name("///", "-vex.cdx.json"),
            "repository-vex.cdx.json"
        );
        assert_eq!(
            download_name("o/r\"x", "-sbom.spdx.json"),
            "o-r-x-sbom.spdx.json"
        );
    }

    #[test]
    fn the_subject_names_a_short_commit() {
        assert_eq!(
            subject_of("o/r", Some("0123456789abcdef")),
            "o/r@0123456789ab"
        );
        assert_eq!(subject_of("o/r", Some("abc")), "o/r@abc");
        assert_eq!(subject_of("o/r", None), "o/r");
    }

    #[test]
    fn the_vex_lists_not_affected_components() {
        let entries = [
            VexEntry {
                id: "CVE-2024-1".to_owned(),
                aliases: vec!["GHSA-aaaa".to_owned()],
                purl: "pkg:npm/left-pad@1.0.0".to_owned(),
                detail: Some("not reachable".to_owned()),
            },
            VexEntry {
                id: "OSV-1".to_owned(),
                aliases: vec![],
                purl: "pkg:cargo/x@1.0.0".to_owned(),
                detail: None,
            },
        ];
        let vex = vex_document("1234", "o/r", "2026-12-05T00:00:00.000Z", &entries);
        assert_eq!(vex["specVersion"], "1.6");
        assert_eq!(vex["serialNumber"], "urn:uuid:1234");
        let first = &vex["vulnerabilities"][0];
        assert_eq!(first["analysis"]["state"], "not_affected");
        assert_eq!(first["analysis"]["detail"], "not reachable");
        assert_eq!(first["affects"][0]["ref"], "pkg:npm/left-pad@1.0.0");
        assert_eq!(first["source"]["name"], "NVD");
        assert_eq!(
            first["references"][0]["source"]["name"],
            "GitHub Advisory Database"
        );
        let second = &vex["vulnerabilities"][1];
        assert!(second["analysis"].get("detail").is_none());
        assert!(second.get("references").is_none());
    }
}
