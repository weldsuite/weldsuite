//! The storage limit of a plan (`fileStorageGbPerSeat` in the plan row): how
//! many bytes a workspace keeps, and whether another upload still fits. Mail
//! and files count together.
//!
//! - **Counting.** The sizes are already on the rows of the workspace's own
//!   database, so they are added up there ([`stored_bytes`]) and no second
//!   count can drift from them. An object several rows point at counts once.
//!   What is in WeldDrive's or `WeldMail`'s trash still counts; what was deleted
//!   for good doesn't.
//! - **Every app that notes a size** counts: call recordings, `WeldDesk`'s
//!   attachments, `WeldBooks` documents, expense receipts, `WeldSocial`
//!   media, `WeldSign` documents, files sent in through forms and the web
//!   shop's own sites. Those only count: just the uploads that come through
//!   [`reserve`] are refused. Small files without a noted size (logos,
//!   avatars, product pictures, payslips, signed PDFs) are left out.
//! - **Reserving.** A file gets its row only after its upload, so an upload
//!   first takes its declared size here ([`reserve`], a row in
//!   `pending_uploads`), one at a time per workspace. Uploads side by side
//!   can't pass the limit together.
//! - **Speed.** The sum is cached for [`COUNT_TTL`]; reservations made since
//!   are added to it. An upload is only ever refused on a fresh sum, so space
//!   that was just made is there at once.
//! - **At the limit** only new uploads are refused (402 `STORAGE_FULL`).
//!   Nothing is deleted or charged; reading, downloading and deleting never
//!   come here.
//! - **Trial.** A plan that states `trialFileStorageGb` gives a workspace at
//!   most that until its first payment, whatever its seats.
//! - **Extra storage** bought on top ([`crate::plan_extras`]) counts from the
//!   plan's first payment.
//! - **No limit, no work.** A plan that states no storage limit is never
//!   counted for an upload.
//! - **Failure.** When the plan or the sum can't be read, the upload is
//!   allowed and logged, as a metered use is (ADR BILL-017).

use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;

use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, PaginatorTrait, QueryFilter, QuerySelect};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgConnection;
use time::PrimitiveDateTime;
use weldsuite_db::{OrmConn, PgPool, atomically_with, orm, orm_error, utc_now};
use weldsuite_kit::{ApiError, generate_id};
use weldsuite_ports::DynCache;
use weldsuite_schema::master::{billing_payments, workspaces};
use weldsuite_schema::tenant::pending_uploads::{self, Column as P};

use crate::meters::workspace_seats;
use crate::plan_catalogue::{PlanAllowances, load_plan_allowances};
use crate::plan_extras::load_extra_room;
use crate::plan_limits::WorkspacePlan;
use crate::storage_notice::look_soon;

/// How long a sum is reused before the rows are added up again.
const COUNT_TTL: Duration = Duration::from_mins(5);

/// How long an upload that arrived keeps its reservation while the file's
/// own row is made.
const SETTLE_FOR: Duration = Duration::from_mins(10);

/// A plan's GB, as the app shows sizes (1 GB is 1024 MB).
const BYTES_PER_GB: i64 = 1024 * 1024 * 1024;

/// The kinds of `billing_payments` that pay for a plan. A trial's own payment
/// (`trial`, given back at once), credits and add-ons don't.
const PLAN_PAYMENTS: [&str; 4] = ["checkout", "change", "renewal", "pay_link"];

/// The 402's message, in English (translated per request through
/// `rust/catalogs/i18n/errors.*.json`).
pub const STORAGE_FULL_MESSAGE: &str = "This workspace's storage is full. Delete files or mail for good, or choose a plan with more storage, to upload again.";

/// What the limit needs to reach.
#[derive(Clone, Copy)]
pub struct StorageContext<'a> {
    pub master: &'a PgPool,
    /// The workspace's own database.
    pub tenant: &'a PgPool,
    /// Valkey: the sum, and which reservations still have an upload. Without
    /// it every upload adds the rows up again.
    pub cache: Option<&'a Arc<dyn DynCache>>,
    /// `workspaces.id`.
    pub workspace_id: &'a str,
}

