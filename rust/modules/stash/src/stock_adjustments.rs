//! `/api/stock-adjustments`: the append-only audit trail (list, detail,
//! create). There is no update or delete, by design. Creating one changes the
//! stock through the ledger; one that asks for approval only records what was
//! asked.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use http::HeaderMap;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, Order, PaginatorTrait, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::{INVENTORY_UPDATED, WMS_ADJUSTMENT_CREATED};
use weldsuite_catalogs::permission_keys::{INVENTORY_CREATE, INVENTORY_READ};
use weldsuite_db::{OrmConn, PgPool, orm};
use weldsuite_kit::validation::{Field, Issues, Number, Presence, Text};
use weldsuite_kit::{Created, Data, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{inventory, stock_adjustments as adjustments};

use crate::args::{CursorRow, before, cursor_row, page_list};
use crate::crud::{cursor_failed, write_failed};
use crate::inventory::ledger_refusal;
use crate::js::{js_limit, query_param, query_set, sql_limit};
use crate::ledger::{StockChange, StockResult, apply_stock_change_in};
use crate::tables::STOCK_ADJUSTMENTS;
use crate::{Caller, Refusal, StashState, internal, now, validate};

type Body = Map<String, Value>;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<StashState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route("/", get(list).route_layer(gate.require([INVENTORY_READ])))
        .route(
            "/",
            axum::routing::post(create).route_layer(gate.require([INVENTORY_CREATE])),
        )
        .route(
            "/{id}",
            get(detail).route_layer(gate.require([INVENTORY_READ])),
        )
}

/// The list's conditions: `like(reason | notes, %search%)`, then `type`,
/// `warehouseId`, `productId` and `sourceType` when set.
fn filters(query: Option<&str>) -> Condition {
    let mut condition = Condition::all();
    if let Some(search) = query_set(query, "search") {
        let pattern = weldsuite_kit::contains_pattern(&search);
        condition = condition.add(
            Condition::any()
                .add(adjustments::Column::Reason.ilike(pattern.as_str()))
                .add(adjustments::Column::Notes.ilike(pattern.as_str())),
        );
    }
    for (key, column) in [
        ("type", adjustments::Column::Type),
        ("warehouseId", adjustments::Column::WarehouseId),
        ("productId", adjustments::Column::ProductId),
        ("sourceType", adjustments::Column::SourceType),
    ] {
        if let Some(value) = query_set(query, key) {
            condition = condition.add(column.eq(value));
        }
    }
    condition
}

/// The page (`limit + 1` rows, newest first, after the cursor) and the
/// number of rows the filters match.
async fn page(
    db: &PgPool,
    query: Option<&str>,
    cursor: Option<CursorRow>,
    limit: f64,
) -> Result<(Vec<Value>, i64), DbErr> {
    let db = orm(db);
    let mut rows = adjustments::Entity::find().filter(filters(query));
    if let Some(cursor) = &cursor {
        rows = rows.filter(before(
            adjustments::Column::CreatedAt,
            adjustments::Column::Id,
            cursor,
        ));
    }
    let rows = rows
        .order_by(adjustments::Column::CreatedAt, Order::Desc)
        .order_by(adjustments::Column::Id, Order::Desc)
        .limit(sql_limit(limit).and_then(|limit| u64::try_from(limit).ok()))
        .all(&db)
        .await?
        .into_iter()
        .map(|row| {
            serde_json::to_value(row)
                .map(|row| STOCK_ADJUSTMENTS.drizzle(row))
                .map_err(|error| DbErr::Json(error.to_string()))
        })
        .collect::<Result<Vec<_>, _>>()?;
    let total = adjustments::Entity::find()
        .filter(filters(query))
        .count(&db)
        .await?;
    Ok((rows, i64::try_from(total).unwrap_or(i64::MAX)))
}

async fn list(caller: Caller, RawQuery(query): RawQuery) -> Response {
    let query = query.as_deref();
    let limit = js_limit(query_param(query, "limit").as_deref(), 25.0, 100.0);
    // The cursor lookup runs before the route's `try`: a failure is the
    // app's 500.
    let cursor = match query_set(query, "cursor") {
        Some(cursor) => match cursor_row::<adjustments::Entity>(
            &caller.db,
            adjustments::Column::CreatedAt,
            adjustments::Column::Id,
            &cursor,
        )
        .await
        {
            Ok(cursor) => cursor,
            Err(error) => return cursor_failed(&error),
        },
        None => None,
    };
    match page(&caller.db, query, cursor, limit).await {
        Ok((rows, total)) => page_list(rows, limit, total),
        Err(error) => internal(&error, "Failed to list stock adjustments"),
    }
}

