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
    SOCIAL_APPROVAL_CREATED, SOCIAL_POST_CREATED, SOCIAL_POST_DELETED, SOCIAL_POST_UPDATED,
};
use weldsuite_core_domain::social_approval::{self, Approval};
use weldsuite_core_domain::social_release;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::id::generate_id;
use weldsuite_schema::master::workspaces;
use weldsuite_schema::tenant::social_posts;

use crate::ExternalApiState;
use crate::crud::{
    Answer, Caller, Fail, created, dates, field, get_live, no_content, now, ok, page, soft_delete,
    text, to_date, with_updated,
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

/// The planned and publishing times of a body as `Date`s (an empty one is no
/// time); the timestamps the write brings.
fn post_times(values: &mut Map<String, Value>) -> Result<(), Fail> {
    for key in POST_TIMES {
        let Some(Value::String(text)) = values.get(key) else {
            continue;
        };
        let value = if text.is_empty() {
            Value::Null
        } else {
            to_date(text)?
        };
        values.insert(key.to_owned(), value);
    }
    Ok(())
}

const POST_TIMES: [&str; 2] = ["scheduledAt", "publishedAt"];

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
    post_times(&mut values)?;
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
    social_release::by_api(&mut values, &Value::Null);
    let row = SOCIAL_POSTS
        .insert(
            &caller.db,
            &values,
            &dates(
                &parsed,
                &["createdAt", "updatedAt", "scheduledAt", "publishedAt"],
            ),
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
    post_times(&mut values)?;
    // The legacy name of the targets, as on create.
    if let Some(ids) = values.remove("accountIds").filter(|v| !v.is_null()) {
        values.entry("targetAccountIds").or_insert(ids);
    }
    let existing = SOCIAL_POSTS
        .find_live(&caller.db, &id)
        .await?
        .ok_or_else(|| not_found("SocialPost", &id))?;
    let org = settings_org(&state, &caller).await?;
    let actor = caller.session.actor().to_owned();
    let approval =
        social_approval::settle(&caller.db, org.as_deref(), &actor, &mut values, &existing).await?;
    social_release::by_api(&mut values, &existing);
    let row = SOCIAL_POSTS
        .patch(
            &caller.db,
            &id,
            &with_updated(&values, &now()),
            true,
            &dates(
                &parsed,
                &[
                    "updatedAt",
                    "approvalRequestedAt",
                    "scheduledAt",
                    "publishedAt",
                ],
            ),
        )
        .await?
        .ok_or_else(|| not_found("SocialPost", &id))?;
    if let Approval::AskAgain { approval_id } = &approval {
        caller.publish(
            &state.events,
            SOCIAL_APPROVAL_CREATED,
            approval_id,
            social_approval::created_event(approval_id, &id, &actor),
        );
    }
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

/// The key of the workspace's settings row: its org id, from the session,
/// else looked up.
async fn settings_org(state: &ExternalApiState, caller: &Caller) -> Result<Option<String>, Fail> {
    match caller.session.clerk_org_id.as_deref() {
        Some(org) if !org.is_empty() => Ok(Some(org.to_owned())),
        _ => clerk_org_id(&crate::master_db_of(state, caller), caller).await,
    }
}

async fn delete_post(State(state): S, caller: Caller, Path(id): Path<String>) -> Answer {
    soft_delete(&caller.db, &SOCIAL_POSTS, &id)
        .await?
        .ok_or_else(|| not_found("SocialPost", &id))?;
    caller.publish(&state.events, SOCIAL_POST_DELETED, &id, json!({ "id": id }));
    no_content()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_planned_time_is_written_as_a_date() {
        // Left as text, the write was refused with a 500.
        let mut values = Map::new();
        values.insert("scheduledAt".into(), json!("2027-01-04T10:00:00+01:00"));
        values.insert("publishedAt".into(), json!(""));
        assert!(post_times(&mut values).is_ok());
        assert_eq!(values["scheduledAt"], json!("2027-01-04T09:00:00.000Z"));
        assert_eq!(values["publishedAt"], Value::Null);
    }
}