/// An upload that is about to start.
#[derive(Debug, Clone, Copy)]
pub struct NewUpload<'a> {
    /// Where the object will be stored.
    pub key: &'a str,
    pub file_name: &'a str,
    pub content_type: &'a str,
    pub user_id: &'a str,
    pub bytes: u64,
    /// How long the upload may take.
    pub valid_for: Duration,
}

/// What a workspace keeps, in bytes.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct StoredBytes {
    /// Everything that isn't mail: `WeldDrive`, photos, projects, chat, call
    /// recordings and the other apps' files.
    pub files: i64,
    /// Messages and their attachments.
    pub mail: i64,
}

impl StoredBytes {
    pub fn total(self) -> i64 {
        self.files.saturating_add(self.mail)
    }
}

/// The same by kind, for a person who has to make space.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct StoredKinds {
    /// Messages and their attachments.
    pub mail: i64,
    pub photos: i64,
    pub videos: i64,
    /// Every other file.
    pub other: i64,
}

impl StoredKinds {
    pub fn bytes(self) -> StoredBytes {
        StoredBytes {
            files: self
                .photos
                .saturating_add(self.videos)
                .saturating_add(self.other),
            mail: self.mail,
        }
    }
}

/// A refused upload: what the 402 tells the client.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StorageFull {
    pub used: i64,
    pub limit: i64,
    pub upload: i64,
}

impl StorageFull {
    /// 402 `STORAGE_FULL`, with the sizes in bytes as `details`.
    pub fn error(&self) -> ApiError {
        ApiError::payment_required("STORAGE_FULL", STORAGE_FULL_MESSAGE)
            .with_details(self.details())
    }

    pub fn details(&self) -> Value {
        json!({
            "usedBytes": self.used,
            "limitBytes": self.limit,
            "uploadBytes": self.upload,
        })
    }
}

/// How many bytes the workspace's plan gives it; `None` is no limit. Read
/// from the plan on every call, so an upgrade works at once.
pub async fn storage_limit(master: &PgPool, workspace_id: &str) -> Result<Option<i64>, DbErr> {
    let (plan, allowances) = load_plan_allowances(master, workspace_id).await?;
    limit_of(master, workspace_id, &plan, &allowances).await
}

/// [`storage_limit`] and the plan's slug, as if the plans in `planned` (by
/// slug) already stated those GB per seat: who a limit would stop, before it
/// is on the plan.
pub async fn planned_storage_limit(
    master: &PgPool,
    workspace_id: &str,
    planned: &BTreeMap<String, i64>,
) -> Result<(Option<String>, Option<i64>), DbErr> {
    let (plan, mut allowances) = load_plan_allowances(master, workspace_id).await?;
    if let Some(gb) = plan.slug.as_ref().and_then(|slug| planned.get(slug)) {
        allowances.file_storage_gb_per_seat = Some(*gb);
    }
    let limit = limit_of(master, workspace_id, &plan, &allowances).await?;
    Ok((plan.slug, limit))
}

async fn limit_of(
    master: &PgPool,
    workspace_id: &str,
    plan: &WorkspacePlan,
    allowances: &PlanAllowances,
) -> Result<Option<i64>, DbErr> {
    let trial_gb = match allowances.trial_file_storage_gb {
        Some(gb) if before_first_payment(master, workspace_id).await? => Some(gb),
        _ => None,
    };
    let Some(per_seat) = allowances.file_storage_gb_per_seat else {
        return Ok(trial_gb.map(|gb| gb.saturating_mul(BYTES_PER_GB)));
    };
    let seats = workspace_seats(master, workspace_id, plan).await?;
    let extra = load_extra_room(master, workspace_id, Some(&plan.features)).await?;
    let plan_gb = per_seat
        .saturating_mul(seats)
        .saturating_add(extra.storage_gb);
    let gb = trial_gb.map_or(plan_gb, |trial| trial.min(plan_gb));
    Ok(Some(gb.saturating_mul(BYTES_PER_GB)))
}

