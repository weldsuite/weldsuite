//! What the assistant did and was told, newest first, and taking it back.

use std::sync::Arc;

use axum::Router;
use axum::extract::{Path, RawQuery, State};
use axum::response::Response;
use axum::routing::{get, post};
use serde_json::{Map, Value, json};
use time::Duration;
use weldsuite_catalogs::entity_events::EventName;
use weldsuite_catalogs::permission_keys::{INVENTORY_READ, INVENTORY_UPDATE};
use weldsuite_core_domain::app_assistant::{self, TakeBack};
use weldsuite_db::{OrmConn, orm};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use super::data::Clock;
use super::{APP, Ctx, answer, buying, counts, questions, settings, warehouse};
use crate::js::{query_param, query_set};
use crate::{Refusal, StashState};

const DEFAULT_LIMIT: u64 = 25;
const MAX_LIMIT: u64 = 100;

/// What a reversal still has to do once it is committed.
#[derive(Default)]
pub(super) struct After {
    pub(super) events: Vec<(EventName, String, Value)>,
    /// Settings an answer changed, put back.
    pub(super) settings: Option<Map<String, Value>>,
}

impl After {
    async fn publish(self, ctx: &Ctx, state: &StashState) -> Result<(), Refusal> {
        if let Some(patch) = self.settings {
            settings::store(ctx, state, patch).await?;
        }
        ctx.caller.publish_in_order(state, self.events);
        Ok(())
    }
}

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<StashState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/done",
            get(list).route_layer(gate.require([INVENTORY_READ])),
        )
        .route(
            "/done/{id}/undo",
            post(undo).route_layer(gate.require([INVENTORY_UPDATE])),
        )
}

/// A page of what was done, with how much since yesterday.
pub(super) async fn page(
    ctx: &Ctx,
    clock: &Clock,
    before: Option<&str>,
    limit: u64,
) -> Result<Value, Refusal> {
    let db = orm(ctx.db());
    let mut items = app_assistant::done(&db, APP, before, limit + 1)
        .await?
        .ok_or_else(|| super::invalid("before is not a row of this list"))?;
    let has_more = u64::try_from(items.len()).unwrap_or(u64::MAX) > limit;
    items.truncate(usize::try_from(limit).unwrap_or(usize::MAX));
    let yesterday = clock.start_of(clock.today - Duration::days(1));
    let since = app_assistant::done_since(&db, APP, yesterday.assume_utc()).await?;
    Ok(json!({ "items": items, "hasMore": has_more, "sinceYesterday": since }))
}

async fn list(ctx: Ctx, RawQuery(query): RawQuery) -> Response {
    let query = query.as_deref();
    let before = query_set(query, "before");
    let limit = query_param(query, "limit")
        .and_then(|limit| limit.parse::<u64>().ok())
        .unwrap_or(DEFAULT_LIMIT)
        .clamp(1, MAX_LIMIT);
    let result = async {
        let clock = Clock::load(ctx.db()).await?;
        page(&ctx, &clock, before.as_deref(), limit).await
    }
    .await;
    answer(result, "Failed to fetch what was done")
}

async fn undo(State(state): State<StashState>, ctx: Ctx, Path(id): Path<String>) -> Response {
    let result = async {
        let user = ctx.caller.user_id.clone();
        let row = id.clone();
        // The row is marked and reversed in one transaction, so a refused
        // reversal (the stock moved on) leaves it standing.
        let after = weldsuite_db::atomically_with(ctx.db(), move |conn| {
            Box::pin(async move {
                let db = OrmConn::new(conn);
                let undo = match app_assistant::take_back(&db, APP, &row, &user).await? {
                    TakeBack::Open(undo) => undo,
                    TakeBack::Closed => {
                        return Err(super::conflict("This can't be undone anymore"));
                    }
                    TakeBack::Unknown => return Err(Refusal::not_found("Activity", &row)),
                };
                match undo.what.as_str() {
                    "booked_count" | "answered_count" => {
                        counts::undo(conn, &undo.data, &user).await
                    }
                    "answered_expiry" => questions::undo_expiry(&db, &undo.data).await,
                    "chose_supplier" => buying::undo_choice(&db, &undo.data).await,
                    "moved_bin" => warehouse::undo_move(conn, &undo.data, &user).await,
                    _ => Err(super::conflict("This can't be undone anymore")),
                }
            })
        })
        .await?;
        after.publish(&ctx, &state).await?;
        Ok(json!({ "id": id }))
    }
    .await;
    answer(result, "Failed to undo")
}
