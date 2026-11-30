//! `/api/customer-statuses` (`routes/customer-statuses/index.ts`): the
//! workspace's own customer lifecycle states (`crm_customer_statuses`).
//! Slugs are unique per workspace; the built-in ones are reserved.

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::{
    CUSTOMER_STATUS_CREATED, CUSTOMER_STATUS_DELETED, CUSTOMER_STATUS_UPDATED,
};
use weldsuite_db::{orm, utc_now};
use weldsuite_kit::validation::{Issues, Presence, Text};
use weldsuite_kit::{ApiError, Created, Data, NoContent, generate_id};
use weldsuite_schema::tenant::crm_customer_statuses::{self as statuses, Column};

use crate::orm_rows::json;
use crate::schema::{self, OPT, REQ, Spec, int, partial, s, st};
use crate::{Answer, Caller, CrmState, answer, validate};

const LOG: &str = "customer-statuses";

/// Slugs of the built-in statuses the client hardcodes.
const BUILTIN_SLUGS: [&str; 5] = ["prospect", "active", "inactive", "churned", "blacklisted"];

/// `createCustomerStatusSchema` without its slug, which has a regex.
const NAME: Spec = Spec::new("name", st(Some(1), Some(60)), REQ);
const COLOR: Spec = Spec::new("color", s(Some(1), Some(30)), REQ);
const SORT_ORDER: Spec = Spec::new("sortOrder", int(None, None), OPT);

