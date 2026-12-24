//! The purge of a deleted workspace's stored objects, the second step of
//! `weldsuite cron workspace-teardown` (hourly) after the database
//! teardown's retries. The hosted install's Data Processing Agreement
//! (article 14.2) promises that a deleted workspace's Customer Data leaves
//! our systems within 30 days; dropping the tenant database leaves its
//! files, so this deletes them.
//!
//! **What.** A workspace's objects are the keys under `<root><ref>/` in each
//! bucket the caller names, with `<ref>` its id (`ws_…`) and its
//! organization id (`org_…`), whichever a module keys by:
//!
//! - in the private and public file buckets, [`FILE_ROOTS`]: `workspaces/`
//!   (the keys a workspace export copies, `weldsuite_dump::workspace`) and
//!   the modules' own roots (`desk/`, `widgets/`, `bound/`, `reach/`,
//!   `port-orders/`, `storefront-deployments/`, `merge-security/`, …), and
//!   the bundles of the workspace's WeldApps that no other workspace can
//!   install ([`APP_ROOTS`], `user-apps/<app>/`, from master `user_apps`);
//! - `mail/<ref>/` in WeldMail's bucket (raw MIME, quarantined attachments);
//! - WeldPanel's recordings and heatmap snapshots (`30d/`, `90d/`, `keep/`
//!   and `snapshots/<ref>/`).
//!
//! The prefix ends in `/`, so `ws_ab` never reaches `ws_abc`'s objects; a
//! ref a workspace that is not deleted also uses is left alone. Kept on
//! purpose: WeldSuite's own invoices to the workspace
//! (`billing/invoices/<ws>/`), which the law makes us keep.
//!
//! Not reached here, because no master row names them: the live state of
//! co-edited documents (`collab-rooms/…`, keyed by a hash of each record's
//! id), WeldForms uploads never submitted (`weldforms/pending/…`) and
//! avatars written as `workspaces/null/…`.
//!
//! **Which workspaces.** The master's deleted ones, through the workspace
//! due index (kind [`OBJECT_PURGE_KIND`]): no tenant database is opened.
//! Each run first gives a row to every workspace deleted more than the
//! teardown margin ago, and less than [`PURGE_WINDOW`] beyond it, that has
//! none; then it purges the due rows. A purged workspace keeps its row
//! until it leaves that window, when it is purged once more (whatever a
//! straggling write put there) and the row goes; no run enqueues it again
//! after that. A failed purge is retried an hour later. A workspace that is
//! no longer deleted loses its row untouched, and one whose database is
//! being moved waits, as the teardown does.
//!
//! Workspaces deleted before the window (before this step existed) get a
//! row by hand, once (`weldsuite admin storage deleted-workspaces`, which
//! first says what they still have): the next run purges them and drops
//! their rows.

use std::collections::BTreeSet;
use std::sync::Arc;
use std::time::Duration;

use sea_orm::sea_query::Query;
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde::Serialize;
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_db::due_index::{self, DueRow};
use weldsuite_db::{PgPool, orm, utc_timestamp};
use weldsuite_ports::{DynFileStore, PortError, is_safe_key};
use weldsuite_schema::master::{user_apps, workspace_due_index, workspaces};

use crate::sweeps::has_active_move;

/// The due index kind: a deleted workspace whose objects are (still) to go.
pub const OBJECT_PURGE_KIND: &str = "workspace_object_purge";
/// How long past the teardown margin a deleted workspace is enqueued, and
/// when its final pass comes. Its first pass comes right after the margin,
/// well within the 30 days the agreement allows.
pub const PURGE_WINDOW: Duration = Duration::from_hours(30 * 24);
/// Workspaces purged per run.
pub const PURGE_BATCH_LIMIT: i64 = 20;
/// Workspaces enqueued per run (a backlog spreads over runs).
const ENQUEUE_LIMIT: u64 = 500;
/// When a failed or deferred workspace is looked at again.
const RETRY_AFTER: time::Duration = time::Duration::hours(1);

