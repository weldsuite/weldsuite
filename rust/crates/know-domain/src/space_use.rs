//! Where the assistant may use a teamspace's pages: in answers to the team,
//! and in what customers hear (mail drafts, the phone). Chosen per teamspace
//! in Settings, kept in `workspace_settings.custom_settings.knowledge.spaces`:
//!
//! ```json
//! { "kspc_1": { "team": true, "customers": false } }
//! ```
//!
//! Nothing chosen: an open teamspace is used for the team and never for
//! customers; a closed or private one for neither. A person's own private
//! space is theirs alone: it is used in their own answers and can't be
//! switched.

use std::collections::BTreeMap;

use sea_orm::sea_query::Expr;
use sea_orm::{ActiveValue::Set, ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use weldsuite_db::{OrmConn, PgPool, orm};
use weldsuite_kit::generate_id;
use weldsuite_schema::tenant::{knowledge_spaces as spaces, workspace_settings};

use crate::KnowError;
use crate::access::{list_spaces, text};

const APP_KEY: &str = "knowledge";
const SPACES_KEY: &str = "spaces";

/// One teamspace's choice.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Use {
    pub team: bool,
    pub customers: bool,
}

/// The choices made, by teamspace id.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SpaceUse(BTreeMap<String, Use>);

impl SpaceUse {
    fn of(custom: Option<&Value>) -> Self {
        let stored = custom.and_then(|custom| custom.get(APP_KEY)?.get(SPACES_KEY)?.as_object());
        Self(
            stored
                .into_iter()
                .flatten()
                .filter_map(|(id, value)| {
                    Some((id.clone(), serde_json::from_value(value.clone()).ok()?))
                })
                .collect(),
        )
    }

    /// What `space` (a `knowledge_spaces` row) is used for.
    #[must_use]
    pub fn of_space(&self, space: &Value) -> Use {
        if text(space, "kind") == "personal" {
            return Use {
                team: true,
                customers: false,
            };
        }
        self.0.get(text(space, "id")).copied().unwrap_or(Use {
            team: text(space, "visibility") == "open",
            customers: false,
        })
    }
}

async fn stored(db: &PgPool) -> Result<Option<(String, Option<Value>)>, sea_orm::DbErr> {
    row(&orm(db), false).await
}

async fn row<C: sea_orm::ConnectionTrait>(
    db: &C,
    lock: bool,
) -> Result<Option<(String, Option<Value>)>, sea_orm::DbErr> {
    let mut query = workspace_settings::Entity::find()
        .select_only()
        .column(workspace_settings::Column::Id)
        .column(workspace_settings::Column::CustomSettings)
        .filter(workspace_settings::Column::DeletedAt.is_null())
        .order_by_asc(workspace_settings::Column::CreatedAt)
        .order_by_asc(workspace_settings::Column::Id);
    if lock {
        query = query.lock_exclusive();
    }
    query.into_tuple().one(db).await
}

/// The choices of the workspace.
///
/// # Errors
/// A failed statement.
pub async fn load(db: &PgPool) -> Result<SpaceUse, KnowError> {
    let custom = stored(db).await?.and_then(|(_, custom)| custom);
    Ok(SpaceUse::of(custom.as_ref()))
}

/// Stores the choices for the teamspaces in `changes`, leaving everything
/// else in the settings as it is. The id of the settings row, for its event.
///
/// # Errors
/// A failed statement.
pub async fn save(db: &PgPool, changes: BTreeMap<String, Use>) -> Result<String, KnowError> {
    let saved: Result<String, DbFailure> = weldsuite_db::atomically_with(db, move |conn| {
        Box::pin(async move { Ok(save_on(&OrmConn::new(conn), changes).await?) })
    })
    .await;
    saved.map_err(|error| KnowError::Database(error.0))
}

struct DbFailure(sea_orm::DbErr);

impl From<sqlx::Error> for DbFailure {
    fn from(error: sqlx::Error) -> Self {
        Self(weldsuite_db::orm_error(error))
    }
}

impl From<sea_orm::DbErr> for DbFailure {
    fn from(error: sea_orm::DbErr) -> Self {
        Self(error)
    }
}

fn object(value: Option<Value>) -> Map<String, Value> {
    match value {
        Some(Value::Object(fields)) => fields,
        _ => Map::new(),
    }
}

async fn save_on<C: sea_orm::ConnectionTrait>(
    db: &C,
    changes: BTreeMap<String, Use>,
) -> Result<String, sea_orm::DbErr> {
    let found = row(db, true).await?;
    let (id, custom) = found.map_or((None, None), |(id, custom)| (Some(id), custom));
    let mut chosen = SpaceUse::of(custom.as_ref());
    chosen.0.extend(changes);
    let mut custom = object(custom);
    let mut app = object(custom.remove(APP_KEY));
    app.insert(SPACES_KEY.to_owned(), json!(chosen.0));
    custom.insert(APP_KEY.to_owned(), Value::Object(app));
    let now = OffsetDateTime::now_utc();
    if let Some(id) = id {
        workspace_settings::Entity::update_many()
            .col_expr(
                workspace_settings::Column::CustomSettings,
                Expr::value(Value::Object(custom)),
            )
            .col_expr(workspace_settings::Column::UpdatedAt, Expr::value(now))
            .filter(workspace_settings::Column::Id.eq(id.as_str()))
            .exec(db)
            .await?;
        return Ok(id);
    }
    let id = generate_id("ws");
    workspace_settings::Entity::insert(workspace_settings::ActiveModel {
        id: Set(id.clone()),
        custom_settings: Set(Some(Value::Object(custom))),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    })
    .exec_without_returning(db)
    .await?;
    Ok(id)
}

/// The spaces `user_id` may read whose pages are used in answers to the team.
///
/// # Errors
/// A failed statement.
pub async fn for_team(db: &PgPool, user_id: &str) -> Result<Vec<String>, KnowError> {
    let chosen = load(db).await?;
    Ok(list_spaces(db, Some(user_id), false)
        .await?
        .iter()
        .filter(|space| space["canRead"] == true && chosen.of_space(space).team)
        .map(|space| text(space, "id").to_owned())
        .collect())
}

/// The teamspaces an admin switched on for customers.
///
/// # Errors
/// A failed statement.
pub async fn for_customers(db: &PgPool) -> Result<Vec<String>, KnowError> {
    let chosen = load(db).await?;
    let on: Vec<String> = chosen
        .0
        .into_iter()
        .filter(|(_, space)| space.customers)
        .map(|(id, _)| id)
        .collect();
    if on.is_empty() {
        return Ok(on);
    }
    Ok(spaces::Entity::find()
        .select_only()
        .column(spaces::Column::Id)
        .filter(spaces::Column::Id.is_in(on))
        .filter(spaces::Column::Kind.eq("team"))
        .filter(spaces::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(db))
        .await?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_reaches_customers_until_somebody_says_so() {
        let chosen = SpaceUse::of(Some(&json!({
            "knowledge": { "spaces": { "a": { "team": false, "customers": true }, "bad": 1 } }
        })));
        let space = |id: &str, kind: &str, visibility: &str| json!({ "id": id, "kind": kind, "visibility": visibility });
        let used = |space: Value| {
            let used = chosen.of_space(&space);
            (used.team, used.customers)
        };
        assert_eq!(used(space("a", "team", "open")), (false, true));
        assert_eq!(used(space("b", "team", "open")), (true, false));
        assert_eq!(used(space("bad", "team", "open")), (true, false));
        assert_eq!(used(space("c", "team", "closed")), (false, false));
        assert_eq!(used(space("a", "personal", "private")), (true, false));
    }
}
