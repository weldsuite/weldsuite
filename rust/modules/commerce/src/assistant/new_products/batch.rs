//! The batches as they stand: their draft products, read back.

use std::collections::HashMap;

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use weldsuite_commerce_domain::db::cents_or_zero;
use weldsuite_db::{PgPool, orm};
use weldsuite_events::iso_timestamp;
use weldsuite_schema::tenant::{categories, category_products, products};

use super::KEY;
use crate::Refusal;
use crate::assistant::money_basis::{Basis, margin};
use crate::assistant::rules::as_number;

/// The most drafts read back at once.
const DRAFTS: u64 = 500;

const IN_A_BATCH: &str = "custom_fields -> 'weldAssistant' ->> 'batchId' is not null";

fn text(value: &Value) -> Option<&str> {
    value.as_str().filter(|v| !v.is_empty())
}

/// The batches that still have drafts to read, the newest first.
pub(crate) async fn batches(db: &PgPool) -> Result<Vec<Value>, Refusal> {
    let found: Vec<Option<Value>> = products::Entity::find()
        .select_only()
        .column(products::Column::CustomFields)
        .filter(products::Column::DeletedAt.is_null())
        .filter(products::Column::Status.eq("draft"))
        .filter(Expr::cust(IN_A_BATCH))
        .order_by_desc(products::Column::CreatedAt)
        .limit(DRAFTS)
        .into_tuple()
        .all(&orm(db))
        .await?;
    let mut order: Vec<String> = Vec::new();
    let mut by_id: HashMap<String, (String, String, i64)> = HashMap::new();
    for fields in found.into_iter().flatten() {
        let marker = &fields[KEY];
        let Some(id) = text(&marker["batchId"]) else {
            continue;
        };
        let entry = by_id.entry(id.to_owned()).or_insert_with(|| {
            order.push(id.to_owned());
            (
                marker["source"].as_str().unwrap_or_default().to_owned(),
                marker["at"].as_str().unwrap_or_default().to_owned(),
                0,
            )
        });
        entry.2 += 1;
    }
    Ok(order
        .into_iter()
        .filter_map(|id| {
            let (source, at, count) = by_id.remove(&id)?;
            Some(json!({ "id": id, "source": source, "at": at, "count": count }))
        })
        .collect())
}

/// The contract's `NewProduct` for each of `found`.
pub(super) async fn present(db: &PgPool, found: &[products::Model]) -> Result<Vec<Value>, Refusal> {
    let conn = orm(db);
    let ids: Vec<&str> = found.iter().map(|p| p.id.as_str()).collect();
    let links: Vec<(String, String)> = category_products::Entity::find()
        .select_only()
        .columns([
            category_products::Column::ProductId,
            category_products::Column::CategoryId,
        ])
        .filter(category_products::Column::ProductId.is_in(ids))
        .into_tuple()
        .all(&conn)
        .await?;
    let named: HashMap<String, String> = categories::Entity::find()
        .select_only()
        .columns([categories::Column::Id, categories::Column::Name])
        .filter(categories::Column::Id.is_in(links.iter().map(|l| l.1.as_str())))
        .into_tuple::<(String, String)>()
        .all(&conn)
        .await?
        .into_iter()
        .collect();
    let of: HashMap<String, String> = links.into_iter().collect();
    let basis = Basis::load(db).await?;
    Ok(found
        .iter()
        .map(|product| {
            let marker = product
                .custom_fields
                .as_ref()
                .map_or(Value::Null, |fields| fields[KEY].clone());
            let price = cents_or_zero(Some(&product.price));
            let cost = product.cost_price.as_ref().map(|c| cents_or_zero(Some(c)));
            let margin = cost.filter(|_| price > 0).and_then(|cost| {
                let without = basis.without_vat(price, &product.vat_category)?;
                margin(without, cost)
            });
            let category = of.get(&product.id);
            json!({
                "id": product.id,
                "name": product.name,
                "sku": product.sku,
                "barcode": product.barcode,
                "description": product.description,
                "price": (price > 0).then(|| as_number(price)),
                "costPrice": cost.map(as_number),
                "currency": product.currency.as_deref().unwrap_or("EUR"),
                "margin": margin,
                "usualMargin": marker["usualMargin"],
                "categoryId": category,
                "categoryName": category.and_then(|id| named.get(id)),
                "vatCategory": product.vat_category,
                "hsCode": product.hs_code,
                "imageUrl": product.featured_image_url,
                "sources": marker.get("sources").cloned().unwrap_or_else(|| json!({})),
                "check": marker.get("check").cloned().unwrap_or_else(|| json!([])),
            })
        })
        .collect())
}

/// The drafts of a batch.
pub(super) async fn drafts(db: &PgPool, id: &str) -> Result<Vec<products::Model>, Refusal> {
    Ok(products::Entity::find()
        .filter(products::Column::DeletedAt.is_null())
        .filter(products::Column::Status.eq("draft"))
        .filter(Expr::cust_with_values(
            "custom_fields -> 'weldAssistant' ->> 'batchId' = $1",
            [id.to_owned()],
        ))
        .order_by_asc(products::Column::CreatedAt)
        .order_by_asc(products::Column::Id)
        .limit(DRAFTS)
        .all(&orm(db))
        .await?)
}

/// The batch, or `None` when nothing of it is left to read.
pub(super) async fn load(db: &PgPool, id: &str) -> Result<Option<Value>, Refusal> {
    let found = drafts(db, id).await?;
    let Some(first) = found.first() else {
        return Ok(None);
    };
    let marker = first
        .custom_fields
        .as_ref()
        .map_or(Value::Null, |fields| fields[KEY].clone());
    let at = text(&marker["at"]).map_or_else(
        || iso_timestamp(first.created_at.assume_utc()),
        str::to_owned,
    );
    Ok(Some(json!({
        "id": id,
        "source": marker["source"].as_str().unwrap_or_default(),
        "at": at,
        "products": present(db, &found).await?,
        "known": marker.get("known").cloned().unwrap_or_else(|| json!([])),
        "repeated": marker["repeated"].as_u64().unwrap_or(0),
    })))
}