/// The key roots of a file bucket's workspace objects, each followed by the
/// workspace's id or organization id: `workspaces/<ref>/…`, and the roots
/// modules write outside it. Both file buckets are listed under each.
pub const FILE_ROOTS: &[&str] = &[
    "workspaces/",
    // WeldDesk: inbound mail, the inbox's attachments, forms sent to it.
    "desk/",
    // The helpdesk widget's attachments.
    "widgets/",
    // WeldBound's template images.
    "bound/",
    // WeldReach's received mail.
    "reach/",
    // WeldCall's number porting documents.
    "port-orders/",
    // WeldCommerce's static storefront deployments.
    "storefront-deployments/",
    // WeldMerge's SBOMs, and its scans' scratch files.
    "merge-security/",
    "merge-security-tmp/",
    // WeldFlow's task imports (deleted once done).
    "imports/tasks/",
    // Owners' exports of all the workspace's data (Settings → Data export).
    "workspace-exports/",
];

/// The roots of [`FILE_ROOTS`] an owner's export leaves out
/// (`weldsuite_dump::workspace::OWNER_EXPORT_ROOTS` has the others): scratch
/// files, and the exports themselves.
#[cfg(test)]
const NOT_EXPORTED_ROOTS: &[&str] = &[
    "merge-security-tmp/",
    "imports/tasks/",
    "workspace-exports/",
];
/// The key roots of a file bucket's WeldApps bundles, each followed by an
/// app's id: `user-apps/<app>/<version>/…`.
pub const APP_ROOTS: &[&str] = &["user-apps/"];
/// The key root of WeldMail's bucket's workspace objects: the raw MIME and
/// the quarantined attachments, `mail/<ref>/<account>/<message>/…`.
pub const MAIL_ROOTS: &[&str] = &["mail/"];

/// One bucket a workspace's objects may sit in, by the name the logs use:
/// the objects under `<root><ref>/` for each of its roots, and under
/// `<app root><app>/` for each of the workspace's private apps.
#[derive(Clone)]
pub struct PurgeBucket {
    pub name: &'static str,
    pub store: Arc<dyn DynFileStore>,
    /// Each ends in `/` ([`FILE_ROOTS`] for the file buckets).
    pub roots: &'static [&'static str],
    /// Each ends in `/` ([`APP_ROOTS`] for the file buckets, else none).
    pub app_roots: &'static [&'static str],
}

impl PurgeBucket {
    /// A file bucket: [`FILE_ROOTS`] and [`APP_ROOTS`].
    pub fn files(name: &'static str, store: Arc<dyn DynFileStore>) -> Self {
        Self {
            name,
            store,
            roots: FILE_ROOTS,
            app_roots: APP_ROOTS,
        }
    }

    /// Another bucket: its objects under `<root><ref>/`.
    pub fn with_roots(
        name: &'static str,
        store: Arc<dyn DynFileStore>,
        roots: &'static [&'static str],
    ) -> Self {
        Self {
            name,
            store,
            roots,
            app_roots: &[],
        }
    }

    /// Its prefixes for the workspace's refs and apps.
    fn prefixes(&self, owner: &Owner) -> Vec<String> {
        let under = |roots: &[&str], segments: &[String]| -> Vec<String> {
            roots
                .iter()
                .flat_map(|root| segments.iter().filter_map(move |s| prefix(root, s)))
                .collect()
        };
        let mut prefixes = under(self.roots, &owner.refs);
        prefixes.extend(under(self.app_roots, &owner.apps));
        prefixes
    }
}

impl std::fmt::Debug for PurgeBucket {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PurgeBucket")
            .field("name", &self.name)
            .field("roots", &self.roots)
            .field("app_roots", &self.app_roots)
            .finish_non_exhaustive()
    }
}

/// Whose objects a purge deletes: the workspace's refs (its id and
/// organization id) and the ids of its apps no other workspace installs.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Owner {
    pub refs: Vec<String>,
    pub apps: Vec<String>,
}

/// What one run did.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize)]
pub struct ObjectPurgeResult {
    /// Deleted workspaces given a row this run.
    pub enqueued: usize,
    pub due: usize,
    /// Workspaces whose objects were purged.
    pub purged: usize,
    /// Objects deleted.
    pub objects: usize,
    pub deferred: usize,
    pub failed: usize,
}

