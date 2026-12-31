//! `GET /today`: what waits for this person, what was done without them, and
//! whether there is anything to go by yet. `POST /pages/{id}/check` says a
//! page is still right.

use std::sync::Arc;

use axum::Router;
use axum::extract::{Path, State};
use axum::response::Response;
use axum::routing::{get, post};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use time::{Duration, OffsetDateTime};
use weldsuite_catalogs::entity_events::KNOWLEDGE_PAGE_UPDATED;
use weldsuite_catalogs::permission_keys::{KNOWLEDGE_READ, KNOWLEDGE_UPDATE};
use weldsuite_core_domain::app_assistant::{self, Answer};
use weldsuite_db::{orm, utc_timestamp};
use weldsuite_events::iso_timestamp;
use weldsuite_know_domain::content::lines;
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::knowledge_pages as pages;

use super::{APP, Ctx, answer, done, look, questions};
use crate::access::{readable_space_ids, writable_space_ids};
use crate::{KnowState, Refusal};

/// A page is asked about again after half a year.
const CHECK_AFTER: Duration = Duration::days(182);
const DONE_ROWS: usize = 3;

pub(super) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<KnowState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/today",
            get(today).route_layer(gate.require([KNOWLEDGE_READ])),
        )
        .route(
            "/pages/{id}/check",
            post(check)
                .delete(uncheck)
                .route_layer(gate.require([KNOWLEDGE_UPDATE])),
        )
}

fn check_key(page_id: &str) -> String {
    format!("check:{page_id}")
}

/// The page the caller keeps that nobody looked at for the longest time.
async fn unchecked(ctx: &Ctx) -> Result<Value, Refusal> {
    let db = orm(ctx.db());
    let spaces = writable_space_ids(ctx.db(), ctx.user()).await?;
    let before = utc_timestamp(OffsetDateTime::now_utc() - CHECK_AFTER);
    let checked = app_assistant::answered(&db, APP, OffsetDateTime::now_utc()).await?;
    let found = pages::Entity::find()
        .filter(pages::Column::CreatedBy.eq(ctx.user()))
        .filter(pages::Column::SpaceId.is_in(spaces))
        .filter(pages::Column::DeletedAt.is_null())
        .filter(pages::Column::UpdatedAt.lt(before))
        .filter(pages::Column::ContentText.is_not_null())
        .filter(pages::Column::ContentText.ne(""))
        .order_by_asc(pages::Column::UpdatedAt)
        .limit(50)
        .all(&db)
        .await?;
    let page = found
        .into_iter()
        .find(|page| !checked.contains_key(&check_key(&page.id)));
    Ok(page.map_or(Value::Null, |page| {
        // A sentence says more than the heading above it.
        let line = lines(page.content_json.as_ref().unwrap_or(&Value::Null))
            .into_iter()
            .find(|line| line.chars().count() > 24)
            .map(|line| super::short(&line, 160));
        json!({
            "pageId": page.id,
            "title": page.title,
            "line": line,
            "at": iso_timestamp(page.updated_at.assume_utc()),
        })
    }))
}

/// Whether no page the caller can open says anything yet.
async fn is_empty(ctx: &Ctx) -> Result<bool, Refusal> {
    let spaces = readable_space_ids(ctx.db(), ctx.user()).await?;
    let first: Option<String> = pages::Entity::find()
        .select_only()
        .column(pages::Column::Id)
        .filter(pages::Column::SpaceId.is_in(spaces))
        .filter(pages::Column::DeletedAt.is_null())
        .filter(pages::Column::ContentText.is_not_null())
        .filter(pages::Column::ContentText.ne(""))
        .limit(1)
        .into_tuple()
        .one(&orm(ctx.db()))
        .await?;
    Ok(first.is_none())
}

async fn today(ctx: Ctx) -> Response {
    let result = async {
        let can_write = ctx.caller.can(KNOWLEDGE_UPDATE) && !ctx.caller.read_only;
        let waiting = if can_write {
            questions::waiting(&ctx).await?
        } else {
            Vec::new()
        };
        let check = if can_write {
            unchecked(&ctx).await?
        } else {
            Value::Null
        };
        let (done, _) = done::page(&ctx, None, DONE_ROWS).await?;
        Ok(json!({
            "answers": done::answers(&ctx).await?,
            "questions": waiting,
            "told": questions::answers_for(&ctx).await?,
            "check": check,
            "done": done,
            "empty": is_empty(&ctx).await?,
            "lookDue": can_write && look::is_due(&ctx).await?,
        }))
    }
    .await;
    answer(result, "Failed to fetch Today")
}

async fn check(State(state): State<KnowState>, ctx: Ctx, Path(id): Path<String>) -> Response {
    let result = async {
        let page = crate::pages::load_writable_page(ctx.db(), &id, ctx.user()).await?;
        let until = OffsetDateTime::now_utc() + CHECK_AFTER;
        let right = Answer {
            how: "right".to_owned(),
            until: Some(until),
        };
        let key = check_key(&id);
        app_assistant::answer(&orm(ctx.db()), APP, &key, ctx.user(), &right).await?;
        ctx.caller.publish(
            &state,
            KNOWLEDGE_PAGE_UPDATED,
            &id,
            &json!({ "id": id, "spaceId": page["spaceId"], "title": page["title"] }),
        );
        Ok(json!({ "pageId": id, "until": iso_timestamp(until) }))
    }
    .await;
    answer(result, "Failed to save that the page is right")
}

async fn uncheck(State(state): State<KnowState>, ctx: Ctx, Path(id): Path<String>) -> Response {
    let result = async {
        let page = crate::pages::load_writable_page(ctx.db(), &id, ctx.user()).await?;
        app_assistant::forget(&orm(ctx.db()), APP, &check_key(&id)).await?;
        ctx.caller.publish(
            &state,
            KNOWLEDGE_PAGE_UPDATED,
            &id,
            &json!({ "id": id, "spaceId": page["spaceId"], "title": page["title"] }),
        );
        Ok(json!({ "pageId": id, "until": null }))
    }
    .await;
    answer(result, "Failed to save that the page is right")
}
