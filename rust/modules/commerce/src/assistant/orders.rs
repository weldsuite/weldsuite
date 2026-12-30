//! `GET /orders` and `/orders/counts`: what happens now with each order.
//!
//! One statement ([`SQL`]) decides it, so the list filters, counts and pages
//! in the database and the questions are the same rows. Heavy lookups (stock,
//! pick lists) are only made for orders that are not finished.

use std::sync::Arc;

use axum::Router;
use axum::extract::RawQuery;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use sea_orm::DbErr;
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_catalogs::permission_keys::ORDERS_READ;
use weldsuite_core_domain::app_assistant::{self, Answer};
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::{Data, contains_pattern as like};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use super::APP;
use crate::{Caller, CommerceState, Refusal, internal};

const LIMIT: i64 = 25;
const MAX_LIMIT: i64 = 100;

/// The classification of every live order.
///
/// `$1` one order (or null), `$2` orders whose address a person handled,
/// `$3` order lines a person handled, `$4` `order:product` stock handled,
/// `$5` question ids not to ask now, `$6` view, `$7` search pattern,
/// `$8` cursor order id, `$9` limit, `$10` oldest first.
///
/// The address rule is fixed per country: a street, a city and a country are
/// needed; a house number in NL, BE, DE, FR, LU and AT; the postal code
/// format of the common EU countries. It never claims an address does not
/// exist.
pub(crate) const SQL: &str = r"
with base as (
  select o.id, o.order_number, o.created_at, o.customer_name, o.customer_email,
         coalesce(o.total, 0)::float8 as total, coalesce(o.currency, 'EUR') as currency,
         o.source, o.channel_id, o.counterparty_id, o.payment_method,
         o.external_order_id, o.shipping_carrier, o.tracking_url,
         o.shipped_at, o.delivered_at, o.status,
         coalesce(o.payment_status, 'pending') as payment_status,
         coalesce(o.fulfillment_status, '') as fulfillment_status,
         o.approval_status,
         case when jsonb_typeof(o.shipping_address) = 'object' then o.shipping_address
              when jsonb_typeof(o.billing_address) = 'object' then o.billing_address end as address,
         (o.status in ('cancelled', 'completed') or o.delivered_at is not null
          or o.shipped_at is not null or coalesce(o.payment_status, '') = 'refunded'
          or coalesce(o.fulfillment_status, '') in ('shipped', 'fulfilled')) as finished
  from orders o
  where o.deleted_at is null and ($1::text is null or o.id = $1)
),
facts as (
  select b.*, pick.status as pick_status, unknown.id as unknown_item,
         short.product_id as stock_product, short.variant_id as stock_variant,
         short.needed as stock_needed, short.free as stock_free,
         case
           when b.finished then null
           when not exists (select 1 from order_items i where i.order_id = b.id
                            and coalesce(i.requires_shipping, 1) <> 0) then null
           when b.address is null then
             case when b.source = 'storefront' or coalesce(b.external_order_id, '') <> ''
                  then 'no_street' end
           else (select case
               when a.country = '' then 'no_country'
               when a.street = '' then 'no_street'
               when a.country in ('NL', 'BE', 'DE', 'FR', 'LU', 'AT')
                    and (a.street || ' ' || a.extra) !~ '[0-9]' then 'no_house_number'
               when a.city = '' then 'no_city'
               when a.postal = '' and a.country in
                    ('NL', 'BE', 'DE', 'FR', 'LU', 'AT', 'DK', 'ES', 'IT', 'PT', 'PL', 'SE', 'FI', 'CZ', 'SK')
                    then 'no_postal_code'
               when a.postal <> '' and not (case a.country
                    when 'NL' then a.postal ~ '^[1-9][0-9]{3} ?[A-Za-z]{2}$'
                    when 'BE' then a.postal ~ '^[0-9]{4}$'
                    when 'DK' then a.postal ~ '^[0-9]{4}$'
                    when 'AT' then a.postal ~ '^[0-9]{4}$'
                    when 'LU' then a.postal ~ '^(L-)?[0-9]{4}$'
                    when 'DE' then a.postal ~ '^[0-9]{5}$'
                    when 'FR' then a.postal ~ '^[0-9]{5}$'
                    when 'ES' then a.postal ~ '^[0-9]{5}$'
                    when 'IT' then a.postal ~ '^[0-9]{5}$'
                    when 'FI' then a.postal ~ '^[0-9]{5}$'
                    when 'PT' then a.postal ~ '^[0-9]{4}-?[0-9]{3}$'
                    when 'PL' then a.postal ~ '^[0-9]{2}-?[0-9]{3}$'
                    when 'SE' then a.postal ~ '^[0-9]{3} ?[0-9]{2}$'
                    when 'CZ' then a.postal ~ '^[0-9]{3} ?[0-9]{2}$'
                    when 'SK' then a.postal ~ '^[0-9]{3} ?[0-9]{2}$'
                    else true end) then 'postal_code_format'
             end
             from (select
               upper(trim(coalesce(b.address->>'countryCode', b.address->>'country', ''))) as country,
               trim(coalesce(b.address->>'address1', b.address->>'line1', b.address->>'street', '')) as street,
               trim(concat_ws(' ', b.address->>'address2', b.address->>'houseNumber', b.address->>'line2')) as extra,
               trim(coalesce(b.address->>'city', '')) as city,
               trim(coalesce(b.address->>'postalCode', b.address->>'postal_code', b.address->>'zip', '')) as postal
             ) a)
         end as address_problem
  from base b
  left join lateral (
    select pl.status from pick_list_items pli join pick_lists pl on pl.id = pli.pick_list_id
    where not b.finished and pli.order_id = b.id and pl.deleted_at is null and pl.status <> 'cancelled'
    order by pl.created_at desc limit 1
  ) pick on true
  left join lateral (
    select i.id from order_items i
    where not b.finished and coalesce(b.external_order_id, '') <> '' and i.order_id = b.id
      and i.product_id is null and coalesce(i.requires_shipping, 1) <> 0 and not (i.id = any($3))
    order by i.created_at, i.id limit 1
  ) unknown on true
  left join lateral (
    select n.product_id, n.variant_id, n.needed, coalesce(stock.free, v.inventory_quantity, p.inventory_quantity) as free
    from (
      select i.product_id, i.variant_id,
             sum(i.quantity - coalesce(i.fulfilled_quantity, 0))::int8 as needed
      from order_items i
      where not b.finished and i.order_id = b.id and i.product_id is not null
        and coalesce(i.requires_shipping, 1) <> 0
      group by i.product_id, i.variant_id
    ) n
    join products p on p.id = n.product_id and p.deleted_at is null
    left join product_variants v on v.id = n.variant_id
    left join lateral (
      select sum(coalesce(inv.quantity_available,
                          inv.quantity_on_hand - coalesce(inv.quantity_allocated, 0)))::int4 as free
      from inventory inv
      where inv.product_id = n.product_id and inv.deleted_at is null
        and not coalesce(inv.is_quarantined, false)
        and (n.variant_id is null or inv.variant_id = n.variant_id)
    ) stock on true
    where coalesce(v.track_inventory, p.track_inventory, false)
      and not coalesce(v.allow_backorder, p.allow_backorder, false)
      and n.needed > coalesce(stock.free, v.inventory_quantity, p.inventory_quantity)
      and not ((b.id || ':' || n.product_id) = any($4))
    order by n.product_id limit 1
  ) short on true
),
coded as (
  select f.*,
    case
      when f.status = 'cancelled' or f.approval_status = 'rejected' then 'cancelled'
      when f.payment_status = 'refunded' then 'refunded'
      when f.delivered_at is not null then 'delivered'
      when f.status = 'completed' then 'done'
      when f.shipped_at is not null or f.fulfillment_status in ('shipped', 'fulfilled')
           or f.pick_status = 'shipped' then 'shipped'
      when f.approval_status = 'pending' then 'waits_approval'
      when f.payment_status = 'failed' then 'payment_failed'
      when f.payment_status = 'pending' and f.payment_method = 'mollie' then 'waits_payment'
      when f.pick_status in ('packed', 'completed') then 'packing'
      when f.pick_status is not null then 'picking'
      when f.unknown_item is not null then 'unknown_product'
      when f.address_problem is not null and not (f.id = any($2)) then 'waits_address'
      when f.stock_product is not null then 'waits_stock'
      else 'ready_to_pick'
    end as code
  from facts f
),
asked as (
  select c.*,
    case c.code
      when 'waits_approval' then 'approval:' || c.id
      when 'waits_address' then 'address:' || c.id
      when 'payment_failed' then 'payment:' || c.id
      when 'unknown_product' then 'product:' || c.unknown_item
      when 'waits_stock' then 'stock:' || c.id || ':' || c.stock_product
    end as question
  from coded c
),
rows as (
  select a.*, (a.question is not null and not (a.question = any($5))) as waits,
         a.code not in ('cancelled', 'refunded', 'delivered', 'done', 'shipped') as open
  from asked a
)
";