/// The purge step: enqueue, then purge the due workspaces. Never fails; a
/// workspace that failed is retried an hour later, and when the master
/// can't be read the run does nothing.
pub async fn sweep_deleted_workspace_objects(
    master: &PgPool,
    buckets: &[PurgeBucket],
    margin: Duration,
    now: OffsetDateTime,
) -> ObjectPurgeResult {
    let mut result = ObjectPurgeResult::default();
    match enqueue(master, margin, now).await {
        Ok(enqueued) => result.enqueued = enqueued,
        // The rows already there still run.
        Err(error) => tracing::error!(%error, "object purge: enqueueing failed"),
    }
    let rows = match due_index::list_due(master, OBJECT_PURGE_KIND, now, PURGE_BATCH_LIMIT).await {
        Ok(rows) => rows,
        Err(error) => {
            tracing::error!(%error, "object purge: the due index is unavailable; skipping");
            return result;
        }
    };
    result.due = rows.len();
    for row in rows {
        let next = match purge_one(master, buckets, &row.workspace_id, margin, now).await {
            Ok(Outcome::Purged { objects, next }) => {
                tracing::info!(
                    workspace_id = row.workspace_id,
                    objects,
                    "object purge: the deleted workspace's objects are gone"
                );
                result.purged += 1;
                result.objects += objects;
                next
            }
            Ok(Outcome::Deferred(at)) => {
                result.deferred += 1;
                Some(at)
            }
            Ok(Outcome::NotDeleted) => {
                tracing::warn!(
                    workspace_id = row.workspace_id,
                    "object purge: the workspace is not deleted; leaving its objects"
                );
                None
            }
            Err(error) => {
                tracing::error!(%error, workspace_id = row.workspace_id, "object purge: failed");
                result.failed += 1;
                Some(now + RETRY_AFTER)
            }
        };
        settle(master, &row, next).await;
    }
    result
}

/// Stores the row's next look (`None`: drop it), unless a write moved it
/// since it was listed.
async fn settle(master: &PgPool, row: &DueRow, next: Option<OffsetDateTime>) {
    if let Err(error) = due_index::settle(master, OBJECT_PURGE_KIND, row, next).await {
        tracing::warn!(%error, workspace_id = row.workspace_id, "object purge: settling failed");
    }
}

/// Gives a row, due now, to each workspace deleted between `margin` and
/// `margin + PURGE_WINDOW` ago that has none. How many it gave.
async fn enqueue(master: &PgPool, margin: Duration, now: OffsetDateTime) -> Result<usize, DbErr> {
    let (newest, oldest) = enqueue_bounds(now, margin);
    let queued = Query::select()
        .column(workspace_due_index::Column::WorkspaceId)
        .from(workspace_due_index::Entity)
        .and_where(workspace_due_index::Column::Kind.eq(OBJECT_PURGE_KIND))
        .to_owned();
    let ids: Vec<String> = workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::Id)
        .filter(workspaces::Column::DeletedAt.is_not_null())
        .filter(workspaces::Column::DeletedAt.lt(newest))
        .filter(workspaces::Column::DeletedAt.gt(oldest))
        .filter(workspaces::Column::Id.not_in_subquery(queued))
        .order_by_asc(workspaces::Column::DeletedAt)
        .limit(ENQUEUE_LIMIT)
        .into_tuple()
        .all(&orm(master))
        .await?;
    let mut enqueued = 0;
    for id in ids {
        if due_index::insert_due(master, OBJECT_PURGE_KIND, &id, now).await? {
            enqueued += 1;
        }
    }
    Ok(enqueued)
}

/// The `deleted_at` range a run enqueues, exclusive at both ends: deleted
/// before `now - margin` and after `now - margin - PURGE_WINDOW`.
fn enqueue_bounds(now: OffsetDateTime, margin: Duration) -> (PrimitiveDateTime, PrimitiveDateTime) {
    let newest = now - margin;
    (utc_timestamp(newest), utc_timestamp(newest - PURGE_WINDOW))
}

