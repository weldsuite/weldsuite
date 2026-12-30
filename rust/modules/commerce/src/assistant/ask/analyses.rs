//! The analyses: each counts real rows and says which sentence fits.

use serde_json::{Value, json};
use time::Duration;
use weldsuite_db::PgPool;

use crate::Refusal;
use crate::assistant::money_basis::{Basis, margin};
use crate::assistant::sales::{Shop, last_monday};
use weldsuite_commerce_domain::money::Cents;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Analysis {
    LastWeek,
    PerChannel,
    RepeatCustomers,
    SellsTogether,
    Margins,
}

impl Analysis {
    pub(super) const ALL: [Self; 5] = [
        Self::LastWeek,
        Self::PerChannel,
        Self::RepeatCustomers,
        Self::SellsTogether,
        Self::Margins,
    ];

    pub(super) fn code(self) -> &'static str {
        match self {
            Self::LastWeek => "last_week",
            Self::PerChannel => "per_channel",
            Self::RepeatCustomers => "repeat_customers",
            Self::SellsTogether => "sells_together",
            Self::Margins => "margins",
        }
    }

    pub(super) fn parse(code: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|a| a.code() == code)
    }
}

#[derive(Debug)]
pub(super) struct Found {
    pub(super) analysis: Analysis,
    pub(super) finding: &'static str,
    pub(super) params: Value,
    pub(super) chart: Value,
    pub(super) figures: Vec<Value>,
    pub(super) rows: Vec<Value>,
}

impl Found {
    fn new(analysis: Analysis, finding: &'static str) -> Self {
        Self {
            analysis,
            finding,
            params: json!({}),
            chart: Value::Null,
            figures: Vec::new(),
            rows: Vec::new(),
        }
    }

    pub(super) fn answer(&self, explanation: Option<&str>) -> Value {
        let next: Vec<&str> = Analysis::ALL
            .iter()
            .filter(|a| **a != self.analysis)
            .take(3)
            .map(|a| a.code())
            .collect();
        json!({
            "analysis": self.analysis.code(),
            "finding": self.finding,
            "params": self.params,
            "chart": self.chart,
            "figures": self.figures,
            "rows": self.rows,
            "explanation": explanation,
            "next": next,
        })
    }
}

