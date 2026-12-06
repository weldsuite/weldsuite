//! `/api/reach/mailboxes` (`routes/mailboxes`, `services/mailboxes.ts`): the
//! workspace's outreach mailboxes on its connected domains. There is no
//! mailbox provider, so no route creates one: they list, read, update the
//! local fields of, pause, resume and delete the existing rows. Responses
//! and events never carry the logins.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::HeaderMap;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, PaginatorTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value};
use sqlx::PgPool;
use time::OffsetDateTime;
use weldsuite_catalogs::entity_events::{REACH_MAILBOX_DELETED, REACH_MAILBOX_UPDATED};
use weldsuite_catalogs::permission_keys as perm;
use weldsuite_db::orm;
use weldsuite_kit::validation::{Number, Presence, Text};
use weldsuite_kit::{Data, List, NoContent, Pagination};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_reach_domain::mailboxes::{WarmupSource, without_credentials};
use weldsuite_reach_domain::warmup::gate;
use weldsuite_reach_domain::warmup_pool;
use weldsuite_reach_domain::{EventSink, ReachError, ReachEvent, ReachResult, int, text};
use weldsuite_schema::master::reach_routes;
use weldsuite_schema::tenant::{
    reach_campaign_mailboxes, reach_domains, reach_enrollments, reach_mailboxes,
};

use crate::billing::release_inbox;
use crate::{
    Caller, ReachState, account_workspace, db_error, respond, row_json, validate, validate_query,
};

const STATUSES: &[&str] = &[
    "provisioning",
    "warming",
    "active",
    "paused",
    "suspended",
    "error",
    "deleting",
    "deleted",
];

/// The warmup pool's pause reason for a mailbox its user paused.
const PAUSED_BY_USER: &str = "paused_by_user";

pub(crate) fn routes<Q: PermissionQueries + 'static>(
    gate: &Arc<PermissionGate<Q>>,
) -> Router<ReachState> {
    let read = || gate.require([perm::REACH_MAILBOXES_READ]);
    let update = || gate.require([perm::REACH_MAILBOXES_UPDATE]);
    Router::new()
        .route("/", get(list).route_layer(read()))
        .route(
            "/{id}",
            get(read_one)
                .route_layer(read())
                .merge(axum::routing::patch(update_one).route_layer(update()))
                .merge(
                    axum::routing::delete(delete_one)
                        .route_layer(gate.require([perm::REACH_MAILBOXES_DELETE])),
                ),
        )
        .route("/{id}/pause", post(pause).route_layer(update()))
        .route("/{id}/resume", post(resume).route_layer(update()))
}

/// `readDeps(c)`.
fn source<'a>(caller: &'a Caller, master: Option<&'a PgPool>) -> WarmupSource<'a> {
    WarmupSource {
        clerk_org_id: &caller.clerk_org_id,
        master,
    }
}

async fn list(
    State(state): State<ReachState>,
    caller: Caller,
    RawQuery(query): RawQuery,
) -> Response {
    let filter = match validate_query(query.as_deref(), |issues, q| {
        let domain = issues
            .text_with(
                q,
                "domainId",
                Presence::Optional,
                Text::length(Some(1), Some(30)),
            )
            .into_option();
        let status = issues
            .choice(q, "status", Presence::Optional, STATUSES)
            .into_option();
        (domain, status)
    }) {
        Ok(filter) => filter,
        Err(response) => return response,
    };
    let master = caller.master(&state);
    respond(
        weldsuite_reach_domain::mailboxes::list(
            &caller.db,
            &source(&caller, master.as_ref()),
            filter.0.as_deref(),
            filter.1.as_deref(),
        )
        .await
        .map(|items| {
            let n = items.len() as u64;
            List::new(items, Pagination::new(n, false, None)).into_response()
        }),
    )
}

