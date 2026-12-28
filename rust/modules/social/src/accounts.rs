//! `/api/social-accounts`: the connected channels (CRUD, their OAuth tokens
//! never shown).

use std::sync::Arc;

use axum::Router;
use sea_orm::{ColumnTrait, Condition};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events as ev;
use weldsuite_core_domain::plan_counts::Count;
use weldsuite_kit::validation::Issues;
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::social_accounts;

use crate::crud::{
    self, Crud, Filter, Partial, Standard, event, field, or_default, update_or_existing,
    update_or_existing_or,
};
use crate::objects::{OPT, POSTS, messages, string};
use crate::{Caller, SocialState, tables};

fn account_schema(issues: &mut Issues, body: &Map<String, Value>, partial: Partial) {
    string(issues, body, "platform", partial.required(), Some(50));
    string(issues, body, "username", OPT, Some(255));
    string(issues, body, "displayName", OPT, Some(255));
    string(issues, body, "status", OPT, Some(30));
}

/// `connectedByUserId` is NOT NULL and server-owned: the caller by default.
#[allow(clippy::unnecessary_wraps)] // a crud::Prepare
fn account_prepare(
    caller: &Caller,
    _id: &str,
    data: &mut Map<String, Value>,
) -> Result<Vec<&'static str>, ()> {
    if data.get("connectedByUserId").is_none_or(Value::is_null) {
        data.insert("connectedByUserId".to_owned(), json!(caller.user_id));
    }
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
    edit: None,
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
            remove: true,
            update: true,
        },
    )
}
