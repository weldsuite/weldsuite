//! `GET /today`: what needs a person, from the same rows the other screens
//! read. A section the caller may not read is `null`.

use std::sync::Arc;

use axum::Router;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use time::Duration;
use weldsuite_catalogs::permission_keys::{DISCOUNTS_READ, ORDERS_READ, PRODUCTS_READ};
use weldsuite_db::orm;
use weldsuite_kit::{ApiError, Data};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{commerce_channels, products};

use super::sales::{Shop, against, last_monday};
use super::{done, new_products, offers, orders, products as help, questions};
use crate::{Caller, CommerceState, Refusal};

/// The done lines shown on Today.
const LATEST: u64 = 3;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<CommerceState>
where
    Q: PermissionQueries + 'static,
{
    Router::new().route("/today", get(today).route_layer(gate.resolve()))
}

/// Yesterday against the same weekday of the four weeks before, and last week
/// against the four before it. Without that much history there is no usual.
async fn sold(caller: &Caller) -> Result<(Value, Value), Refusal> {
    let shop = Shop::load(&caller.db).await?;
    let daily = shop.daily(&caller.db, 49).await?;
    let first = shop.first_order(&caller.db).await?;
    let yesterday = shop.today - Duration::days(1);
    let (orders, revenue) = daily.on(yesterday);
    let weekdays: Vec<f64> = (1..=4)
        .map(|n| daily.on(yesterday - Duration::weeks(n)).1)
        .collect();
    let usual = weekdays.iter().sum::<f64>() / 4.0;
    let known = first.is_some_and(|first| first <= yesterday - Duration::weeks(4));
    let usual = (known && usual > 0.0).then(|| against(revenue, usual));

    let monday = last_monday(shop.today);
    let weeks: f64 = (1..=4)
        .map(|n| daily.week(monday - Duration::weeks(n)).1)
        .sum::<f64>()
        / 4.0;
    let known = first.is_some_and(|first| first <= monday - Duration::weeks(4));
    let last_week = (known && weeks > 0.0).then(|| against(daily.week(monday).1, weeks));
    Ok((
        json!({
            "revenue": (revenue * 100.0).round() / 100.0,
            "orders": orders,
            "currency": shop.currency,
            "usual": usual,
        }),
        json!(last_week),
    ))
}

async fn waiting(caller: &Caller) -> Result<Value, Refusal> {
    let answered = orders::Answered::load(&caller.db).await?;
    let counts = orders::counts(&caller.db, &answered).await?;
    let first = if counts.waiting > 0 {
        questions::waiting(caller, &answered, 1).await?.pop()
    } else {
        None
    };
    Ok(json!({ "waiting": counts.waiting, "goingOut": counts.going_out, "first": first }))
}

async fn empty(caller: &Caller) -> Result<bool, Refusal> {
    let conn = orm(&caller.db);
    let product: Option<String> = products::Entity::find()
        .select_only()
        .column(products::Column::Id)
        .filter(products::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&conn)
        .await?;
    if product.is_some() {
        return Ok(false);
    }
    let channel: Option<String> = commerce_channels::Entity::find()
        .select_only()
        .column(commerce_channels::Column::Id)
        .filter(commerce_channels::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&conn)
        .await?;
    Ok(channel.is_none())
}

async fn read(caller: &Caller) -> Result<Value, Refusal> {
    let may = |key: &str| caller.permissions.has_any(&[key]);
    let (orders_read, products_read) = (may(ORDERS_READ), may(PRODUCTS_READ));
    if !orders_read && !products_read {
        return Err(Refusal::from(ApiError::forbidden()));
    }
    let (mut yesterday, mut last_week, mut waits) = (Value::Null, Value::Null, Value::Null);
    let mut done = json!({ "count": 0, "latest": [] });
    if orders_read {
        (yesterday, last_week) = sold(caller).await?;
        waits = waiting(caller).await?;
        let (latest, _, count) = done::page(&caller.db, None, LATEST).await?;
        done = json!({ "count": count, "latest": latest });
    }
    let (mut new, mut offer, mut better) = (Value::Null, Value::Null, Value::Null);
    if products_read {
        if let Some(batch) = new_products::batches(&caller.db).await?.into_iter().next() {
            new = json!({ "count": batch["count"], "source": batch["source"], "batchId": batch["id"] });
        }
        better = json!({ "couldDoBetter": help::summed(&caller.db, None).await?.better });
        if may(DISCOUNTS_READ) {
            let ideas = offers::ideas(&caller.db).await?;
            if let Some(first) = ideas.first() {
                offer = json!({ "count": ideas.len(), "first": first.row() });
            }
        }
    }
    Ok(json!({
        "yesterday": yesterday,
        "lastWeek": last_week,
        "orders": waits,
        "newProducts": new,
        "offer": offer,
        "products": better,
        "done": done,
        "empty": empty(caller).await?,
    }))
}

async fn today(caller: Caller) -> Response {
    const FAILED: &str = "Failed to fetch today";
    match read(&caller).await {
        Ok(data) => Data(data).into_response(),
        Err(refusal) => refusal.respond(FAILED),
    }
}