const PAGE: &str = r#"
select jsonb_build_object(
  'id', r.id, 'orderNumber', r.order_number, 'customerName', r.customer_name,
  'customerEmail', r.customer_email, 'total', r.total, 'currency', r.currency,
  'createdAt', to_char(r.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'source', r.source, 'channelName', ch.name, 'city', r.address->>'city',
  'business', coalesce(pa.company_id is not null, false), 'companyId', pa.company_id,
  'counterpartyId', r.counterparty_id,
  'code', r.code, 'waits', r.waits, 'question', r.question,
  'unknownItem', r.unknown_item, 'addressProblem', r.address_problem, 'address', r.address,
  'stockProduct', r.stock_product, 'stockVariant', r.stock_variant,
  'stockNeeded', r.stock_needed, 'stockFree', r.stock_free,
  'carrier', r.shipping_carrier, 'trackingUrl', r.tracking_url,
  'shippedAt', to_char(r.shipped_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'deliveredAt', to_char(r.delivered_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
)
from rows r
left join commerce_channels ch on ch.id = r.channel_id
left join parties pa on pa.id = r.counterparty_id
where ($6::text = 'all'
       or ($6 = 'open' and r.open)
       or ($6 = 'waiting' and r.waits)
       or ($6 = 'done' and not r.open))
  and ($7::text is null or r.order_number ilike $7 or r.customer_name ilike $7 or r.customer_email ilike $7)
  and ($8::text is null or (r.created_at, r.id) <
       (select o.created_at, o.id from orders o where o.id = $8))
order by case when $10 then r.created_at end asc, r.created_at desc, r.id desc
limit $9
"#;

const COUNTS: &str = r"
select jsonb_build_object('open', count(*) filter (where r.open),
                          'waiting', count(*) filter (where r.waits),
                          'goingOut', count(*) filter (where r.code in ('ready_to_pick', 'picking', 'packing')))
from rows r
where ($6::text is null and $7::text is null and $8::text is null and $9::int8 is null and $10::bool is not null)
";

/// What people said about orders: what they took care of, and what waits.
#[derive(Debug, Default)]
pub(crate) struct Answered {
    handled_address: Vec<String>,
    handled_item: Vec<String>,
    handled_stock: Vec<String>,
    snoozed: Vec<String>,
}

impl Answered {
    pub(crate) async fn load(db: &PgPool) -> Result<Self, DbErr> {
        let answers = app_assistant::answered(&orm(db), APP, OffsetDateTime::now_utc()).await?;
        Ok(Self::of(answers))
    }

    fn of(answers: std::collections::HashMap<String, Answer>) -> Self {
        let mut out = Self::default();
        for (question, answer) in answers {
            let Some((kind, rest)) = question.split_once(':') else {
                continue;
            };
            match (kind, answer.how.as_str()) {
                ("address", "handled") => out.handled_address.push(rest.to_owned()),
                ("product", "handled") => out.handled_item.push(rest.to_owned()),
                ("stock", "handled") => out.handled_stock.push(rest.to_owned()),
                _ => out.snoozed.push(question),
            }
        }
        out
    }
}

/// Which rows.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Filter<'a> {
    pub(crate) order_id: Option<&'a str>,
    /// `open`, `waiting`, `done` or `all`.
    pub(crate) view: &'a str,
    pub(crate) search: Option<&'a str>,
    pub(crate) cursor: Option<&'a str>,
    pub(crate) limit: i64,
    pub(crate) oldest_first: bool,
}

fn statement(tail: &str) -> String {
    format!("{SQL}{tail}")
}

/// The orders that pass `filter`, classified.
pub(crate) async fn rows(
    db: &PgPool,
    answered: &Answered,
    filter: Filter<'_>,
) -> Result<Vec<Value>, sqlx::Error> {
    #[allow(
        clippy::disallowed_methods,
        reason = "one classification over orders, stock and pick lists, filtered and paged in the database"
    )]
    sqlx::query_scalar(sqlx::AssertSqlSafe(statement(PAGE)))
        .bind(filter.order_id)
        .bind(&answered.handled_address)
        .bind(&answered.handled_item)
        .bind(&answered.handled_stock)
        .bind(&answered.snoozed)
        .bind(if filter.view.is_empty() {
            "all"
        } else {
            filter.view
        })
        .bind(filter.search.map(like))
        .bind(filter.cursor)
        .bind(filter.limit)
        .bind(filter.oldest_first)
        .fetch_all(db)
        .await
}