/// After a successful purge: the final pass when the workspace leaves the
/// enqueue window, or `None` (drop the row) when it has.
fn after_purge(
    deleted_at: OffsetDateTime,
    margin: Duration,
    now: OffsetDateTime,
) -> Option<OffsetDateTime> {
    let leaves = deleted_at + margin + PURGE_WINDOW;
    (now < leaves).then_some(leaves)
}

enum Outcome {
    Purged {
        objects: usize,
        next: Option<OffsetDateTime>,
    },
    Deferred(OffsetDateTime),
    NotDeleted,
}

type PurgeError = Box<dyn std::error::Error + Send + Sync>;

async fn purge_one(
    master: &PgPool,
    buckets: &[PurgeBucket],
    workspace_id: &str,
    margin: Duration,
    now: OffsetDateTime,
) -> Result<Outcome, PurgeError> {
    let row: Option<(String, Option<String>, Option<PrimitiveDateTime>)> =
        workspaces::Entity::find_by_id(workspace_id)
            .select_only()
            .columns([
                workspaces::Column::Id,
                workspaces::Column::ClerkOrgId,
                workspaces::Column::DeletedAt,
            ])
            .into_tuple()
            .one(&orm(master))
            .await?;
    let Some((id, org, Some(deleted_at))) = row else {
        return Ok(Outcome::NotDeleted);
    };
    let deleted_at = deleted_at.assume_utc();
    if deleted_at + margin > now {
        return Ok(Outcome::Deferred(deleted_at + margin));
    }
    if has_active_move(master, &id).await? {
        tracing::warn!(
            workspace_id = id,
            "object purge: a database move is in progress, deferring"
        );
        return Ok(Outcome::Deferred(now + RETRY_AFTER));
    }
    let owner = owner_of(master, &id, org.as_deref()).await?;
    let objects = purge_objects(buckets, &owner).await?;
    Ok(Outcome::Purged {
        objects,
        next: after_purge(deleted_at, margin, now),
    })
}

/// Whose objects a deleted workspace's purge deletes.
async fn owner_of(master: &PgPool, id: &str, org: Option<&str>) -> Result<Owner, DbErr> {
    let candidates = workspace_refs(id, org);
    let shared = refs_in_use(master, &candidates).await?;
    for reference in &shared {
        tracing::warn!(
            workspace_id = id,
            reference,
            "object purge: a workspace that is not deleted uses this ref; leaving its objects"
        );
    }
    let refs: Vec<String> = candidates
        .into_iter()
        .filter(|reference| !shared.contains(reference))
        .collect();
    let apps = private_apps(master, id).await?;
    Ok(Owner { refs, apps })
}

/// What a deleted workspace still has in the buckets.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LeftBehind {
    pub workspace_id: String,
    pub objects: usize,
    pub bytes: u64,
}

/// The workspaces no run enqueues, deleted before the window, that still
/// have objects: `weldsuite admin storage deleted-workspaces`, which gives
/// them their row.
pub async fn objects_left_behind(
    master: &PgPool,
    buckets: &[PurgeBucket],
    margin: Duration,
    now: OffsetDateTime,
) -> Result<Vec<LeftBehind>, Box<dyn std::error::Error + Send + Sync>> {
    let (_, oldest) = enqueue_bounds(now, margin);
    let deleted: Vec<(String, Option<String>)> = workspaces::Entity::find()
        .select_only()
        .columns([workspaces::Column::Id, workspaces::Column::ClerkOrgId])
        .filter(workspaces::Column::DeletedAt.lte(oldest))
        .order_by_asc(workspaces::Column::DeletedAt)
        .into_tuple()
        .all(&orm(master))
        .await?;
    let mut left = Vec::new();
    for (workspace_id, org) in deleted {
        let owner = owner_of(master, &workspace_id, org.as_deref()).await?;
        let (mut objects, mut bytes) = (0, 0);
        for bucket in buckets {
            for prefix in bucket.prefixes(&owner) {
                for listed in bucket.store.list_boxed(&prefix).await? {
                    if listed.key.starts_with(&prefix) {
                        objects += 1;
                        bytes += listed.size;
                    }
                }
            }
        }
        if objects > 0 {
            left.push(LeftBehind {
                workspace_id,
                objects,
                bytes,
            });
        }
    }
    Ok(left)
}

