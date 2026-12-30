//! What the sentences of a page of orders name, read in one go each.

use std::collections::HashMap;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use time::PrimitiveDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{
    activity_logs, order_items, products, purchase_order_items, purchase_orders,
};

use crate::assistant::APP;

/// A line of an order.
#[derive(Debug, Clone)]
pub(crate) struct Item {
    pub(crate) name: String,
    pub(crate) sku: Option<String>,
    pub(crate) quantity: i32,
}

#[derive(Debug, Default)]
pub(crate) struct Extra {
    /// Order lines by id (the unknown ones).
    pub(crate) items: HashMap<String, Item>,
    /// Product names by id (the short ones).
    pub(crate) products: HashMap<String, String>,
    /// When the next delivery of a product is expected (`YYYY-MM-DD`).
    pub(crate) expected: HashMap<String, String>,
    /// When a payment link last went out by itself, by order.
    pub(crate) link_sent: HashMap<String, String>,
}

impl Extra {
    pub(crate) fn name(&self, product_id: Option<&str>) -> Option<String> {
        product_id.and_then(|id| self.products.get(id).cloned())
    }

    pub(crate) async fn load(db: &PgPool, rows: &[Value]) -> Result<Self, DbErr> {
        let ids = |key: &str| -> Vec<String> {
            rows.iter()
                .filter_map(|row| row[key].as_str().map(str::to_owned))
                .collect()
        };
        let conn = orm(db);
        let mut out = Self::default();

        let items = ids("unknownItem");
        if !items.is_empty() {
            let found: Vec<(String, String, Option<String>, i32)> = order_items::Entity::find()
                .select_only()
                .columns([
                    order_items::Column::Id,
                    order_items::Column::Name,
                    order_items::Column::Sku,
                    order_items::Column::Quantity,
                ])
                .filter(order_items::Column::Id.is_in(items))
                .into_tuple()
                .all(&conn)
                .await?;
            out.items = found
                .into_iter()
                .map(|(id, name, sku, quantity)| {
                    (
                        id,
                        Item {
                            name,
                            sku,
                            quantity,
                        },
                    )
                })
                .collect();
        }

        let short = ids("stockProduct");
        if !short.is_empty() {
            let found: Vec<(String, String)> = products::Entity::find()
                .select_only()
                .columns([products::Column::Id, products::Column::Name])
                .filter(products::Column::Id.is_in(short.clone()))
                .into_tuple()
                .all(&conn)
                .await?;
            out.products = found.into_iter().collect();
            out.expected = expected(db, &short).await?;
        }

        let orders = ids("id");
        if !orders.is_empty() {
            let found: Vec<(Option<String>, PrimitiveDateTime)> = activity_logs::Entity::find()
                .select_only()
                .column(activity_logs::Column::EntityId)
                .column_as(activity_logs::Column::CreatedAt.max(), "at")
                .filter(activity_logs::Column::ActivityType.eq(format!("{APP}_did")))
                .filter(activity_logs::Column::Description.eq("sent_payment_link"))
                .filter(activity_logs::Column::EntityId.is_in(orders))
                .group_by(activity_logs::Column::EntityId)
                .into_tuple()
                .all(&conn)
                .await?;
            out.link_sent = found
                .into_iter()
                .filter_map(|(id, at)| {
                    Some((id?, weldsuite_events::iso_timestamp(at.assume_utc())))
                })
                .collect();
        }
        Ok(out)
    }
}

/// The soonest expected date of an open purchase order, by product.
pub(crate) async fn expected(
    db: &PgPool,
    product_ids: &[String],
) -> Result<HashMap<String, String>, DbErr> {
    use sea_orm::QueryTrait;
    let open = purchase_orders::Entity::find()
        .select_only()
        .columns([purchase_orders::Column::Id])
        .filter(purchase_orders::Column::DeletedAt.is_null())
        .filter(purchase_orders::Column::ExpectedDate.is_not_null())
        .filter(purchase_orders::Column::Status.is_not_in([
            "draft",
            "received",
            "cancelled",
            "closed",
        ]))
        .into_query();
    let lines: Vec<(Option<String>, String)> = purchase_order_items::Entity::find()
        .select_only()
        .column(purchase_order_items::Column::ProductId)
        .column(purchase_order_items::Column::PurchaseOrderId)
        .filter(purchase_order_items::Column::ProductId.is_in(product_ids.to_vec()))
        .filter(purchase_order_items::Column::PurchaseOrderId.in_subquery(open))
        .into_tuple()
        .all(&orm(db))
        .await?;
    let orders: Vec<String> = lines.iter().map(|(_, order)| order.clone()).collect();
    if orders.is_empty() {
        return Ok(HashMap::new());
    }
    let dates: HashMap<String, Option<PrimitiveDateTime>> = purchase_orders::Entity::find()
        .select_only()
        .columns([
            purchase_orders::Column::Id,
            purchase_orders::Column::ExpectedDate,
        ])
        .filter(purchase_orders::Column::Id.is_in(orders))
        .into_tuple::<(String, Option<PrimitiveDateTime>)>()
        .all(&orm(db))
        .await?
        .into_iter()
        .collect();
    let mut out: HashMap<String, String> = HashMap::new();
    for (product, order) in lines {
        let (Some(product), Some(Some(date))) = (product, dates.get(&order)) else {
            continue;
        };
        let date = date.date().to_string();
        out.entry(product)
            .and_modify(|known| {
                if date < *known {
                    known.clone_from(&date);
                }
            })
            .or_insert(date);
    }
    Ok(out)
}
