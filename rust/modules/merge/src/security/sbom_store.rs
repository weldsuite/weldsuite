//! Each scan's canonical SBOM in the private bucket, and the retention: the
//! latest default-branch SBOM and the last 10 scans' per repository.
//!
//! Keys are scoped by workspace (one bucket serves every workspace):
//! `merge-security/<workspace>/<repository>/<scan>.cdx.json`. The scan row's
//! `sbom_file_id` holds the scan id when its SBOM is stored (the bucket
//! object is derived from it, never named by a client). Between the steps of
//! a scan the job parks its larger intermediate results under
//! `merge-security-tmp/<workspace>/<scan>/<name>` (the Restate journal keeps
//! small values only) and deletes them when the scan ends.

use std::sync::Arc;

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;
use sha2::{Digest, Sha256};
use time::OffsetDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_ports::{DynFileStore, FileStore, PortError, PutOptions};
use weldsuite_schema::tenant::merge_scans;

/// SBOMs kept per repository besides the latest default-branch one.
pub(crate) const KEEP_SCANS: usize = 10;

/// Where a scan's SBOM lives.
pub(crate) fn sbom_key(workspace_id: &str, repository_id: &str, scan_id: &str) -> String {
    format!("merge-security/{workspace_id}/{repository_id}/{scan_id}.cdx.json")
}

fn temp_key(workspace_id: &str, scan_id: &str, name: &str) -> String {
    format!("merge-security-tmp/{workspace_id}/{scan_id}/{name}")
}

/// A UUID-shaped serial for a scan's `CycloneDX` document (stable per scan).
pub(crate) fn serial_of(scan_id: &str) -> String {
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

/// Stores a scan's SBOM (`CycloneDX` 1.6 JSON).
pub(crate) async fn put_sbom(
    files: &Arc<dyn DynFileStore>,
    key: &str,
    document: &Value,
) -> Result<(), PortError> {
    let bytes = serde_json::to_vec(document)?;
    files
        .put(
            key,
            bytes,
            &PutOptions::content_type("application/vnd.cyclonedx+json"),
        )
        .await?;
    Ok(())
}

/// A stored SBOM, as JSON.
pub(crate) async fn get_sbom(
    files: &Arc<dyn DynFileStore>,
    key: &str,
) -> Result<Option<Value>, PortError> {
    let Some(object) = files.get(key).await? else {
        return Ok(None);
    };
    Ok(serde_json::from_slice(&object.bytes).ok())
}

/// Parks a value between a scan's steps.
pub(crate) async fn put_temp<T: Serialize>(
    files: &Arc<dyn DynFileStore>,
    workspace_id: &str,
    scan_id: &str,
    name: &str,
    value: &T,
) -> Result<(), PortError> {
    let bytes = serde_json::to_vec(value)?;
    files
        .put(
            &temp_key(workspace_id, scan_id, name),
            bytes,
            &PutOptions::content_type("application/json"),
        )
        .await?;
    Ok(())
}

/// Raw bytes parked between steps (a pod's results file).
pub(crate) async fn put_temp_bytes(
    files: &Arc<dyn DynFileStore>,
    workspace_id: &str,
    scan_id: &str,
    name: &str,
    bytes: Vec<u8>,
) -> Result<(), PortError> {
    files
        .put(
            &temp_key(workspace_id, scan_id, name),
            bytes,
            &PutOptions::content_type("application/json"),
        )
        .await?;
    Ok(())
}

/// What [`put_temp_bytes`] parked.
pub(crate) async fn get_temp_bytes(
    files: &Arc<dyn DynFileStore>,
    workspace_id: &str,
    scan_id: &str,
    name: &str,
) -> Result<Option<Vec<u8>>, PortError> {
    Ok(files
        .get(&temp_key(workspace_id, scan_id, name))
        .await?
        .map(|object| object.bytes))
}

/// What [`put_temp`] parked.
pub(crate) async fn get_temp<T: DeserializeOwned>(
    files: &Arc<dyn DynFileStore>,
    workspace_id: &str,
    scan_id: &str,
    name: &str,
) -> Result<Option<T>, PortError> {
    let Some(bytes) = get_temp_bytes(files, workspace_id, scan_id, name).await? else {
        return Ok(None);
    };
    Ok(Some(serde_json::from_slice(&bytes)?))
}

/// Deletes everything a scan parked.
pub(crate) async fn delete_temp(
    files: &Arc<dyn DynFileStore>,
    workspace_id: &str,
    scan_id: &str,
    names: &[&str],
) {
    let keys: Vec<String> = names
        .iter()
        .map(|name| temp_key(workspace_id, scan_id, name))
        .collect();
    if let Err(error) = files.delete_many(&keys).await {
        tracing::warn!(%error, scan_id, "merge security: could not delete a scan's temporary results");
    }
}

/// Which scans' SBOMs to keep: the newest [`KEEP_SCANS`] and the repository's
/// latest default-branch scan; the rest is returned. `newest_first` is the
/// scans that have an SBOM, newest first.
pub(crate) fn expired<'a>(
    newest_first: &'a [String],
    latest_default_branch: Option<&str>,
) -> Vec<&'a String> {
    newest_first
        .iter()
        .enumerate()
        .filter(|(index, id)| *index >= KEEP_SCANS && Some(id.as_str()) != latest_default_branch)
        .map(|(_, id)| id)
        .collect()
}

