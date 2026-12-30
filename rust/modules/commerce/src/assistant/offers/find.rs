//! Which products an offer would help, and what each choice earns.

use std::collections::{HashMap, HashSet};

use serde_json::{Value, json};
use time::{Date, Duration, OffsetDateTime};
use weldsuite_commerce_domain::money::{Cents, div_round, percent_of};
use weldsuite_core_domain::app_assistant;
use weldsuite_db::{PgPool, orm};

use crate::Refusal;
use crate::assistant::catalog::{self, Sellable};
use crate::assistant::money_basis::Basis;
use crate::assistant::rules::as_number;
use crate::assistant::{APP, currency, date_of};

/// Stock that expires within this many days needs an offer if it won't sell.
const EXPIRY_DAYS: i64 = 60;
/// Nothing sold in this many days: it stands still.
const STILL_DAYS: i64 = 90;
/// More days of stock than this is too much.
const COVER_DAYS: f64 = 180.0;
/// How long an offer runs when nothing expires.
const OFFER_DAYS: i64 = 30;
/// The discount tried when an earlier one on the product does not say.
const PERCENT: u32 = 20;
/// The most products looked at, those with the most stock first.
const PRODUCTS: i64 = 500;

/// Active products with tracked stock and what was sold of them.
const SQL: &str = r"
with stock as (
  select p.id,
         coalesce((select sum(coalesce(i.quantity_available,
                                       i.quantity_on_hand - coalesce(i.quantity_allocated, 0)))
                   from inventory i where i.product_id = p.id and i.deleted_at is null
                     and not coalesce(i.is_quarantined, false)),
                  p.inventory_quantity)::int8 as units,
         (select min(i.expiry_date)::date from inventory i
           where i.product_id = p.id and i.deleted_at is null and i.quantity_on_hand > 0
             and i.expiry_date >= now() and not coalesce(i.is_quarantined, false)) as expiry
  from products p
  where p.deleted_at is null and p.status = 'active' and coalesce(p.track_inventory, false)
    and p.price > 0
)
select jsonb_build_object(
  'id', p.id, 'units', s.units, 'expiry', s.expiry,
  'price', (p.price * 100)::int8, 'cost', (p.cost_price * 100)::int8, 'vat', p.vat_category,
  'created', p.created_at::date,
  'sold', coalesce((select sum(i.quantity) from order_items i join orders o on o.id = i.order_id
                    where i.product_id = p.id and o.deleted_at is null and o.status <> all($1)
                      and coalesce(o.payment_status, '') <> 'refunded'
                      and o.created_at >= now() - interval '90 days'), 0)::int8
)
from stock s join products p on p.id = s.id
where s.units > 0
order by s.units desc, p.id
limit $2
";

/// The percentage discounts on single products, with what was sold with them.
const EARLIER: &str = r"
select jsonb_build_object(
  'product', pid.value, 'name', coalesce(d.code, d.name), 'percent', d.value::float8,
  'running', d.status = 'active' and d.deleted_at is null and (d.ends_at is null or d.ends_at >= now()),
  'times', (select count(*) from discount_redemptions r where r.discount_id = d.id),
  'units', (select coalesce(sum(i.quantity), 0) from discount_redemptions r
              join order_items i on i.order_id = r.order_id
              join orders o on o.id = r.order_id
             where r.discount_id = d.id and i.product_id = pid.value and o.status <> all($1)),
  'days', greatest(1, (least(coalesce(d.ends_at, now()), now())::date
                       - coalesce(d.starts_at, d.created_at)::date) + 1)
)
from discounts d
cross join lateral jsonb_array_elements_text(
  case when jsonb_typeof(d.product_ids::jsonb) = 'array' then d.product_ids::jsonb else '[]'::jsonb end) pid
where d.applies_to = 'products' and d.type = 'percentage' and pid.value = any($2)
order by d.created_at desc
";

#[derive(Debug, Clone)]
pub(crate) struct Earlier {
    percent: u32,
    times: i64,
    name: String,
    /// Units a day while it ran.
    per_day: f64,
}

/// One product an offer would help.
#[derive(Debug, Clone)]
pub(crate) struct Idea {
    pub(crate) item: Sellable,
    reason: &'static str,
    units: i64,
    left_over: i64,
    until: Date,
    days: i64,
    per_day: f64,
    price: Cents,
    /// Without VAT; the price itself when the rate is not known.
    ex_vat: Option<Cents>,
    cost: Option<Cents>,
    currency: String,
    earlier: Option<Earlier>,
}

#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_precision_loss,
    reason = "stock counts"
)]
fn over(days: i64, per_day: f64) -> i64 {
    (per_day * days as f64).floor() as i64
}

