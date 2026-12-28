//! `/api/social-accounts`: the accounts posts are planned for, added by hand
//! here or connected at their network ([`crate::publishing::connect`]). CRUD;
//! OAuth tokens are never shown, and never written from a body.

use std::sync::Arc;

use axum::Router;
use axum::extract::{Path, State};
use axum::response::Response;
use axum::routing::delete;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, Condition, EntityTrait, QueryFilter};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events as ev;
use weldsuite_core_domain::plan_counts::Count;
use weldsuite_core_domain::social_release;
use weldsuite_db::orm;
use weldsuite_kit::validation::{Issues, Presence, Text, js_url_parses};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::social_accounts;

use crate::crud::{
    self, Crud, Filter, Partial, Standard, event, field, or_default, update_or_existing,
    update_or_existing_or,
};
use crate::objects::{OPT, POSTS, messages, string};
use crate::publishing::connect;
use crate::{Caller, SocialState, tables};

fn account_schema(issues: &mut Issues, body: &Map<String, Value>, partial: Partial) {
    issues.choice(body, "platform", partial.required(), &PLATFORMS);
    issues.text_with(body, "name", OPT, Text::trimmed(Some(1), Some(255)));
    string(issues, body, "username", OPT, Some(255));
    string(issues, body, "displayName", OPT, Some(255));
    string(issues, body, "status", OPT, Some(30));
    string(issues, body, "profileUrl", Presence::Nullish, Some(1000));
    // The accounts page links to it.
    if let Some(Value::String(url)) = body.get("profileUrl")
        && !is_web_link(url)
    {
        issues.custom("profileUrl", "Enter a link that starts with https://");
    }
    if !partial.0 && account_name(body).is_none() {
        issues.custom("name", "Enter a name or a username");
    }
}

/// The networks a post can be planned for (`social_platform`).
const PLATFORMS: [&str; 5] = ["facebook", "instagram", "twitter", "linkedin", "tiktok"];

fn is_web_link(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    (lower.starts_with("https://") || lower.starts_with("http://")) && js_url_parses(text)
}

/// What an account is called: its name, or else what the public API names it by.
fn account_name(body: &Map<String, Value>) -> Option<&str> {
    ["name", "displayName", "username"]
        .iter()
        .filter_map(|key| body.get(*key).and_then(Value::as_str))
        .map(str::trim)
        .find(|name| !name.is_empty())
}

/// `connectedByUserId` is NOT NULL and server-owned: the caller by default. An
/// account added by hand has no id at its network, so it takes its own.
#[allow(clippy::unnecessary_wraps)] // a crud::Prepare
fn account_prepare(
    caller: &Caller,
    id: &str,
    data: &mut Map<String, Value>,
) -> Result<Vec<&'static str>, ()> {
    social_release::strip_connection(data, true);
    if data.get("connectedByUserId").is_none_or(Value::is_null) {
        data.insert("connectedByUserId".to_owned(), json!(caller.user_id));
    }
    if data.get("platformAccountId").is_none_or(Value::is_null) {
        data.insert("platformAccountId".to_owned(), json!(id));
    }
    if let Some(name) = account_name(data).map(str::to_owned) {
        data.insert("name".to_owned(), json!(name));
    }
    Ok(Vec::new())
}

#[allow(clippy::unnecessary_wraps)] // a crud::Edit
fn account_edit(data: &mut Map<String, Value>) -> Result<Vec<&'static str>, ()> {
    social_release::strip_connection(data, false);
    Ok(Vec::new())
}

fn account_created(id: &str, data: &Map<String, Value>) -> Value {
    event(&[
        ("id", Some(json!(id))),
        ("name", field(data, "name")),
        ("platform", field(data, "platform")),
        ("status", or_default(data, "status", "active")),
    ])
}

fn account_updated(id: &str, data: &Map<String, Value>, existing: &Value) -> Value {
    event(&[
        ("id", Some(json!(id))),
        ("name", update_or_existing(data, existing, "name")),
        ("platform", existing.get("platform").cloned()),
        (
            "status",
            update_or_existing_or(data, existing, "status", "active"),
        ),
    ])
}

static ACCOUNTS: Crud = Crud {
    table: &tables::SOCIAL_ACCOUNTS,
    resource: "Social account",
    id_prefix: "sac",
    plan_count: Some(Count::SocialProfiles),
    gates: POSTS,
    messages: messages(
        "Failed to list social accounts",
        "Failed to fetch social account",
        "Failed to create social account",
        "Failed to update social account",
        "Failed to delete social account",
    ),
    schema: account_schema,
    filters: &[
        Filter::eq("platform", |v| {
            Condition::all().add(social_accounts::Column::Platform.eq(v))
        }),
        Filter::eq("status", |v| {
            Condition::all().add(social_accounts::Column::Status.eq(v))
        }),
    ],
    slice_count: true,
    hidden: &["accessToken", "refreshToken"],
    prepare: account_prepare,
    created: ev::SOCIAL_ACCOUNT_CREATED,
    created_event: account_created,
    updated: ev::SOCIAL_ACCOUNT_UPDATED,
    updated_event: account_updated,
    guard: None,
    edit: Some(account_edit),
    deleted: ev::SOCIAL_ACCOUNT_DELETED,
};

pub(crate) fn routes<Q: PermissionQueries + 'static>(
    gate: &Arc<PermissionGate<Q>>,
) -> Router<SocialState> {
    crud::routes(
        &ACCOUNTS,
        gate,
        Standard {
            create: true,
            remove: false,
            update: true,
        },
    )
    .route(
        "/{id}",
        delete(remove).route_layer(gate.require([POSTS.delete.to_owned()])),
    )
    .merge(connect::routes(gate))
}

/// `DELETE /api/social-accounts/:id`: its tokens go with it.
async fn remove(state: State<SocialState>, caller: Caller, Path(id): Path<String>) -> Response {
    let db = caller.db.clone();
    let response = crud::remove(&ACCOUNTS, state, caller, Path(id.clone())).await;
    if response.status().is_success() {
        let forgotten = social_accounts::Entity::update_many()
            .col_expr(
                social_accounts::Column::AccessToken,
                Expr::val(None::<String>),
            )
            .col_expr(
                social_accounts::Column::RefreshToken,
                Expr::val(None::<String>),
            )
            .filter(social_accounts::Column::Id.eq(id))
            .exec(&orm(&db))
            .await;
        if let Err(error) = forgotten {
            return crate::internal(&error, ACCOUNTS.messages.delete);
        }
    }
    response
}