fn is_slug(text: &str) -> bool {
    !text.is_empty()
        && text
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

/// `createCustomerStatusSchema`, or its `.partial()`.
fn status_input(
    issues: &mut Issues,
    body: &Map<String, Value>,
    partial_schema: bool,
) -> Map<String, Value> {
    let specs = if partial_schema {
        partial(&[NAME])
    } else {
        vec![NAME]
    };
    let mut out = schema::read(issues, body, &specs);
    let presence = if partial_schema {
        Presence::Optional
    } else {
        Presence::Required
    };
    if let Some(slug) = issues
        .pattern(
            body,
            "slug",
            presence,
            Some(1),
            Some(30),
            is_slug,
            "Invalid",
        )
        .into_option()
    {
        out.insert("slug".into(), json!(slug));
    }
    let rest = if partial_schema {
        partial(&[COLOR, SORT_ORDER])
    } else {
        vec![COLOR, SORT_ORDER]
    };
    for (key, value) in schema::read(issues, body, &rest) {
        out.insert(key, value);
    }
    out
}

/// The live statuses by `sortOrder`, then name.
async fn ordered(caller: &Caller) -> Result<Vec<Value>, DbErr> {
    statuses::Entity::find()
        .filter(Column::DeletedAt.is_null())
        .order_by_asc(Column::SortOrder)
        .order_by_asc(Column::Name)
        .all(&orm(&caller.db))
        .await?
        .into_iter()
        .map(|row| json(serde_json::to_value(row)))
        .collect()
}

/// The status `id`; `live` skips a deleted one.
async fn by_id(caller: &Caller, id: &str, live: bool) -> Result<Option<Value>, DbErr> {
    let mut find = statuses::Entity::find_by_id(id.to_owned());
    if live {
        find = find.filter(Column::DeletedAt.is_null());
    }
    let row = find.one(&orm(&caller.db)).await?;
    row.map(|row| json(serde_json::to_value(row))).transpose()
}

/// A live status other than `except` with this slug.
async fn slug_taken(caller: &Caller, slug: &str, except: Option<&str>) -> Result<bool, DbErr> {
    let mut find = statuses::Entity::find()
        .select_only()
        .column(Column::Id)
        .filter(Column::Slug.eq(slug))
        .filter(Column::DeletedAt.is_null());
    if let Some(except) = except {
        find = find.filter(Column::Id.ne(except));
    }
    let found: Option<String> = find.into_tuple().one(&orm(&caller.db)).await?;
    Ok(found.is_some())
}

pub(crate) async fn list(caller: Caller) -> Response {
    let result = async { Ok(Data(ordered(&caller).await?).into_response()) }.await;
    answer(result, LOG, "Failed to list customer statuses")
}

pub(crate) async fn detail(caller: Caller, Path(id): Path<String>) -> Response {
    let result = async {
        Ok(match by_id(&caller, &id, true).await? {
            Some(row) => Data(row).into_response(),
            None => ApiError::not_found("Customer status", Some(&id)).into_response(),
        })
    }
    .await;
    answer(result, LOG, "Failed to fetch customer status")
}

pub(crate) async fn reorder(
    State(state): State<CrmState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let ids = match validate(&headers, &body, |issues, fields| {
        issues
            .list(
                fields,
                "ids",
                Presence::Required,
                None,
                None,
                |issues, item| issues.item_text(item, Text::default()),
            )
            .into_option()
            .unwrap_or_default()
    }) {
        Ok(ids) => ids,
        Err(refusal) => return refusal.respond(LOG, "Invalid request body"),
    };
    let result: Answer = async {
        let db = orm(&caller.db);
        for (index, id) in ids.iter().enumerate() {
            statuses::Entity::update_many()
                .col_expr(
                    Column::SortOrder,
                    Expr::value(i32::try_from(index).unwrap_or(i32::MAX)),
                )
                .col_expr(Column::UpdatedAt, Expr::value(utc_now()))
                .filter(Column::Id.eq(id.as_str()))
                .filter(Column::DeletedAt.is_null())
                .exec(&db)
                .await?;
        }
        let data = ordered(&caller).await?;
        let first = ids.first().map_or("reorder", String::as_str);
        caller.publish(
            &state,
            CUSTOMER_STATUS_UPDATED,
            first,
            &json!({ "ids": ids }),
        );
        Ok(Data(data).into_response())
    }
    .await;
    answer(result, LOG, "Failed to reorder customer statuses")
}

pub(crate) async fn create(
    State(state): State<CrmState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let data = match validate(&headers, &body, |issues, fields| {
        status_input(issues, fields, false)
    }) {
        Ok(data) => data,
        Err(refusal) => return refusal.respond(LOG, "Invalid request body"),
    };
    let result = async {
        let slug = data.get("slug").and_then(Value::as_str).unwrap_or_default();
        if BUILTIN_SLUGS.contains(&slug) {
            return Ok(ApiError::conflict(format!("Slug '{slug}' is reserved")).into_response());
        }
        if slug_taken(&caller, slug, None).await? {
            return Ok(
                ApiError::conflict(format!("Slug '{slug}' is already in use")).into_response(),
            );
        }
        let id = generate_id("ccst");
        let now = utc_now();
        // `name` and `color` are required by the schema.
        let text = |key: &str| {
            data.get(key)
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned()
        };
        statuses::Entity::insert(statuses::ActiveModel {
            id: Set(id.clone()),
            name: Set(text("name")),
            slug: Set(slug.to_owned()),
            color: Set(text("color")),
            sort_order: Set(data
                .get("sortOrder")
                .and_then(Value::as_i64)
                .and_then(|n| i32::try_from(n).ok())
                .unwrap_or(0)),
            created_at: Set(now),
            updated_at: Set(now),
            ..Default::default()
        })
        .exec_without_returning(&orm(&caller.db))
        .await?;
        let row = by_id(&caller, &id, false).await?;
        caller.publish(
            &state,
            CUSTOMER_STATUS_CREATED,
            &id,
            &json!({ "id": id, "name": data.get("name"), "slug": slug }),
        );
        Ok(Created(row.unwrap_or(Value::Null)).into_response())
    }
    .await;
    answer(result, LOG, "Failed to create customer status")
}

pub(crate) async fn update(
    State(state): State<CrmState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let data = match validate(&headers, &body, |issues, fields| {
        status_input(issues, fields, true)
    }) {
        Ok(data) => data,
        Err(refusal) => return refusal.respond(LOG, "Invalid request body"),
    };
    let result = async {
        let Some(existing) = by_id(&caller, &id, true).await? else {
            return Ok(ApiError::not_found("Customer status", Some(&id)).into_response());
        };
        if let Some(slug) = data.get("slug").and_then(Value::as_str) {
            if BUILTIN_SLUGS.contains(&slug) {
                return Ok(ApiError::conflict(format!("Slug '{slug}' is reserved")).into_response());
            }
            if slug_taken(&caller, slug, Some(&id)).await? {
                return Ok(
                    ApiError::conflict(format!("Slug '{slug}' is already in use")).into_response(),
                );
            }
        }
        // `coalesce(<sent>, <column>)`: only what the body sent changes.
        let mut update =
            statuses::Entity::update_many().col_expr(Column::UpdatedAt, Expr::value(utc_now()));
        for (key, column) in [
            ("name", Column::Name),
            ("slug", Column::Slug),
            ("color", Column::Color),
        ] {
            if let Some(text) = data.get(key).and_then(Value::as_str) {
                update = update.col_expr(column, Expr::value(text));
            }
        }
        if let Some(order) = data
            .get("sortOrder")
            .and_then(Value::as_i64)
            .and_then(|n| i32::try_from(n).ok())
        {
            update = update.col_expr(Column::SortOrder, Expr::value(order));
        }
        update
            .filter(Column::Id.eq(id.as_str()))
            .exec(&orm(&caller.db))
            .await?;
        let row = by_id(&caller, &id, false).await?;
        let name = row
            .as_ref()
            .and_then(|row| row.get("name"))
            .or_else(|| existing.get("name"))
            .cloned();
        caller.publish(
            &state,
            CUSTOMER_STATUS_UPDATED,
            &id,
            &json!({ "id": id, "name": name }),
        );
        Ok(Data(row.unwrap_or(Value::Null)).into_response())
    }
    .await;
    answer(result, LOG, "Failed to update customer status")
}

pub(crate) async fn remove(
    State(state): State<CrmState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let result = async {
        if by_id(&caller, &id, true).await?.is_none() {
            return Ok(ApiError::not_found("Customer status", Some(&id)).into_response());
        }
        let at = utc_now();
        statuses::Entity::update_many()
            .col_expr(Column::DeletedAt, Expr::value(at))
            .col_expr(Column::UpdatedAt, Expr::value(at))
            .filter(Column::Id.eq(id.as_str()))
            .exec(&orm(&caller.db))
            .await?;
        caller.publish(&state, CUSTOMER_STATUS_DELETED, &id, &json!({ "id": id }));
        Ok(NoContent.into_response())
    }
    .await;
    answer(result, LOG, "Failed to delete customer status")
}