async fn read_one(
    State(state): State<ReachState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let master = caller.master(&state);
    respond(
        async {
            match weldsuite_reach_domain::mailboxes::get(
                &caller.db,
                &source(&caller, master.as_ref()),
                &id,
            )
            .await?
            {
                Some(mailbox) => Ok(Data(mailbox).into_response()),
                None => {
                    Ok(weldsuite_kit::ApiError::not_found("Mailbox", Some(&id)).into_response())
                }
            }
        }
        .await,
    )
}

/// `resumeStatusFor(mailbox)`.
fn resume_status_for(mailbox: &Value) -> &'static str {
    match gate(
        int(mailbox, "warmupDay"),
        mailbox.get("warmupInboxRate").and_then(Value::as_f64),
        false,
    ) {
        None => "active",
        Some(_) => "warming",
    }
}

/// `requireMailbox(db, id)`.
async fn require_mailbox(db: &PgPool, id: &str) -> ReachResult<Value> {
    let row = reach_mailboxes::Entity::find_by_id(id.to_owned())
        .filter(reach_mailboxes::Column::Status.ne("deleted"))
        .one(&orm(db))
        .await
        .map_err(db_error)?
        .map(row_json)
        .transpose()?;
    row.ok_or_else(|| {
        ReachError::new(
            404,
            "NOT_FOUND",
            format!("Mailbox with ID '{id}' not found"),
        )
    })
}

/// The master routes of a mailbox.
const MAILBOX_ROUTE_KINDS: [&str; 2] = ["mailpool_mailbox", "inbound_token"];

/// The validated `updateReachMailboxSchema` body.
#[derive(Default)]
struct UpdateInput {
    first_name: Option<String>,
    last_name: Option<String>,
    /// `Some(None)`: cleared.
    signature: Option<Option<String>>,
    daily_cap: Option<i64>,
}

async fn update_one(
    State(state): State<ReachState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = match validate(&headers, &body, |issues, body| UpdateInput {
        first_name: issues
            .text_with(
                body,
                "firstName",
                Presence::Optional,
                Text::trimmed(Some(1), Some(100)),
            )
            .into_option(),
        last_name: issues
            .text_with(
                body,
                "lastName",
                Presence::Optional,
                Text::trimmed(Some(1), Some(100)),
            )
            .into_option(),
        signature: match issues.text_with(
            body,
            "signature",
            Presence::Nullish,
            Text::length(None, Some(2000)),
        ) {
            weldsuite_kit::validation::Field::Set(s) => Some(Some(s)),
            weldsuite_kit::validation::Field::Null => Some(None),
            weldsuite_kit::validation::Field::Absent => None,
        },
        daily_cap: issues
            .whole_number(
                body,
                "dailyCap",
                Presence::Optional,
                Number {
                    coerce: false,
                    int: true,
                    min: Some(1.0),
                    max: Some(50.0),
                },
            )
            .into_option(),
    }) {
        Ok(input) => input,
        Err(response) => return response,
    };
    respond(
        async {
            account_workspace(&caller)?;
            let master = crate::require_master(&caller, &state)?;
            let db = &caller.db;
            let row = require_mailbox(db, &id).await?;
            if text(&row, "status") == Some("deleting") {
                return Err(ReachError::new(
                    409,
                    "MAILBOX_DELETING",
                    "The mailbox is being deleted.",
                ));
            }
            // The warmup pool writes as the mailbox's name: keep it in step.
            let first_name = input
                .first_name
                .as_deref()
                .filter(|first| Some(*first) != text(&row, "firstName"));
            let last_name = input
                .last_name
                .as_deref()
                .filter(|last| Some(*last) != text(&row, "lastName"));
            if first_name.is_some() || last_name.is_some() {
                warmup_pool::update_profile(
                    &master,
                    &caller.clerk_org_id,
                    &id,
                    first_name,
                    last_name,
                )
                .await?;
            }
            let ramp = input
                .daily_cap
                .filter(|cap| int(&row, "rampCurrent") > *cap);
            let row = update_fields(db, &id, &input, ramp, caller.now())
                .await?
                .unwrap_or(row);
            caller.sink(&state).emit(ReachEvent::new(
                REACH_MAILBOX_UPDATED,
                &id,
                without_credentials(&row),
            ));
            let dto =
                weldsuite_reach_domain::mailboxes::get(db, &source(&caller, Some(&master)), &id)
                    .await?;
            Ok(Data(dto).into_response())
        }
        .await,
    )
}