/// Why a product wants an offer, if it does, and until when.
#[allow(clippy::cast_precision_loss, reason = "stock counts")]
fn reason(
    units: i64,
    sold90: i64,
    age_days: i64,
    expiry: Option<Date>,
    today: Date,
) -> Option<(&'static str, Date)> {
    let per_day = sold90 as f64 / STILL_DAYS as f64;
    let later = today + Duration::days(OFFER_DAYS);
    if let Some(expiry) = expiry {
        let days = (expiry - today).whole_days();
        if (1..=EXPIRY_DAYS).contains(&days) && units > over(days, per_day) {
            return Some(("expires", expiry));
        }
    }
    if sold90 == 0 && age_days > STILL_DAYS {
        return Some(("stands_still", later));
    }
    (per_day > 0.0 && units as f64 / per_day > COVER_DAYS).then_some(("too_much", later))
}

impl Idea {
    pub(crate) fn row(&self) -> Value {
        json!({
            "id": self.item.product_id,
            "item": self.item.json(),
            "reason": self.reason,
            "units": self.units,
            "leftOver": self.left_over,
            "until": self.until.to_string(),
        })
    }

    /// What selling `sold` units at `percent` off earns: the sales without
    /// VAT, less the cost of every unit in stock.
    fn earned(&self, sold: i64, percent: u32) -> Option<f64> {
        let ex_vat = self.ex_vat?;
        let unit = ex_vat - percent_of(ex_vat, Cents::from(percent) * 100);
        let cost = self.cost.unwrap_or(0) * Cents::from(self.units);
        Some(as_number(unit * Cents::from(sold) - cost))
    }

    pub(crate) fn full(&self) -> Value {
        let percent = self.earlier.as_ref().map_or(PERCENT, |e| e.percent);
        let nothing = over(self.days, self.per_day).clamp(0, self.units);
        // With an earlier discount: how it did. Without one nobody knows, so
        // the option shows what selling out would earn and needs per day.
        let discounted = self.earlier.as_ref().map_or(self.units, |e| {
            over(self.days, e.per_day.max(self.per_day)).clamp(0, self.units)
        });
        let none_earns = self.earned(nothing, 0);
        let discount_earns = self.earned(discounted, percent);
        let measured = self.earlier.is_some() && none_earns.is_some() && discount_earns.is_some();
        let discount_wins = discount_earns > none_earns;
        let option = |code: &str, percent: u32, sold: i64, earned: Option<f64>, best: bool| {
            json!({
                "code": code,
                "percent": percent,
                "sold": sold,
                "leftOver": self.units - sold,
                "unitPrice": as_number(self.price - percent_of(self.price, Cents::from(percent) * 100)),
                "earned": earned,
                "best": best,
            })
        };
        #[allow(clippy::cast_precision_loss, reason = "stock counts")]
        let needed = (self.units as f64 / self.days.max(1) as f64 * 100.0).ceil() / 100.0;
        let mut out = self.row();
        let more = json!({
            "currency": self.currency,
            "price": as_number(self.price),
            "cost": self.cost.map(as_number),
            "perDay": (self.per_day * 100.0).round() / 100.0,
            "neededPerDay": needed,
            "earlier": self.earlier.as_ref().map(|e| json!({
                "percent": e.percent, "times": e.times, "name": e.name,
            })),
            "options": [
                option("nothing", 0, nothing, none_earns, measured && !discount_wins),
                option("discount", percent, discounted, discount_earns, measured && discount_wins),
            ],
        });
        if let (Some(into), Value::Object(more)) = (out.as_object_mut(), more) {
            into.extend(more);
        }
        out
    }
}