/// Whether the workspace has its plan without having paid for it yet: it is
/// on trial, or the first charge after the trial failed and is still open.
async fn before_first_payment(master: &PgPool, workspace_id: &str) -> Result<bool, DbErr> {
    let conn = orm(master);
    let status: Option<Option<String>> = workspaces::Entity::find_by_id(workspace_id)
        .select_only()
        .column(workspaces::Column::SubscriptionStatus)
        .into_tuple()
        .one(&conn)
        .await?;
    match status.flatten().as_deref() {
        Some("trialing") => Ok(true),
        Some("past_due") => {
            let paid = billing_payments::Entity::find()
                .filter(billing_payments::Column::WorkspaceId.eq(workspace_id))
                .filter(billing_payments::Column::Status.eq("succeeded"))
                .filter(billing_payments::Column::Kind.is_in(PLAN_PAYMENTS))
                .count(&conn)
                .await?;
            Ok(paid == 0)
        }
        _ => Ok(false),
    }
}

/// Every stored object with its size, and the text of the mail: mail, photos,
/// videos and other bytes.
const STORED_KINDS: &str = r"with rows (mail, object, type, bytes) as (
    select false,
           coalesce(nullif(file_key, ''), nullif(storage_path, ''), 'files:' || id),
           mime_type,
           coalesce(size_bytes, file_size)
      from files
    union all
    select false,
           coalesce(nullif(file_key, ''), nullif(storage_path, ''), 'project_files:' || id),
           mime_type,
           file_size
      from project_files
     where not is_folder
    union all
    select false, 'photos:' || file_id, 'image/webp', preview_bytes
      from photos
    union all
    select true,
           coalesce(nullif(a.storage_path, ''), 'mail_attachments:' || a.id),
           null,
           a.size
      from mail_attachments a
      join mail_messages m on m.id = a.message_id
     where a.deleted_at is null and m.deleted_at is null
    union all
    select false,
           coalesce(nullif(item ->> 'fileKey', ''), nullif(item ->> 'url', ''),
                    'chat_messages:' || c.id || ':' || nr),
           coalesce(item ->> 'fileType', item ->> 'mimeType', item ->> 'type'),
           case when item ->> 'fileSize' ~ '^\d{1,15}$'
                then (item ->> 'fileSize')::bigint
                when item ->> 'size' ~ '^\d{1,15}$'
                then (item ->> 'size')::bigint
                else 0 end
      from chat_messages c
     cross join lateral jsonb_array_elements(
           case when jsonb_typeof(c.attachments) = 'array'
                then c.attachments else '[]'::jsonb end
           ) with ordinality as list (item, nr)
     where c.has_attachments and c.deleted_at is null
    union all
    select false, item ->> 'url',
           coalesce(item ->> 'contentType', item ->> 'mimeType'),
           case when item ->> 'filesize' ~ '^\d{1,15}$'
                then (item ->> 'filesize')::bigint
                when item ->> 'fileSize' ~ '^\d{1,15}$'
                then (item ->> 'fileSize')::bigint
                else 0 end
      from helpdesk_conversation_messages h
     cross join lateral jsonb_array_elements(
           case when jsonb_typeof(h.attachments) = 'array'
                then h.attachments else '[]'::jsonb end
           ) as list (item)
     where h.deleted_at is null
       -- Stored here, not at Slack or another channel.
       and item ->> 'url' ~ '/(desk|workspaces)/'
    union all
    select false, recording_storage_key, 'audio/mpeg', recording_file_size
      from voip_calls
     where recording_storage_key is not null
    union all
    select false, file_key, mime_type, file_size
      from documents
     where deleted_at is null
    union all
    select false, receipt_file_key, receipt_content_type, receipt_size
      from hr_declarations
     where receipt_file_key is not null
    union all
    select false,
           coalesce(nullif(file_key, ''), nullif(storage_path, ''), 'social_media:' || id),
           mime_type,
           file_size
      from social_media
     where deleted_at is null
    union all
    select false, storage_key, 'application/pdf', size_bytes
      from sign_documents
    union all
    select false, storage_key, content_type, size_bytes
      from form_response_files
    union all
    select false, 'storefront_deployments:' || id, null, total_bytes
      from storefront_deployments
     where deleted_at is null
  ),
  objects as (
    select case when bool_and(mail) then 'mail'
                when max(type) like 'image/%' then 'photos'
                when max(type) like 'video/%' then 'videos'
                else 'other' end as kind,
           max(bytes) as bytes
      from rows
     group by object
  ),
  messages as (
    select sum(coalesce(pg_column_size(text_body), 0)::bigint
             + coalesce(pg_column_size(html_body), 0)
             + coalesce(pg_column_size(headers), 0)) as bytes
      from mail_messages
     where deleted_at is null
  )
  select (coalesce(sum(bytes) filter (where kind = 'mail'), 0)
          + coalesce((select bytes from messages), 0))::bigint,
         coalesce(sum(bytes) filter (where kind = 'photos'), 0)::bigint,
         coalesce(sum(bytes) filter (where kind = 'videos'), 0)::bigint,
         coalesce(sum(bytes) filter (where kind = 'other'), 0)::bigint
    from objects";