/// `update reach_mailboxes set first_name = coalesce(…), …` with the
/// fields the body sent: the row as the routes answer it, `None` when it is
/// gone.
async fn update_fields(
    db: &PgPool,
    id: &str,
    input: &UpdateInput,
    ramp: Option<i64>,
    at: OffsetDateTime,
) -> ReachResult<Option<Value>> {
    use reach_mailboxes::Column;
    let mut update =
        reach_mailboxes::Entity::update_many().col_expr(Column::UpdatedAt, Expr::value(at));
    if let Some(first) = &input.first_name {
        update = update.col_expr(Column::FirstName, Expr::value(first));
    }
    if let Some(last) = &input.last_name {
        update = update.col_expr(Column::LastName, Expr::value(last));
    }
    if let Some(signature) = &input.signature {
        update = update.col_expr(Column::Signature, Expr::value(signature.clone()));
    }
    if let Some(cap) = input.daily_cap {
        update = update.col_expr(
            Column::DailyCap,
            Expr::value(i32::try_from(cap).unwrap_or(50)),
        );
    }
    if let Some(ramp) = ramp {
        update = update.col_expr(
            Column::RampCurrent,
            Expr::value(i32::try_from(ramp).unwrap_or(50)),
        );
    }
    update
        .filter(Column::Id.eq(id))
        .exec_with_returning(&orm(db))
        .await
        .map_err(db_error)?
        .into_iter()
        .next()
        .map(row_json)
        .transpose()
}

/// `pauseMailbox(deps, id)`.
pub(crate) async fn pause_mailbox(
    db: &PgPool,
    master: &PgPool,
    clerk_org_id: &str,
    id: &str,
    at: OffsetDateTime,
) -> ReachResult<Value> {
    let row = require_mailbox(db, id).await?;
    let status = text(&row, "status").unwrap_or_default();
    if status == "paused" {
        return Ok(row);
    }
    if status != "warming" && status != "active" {
        return Err(ReachError::new(
            409,
            "MAILBOX_NOT_PAUSABLE",
            format!("A {status} mailbox cannot be paused."),
        ));
    }
    warmup_pool::pause(master, clerk_org_id, id, PAUSED_BY_USER).await?;
    let updated = set_status(db, id, "paused", Some("user"), at).await?;
    Ok(updated.unwrap_or(row))
}

/// `update reach_mailboxes set status, paused_reason, updated_at … returning *`:
/// the row as the routes answer it, `None` when it is gone.
async fn set_status(
    db: &PgPool,
    id: &str,
    status: &str,
    paused_reason: Option<&str>,
    at: OffsetDateTime,
) -> ReachResult<Option<Value>> {
    reach_mailboxes::Entity::update_many()
        .col_expr(reach_mailboxes::Column::Status, Expr::value(status))
        .col_expr(
            reach_mailboxes::Column::PausedReason,
            Expr::value(paused_reason.map(str::to_owned)),
        )
        .col_expr(reach_mailboxes::Column::UpdatedAt, Expr::value(at))
        .filter(reach_mailboxes::Column::Id.eq(id))
        .exec_with_returning(&orm(db))
        .await
        .map_err(db_error)?
        .into_iter()
        .next()
        .map(row_json)
        .transpose()
}

async fn pause(
    State(state): State<ReachState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    respond(
        async {
            account_workspace(&caller)?;
            let master = crate::require_master(&caller, &state)?;
            let row =
                pause_mailbox(&caller.db, &master, &caller.clerk_org_id, &id, caller.now()).await?;
            caller.sink(&state).emit(ReachEvent::new(
                REACH_MAILBOX_UPDATED,
                text(&row, "id").unwrap_or(&id),
                without_credentials(&row),
            ));
            let dto = weldsuite_reach_domain::mailboxes::get(
                &caller.db,
                &source(&caller, Some(&master)),
                &id,
            )
            .await?;
            Ok(Data(dto).into_response())
        }
        .await,
    )
}

