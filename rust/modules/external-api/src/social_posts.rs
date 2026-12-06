//! WeldSocial's posts: `/v1/social-posts` (`routes/v1/social-posts/index.ts`).
//! CRUD on `social_posts`.

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::routing::{get, patch};
use http::HeaderMap;
use sea_orm::{ColumnTrait, Condition, EntityTrait, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::{
    SOCIAL_POST_CREATED, SOCIAL_POST_DELETED, SOCIAL_POST_UPDATED,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::id::generate_id;
use weldsuite_schema::master::workspaces;
use weldsuite_schema::tenant::social_posts;

use crate::ExternalApiState;
use crate::crud::{
    Answer, Caller, Fail, created, dates, field, get_live, no_content, now, ok, page, soft_delete,
    text, with_updated,
};
use crate::list::{label_eq, when};
use crate::schemas::LIST_SOCIAL_POSTS;
use crate::schemas_gen::{CREATE_SOCIAL_POST, UPDATE_SOCIAL_POST};
use crate::session::not_found;
use crate::simple::scoped;
use crate::tables_gen::SOCIAL_POSTS;
use crate::zod;

type S = State<ExternalApiState>;

/// The posts' routes.
pub(crate) fn routes(router: Router<ExternalApiState>) -> Router<ExternalApiState> {
    router
        .route(
            "/social-posts",
            scoped(get(list_posts), "social_posts:read").merge(scoped(
                axum::routing::post(create_post),
                "social_posts:write",
            )),
        )
        .route(
            "/social-posts/{id}",
            scoped(get(get_post), "social_posts:read").merge(scoped(
                patch(update_post).delete(delete_post),
                "social_posts:write",
            )),
        )
}

/// `stripServerFields(body)`.
fn strip_server_fields(values: &mut Map<String, Value>) {
    for key in [
        "id",
        "createdAt",
        "updatedAt",
        "deletedAt",
        "connectedByUserId",
        "createdByUserId",
        "uploadedByUserId",
    ] {
        values.remove(key);
    }
}

/// The posts list: live, the status filter compared by label
/// (`status::text`).
fn posts_list(f: &Value) -> Condition {
    Condition::all()
        .add(social_posts::Column::DeletedAt.is_null())
        .add_option(when(f, "status", |v| {
            label_eq(social_posts::Column::Status, v)
        }))
        .add_option(when(f, "campaignId", |v| {
            social_posts::Column::CampaignId.eq(v)
        }))
}

async fn list_posts(caller: Caller, RawQuery(raw): RawQuery) -> Answer {
    let q = zod::query(&LIST_SOCIAL_POSTS, raw.as_deref())?;
    let filters = json!({ "status": text(&q, "status"), "campaignId": text(&q, "campaignId") });
    page(&caller.db, posts_list, &SOCIAL_POSTS, &q, filters).await
}

async fn get_post(caller: Caller, Path(id): Path<String>) -> Answer {
    get_live(&caller.db, &SOCIAL_POSTS, "SocialPost", &id).await
}

async fn create_post(State(state): S, caller: Caller, headers: HeaderMap, body: Bytes) -> Answer {
    let parsed = zod::json(&CREATE_SOCIAL_POST, &headers, &body)?;
    let body = &parsed.body;
    let stamp = now();
    let id = generate_id("socp");
    let mut values = body.clone();
    strip_server_fields(&mut values);
    let present = |key: &str| body.get(key).filter(|v| !v.is_null()).cloned();
    values.insert("id".into(), json!(id));
    values.insert("createdAt".into(), json!(stamp));
    values.insert("updatedAt".into(), json!(stamp));
    // NOT NULL: content, targetAccountIds, createdByUserId.
    values.insert("content".into(), present("content").unwrap_or(json!("")));
    values.insert(
        "targetAccountIds".into(),
        present("targetAccountIds")
            .or_else(|| present("accountIds"))
            .unwrap_or(json!([])),
    );
    values.insert("createdByUserId".into(), json!(caller.session.actor()));
    let row = SOCIAL_POSTS
        .insert(
            &caller.db,
            &values,
            &dates(&parsed, &["createdAt", "updatedAt"]),
        )
        .await?;
    caller.publish(
        &state.events,
        SOCIAL_POST_CREATED,
        &id,
        json!({
            "id": id,
            "status": field(&row, "status"),
            "createdByUserId": field(&row, "createdByUserId"),
        }),
    );
    created(row)
}

async fn update_post(
    State(state): S,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&UPDATE_SOCIAL_POST, &headers, &body)?;
    let mut values = parsed.body.clone();
    strip_server_fields(&mut values);
    let row = SOCIAL_POSTS
        .patch(
            &caller.db,
            &id,
            &with_updated(&values, &now()),
            true,
            &dates(&parsed, &["updatedAt"]),
        )
        .await?
        .ok_or_else(|| not_found("SocialPost", &id))?;
    caller.publish(
        &state.events,
        SOCIAL_POST_UPDATED,
        &id,
        json!({ "id": id, "status": field(&row, "status") }),
    );
    ok(row)
}

/// `resolveClerkOrgId(env, workspaceId)`: the workspace's org id in the
/// master database; a failed read is the worker's 500.
pub(crate) async fn clerk_org_id(master: &PgPool, caller: &Caller) -> Result<Option<String>, Fail> {
    let org: Option<Option<String>> =
        workspaces::Entity::find_by_id(caller.session.workspace_id.clone())
            .select_only()
            .column(workspaces::Column::ClerkOrgId)
            .into_tuple()
            .one(&orm(master))
            .await?;
    Ok(org.flatten())
}

async fn delete_post(State(state): S, caller: Caller, Path(id): Path<String>) -> Answer {
    soft_delete(&caller.db, &SOCIAL_POSTS, &id)
        .await?
        .ok_or_else(|| not_found("SocialPost", &id))?;
    caller.publish(&state.events, SOCIAL_POST_DELETED, &id, json!({ "id": id }));
    no_content()
}