/// Everything the workspace keeps, added up from its rows.
///
/// A message counts what the database stores of it (compressed), without the
/// raw copy `WeldMail` keeps for itself. A photo counts with its small
/// pictures.
#[allow(
    clippy::disallowed_methods,
    reason = "a sum over the union of many tables, with laterals over JSON arrays"
)]
pub async fn stored_kinds(conn: &mut PgConnection) -> Result<StoredKinds, DbErr> {
    let (mail, photos, videos, other): (i64, i64, i64, i64) = sqlx::query_as(STORED_KINDS)
        .fetch_one(conn)
        .await
        .map_err(orm_error)?;
    Ok(StoredKinds {
        mail,
        photos,
        videos,
        other,
    })
}

/// [`stored_kinds`], as mail and files.
pub async fn stored_bytes(conn: &mut PgConnection) -> Result<StoredBytes, DbErr> {
    stored_kinds(conn).await.map(StoredKinds::bytes)
}

/// A sum, and the moment it was made: reservations after it are added.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
struct Counted {
    bytes: i64,
    /// Microseconds since 1970, on the database's clock.
    at: i64,
}

fn count_key(workspace_id: &str) -> String {
    format!("storage:count:{workspace_id}")
}

/// Present for as long as the upload of a reservation can go on.
fn hold_key(reservation: &str) -> String {
    format!("storage:hold:{reservation}")
}

/// The transaction's moment, after the lock was taken: reservations are made
/// and sums are taken in this order.
///
/// The lock covers one workspace, whose database this is.
#[allow(
    clippy::disallowed_methods,
    reason = "an advisory lock and the clock are function calls: no entity expresses them"
)]
async fn take_turn(conn: &mut PgConnection) -> Result<PrimitiveDateTime, DbErr> {
    sqlx::query("select pg_advisory_xact_lock(hashtext('storage-quota'))")
        .execute(&mut *conn)
        .await
        .map_err(orm_error)?;
    sqlx::query_scalar("select clock_timestamp() at time zone 'utc'")
        .fetch_one(conn)
        .await
        .map_err(orm_error)
}

fn micros(at: PrimitiveDateTime) -> i64 {
    i64::try_from(at.assume_utc().unix_timestamp_nanos() / 1000).unwrap_or(i64::MAX)
}

/// Where a workspace's sum is cached; owned, as a transaction's work is.
struct Sum {
    cache: Option<Arc<dyn DynCache>>,
    workspace_id: String,
}

/// Adds everything up again: the rows, and the uploads on their way.
async fn count(sum: &Sum, conn: &mut PgConnection, now: PrimitiveDateTime) -> Result<i64, DbErr> {
    drop_finished(sum, conn, now).await?;
    let on_their_way: Vec<i64> = pending_uploads::Entity::find()
        .select_only()
        .column(P::FileSize)
        .into_tuple()
        .all(&OrmConn::new(conn))
        .await?;
    let bytes = on_their_way
        .into_iter()
        .fold(stored_bytes(conn).await?.total(), i64::saturating_add);
    if let Some(cache) = &sum.cache
        && let Ok(raw) = serde_json::to_string(&Counted {
            bytes,
            at: micros(now),
        })
        && let Err(error) = cache
            .put_boxed(&count_key(&sum.workspace_id), &raw, Some(COUNT_TTL))
            .await
    {
        tracing::warn!(%error, "[storage] caching the sum failed");
    }
    Ok(bytes)
}

