//! What the assistant did, newest first, and taking it back; with how often
//! it answered, as counts only.

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use axum::extract::{Path, Query, State};
use axum::response::Response;
use axum::routing::{get, post};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use time::{Duration, OffsetDateTime};
use weldsuite_catalogs::permission_keys::{KNOWLEDGE_READ, KNOWLEDGE_UPDATE};
use weldsuite_core_domain::app_assistant::{self, TakeBack};
use weldsuite_db::{orm, utc_timestamp};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{activity_logs as logs, knowledge_pages as pages};

use super::ask::ASKED;
use super::write::{self, Edit};
use super::{APP, Ctx, answer};
use crate::access::readable_space_ids;
use crate::{KnowState, Refusal};

const DEFAULT_LIMIT: usize = 25;
const MAX_LIMIT: usize = 100;
/// Rows read to fill a page of the list: some are about pages the caller
/// can't open.
const READ_AT_ONCE: u64 = 100;
const MAX_READS: usize = 5;

pub(super) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<KnowState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/done",
            get(list).route_layer(gate.require([KNOWLEDGE_READ])),
        )
        .route(
            "/done/{id}/undo",
            post(undo).route_layer(gate.require([KNOWLEDGE_UPDATE])),
        )
}

/// The rows about pages the caller may open, newest first, and whether there
/// are more.
pub(super) async fn page(
    ctx: &Ctx,
    before: Option<&str>,
    limit: usize,
) -> Result<(Vec<Value>, bool), Refusal> {
    let db = orm(ctx.db());
    let readable = readable_space_ids(ctx.db(), ctx.user()).await?;
    let mut items: Vec<Value> = Vec::new();
    let mut before = before.map(str::to_owned);
    for _ in 0..MAX_READS {
        let rows = app_assistant::done(&db, APP, before.as_deref(), READ_AT_ONCE)
            .await?
            .ok_or_else(|| Refusal::bad_request("before is not a row of this list"))?;
        let last = rows.len() < usize::try_from(READ_AT_ONCE).unwrap_or(usize::MAX);
        before = rows
            .last()
            .and_then(|row| row["id"].as_str().map(str::to_owned));
        // Pages in the trash too: that is where an undone page is.
        let open: Vec<String> = pages::Entity::find()
            .select_only()
            .column(pages::Column::Id)
            .filter(pages::Column::Id.is_in(rows.iter().filter_map(|row| row["entityId"].as_str())))
            .filter(pages::Column::SpaceId.is_in(readable.clone()))
            .into_tuple()
            .all(&db)
            .await?;
        items.extend(rows.into_iter().filter(|row| {
            row["entityId"]
                .as_str()
                .is_some_and(|id| open.iter().any(|page| page == id))
        }));
        if items.len() > limit {
            items.truncate(limit);
            return Ok((items, true));
        }
        if last {
            break;
        }
    }
    Ok((items, false))
}

/// How many questions were answered and not, in the last `days`.
pub(super) async fn asked(ctx: &Ctx, days: i64) -> Result<(usize, usize, usize), Refusal> {
    let since = utc_timestamp(OffsetDateTime::now_utc() - Duration::days(days));
    let rows: Vec<Option<Value>> = logs::Entity::find()
        .select_only()
        .column(logs::Column::Metadata)
        .filter(logs::Column::ActivityType.eq(ASKED))
        .filter(logs::Column::CreatedAt.gte(since))
        .into_tuple()
        .all(&orm(ctx.db()))
        .await?;
    let mut used: Vec<String> = Vec::new();
    let (mut yes, mut no) = (0, 0);
    for row in rows.into_iter().flatten() {
        if row["answered"] == true {
            yes += 1;
            for page in row["pages"].as_array().into_iter().flatten() {
                if let Some(page) = page.as_str()
                    && !used.iter().any(|seen| seen == page)
                {
                    used.push(page.to_owned());
                }
            }
        } else {
            no += 1;
        }
    }
    Ok((yes, no, used.len()))
}

pub(super) async fn answers(ctx: &Ctx) -> Result<Value, Refusal> {
    let (answered, unanswered, pages) = asked(ctx, 7).await?;
    Ok(json!({ "answered": answered, "unanswered": unanswered, "pages": pages }))
}

async fn list(ctx: Ctx, Query(query): Query<HashMap<String, String>>) -> Response {
    let limit = query
        .get("limit")
        .and_then(|limit| limit.parse::<usize>().ok())
        .unwrap_or(DEFAULT_LIMIT)
        .clamp(1, MAX_LIMIT);
    let result = async {
        let before = query.get("before").map(String::as_str);
        let (items, has_more) = page(&ctx, before, limit).await?;
        Ok(json!({ "items": items, "hasMore": has_more, "answers": answers(&ctx).await? }))
    }
    .await;
    answer(result, "Failed to fetch what was done")
}

const TOO_LATE: &str = "This can't be undone anymore";

async fn undo(State(state): State<KnowState>, ctx: Ctx, Path(id): Path<String>) -> Response {
    let result = async {
        let db = orm(ctx.db());
        // The page's own access decides, so a row about a page the caller
        // can't change is not touched.
        let row = logs::Entity::find_by_id(&id)
            .filter(logs::Column::ActivityType.eq(format!("{APP}_did")))
            .one(&db)
            .await?
            .ok_or_else(|| Refusal::not_found("Activity", &id))?;
        let page = row.entity_id.unwrap_or_default();
        crate::pages::load_writable_page(ctx.db(), &page, ctx.user()).await?;
        let undo = &row.metadata.unwrap_or(Value::Null)["undo"];
        let taken = app_assistant::take_back(&db, APP, &id, ctx.user()).await?;
        match taken {
            TakeBack::Unknown => return Err(Refusal::not_found("Activity", &id)),
            TakeBack::Closed => return Err(Refusal::conflict(TOO_LATE)),
            TakeBack::Open(_) => {}
        }
        let done = if let Some(created) = undo["created"].as_str() {
            write::discard(&state, &ctx, created).await
        } else {
            let edits: Vec<Edit> =
                serde_json::from_value(undo["edits"].clone()).unwrap_or_default();
            write::put_back(&state, &ctx, &edits).await
        };
        if let Err(refusal) = done {
            app_assistant::reopen(&db, APP, &id).await?;
            return Err(refusal);
        }
        Ok(json!({ "id": id }))
    }
    .await;
    answer(result, "Failed to undo")
}