/// The refs a workspace's keys are under: its id, and its organization id
/// when it has another. A ref that could not be one key segment (empty, or
/// with a `/`, `.` or `..`) is left out.
fn workspace_refs(id: &str, org: Option<&str>) -> Vec<String> {
    let mut refs = Vec::new();
    for reference in std::iter::once(id).chain(org) {
        let reference = reference.trim();
        if is_segment(reference) && !refs.iter().any(|r| r == reference) {
            refs.push(reference.to_owned());
        }
    }
    refs
}

fn is_segment(reference: &str) -> bool {
    !reference.contains('/') && is_safe_key(reference)
}

/// Of `refs`, the ones a workspace that is not deleted has as its id or
/// organization id.
async fn refs_in_use(master: &PgPool, refs: &[String]) -> Result<BTreeSet<String>, DbErr> {
    if refs.is_empty() {
        return Ok(BTreeSet::new());
    }
    let live: Vec<(String, Option<String>)> = workspaces::Entity::find()
        .select_only()
        .columns([workspaces::Column::Id, workspaces::Column::ClerkOrgId])
        .filter(workspaces::Column::DeletedAt.is_null())
        .filter(
            Condition::any()
                .add(workspaces::Column::Id.is_in(refs))
                .add(workspaces::Column::ClerkOrgId.is_in(refs)),
        )
        .into_tuple()
        .all(&orm(master))
        .await?;
    Ok(live
        .into_iter()
        .flat_map(|(id, org)| std::iter::once(id).chain(org))
        .filter(|reference| refs.contains(reference))
        .collect())
}

/// The workspace's apps whose bundles only it can use: those it owns that
/// are not public (a public one may be installed in other workspaces).
async fn private_apps(master: &PgPool, workspace_id: &str) -> Result<Vec<String>, DbErr> {
    let apps: Vec<String> = user_apps::Entity::find()
        .select_only()
        .column(user_apps::Column::Id)
        .filter(user_apps::Column::OwnerWorkspaceId.eq(workspace_id))
        .filter(user_apps::Column::Visibility.ne("public"))
        .into_tuple()
        .all(&orm(master))
        .await?;
    Ok(apps.into_iter().filter(|app| is_segment(app)).collect())
}

/// The key prefix of a segment's objects under `root`; `None` for a root
/// that doesn't end in `/` (it would reach other segments' keys) or a
/// segment that isn't one.
fn prefix(root: &str, segment: &str) -> Option<String> {
    (root.ends_with('/') && !root.starts_with('/') && is_segment(segment))
        .then(|| format!("{root}{segment}/"))
}

/// Deletes every object under the owner's prefixes in each bucket. How many
/// it deleted. Nothing there is fine: a second call deletes nothing.
pub async fn purge_objects(buckets: &[PurgeBucket], owner: &Owner) -> Result<usize, PortError> {
    let mut deleted = 0;
    for bucket in buckets {
        for prefix in bucket.prefixes(owner) {
            // Only keys under the prefix, whatever the store's listing does.
            let keys: Vec<String> = bucket
                .store
                .list_boxed(&prefix)
                .await?
                .into_iter()
                .map(|listed| listed.key)
                .filter(|key| key.starts_with(&prefix))
                .collect();
            if keys.is_empty() {
                continue;
            }
            bucket.store.delete_many_boxed(&keys).await?;
            tracing::info!(
                bucket = bucket.name,
                prefix,
                objects = keys.len(),
                "object purge: deleted"
            );
            deleted += keys.len();
        }
    }
    Ok(deleted)
}

#[cfg(test)]
mod tests {
    use time::{Date, Month};
    use weldsuite_ports::{FileStore as _, MemoryFileStore, PutOptions};

    use super::*;