/// Drops the reservations that no longer stand for bytes on their way: past
/// their time, cancelled, or with a file's row that counts by itself now.
#[allow(
    clippy::disallowed_methods,
    reason = "a delete by what the tables a file's row can be in hold, one of them a JSON array"
)]
async fn drop_finished(
    sum: &Sum,
    conn: &mut PgConnection,
    now: PrimitiveDateTime,
) -> Result<(), DbErr> {
    sqlx::query(
        r"delete from pending_uploads p
           where p.expires_at <= $1
              or p.file_key in (select file_key from files)
              or p.file_key in (select storage_path from files)
              or p.file_key in (select file_key from project_files)
              or p.file_key in (select storage_path from project_files)
              or p.file_key in (select storage_path from mail_attachments)
              or p.file_key in (select file_key from documents)
              or p.file_key in (select file_key from social_media)
              or p.file_key in (
                 select item ->> 'fileKey'
                   from chat_messages c
                  cross join lateral jsonb_array_elements(
                        case when jsonb_typeof(c.attachments) = 'array'
                             then c.attachments else '[]'::jsonb end
                        ) as list (item)
                  where c.has_attachments)",
    )
    .bind(now)
    .execute(&mut *conn)
    .await
    .map_err(orm_error)?;
    let Some(cache) = &sum.cache else {
        return Ok(());
    };
    let db = OrmConn::new(conn);
    let left: Vec<String> = pending_uploads::Entity::find()
        .select_only()
        .column(P::Id)
        .into_tuple()
        .all(&db)
        .await?;
    let mut cancelled = Vec::new();
    for id in left {
        // Unreadable is not cancelled: it stays reserved.
        if matches!(cache.get_boxed(&hold_key(&id)).await, Ok(None)) {
            cancelled.push(id);
        }
    }
    if !cancelled.is_empty() {
        pending_uploads::Entity::delete_many()
            .filter(P::Id.is_in(cancelled))
            .exec(&db)
            .await?;
    }
    Ok(())
}

/// The cached sum with the reservations made since; `None` without one.
async fn cached_count(sum: &Sum, conn: &mut PgConnection) -> Result<Option<i64>, DbErr> {
    let Some(cache) = &sum.cache else {
        return Ok(None);
    };
    let Ok(Some(raw)) = cache.get_boxed(&count_key(&sum.workspace_id)).await else {
        return Ok(None);
    };
    let Ok(counted) = serde_json::from_str::<Counted>(&raw) else {
        return Ok(None);
    };
    let Ok(at) = time::OffsetDateTime::from_unix_timestamp_nanos(i128::from(counted.at) * 1000)
    else {
        return Ok(None);
    };
    let since: Vec<i64> = pending_uploads::Entity::find()
        .select_only()
        .column(P::FileSize)
        .filter(P::CreatedAt.gt(PrimitiveDateTime::new(at.date(), at.time())))
        .into_tuple()
        .all(&OrmConn::new(conn))
        .await?;
    Ok(Some(
        since.into_iter().fold(counted.bytes, i64::saturating_add),
    ))
}

/// Takes room for `upload`, before its bytes arrive: the reservation's id, to
/// [`settle`] or [`release`] it with, or `None` when nothing had to be
/// reserved (no limit, or it couldn't be checked).
///
/// # Errors
/// [`StorageFull`] when it doesn't fit; the upload must not start.
pub async fn reserve(
    ctx: StorageContext<'_>,
    upload: NewUpload<'_>,
) -> Result<Option<String>, StorageFull> {
    match try_reserve(ctx, upload).await {
        Ok(decision) => decision,
        Err(error) => {
            tracing::error!(
                %error,
                workspace_id = ctx.workspace_id,
                "[storage] the storage limit couldn't be checked; allowing the upload"
            );
            Ok(None)
        }
    }
}