async fn detail(caller: Caller, Path(id): Path<String>) -> Response {
    match STOCK_ADJUSTMENTS.find_live(&caller.db, &id).await {
        Ok(Some(row)) => Data(row).into_response(),
        Ok(None) => {
            Refusal::not_found("Stock adjustment", &id).respond("Failed to fetch stock adjustment")
        }
        Err(error) => internal(&error, "Failed to fetch stock adjustment"),
    }
}

/// `createStockAdjustmentSchema`: the parsed body.
#[allow(clippy::too_many_lines)] // one statement per step, as the TypeScript
fn schema(issues: &mut Issues, body: &Body) -> Body {
    let mut out = Map::new();
    let text = |issues: &mut Issues, key: &str, presence: Presence, rules: Text, out: &mut Body| {
        match issues.text_with(body, key, presence, rules) {
            Field::Set(value) => {
                out.insert(key.to_owned(), Value::String(value));
            }
            Field::Null => {
                out.insert(key.to_owned(), Value::Null);
            }
            Field::Absent => {}
        }
    };
    let len = |min: Option<usize>, max: Option<usize>| Text::length(min, max);
    text(
        issues,
        "productId",
        Presence::Required,
        len(Some(1), Some(30)),
        &mut out,
    );
    for key in ["warehouseId", "locationId", "inventoryId", "variantId"] {
        text(
            issues,
            key,
            Presence::Nullish,
            len(None, Some(30)),
            &mut out,
        );
    }
    text(
        issues,
        "type",
        Presence::Required,
        len(Some(1), Some(30)),
        &mut out,
    );
    for key in ["previousQuantity", "adjustmentQuantity", "newQuantity"] {
        if let Field::Set(number) =
            issues.whole_number(body, key, Presence::Required, Number::default())
        {
            out.insert(key.to_owned(), json!(number));
        }
    }
    text(
        issues,
        "lotNumber",
        Presence::Optional,
        len(None, Some(100)),
        &mut out,
    );
    text(
        issues,
        "batchNumber",
        Presence::Optional,
        len(None, Some(100)),
        &mut out,
    );
    text(
        issues,
        "reason",
        Presence::Optional,
        len(None, None),
        &mut out,
    );
    text(
        issues,
        "reasonCode",
        Presence::Optional,
        len(None, Some(50)),
        &mut out,
    );
    text(
        issues,
        "notes",
        Presence::Optional,
        len(None, None),
        &mut out,
    );
    text(
        issues,
        "performedBy",
        Presence::Optional,
        len(None, Some(255)),
        &mut out,
    );
    text(
        issues,
        "performedByName",
        Presence::Optional,
        len(None, Some(255)),
        &mut out,
    );
    text(
        issues,
        "sourceType",
        Presence::Optional,
        len(None, Some(30)),
        &mut out,
    );
    text(
        issues,
        "sourceId",
        Presence::Nullish,
        len(None, Some(30)),
        &mut out,
    );
    text(
        issues,
        "sourceNumber",
        Presence::Optional,
        len(None, Some(100)),
        &mut out,
    );
    let approval = issues.boolean(body, "requiresApproval", Presence::Optional);
    out.insert(
        "requiresApproval".to_owned(),
        Value::Bool(approval.into_option().unwrap_or(false)),
    );
    if issues
        .nested(body, "metadata", Presence::Optional, |_, _| ())
        .as_set()
        .is_some()
    {
        out.insert(
            "metadata".to_owned(),
            body.get("metadata").cloned().unwrap_or(Value::Null),
        );
    }
    out
}

/// What the ledger is asked to do for a parsed body.
fn change_of(data: &Body, user_id: &str) -> StockChange {
    let text = |key: &str| {
        data.get(key)
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty())
            .map(str::to_owned)
    };
    let kind = text("type").unwrap_or_default();
    StockChange {
        product_id: text("productId").unwrap_or_default(),
        warehouse_id: text("warehouseId").unwrap_or_default(),
        variant_id: text("variantId"),
        location_id: text("locationId"),
        lot_number: text("lotNumber"),
        batch_number: text("batchNumber"),
        // The difference; the quantities before and after are what the books
        // say when it is posted, not what the caller last read.
        delta: data
            .get("adjustmentQuantity")
            .and_then(Value::as_i64)
            .unwrap_or(0),
        kind,
        reason: text("reason"),
        reason_code: text("reasonCode"),
        notes: text("notes"),
        source_type: text("sourceType"),
        source_id: text("sourceId"),
        source_number: text("sourceNumber"),
        performed_by: Some(user_id.to_owned()),
        ..StockChange::default()
    }
}