    fn at(year: i32, month: Month, day: u8, hour: u8) -> OffsetDateTime {
        Date::from_calendar_date(year, month, day)
            .expect("date")
            .with_hms(hour, 0, 0)
            .expect("time")
            .assume_utc()
    }

    async fn bucket(name: &'static str, keys: &[&str]) -> (Arc<MemoryFileStore>, PurgeBucket) {
        let store = Arc::new(MemoryFileStore::default());
        for key in keys {
            store
                .put(key, b"x".to_vec(), &PutOptions::default())
                .await
                .expect("put");
        }
        let purge = PurgeBucket::files(name, Arc::clone(&store) as Arc<dyn DynFileStore>);
        (store, purge)
    }

    /// Every root the purge empties is one an owner's export takes the
    /// workspace's objects from, or one it leaves out on purpose: a new root
    /// is decided on for the export too, not left out unnoticed.
    #[test]
    fn the_owner_export_and_the_purge_know_the_same_roots() {
        use weldsuite_dump::workspace::{OWNER_EXPORT_ROOTS, OWNER_EXPORTS_ROOT};
        let mut decided: Vec<&str> = OWNER_EXPORT_ROOTS
            .iter()
            .chain(NOT_EXPORTED_ROOTS)
            .copied()
            .collect();
        decided.sort_unstable();
        let mut purged = FILE_ROOTS.to_vec();
        purged.sort_unstable();
        assert_eq!(purged, decided);
        assert!(
            FILE_ROOTS.contains(&OWNER_EXPORTS_ROOT),
            "a deleted workspace's exports go with it"
        );
    }

    #[tokio::test]
    async fn a_ref_that_prefixes_another_reaches_only_its_own_objects() {
        let (private, private_bucket) = bucket(
            "private",
            &[
                "workspaces/ws_ab/sign/doc.pdf",
                "workspaces/ws_ab/a/b/c.png",
                "workspaces/ws_abc/sign/doc.pdf",
                "workspaces/ws_ab_old/x.txt",
                "workspaces/org_7/logo.png",
                "workspaces/org_77/logo.png",
                "other/ws_ab/x.txt",
            ],
        )
        .await;
        let (public, public_bucket) = bucket(
            "public",
            &[
                "workspaces/org_7/avatar.png",
                "workspaces/ws_abc/avatar.png",
            ],
        )
        .await;
        let owner = Owner {
            refs: workspace_refs("ws_ab", Some("org_7")),
            apps: Vec::new(),
        };
        let deleted = purge_objects(&[private_bucket.clone(), public_bucket.clone()], &owner)
            .await
            .expect("purge");
        assert_eq!(deleted, 4);
        assert_eq!(
            private.keys(),
            [
                "other/ws_ab/x.txt",
                "workspaces/org_77/logo.png",
                "workspaces/ws_ab_old/x.txt",
                "workspaces/ws_abc/sign/doc.pdf",
            ]
        );
        assert_eq!(public.keys(), ["workspaces/ws_abc/avatar.png"]);

        // Again: nothing left to delete, and nothing else touched.
        let again = purge_objects(&[private_bucket, public_bucket], &owner)
            .await
            .expect("again");
        assert_eq!(again, 0);
        assert_eq!(private.keys().len(), 4);
        assert_eq!(public.keys().len(), 1);
    }

    #[tokio::test]
    async fn a_ref_that_is_no_key_segment_deletes_nothing() {
        let (store, purge) = bucket(
            "private",
            &["workspaces/ws_1/a.txt", "workspaces/ws_2/b.txt"],
        )
        .await;
        let bad = ["", "ws_1/..", "..", ".", "ws_1/", "a/b"].map(str::to_owned);
        let owner = Owner {
            refs: bad.to_vec(),
            apps: bad.to_vec(),
        };
        assert_eq!(purge_objects(&[purge], &owner).await.expect("purge"), 0);
        assert_eq!(store.keys().len(), 2);
    }