fn round(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

fn share(part: f64, whole: f64) -> i64 {
    if whole <= 0.0 {
        return 0;
    }
    #[allow(clippy::cast_possible_truncation, reason = "0 to 100")]
    let share = (part * 100.0 / whole).round() as i64;
    share
}

fn chart(currency: Option<&str>, unit: &str, points: Vec<Value>) -> Value {
    json!({ "kind": "bar", "unit": unit, "currency": currency, "points": Value::Array(points) })
}

fn figure(code: &str, value: &Value, unit: &str) -> Value {
    json!({ "code": code, "value": value, "unit": unit })
}

async fn last_week(db: &PgPool, shop: &Shop) -> Result<Found, Refusal> {
    let monday = last_monday(shop.today);
    let before = monday - Duration::days(7);
    let daily = shop.daily(db, 21).await?;
    let (orders, amount) = daily.week(monday);
    let (earlier_orders, earlier) = daily.week(before);
    let difference = round(amount - earlier);
    let finding = if orders == 0 && earlier_orders == 0 {
        "no_sales"
    } else if difference.abs() <= earlier * 0.05 {
        "same"
    } else if difference < 0.0 {
        "lower"
    } else {
        "higher"
    };
    let mut found = Found::new(Analysis::LastWeek, finding);
    // The finding says which way; the sentence shows the amount.
    found.params = json!({ "difference": difference.abs(), "currency": shop.currency });
    let days: Vec<_> = (0..14).map(|n| before + Duration::days(n)).collect();
    found.chart = chart(
        Some(&shop.currency),
        "money",
        days.iter()
            .map(|day| {
                json!({ "label": day.to_string(), "value": round(daily.on(*day).1), "marked": *day >= monday })
            })
            .collect(),
    );
    found.figures = vec![
        figure("sales", &json!(round(amount)), "money"),
        figure("sales_before", &json!(round(earlier)), "money"),
        figure("orders", &json!(orders), "orders"),
        figure("orders_before", &json!(earlier_orders), "orders"),
    ];
    found.rows = days[7..]
        .iter()
        .map(|day| {
            let (orders, amount) = daily.on(*day);
            json!({ "id": day.to_string(), "name": day.to_string(), "detail": null,
                    "values": [orders, round(amount)] })
        })
        .collect();
    Ok(found)
}

const CHANNELS: &str = r"
select jsonb_build_object('name', coalesce(c.name, nullif(s.source, ''), 'manual'),
                          'orders', count(*), 'amount', sum(s.amount))
from sales s left join commerce_channels c on c.id = s.channel_id
where s.day > ((now() at time zone $3))::date - $4::int4
group by coalesce(c.name, nullif(s.source, ''), 'manual')
order by sum(s.amount) desc
limit 20
";

async fn per_channel(db: &PgPool, shop: &Shop) -> Result<Found, Refusal> {
    let rows = shop.query(db, CHANNELS, 30).await?;
    let total: f64 = rows.iter().filter_map(|r| r["amount"].as_f64()).sum();
    let mut found = Found::new(Analysis::PerChannel, "no_sales");
    if total <= 0.0 {
        return Ok(found);
    }
    found.finding = "channel";
    let amount = |r: &Value| r["amount"].as_f64().unwrap_or(0.0);
    found.params = json!({
        "channel": rows[0]["name"],
        "share": share(amount(&rows[0]), total),
        "currency": shop.currency,
    });
    found.chart = chart(
        Some(&shop.currency),
        "money",
        rows.iter()
            .enumerate()
            .map(
                |(n, r)| json!({ "label": r["name"], "value": round(amount(r)), "marked": n == 0 }),
            )
            .collect(),
    );
    found.figures = vec![figure("sales", &json!(round(total)), "money")];
    found.rows = rows
        .iter()
        .map(|r| {
            json!({ "id": r["name"], "name": r["name"], "detail": null,
                    "values": [r["orders"], round(amount(r)), share(amount(r), total)] })
        })
        .collect();
    Ok(found)
}

const CUSTOMERS: &str = r"
, customers as (
  select coalesce(counterparty_id, nullif(lower(trim(customer_email)), '')) as id,
         max(customer_name) as name, count(*) as orders, sum(amount) as amount
  from sales where day > ((now() at time zone $3))::date - $4::int4
  group by 1
)
select jsonb_build_object(
  'total', (select coalesce(sum(amount), 0) from sales where day > ((now() at time zone $3))::date - $4::int4),
  'count', count(*), 'amount', coalesce(sum(amount), 0),
  'top', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from (
            select * from customers where orders >= 3 and id is not null
            order by amount desc limit 20) t)
)
from customers where orders >= 3 and id is not null
";

async fn repeat_customers(db: &PgPool, shop: &Shop) -> Result<Found, Refusal> {
    let rows = shop.query(db, CUSTOMERS, 365).await?;
    let row = rows.first().cloned().unwrap_or(Value::Null);
    let total = row["total"].as_f64().unwrap_or(0.0);
    let mut found = Found::new(Analysis::RepeatCustomers, "no_sales");
    if total <= 0.0 {
        return Ok(found);
    }
    let count = row["count"].as_i64().unwrap_or(0);
    let amount = row["amount"].as_f64().unwrap_or(0.0);
    found.finding = "repeat";
    found.params =
        json!({ "count": count, "share": share(amount, total), "currency": shop.currency });
    found.figures = vec![
        figure("customers", &json!(count), "pieces"),
        figure("sales", &json!(round(amount)), "money"),
    ];
    found.rows = row["top"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|c| {
            json!({ "id": c["id"], "name": c["name"], "detail": null,
                    "values": [c["orders"], round(c["amount"].as_f64().unwrap_or(0.0))] })
        })
        .collect();
    Ok(found)
}

const TOGETHER: &str = r"
, lines as (
  select distinct s.id as order_id, i.product_id
  from sales s join order_items i on i.order_id = s.id
  where i.product_id is not null and s.day > ((now() at time zone $3))::date - $4::int4
)
select jsonb_build_object('first_id', a.product_id, 'second_id', b.product_id,
                          'first', p.name, 'second', q.name, 'times', count(*))
from lines a join lines b on b.order_id = a.order_id and a.product_id < b.product_id
join products p on p.id = a.product_id
join products q on q.id = b.product_id
group by a.product_id, b.product_id, p.name, q.name
having count(*) >= 2
order by count(*) desc, p.name, q.name
limit 200
";