/// After a scan: deletes the SBOM objects beyond the retention and clears
/// the rows' `sbom_file_id`.
pub(crate) async fn retain(
    db: &PgPool,
    files: &Arc<dyn DynFileStore>,
    workspace_id: &str,
    repository_id: &str,
    latest_default_branch: Option<&str>,
) -> Result<usize, DbErr> {
    use merge_scans::Column;
    let conn = orm(db);
    let ids: Vec<String> = merge_scans::Entity::find()
        .select_only()
        .column(Column::Id)
        .filter(Column::RepositoryId.eq(repository_id))
        .filter(Column::SbomFileId.is_not_null())
        .order_by_desc(Column::CreatedAt)
        .order_by_desc(Column::Id)
        .into_tuple()
        .all(&conn)
        .await?;
    let drop: Vec<String> = expired(&ids, latest_default_branch)
        .into_iter()
        .cloned()
        .collect();
    if drop.is_empty() {
        return Ok(0);
    }
    let keys: Vec<String> = drop
        .iter()
        .map(|scan| sbom_key(workspace_id, repository_id, scan))
        .collect();
    if let Err(error) = files.delete_many(&keys).await {
        tracing::warn!(%error, repository_id, "merge security: could not delete old SBOMs");
        return Ok(0);
    }
    merge_scans::Entity::update_many()
        .col_expr(Column::SbomFileId, Expr::value(None::<String>))
        .filter(Column::Id.is_in(drop.iter().cloned()))
        .exec(&conn)
        .await?;
    Ok(drop.len())
}

/// A repository's SBOMs, all of them (it is being removed).
pub(crate) async fn delete_repository(
    db: &PgPool,
    files: &Arc<dyn DynFileStore>,
    workspace_id: &str,
    repository_id: &str,
) -> Result<(), DbErr> {
    use merge_scans::Column;
    let ids: Vec<String> = merge_scans::Entity::find()
        .select_only()
        .column(Column::Id)
        .filter(Column::RepositoryId.eq(repository_id))
        .filter(Column::SbomFileId.is_not_null())
        .into_tuple()
        .all(&orm(db))
        .await?;
    if ids.is_empty() {
        return Ok(());
    }
    let keys: Vec<String> = ids
        .iter()
        .map(|scan| sbom_key(workspace_id, repository_id, scan))
        .collect();
    if let Err(error) = files.delete_many(&keys).await {
        tracing::warn!(%error, repository_id, "merge security: could not delete a removed repository's SBOMs");
    }
    Ok(())
}

/// The scan whose SBOM a repository's export reads: the latest finished
/// default-branch scan that stored one.
pub(crate) async fn latest_sbom_scan(
    db: &PgPool,
    repository_id: &str,
) -> Result<Option<(String, Option<String>, Option<OffsetDateTime>)>, DbErr> {
    use merge_scans::Column;
    let row: Option<(String, Option<String>, Option<OffsetDateTime>)> = merge_scans::Entity::find()
        .select_only()
        .columns([Column::Id, Column::CommitSha, Column::FinishedAt])
        .filter(Column::RepositoryId.eq(repository_id))
        .filter(Column::PullRequestId.is_null())
        .filter(Column::SbomFileId.is_not_null())
        .filter(Column::DeletedAt.is_null())
        .order_by_desc(Column::CreatedAt)
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(row)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_scoped_by_workspace_and_repository() {
        let key = sbom_key("ws_1", "mrp_2", "msc_3");
        assert_eq!(key, "merge-security/ws_1/mrp_2/msc_3.cdx.json");
        assert!(weldsuite_ports::is_safe_key(&key));
        assert!(weldsuite_ports::is_safe_key(&temp_key(
            "ws_1", "msc_3", "pod"
        )));
        assert_ne!(
            sbom_key("ws_1", "mrp_2", "msc_3"),
            sbom_key("ws_2", "mrp_2", "msc_3")
        );
    }

    #[test]
    fn the_serial_is_uuid_shaped_and_stable() {
        let serial = serial_of("msc_1");
        assert_eq!(serial.len(), 36);
        assert_eq!(serial.matches('-').count(), 4);
        assert_eq!(serial, serial_of("msc_1"));
        assert_ne!(serial, serial_of("msc_2"));
    }

    #[test]
    fn retention_keeps_the_last_ten_and_the_latest_default_branch() {
        let ids: Vec<String> = (0..14).map(|n| format!("msc_{n}")).collect();
        let gone = expired(&ids, None);
        assert_eq!(gone.len(), 4);
        assert_eq!(gone[0], "msc_10");
        // The latest default-branch scan outlives its age.
        let gone = expired(&ids, Some("msc_12"));
        assert_eq!(gone.len(), 3);
        assert!(!gone.iter().any(|id| id.as_str() == "msc_12"));
        assert_eq!(expired(&ids[..10], None).len(), 0);
    }
}