#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Counts {
    pub(crate) open: i64,
    pub(crate) waiting: i64,
    /// Ready to pick, being picked or packed: they go on by themselves.
    pub(crate) going_out: i64,
}

pub(crate) async fn counts(db: &PgPool, answered: &Answered) -> Result<Counts, sqlx::Error> {
    #[allow(
        clippy::disallowed_methods,
        reason = "the same classification as the list, counted"
    )]
    let value: Value = sqlx::query_scalar(sqlx::AssertSqlSafe(statement(COUNTS)))
        .bind(None::<&str>)
        .bind(&answered.handled_address)
        .bind(&answered.handled_item)
        .bind(&answered.handled_stock)
        .bind(&answered.snoozed)
        .bind(None::<&str>)
        .bind(None::<&str>)
        .bind(None::<&str>)
        .bind(None::<i64>)
        .bind(false)
        .fetch_one(db)
        .await?;
    let of = |key: &str| value[key].as_i64().unwrap_or(0);
    Ok(Counts {
        open: of("open"),
        waiting: of("waiting"),
        going_out: of("goingOut"),
    })
}

/// The contract's `OrderNowRow`.
pub(crate) fn present(row: &Value, facts: &Extra) -> Value {
    let code = row["code"].as_str().unwrap_or_default();
    let id = row["id"].as_str().unwrap_or_default();
    let now = match code {
        "waits_payment" => json!({ "code": code, "since": row["createdAt"] }),
        "payment_failed" => json!({ "code": code, "linkSentAt": facts.link_sent.get(id) }),
        "waits_stock" => json!({
            "code": code,
            "itemName": facts.name(row["stockProduct"].as_str()),
            "expectedOn": facts.expected.get(row["stockProduct"].as_str().unwrap_or_default()),
        }),
        "unknown_product" => json!({
            "code": code,
            "itemName": facts.items.get(row["unknownItem"].as_str().unwrap_or_default())
                .map(|item| item.name.clone()),
        }),
        "picking" => json!({ "code": code, "round": Value::Null }),
        "shipped" => json!({
            "code": code, "carrier": row["carrier"], "trackingUrl": row["trackingUrl"],
            "at": row["shippedAt"],
        }),
        "delivered" => json!({ "code": code, "at": row["deliveredAt"] }),
        _ => json!({ "code": code }),
    };
    json!({
        "id": row["id"],
        "orderNumber": row["orderNumber"],
        "customerName": row["customerName"],
        "city": row["city"],
        "business": row["business"],
        "channelName": row["channelName"],
        "source": row["source"],
        "total": row["total"],
        "currency": row["currency"],
        "createdAt": row["createdAt"],
        "now": now,
        "waits": row["waits"],
    })
}