/// Posts the change on one transaction, with the caller's name and notes on
/// its audit row. The named bucket says where.
async fn post_change(
    db: &PgPool,
    mut change: StockChange,
    bucket: Option<String>,
    name: Option<String>,
    metadata: Option<Value>,
) -> Result<StockResult, Refusal> {
    weldsuite_db::atomically_with(db, move |conn| {
        Box::pin(async move {
            if let Some(bucket) = bucket {
                let row = inventory::Entity::find_by_id(bucket.as_str())
                    .filter(inventory::Column::DeletedAt.is_null())
                    .one(&OrmConn::new(conn))
                    .await?
                    .filter(|row| row.product_id == change.product_id)
                    .ok_or_else(|| Refusal::not_found("Inventory item", &bucket))?;
                change.warehouse_id = row.warehouse_id;
                change.variant_id = row.variant_id;
                change.location_id = row.location_id;
                change.lot_number = row.lot_number;
                change.batch_number = row.batch_number;
                change.expiry_date = row.expiry_date.map(crate::args::iso);
            }
            if change.warehouse_id.is_empty() {
                return Err(crate::assistant::invalid(
                    "Say which warehouse or stock this is",
                ));
            }
            let result = apply_stock_change_in(conn, &change)
                .await
                .map_err(ledger_refusal)?;
            if name.is_some() || metadata.is_some() {
                adjustments::Entity::update_many()
                    .col_expr(adjustments::Column::PerformedByName, Expr::value(name))
                    .col_expr(adjustments::Column::Metadata, Expr::value(metadata))
                    .filter(adjustments::Column::Id.eq(result.adjustment_id.as_str()))
                    .exec(&OrmConn::new(conn))
                    .await?;
            }
            Ok(result)
        })
    })
    .await
}

/// The audit row of an adjustment that waits for approval: no stock moves.
async fn record_request(db: &PgPool, data: &Body, user_id: &str) -> Result<String, Refusal> {
    let id = generate_id("adj");
    let mut props = Map::new();
    props.insert("id".to_owned(), json!(id));
    for key in [
        "productId",
        "variantId",
        "warehouseId",
        "locationId",
        "inventoryId",
        "type",
        "previousQuantity",
        "adjustmentQuantity",
        "newQuantity",
        "lotNumber",
        "batchNumber",
        "reason",
        "reasonCode",
        "notes",
        "performedByName",
        "sourceType",
        "sourceId",
        "sourceNumber",
        "metadata",
    ] {
        if let Some(value) = data.get(key) {
            props.insert(key.to_owned(), value.clone());
        }
    }
    props.insert("performedBy".to_owned(), json!(user_id));
    props.insert("requiresApproval".to_owned(), json!(1));
    props.insert("approvalStatus".to_owned(), json!("pending"));
    props.insert("createdAt".to_owned(), json!(now()));
    let mut values = Map::new();
    for (prop, value) in &props {
        STOCK_ADJUSTMENTS.set(&mut values, prop, value.clone());
    }
    match STOCK_ADJUSTMENTS.insert(db, values, &["createdAt"]).await {
        Ok(_) => Ok(id),
        Err(error) => Err(Refusal::Response(Box::new(write_failed(
            &error,
            "Failed to create stock adjustment",
        )))),
    }
}

async fn create(
    State(state): State<StashState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let data = match validate(&headers, &body, schema) {
        Ok(data) => data,
        Err(refusal) => return refusal.respond("Failed to create stock adjustment"),
    };
    let text = |key: &str| data.get(key).and_then(Value::as_str).map(str::to_owned);
    let requires = data
        .get("requiresApproval")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let mut event = Map::new();
    for key in ["productId", "type", "adjustmentQuantity", "newQuantity"] {
        if let Some(value) = data.get(key) {
            event.insert(key.to_owned(), value.clone());
        }
    }
    let (id, stock) = if requires {
        match record_request(&caller.db, &data, &caller.user_id).await {
            Ok(id) => (id, None),
            Err(refusal) => return refusal.respond("Failed to create stock adjustment"),
        }
    } else {
        let posted = post_change(
            &caller.db,
            change_of(&data, &caller.user_id),
            text("inventoryId").filter(|id| !id.is_empty()),
            text("performedByName"),
            data.get("metadata").cloned(),
        )
        .await;
        match posted {
            Ok(result) => {
                event.insert("newQuantity".to_owned(), json!(result.new_quantity));
                (result.adjustment_id.clone(), Some(result))
            }
            Err(refusal) => return refusal.respond("Failed to create stock adjustment"),
        }
    };
    event.insert("id".to_owned(), json!(id));
    caller.publish(&state, WMS_ADJUSTMENT_CREATED, &id, &Value::Object(event));
    if let Some(result) = stock {
        caller.publish(
            &state,
            INVENTORY_UPDATED,
            &result.inventory_id,
            &json!({
                "id": result.inventory_id,
                "productId": text("productId"),
                "quantityOnHand": result.new_quantity,
            }),
        );
    }
    Created(json!({ "id": id })).into_response()
}