async fn try_reserve(
    ctx: StorageContext<'_>,
    upload: NewUpload<'_>,
) -> Result<Result<Option<String>, StorageFull>, DbErr> {
    let Some(limit) = storage_limit(ctx.master, ctx.workspace_id).await? else {
        return Ok(Ok(None));
    };
    let bytes = i64::try_from(upload.bytes).unwrap_or(i64::MAX);
    let id = generate_id("upl");
    // Before the row, so no other upload takes this one for cancelled.
    if let Some(cache) = ctx.cache
        && let Err(error) = cache
            .put_boxed(&hold_key(&id), "1", Some(upload.valid_for))
            .await
    {
        tracing::warn!(%error, "[storage] a reservation's hold wasn't written");
    }
    let row = pending_uploads::ActiveModel {
        id: Set(id.clone()),
        user_id: Set(upload.user_id.to_owned()),
        file_name: Set(prefix(upload.file_name, 500)),
        content_type: Set(prefix(upload.content_type, 255)),
        file_size: Set(bytes),
        file_key: Set(upload.key.to_owned()),
        bucket: Set("reserved".to_owned()),
        ..Default::default()
    };
    let valid_for = upload.valid_for;
    let fits = move |used: i64| used.saturating_add(bytes) <= limit;
    let sum = Sum {
        cache: ctx.cache.cloned(),
        workspace_id: ctx.workspace_id.to_owned(),
    };
    let decision = atomically_with(ctx.tenant, |tx| {
        Box::pin(async move {
            let now = take_turn(tx).await.map_err(TxError)?;
            let cached = cached_count(&sum, tx).await.map_err(TxError)?;
            let used = match cached.filter(|used| fits(*used)) {
                Some(used) => used,
                None => count(&sum, tx, now).await.map_err(TxError)?,
            };
            if !fits(used) {
                return Ok(Err(StorageFull {
                    used,
                    limit,
                    upload: bytes,
                }));
            }
            // After the sum's moment, so the next upload adds it to that sum.
            let row = pending_uploads::ActiveModel {
                created_at: Set(now + time::Duration::microseconds(1)),
                expires_at: Set(now + valid_for),
                ..row
            };
            pending_uploads::Entity::insert(row)
                .exec_without_returning(&OrmConn::new(tx))
                .await
                .map_err(TxError)?;
            Ok(Ok(used.saturating_add(bytes)))
        })
    })
    .await
    .map_err(|TxError(error)| error)?;
    if decision.is_err() {
        release(ctx.cache, &id).await;
    }
    let in_use = decision
        .as_ref()
        .map_or_else(|full| full.used, |used| *used);
    look_soon(ctx.master, ctx.workspace_id, in_use, limit).await;
    Ok(decision.map(|_| Some(id)))
}

/// `DbErr` for `atomically_with`, which wants a `From<sqlx::Error>`.
struct TxError(DbErr);

impl From<sqlx::Error> for TxError {
    fn from(error: sqlx::Error) -> Self {
        Self(orm_error(error))
    }
}

/// `text`, cut to the `max` characters its column takes.
fn prefix(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

/// The upload arrived: its reservation stays only until the file's own row
/// is made.
pub async fn settle(tenant: &PgPool, reservation: &str) {
    let result = pending_uploads::Entity::update_many()
        .col_expr(P::ExpiresAt, Expr::value(utc_now() + SETTLE_FOR))
        .filter(P::Id.eq(reservation))
        .exec(&orm(tenant))
        .await;
    if let Err(error) = result {
        tracing::warn!(%error, "[storage] settling a reservation failed");
    }
}

/// The upload won't happen: the next sum drops its reservation. Needs no
/// tenant database, as cancelling an upload has none.
pub async fn release(cache: Option<&Arc<dyn DynCache>>, reservation: &str) {
    if let Some(cache) = cache
        && let Err(error) = cache.delete_boxed(&hold_key(reservation)).await
    {
        tracing::warn!(%error, "[storage] releasing a reservation failed");
    }
}

/// What a workspace uses of its storage, for a screen that shows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StorageUsage {
    pub stored: StoredBytes,
    /// `None` is no limit.
    pub limit: Option<i64>,
}

impl StorageUsage {
    pub fn json(&self) -> Value {
        json!({
            "usedBytes": self.stored.total(),
            "filesBytes": self.stored.files,
            "mailBytes": self.stored.mail,
            "limitBytes": self.limit,
        })
    }
}

/// The workspace's [`StorageUsage`], added up now.
pub async fn storage_usage(ctx: StorageContext<'_>) -> Result<StorageUsage, DbErr> {
    let limit = storage_limit(ctx.master, ctx.workspace_id).await?;
    let mut conn = ctx.tenant.acquire().await.map_err(orm_error)?;
    let stored = stored_bytes(&mut conn).await?;
    Ok(StorageUsage { stored, limit })
}