mod extra;
pub(crate) use extra::{Extra, Item};

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<CommerceState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/orders",
            get(list).route_layer(gate.require([ORDERS_READ])),
        )
        .route(
            "/orders/counts",
            get(count).route_layer(gate.require([ORDERS_READ])),
        )
}

async fn list(caller: Caller, RawQuery(query): RawQuery) -> Response {
    const FAILED: &str = "Failed to fetch orders";
    let fields = weldsuite_kit::validation::query_values(query.as_deref());
    let text = |key: &str| {
        fields
            .get(key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
    };
    let view = text("view")
        .filter(|view| matches!(*view, "open" | "waiting" | "done" | "all"))
        .unwrap_or("open");
    let limit = text("limit")
        .and_then(|l| l.parse().ok())
        .unwrap_or(LIMIT)
        .clamp(1, MAX_LIMIT);
    let result = async {
        let answered = Answered::load(&caller.db).await?;
        let mut found = rows(
            &caller.db,
            &answered,
            Filter {
                view,
                search: text("search"),
                cursor: text("cursor"),
                limit: limit + 1,
                ..Filter::default()
            },
        )
        .await?;
        let more = i64::try_from(found.len()).unwrap_or(i64::MAX) > limit;
        found.truncate(usize::try_from(limit).unwrap_or(usize::MAX));
        let extra = Extra::load(&caller.db, &found).await?;
        let Counts { open, waiting, .. } = counts(&caller.db, &answered).await?;
        let total = match view {
            "waiting" => waiting,
            "open" => open,
            _ => i64::try_from(found.len()).unwrap_or(i64::MAX),
        };
        let cursor = more
            .then(|| found.last().and_then(|row| row["id"].as_str()))
            .flatten()
            .map(str::to_owned);
        let data: Vec<Value> = found.iter().map(|row| present(row, &extra)).collect();
        Ok::<_, Refusal>(json!({
            "data": data,
            "pagination": { "totalCount": total, "hasMore": more, "cursor": cursor },
        }))
    }
    .await;
    match result {
        Ok(body) => axum::Json(body).into_response(),
        Err(refusal) => refusal.respond(FAILED),
    }
}

async fn count(caller: Caller) -> Response {
    const FAILED: &str = "Failed to fetch orders";
    let result = async {
        let answered = Answered::load(&caller.db).await?;
        Ok::<_, Refusal>(counts(&caller.db, &answered).await?)
    }
    .await;
    match result {
        Ok(Counts { open, waiting, .. }) => {
            Data(json!({ "open": open, "waiting": waiting })).into_response()
        }
        Err(Refusal::Database(error)) => internal(&error, FAILED),
        Err(refusal) => refusal.respond(FAILED),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_skip_what_was_handled_and_only_hide_what_waits() {
        let answer = |how: &str| Answer {
            how: how.to_owned(),
            until: None,
        };
        let answered = Answered::of(
            [
                ("address:ord_1".to_owned(), answer("handled")),
                ("payment:ord_2".to_owned(), answer("wait")),
                ("stock:ord_3:prod_1".to_owned(), answer("handled")),
                ("product:oi_1".to_owned(), answer("handled")),
            ]
            .into(),
        );
        assert_eq!(answered.handled_address, ["ord_1"]);
        assert_eq!(answered.handled_stock, ["ord_3:prod_1"]);
        assert_eq!(answered.handled_item, ["oi_1"]);
        assert_eq!(answered.snoozed, ["payment:ord_2"]);
    }
}