    #[tokio::test]
    async fn each_root_of_a_bucket_is_purged() {
        let (store, files) = bucket(
            "replays",
            &[
                "30d/ws_1/pnp_1/s-1/0.json.gz",
                "keep/ws_1/pnp_1/s-1/0.json.gz",
                "snapshots/ws_1/pnp_1/home/mobile.json.gz",
                "30d/ws_10/pnp_2/s-1/0.json.gz",
                "workspaces/ws_1/x.txt",
            ],
        )
        .await;
        let replays = PurgeBucket::with_roots(
            "replays",
            files.store,
            &["30d/", "90d/", "keep/", "snapshots/", "bad", "/abs/"],
        );
        let owner = Owner {
            refs: vec!["ws_1".to_owned()],
            apps: Vec::new(),
        };
        let deleted = purge_objects(&[replays], &owner).await.expect("purge");
        assert_eq!(deleted, 3);
        assert_eq!(
            store.keys(),
            ["30d/ws_10/pnp_2/s-1/0.json.gz", "workspaces/ws_1/x.txt"]
        );
    }

    #[tokio::test]
    async fn the_module_roots_and_the_private_apps_go_too() {
        let (store, files) = bucket(
            "public",
            &[
                "desk/ws_1/inbound/em_1/0_a.pdf",
                "desk/org_1/cnv_1/1_att_b.png",
                "desk/org_1/forms/rsp_1/u/c.txt",
                "desk/org_10/cnv_2/d.png",
                "widgets/org_1/cnv_1/e.png",
                "bound/ws_1/bimg_1.png",
                "reach/org_1/_failed/abc.eml",
                "port-orders/org_1/po_1/loa.pdf",
                "storefront-deployments/ws_1/sfd_1/index.html",
                "merge-security/ws_1/repo/scan.cdx.json",
                "imports/tasks/org_1/prj_1/timp_1.json",
                "user-apps/uap_private/uav_1/index.html",
                "user-apps/uap_public/uav_1/index.html",
                "billing/invoices/ws_1/WS-0001.pdf",
            ],
        )
        .await;
        let owner = Owner {
            refs: workspace_refs("ws_1", Some("org_1")),
            apps: vec!["uap_private".to_owned()],
        };
        let deleted = purge_objects(&[files], &owner).await.expect("purge");
        assert_eq!(deleted, 11);
        assert_eq!(
            store.keys(),
            [
                "billing/invoices/ws_1/WS-0001.pdf",
                "desk/org_10/cnv_2/d.png",
                "user-apps/uap_public/uav_1/index.html",
            ]
        );
    }

    #[test]
    fn the_refs_are_the_id_and_a_different_organization_id() {
        assert_eq!(workspace_refs("ws_1", Some("org_1")), ["ws_1", "org_1"]);
        assert_eq!(workspace_refs("ws_1", Some("ws_1")), ["ws_1"]);
        assert_eq!(workspace_refs("ws_1", Some("")), ["ws_1"]);
        assert_eq!(workspace_refs("ws_1", Some("  ")), ["ws_1"]);
        assert_eq!(workspace_refs("ws_1", Some("a/b")), ["ws_1"]);
        assert_eq!(workspace_refs("ws_1", None), ["ws_1"]);
    }

    #[test]
    fn a_purged_workspace_is_looked_at_once_more_when_it_leaves_the_window() {
        let margin = Duration::from_hours(48);
        let deleted = at(2026, Month::December, 1, 10);
        // 48 hours and 30 days later.
        let leaves = at(2027, Month::January, 2, 10);
        // First pass, right after the margin: the final pass is booked.
        assert_eq!(
            after_purge(deleted, margin, at(2026, Month::December, 3, 11)),
            Some(leaves)
        );
        // The final pass: the row goes.
        assert_eq!(after_purge(deleted, margin, leaves), None);
        assert_eq!(
            after_purge(deleted, margin, at(2027, Month::March, 1, 0)),
            None
        );
        // By then the enqueue no longer takes it: deleted_at is not after
        // the window's oldest end.
        let (newest, oldest) = enqueue_bounds(leaves, margin);
        assert_eq!(oldest, utc_timestamp(deleted));
        assert!(utc_timestamp(deleted) <= oldest);
        assert!(newest > utc_timestamp(deleted));
    }
}