/// The products an offer would help: what expires first, then what ties up
/// the most money.
#[allow(
    clippy::too_many_lines,
    reason = "one pass from input to answer, in order"
)]
pub(crate) async fn ideas(db: &PgPool) -> Result<Vec<Idea>, Refusal> {
    let not_a_sale: Vec<String> = weldsuite_commerce_domain::analytics::NOT_A_SALE
        .iter()
        .map(|s| (*s).to_owned())
        .collect();
    #[allow(
        clippy::disallowed_methods,
        reason = "stock, expiry and units sold per product in one statement"
    )]
    let rows: Vec<Value> = sqlx::query_scalar(SQL)
        .bind(&not_a_sale)
        .bind(PRODUCTS)
        .fetch_all(db)
        .await?;
    let today = OffsetDateTime::now_utc().date();
    let dismissed = app_assistant::answered(&orm(db), APP, OffsetDateTime::now_utc()).await?;
    let candidates: Vec<(&Value, &str, Date)> = rows
        .iter()
        .filter_map(|row| {
            let id = row["id"].as_str()?;
            if dismissed.contains_key(&format!("offer:{id}")) {
                return None;
            }
            let age = date_of(row["created"].as_str()?).map(|d| (today - d).whole_days())?;
            let expiry = row["expiry"].as_str().and_then(date_of);
            let (why, until) = reason(
                row["units"].as_i64()?,
                row["sold"].as_i64().unwrap_or(0),
                age,
                expiry,
                today,
            )?;
            Some((row, why, until))
        })
        .collect();
    if candidates.is_empty() {
        return Ok(Vec::new());
    }
    let ids: Vec<String> = candidates
        .iter()
        .filter_map(|(row, _, _)| row["id"].as_str().map(str::to_owned))
        .collect();
    #[allow(
        clippy::disallowed_methods,
        reason = "earlier discounts per product from a JSON list of ids"
    )]
    let discounts: Vec<Value> = sqlx::query_scalar(EARLIER)
        .bind(&not_a_sale)
        .bind(&ids)
        .fetch_all(db)
        .await?;
    let mut running: HashSet<String> = HashSet::new();
    let mut earlier: HashMap<String, Earlier> = HashMap::new();
    for row in &discounts {
        let Some(product) = row["product"].as_str() else {
            continue;
        };
        if row["running"] == true {
            running.insert(product.to_owned());
        }
        let times = row["times"].as_i64().unwrap_or(0);
        #[allow(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "1 to 100"
        )]
        let percent = row["percent"].as_f64().unwrap_or(0.0).round() as u32;
        if times > 0 && (1..100).contains(&percent) {
            #[allow(clippy::cast_precision_loss, reason = "stock counts")]
            let per_day = row["units"].as_i64().unwrap_or(0) as f64
                / row["days"].as_i64().unwrap_or(1).max(1) as f64;
            earlier.entry(product.to_owned()).or_insert(Earlier {
                percent,
                times,
                name: row["name"].as_str().unwrap_or_default().to_owned(),
                per_day,
            });
        }
    }
    let basis = Basis::load(db).await?;
    let items = catalog::by_ids(db, &ids).await?;
    let currency = currency(db).await?;
    let mut out: Vec<Idea> = candidates
        .into_iter()
        .filter_map(|(row, why, until)| {
            let id = row["id"].as_str()?.to_owned();
            if running.contains(&id) {
                return None;
            }
            let item = items.get(&(id.clone(), None)).cloned().or_else(|| {
                items
                    .values()
                    .find(|i| i.product_id == id)
                    .cloned()
                    .map(|i| Sellable {
                        variant_id: None,
                        ..i
                    })
            })?;
            let units = row["units"].as_i64()?;
            #[allow(clippy::cast_precision_loss, reason = "stock counts")]
            let per_day = row["sold"].as_i64().unwrap_or(0) as f64 / STILL_DAYS as f64;
            let days = (until - today).whole_days();
            let price = Cents::from(row["price"].as_i64()?);
            Some(Idea {
                item,
                reason: why,
                units,
                left_over: (units - over(days, per_day)).max(0),
                until,
                days,
                per_day,
                price,
                ex_vat: basis.without_vat(price, row["vat"].as_str().unwrap_or("standard")),
                cost: row["cost"].as_i64().filter(|c| *c > 0).map(Cents::from),
                currency: currency.clone(),
                earlier: earlier.remove(&id),
            })
        })
        .collect();
    out.sort_by_key(|idea| {
        (
            idea.reason != "expires",
            std::cmp::Reverse(div_round(Cents::from(idea.left_over) * idea.price, 1)),
        )
    });
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(text: &str) -> Date {
        date_of(text).expect("a date")
    }

    #[test]
    fn stock_wants_an_offer_when_it_expires_stands_still_or_is_too_much() {
        let today = day("2026-01-01");
        let soon = day("2026-01-31");
        assert_eq!(
            reason(100, 90, 200, Some(soon), today),
            Some(("expires", soon))
        );
        assert_eq!(reason(20, 90, 200, Some(soon), today), None);
        assert_eq!(
            reason(5, 0, 200, None, today).map(|r| r.0),
            Some("stands_still")
        );
        assert_eq!(reason(5, 0, 10, None, today), None);
        assert_eq!(
            reason(300, 90, 200, None, today).map(|r| r.0),
            Some("too_much")
        );
        assert_eq!(reason(90, 90, 200, None, today), None);
    }

    #[test]
    fn without_an_earlier_discount_neither_choice_is_called_best() {
        let idea = Idea {
            item: Sellable {
                product_id: "p".into(),
                variant_id: None,
                name: "Tea".into(),
                sku: None,
                image_url: None,
            },
            reason: "expires",
            units: 100,
            left_over: 70,
            until: day("2026-01-31"),
            days: 30,
            per_day: 1.0,
            price: 1000,
            ex_vat: Some(1000),
            cost: Some(400),
            currency: "EUR".into(),
            earlier: None,
        };
        let full = idea.full();
        assert_eq!(full["options"][0]["sold"], 30);
        assert_eq!(full["options"][0]["earned"], -100.0);
        assert_eq!(full["options"][1]["earned"], 400.0);
        assert_eq!(full["options"][0]["best"], false);
        assert_eq!(full["options"][1]["best"], false);
        assert_eq!(full["neededPerDay"], 3.34);
    }
}