async fn resume(
    State(state): State<ReachState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    respond(
        async {
            account_workspace(&caller)?;
            let master = crate::require_master(&caller, &state)?;
            let db = &caller.db;
            let row = require_mailbox(db, &id).await?;
            let status = text(&row, "status").unwrap_or_default().to_owned();
            let row = if status == "warming" || status == "active" {
                row
            } else {
                if status != "paused" {
                    return Err(ReachError::new(
                        409,
                        "MAILBOX_NOT_RESUMABLE",
                        format!("A {status} mailbox cannot be resumed."),
                    ));
                }
                let domain_status: Option<String> = reach_domains::Entity::find()
                    .select_only()
                    .column(reach_domains::Column::Status)
                    .filter(reach_domains::Column::Id.eq(text(&row, "domainId")))
                    .into_tuple()
                    .one(&orm(db))
                    .await
                    .map_err(db_error)?;
                if domain_status.as_deref() != Some("active") {
                    return Err(ReachError::new(
                        409,
                        "DOMAIN_NOT_ACTIVE",
                        "The domain of this mailbox is not active.",
                    ));
                }
                warmup_pool::resume(&master, &caller.clerk_org_id, &id).await?;
                let updated =
                    set_status(db, &id, resume_status_for(&row), None, caller.now()).await?;
                updated.unwrap_or(row)
            };
            caller.sink(&state).emit(ReachEvent::new(
                REACH_MAILBOX_UPDATED,
                text(&row, "id").unwrap_or(&id),
                without_credentials(&row),
            ));
            let dto =
                weldsuite_reach_domain::mailboxes::get(db, &source(&caller, Some(&master)), &id)
                    .await?;
            Ok(Data(dto).into_response())
        }
        .await,
    )
}

async fn delete_one(
    State(state): State<ReachState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    respond(
        async {
            let (workspace_id, _) = account_workspace(&caller)?;
            let master = crate::require_master(&caller, &state)?;
            let db = &caller.db;
            let at = caller.now();
            let row = require_mailbox(db, &id).await?;
            warmup_pool::remove(&master, &caller.clerk_org_id, &id).await?;
            reach_routes::Entity::update_many()
                .col_expr(reach_routes::Column::Status, Expr::value("deleted"))
                .col_expr(reach_routes::Column::UpdatedAt, Expr::value(at))
                .filter(reach_routes::Column::WorkspaceId.eq(&workspace_id))
                .filter(reach_routes::Column::TenantEntityId.eq(&id))
                .filter(reach_routes::Column::Kind.is_in(MAILBOX_ROUTE_KINDS))
                .exec(&orm(&master))
                .await
                .map_err(db_error)?;
            reach_campaign_mailboxes::Entity::delete_many()
                .filter(reach_campaign_mailboxes::Column::MailboxId.eq(&id))
                .exec(&orm(db))
                .await
                .map_err(db_error)?;
            reach_enrollments::Entity::update_many()
                .col_expr(reach_enrollments::Column::MailboxId, Expr::null())
                .col_expr(reach_enrollments::Column::UpdatedAt, Expr::value(at))
                .filter(reach_enrollments::Column::MailboxId.eq(&id))
                .filter(reach_enrollments::Column::Status.is_in(["queued", "active", "paused"]))
                .exec(&orm(db))
                .await
                .map_err(db_error)?;
            let deleted = reach_mailboxes::Entity::update_many()
                .col_expr(reach_mailboxes::Column::Status, Expr::value("deleted"))
                .col_expr(reach_mailboxes::Column::DeletedAt, Expr::value(at))
                .col_expr(reach_mailboxes::Column::SmtpCredentials, Expr::null())
                .col_expr(reach_mailboxes::Column::ImapCredentials, Expr::null())
                .col_expr(reach_mailboxes::Column::PausedReason, Expr::null())
                .col_expr(reach_mailboxes::Column::UpdatedAt, Expr::value(at))
                .filter(reach_mailboxes::Column::Id.eq(&id))
                .exec_with_returning(&orm(db))
                .await
                .map_err(db_error)?
                .into_iter()
                .next();
            release_inbox(&caller, &state, &id).await;
            let deleted = match deleted {
                Some(deleted) => row_json(deleted)?,
                None => row,
            };
            caller.sink(&state).emit(ReachEvent::new(
                REACH_MAILBOX_DELETED,
                text(&deleted, "id").unwrap_or(&id),
                without_credentials(&deleted),
            ));
            Ok(NoContent.into_response())
        }
        .await,
    )
}