async fn sells_together(db: &PgPool, shop: &Shop, product: Option<&str>) -> Result<Found, Refusal> {
    let pairs = shop.query(db, TOGETHER, 365).await?;
    let pairs: Vec<&Value> = pairs
        .iter()
        .filter(|p| product.is_none_or(|id| p["first_id"] == id || p["second_id"] == id))
        .take(10)
        .collect();
    let mut found = Found::new(Analysis::SellsTogether, "nothing_together");
    let Some(top) = pairs.first() else {
        return Ok(found);
    };
    found.finding = "together";
    found.params = json!({ "first": top["first"], "second": top["second"], "times": top["times"] });
    let name = |p: &Value| {
        format!(
            "{} + {}",
            p["first"].as_str().unwrap_or_default(),
            p["second"].as_str().unwrap_or_default()
        )
    };
    found.chart = chart(
        None,
        "orders",
        pairs
            .iter()
            .enumerate()
            .map(|(n, p)| json!({ "label": name(p), "value": p["times"], "marked": n == 0 }))
            .collect(),
    );
    found.rows = pairs
        .iter()
        .map(|p| {
            json!({ "id": format!("{}:{}", p["first_id"].as_str().unwrap_or_default(),
                                  p["second_id"].as_str().unwrap_or_default()),
                    "name": name(p), "detail": null, "values": [p["times"]] })
        })
        .collect();
    Ok(found)
}

async fn margins(db: &PgPool, product: Option<&str>) -> Result<Found, Refusal> {
    use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
    use weldsuite_commerce_domain::db::cents_or_zero;
    use weldsuite_schema::tenant::products;

    let mut select = products::Entity::find()
        .filter(products::Column::DeletedAt.is_null())
        .filter(products::Column::Status.eq("active"))
        .filter(products::Column::CostPrice.is_not_null())
        .order_by_asc(products::Column::Name)
        .limit(5000);
    if let Some(id) = product {
        select = select.filter(products::Column::Id.eq(id));
    }
    let basis = Basis::load(db).await?;
    let mut counted: Vec<(i64, String, String, Cents, Cents)> = select
        .all(&weldsuite_db::orm(db))
        .await?
        .into_iter()
        .filter_map(|p| {
            let price = cents_or_zero(Some(&p.price));
            let cost = cents_or_zero(p.cost_price.as_ref());
            let without = basis.without_vat(price, &p.vat_category)?;
            (cost > 0).then_some(())?;
            Some((margin(without, cost)?, p.name, p.id, price, cost))
        })
        .collect();
    counted.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
    let mut found = Found::new(Analysis::Margins, "no_costs");
    let Some(lowest) = counted.first() else {
        return Ok(found);
    };
    let count = i64::try_from(counted.len()).unwrap_or(1);
    let average = counted.iter().map(|c| c.0).sum::<i64>() / count;
    found.finding = "margin";
    found.params = json!({ "percent": average, "product": lowest.1, "lowest": lowest.0 });
    found.chart = chart(
        None,
        "percent",
        counted
            .iter()
            .take(10)
            .enumerate()
            .map(|(n, c)| json!({ "label": c.1, "value": c.0, "marked": n == 0 }))
            .collect(),
    );
    found.figures = vec![
        figure("margin", &json!(average), "percent"),
        figure("products", &json!(count), "pieces"),
    ];
    let money = crate::assistant::rules::as_number;
    found.rows = counted
        .iter()
        .take(20)
        .map(|c| {
            json!({ "id": c.2, "name": c.1, "detail": null,
                    "values": [money(c.3), money(c.4), c.0] })
        })
        .collect();
    Ok(found)
}

pub(super) async fn run(
    db: &PgPool,
    analysis: Analysis,
    product: Option<&str>,
) -> Result<Found, Refusal> {
    let shop = Shop::load(db).await?;
    let mut found = match analysis {
        Analysis::LastWeek => last_week(db, &shop).await?,
        Analysis::PerChannel => per_channel(db, &shop).await?,
        Analysis::RepeatCustomers => repeat_customers(db, &shop).await?,
        Analysis::SellsTogether => sells_together(db, &shop, product).await?,
        Analysis::Margins => margins(db, product).await?,
    };
    // Amounts are read in the shop's currency.
    if found.params.get("currency").is_none() {
        found.params["currency"] = json!(shop.currency);
    }
    Ok(found)
}