/// A text column as `$patch::jsonb->>'key'` reads it.
fn patch_text(value: &Value) -> Option<String> {
    match value {
        Value::Null => None,
        Value::String(text) => Some(text.clone()),
        other => Some(other.to_string()),
    }
}

/// `update reach_mailboxes m set <column> = case when $patch ? '<key>' then
/// $patch->>'<key>' else m.<column> end, …, updated_at = at where m.id = id
/// returning *` (the warmup sweep's `save`): the columns the patch names
/// (camelCase keys), the row as the routes answer it, `None` when it is
/// gone.
pub(crate) async fn patch_mailbox(
    db: &PgPool,
    id: &str,
    patch: &Map<String, Value>,
    at: OffsetDateTime,
) -> ReachResult<Option<Value>> {
    use reach_mailboxes::Column;
    let whole = |value: &Value| value.as_i64().map(|n| i32::try_from(n).unwrap_or_default());
    let instant = |value: &Value| value.as_str().and_then(weldsuite_reach_domain::parse_iso);
    let numeric = |value: &Value| match value {
        Value::Number(n) => n.to_string().parse::<sea_orm::prelude::BigDecimal>().ok(),
        _ => None,
    };
    let mut update = reach_mailboxes::Entity::update_many();
    for (key, value) in patch {
        let (column, expr) = match key.as_str() {
            "status" => (Column::Status, Expr::value(patch_text(value))),
            "pausedReason" => (Column::PausedReason, Expr::value(patch_text(value))),
            "lastError" => (Column::LastError, Expr::value(patch_text(value))),
            "warmupStatus" => (Column::WarmupStatus, Expr::value(patch_text(value))),
            "warmupDay" => (Column::WarmupDay, Expr::value(whole(value))),
            "warmupInboxRate" => (Column::WarmupInboxRate, Expr::value(numeric(value))),
            "rampCurrent" => (Column::RampCurrent, Expr::value(whole(value))),
            "rampUpdatedAt" => (Column::RampUpdatedAt, Expr::value(instant(value))),
            _ => continue,
        };
        update = update.col_expr(column, expr);
    }
    update
        .col_expr(Column::UpdatedAt, Expr::value(crate::effects::to_ms(at)))
        .filter(Column::Id.eq(id))
        .exec_with_returning(&orm(db))
        .await
        .map_err(db_error)?
        .into_iter()
        .next()
        .map(row_json)
        .transpose()
}

/// The workspace's inboxes that count (every one not deleted): what an
/// inbox subscription bills.
pub async fn live_inbox_count(db: &PgPool) -> Result<i64, DbErr> {
    let count = reach_mailboxes::Entity::find()
        .filter(reach_mailboxes::Column::Status.ne("deleted"))
        .filter(reach_mailboxes::Column::DeletedAt.is_null())
        // Mailboxes provisioned at Mailpool are not used.
        .filter(reach_mailboxes::Column::MailpoolMailboxId.is_null())
        .count(&orm(db))
        .await?;
    Ok(i64::try_from(count).unwrap_or(i64::MAX))
}
