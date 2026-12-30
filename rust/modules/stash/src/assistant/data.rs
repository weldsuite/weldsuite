//! What several screens read: the workspace's currency and day, the names of
//! products, people and suppliers, and the pieces of the ledger.

use std::collections::{HashMap, HashSet};

use jiff::Timestamp;
use jiff::tz::TimeZone;
use sea_orm::prelude::BigDecimal;
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde::Serialize;
use serde_json::{Value, json};
use time::{Date, Duration, OffsetDateTime, PrimitiveDateTime};
use weldsuite_analytics::workspace_time_zone;
use weldsuite_db::PgPool;
use weldsuite_schema::tenant::{
    inventory, pick_list_items, pick_lists, product_variants, products, warehouses,
    workspace_members, workspace_settings,
};

/// The currency of a workspace that set none (as WeldStash's analytics).
const DEFAULT_CURRENCY: &str = "EUR";

pub(crate) fn num(value: Option<&BigDecimal>) -> Option<f64> {
    value.and_then(|value| value.to_string().parse().ok())
}

pub(crate) fn money(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

/// Units as the database holds them.
pub(crate) fn units(value: Option<i32>) -> i64 {
    i64::from(value.unwrap_or(0))
}

/// `workspace_settings.currency`, else EUR.
pub(crate) async fn currency<C: ConnectionTrait>(db: &C) -> Result<String, DbErr> {
    let currency: Option<Option<String>> = workspace_settings::Entity::find()
        .select_only()
        .column(workspace_settings::Column::Currency)
        .filter(workspace_settings::Column::DeletedAt.is_null())
        .order_by_asc(workspace_settings::Column::CreatedAt)
        .into_tuple()
        .one(db)
        .await?;
    Ok(currency
        .flatten()
        .filter(|currency| !currency.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_CURRENCY.to_owned()))
}

/// The workspace's clock: its days, in its time zone.
#[derive(Clone)]
pub(crate) struct Clock {
    zone: TimeZone,
    pub(crate) now: PrimitiveDateTime,
    pub(crate) today: Date,
}

impl Clock {
    pub(crate) async fn load(db: &PgPool) -> Result<Self, DbErr> {
        Ok(Self::at(
            workspace_time_zone(db).await?,
            OffsetDateTime::now_utc(),
        ))
    }

    pub(crate) fn at(zone: TimeZone, now: OffsetDateTime) -> Self {
        let mut clock = Self {
            zone,
            now: weldsuite_db::utc_timestamp(now),
            today: now.date(),
        };
        clock.today = clock.date(clock.now);
        clock
    }

    /// The day a stored moment (UTC) falls on.
    pub(crate) fn date(&self, at: PrimitiveDateTime) -> Date {
        let second = at.assume_utc().unix_timestamp();
        let Ok(stamp) = Timestamp::from_second(second) else {
            return at.date();
        };
        let day = stamp.to_zoned(self.zone.clone()).date();
        time::Month::try_from(u8::try_from(day.month()).unwrap_or(1))
            .ok()
            .and_then(|month| {
                Date::from_calendar_date(
                    i32::from(day.year()),
                    month,
                    u8::try_from(day.day()).unwrap_or(1),
                )
                .ok()
            })
            .unwrap_or_else(|| at.date())
    }

    /// Midnight of `day` here, as the columns store it (UTC).
    pub(crate) fn start_of(&self, day: Date) -> PrimitiveDateTime {
        let civil = jiff::civil::date(
            i16::try_from(day.year()).unwrap_or(2000),
            i8::try_from(u8::from(day.month())).unwrap_or(1),
            i8::try_from(day.day()).unwrap_or(1),
        );
        civil
            .to_zoned(self.zone.clone())
            .ok()
            .and_then(|zoned| {
                OffsetDateTime::from_unix_timestamp(zoned.timestamp().as_second()).ok()
            })
            .map_or_else(
                || PrimitiveDateTime::new(day, time::Time::MIDNIGHT),
                weldsuite_db::utc_timestamp,
            )
    }

    pub(crate) fn days_ago(&self, days: i64) -> PrimitiveDateTime {
        self.now - Duration::days(days)
    }
}

/// `YYYY-MM-DD`.
pub(crate) fn day(date: Date) -> String {
    format!(
        "{:04}-{:02}-{:02}",
        date.year(),
        u8::from(date.month()),
        date.day()
    )
}

/// ISO 8601 of a stored moment.
pub(crate) fn iso(at: PrimitiveDateTime) -> String {
    weldsuite_events::iso_timestamp(at.assume_utc())
}

/// `YYYY-MM-DD` read back.
pub(crate) fn parse_day(text: &str) -> Option<Date> {
    let format = time::macros::format_description!("[year]-[month]-[day]");
    Date::parse(text, format).ok()
}

/// A product, or one variant of it.
pub(crate) type ItemKey = (String, Option<String>);

pub(crate) fn item_key(product: &str, variant: Option<&str>) -> ItemKey {
    (
        product.to_owned(),
        variant.filter(|v| !v.is_empty()).map(str::to_owned),
    )
}

/// What the screens and rules know about a product or variant.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Item {
    pub(crate) product_id: String,
    pub(crate) variant_id: Option<String>,
    pub(crate) name: String,
    pub(crate) sku: Option<String>,
    pub(crate) image_url: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub(crate) struct Facts {
    pub(crate) name: String,
    pub(crate) sku: Option<String>,
    pub(crate) barcode: Option<String>,
    pub(crate) image: Option<String>,
    pub(crate) cost: Option<f64>,
    pub(crate) weight: Option<f64>,
    pub(crate) weight_unit: Option<String>,
    pub(crate) sides: [Option<f64>; 3],
    pub(crate) size_unit: Option<String>,
    pub(crate) fragile: bool,
}

/// Whether a product says it breaks: its shipping class or tags name it.
pub(crate) fn says_fragile(shipping_class: Option<&str>, tags: Option<&Value>) -> bool {
    let fragile = |text: &str| {
        let text = text.to_lowercase();
        text.contains("fragile") || text.contains("breekbaar")
    };
    shipping_class.is_some_and(fragile)
        || tags
            .and_then(Value::as_array)
            .is_some_and(|tags| tags.iter().filter_map(Value::as_str).any(fragile))
}

/// The products and variants of some keys, loaded with two queries.
#[derive(Debug, Default)]
pub(crate) struct Catalogue {
    facts: HashMap<ItemKey, Facts>,
}

impl Catalogue {
    pub(crate) async fn load<C: ConnectionTrait>(db: &C, keys: &[ItemKey]) -> Result<Self, DbErr> {
        if keys.is_empty() {
            return Ok(Self::default());
        }
        let product_ids: HashSet<&str> = keys.iter().map(|(product, _)| product.as_str()).collect();
        let variant_ids: HashSet<&str> = keys.iter().filter_map(|(_, v)| v.as_deref()).collect();
        let products: HashMap<String, products::Model> = products::Entity::find()
            .filter(products::Column::Id.is_in(product_ids))
            .all(db)
            .await?
            .into_iter()
            .map(|row| (row.id.clone(), row))
            .collect();
        let variants: HashMap<String, product_variants::Model> = if variant_ids.is_empty() {
            HashMap::new()
        } else {
            product_variants::Entity::find()
                .filter(product_variants::Column::Id.is_in(variant_ids))
                .all(db)
                .await?
                .into_iter()
                .map(|row| (row.id.clone(), row))
                .collect()
        };
        let mut facts = HashMap::new();
        for key in keys {
            let Some(product) = products.get(&key.0) else {
                continue;
            };
            let variant = key.1.as_ref().and_then(|id| variants.get(id));
            facts.insert(key.clone(), facts_of(product, variant));
        }
        Ok(Self { facts })
    }

    pub(crate) fn facts(&self, key: &ItemKey) -> Facts {
        self.facts.get(key).cloned().unwrap_or_default()
    }

    pub(crate) fn item(&self, key: &ItemKey) -> Item {
        let facts = self.facts(key);
        Item {
            product_id: key.0.clone(),
            variant_id: key.1.clone(),
            name: if facts.name.is_empty() {
                key.0.clone()
            } else {
                facts.name
            },
            sku: facts.sku,
            image_url: facts.image,
        }
    }

    /// The item with its barcode, as a phone scans it.
    pub(crate) fn scannable(&self, key: &ItemKey) -> Value {
        let mut item = json!(self.item(key));
        item["barcode"] = json!(self.facts(key).barcode);
        item
    }
}

fn filled(text: Option<&String>) -> Option<String> {
    text.filter(|text| !text.trim().is_empty()).cloned()
}

fn facts_of(product: &products::Model, variant: Option<&product_variants::Model>) -> Facts {
    let pick = |own: Option<&String>, base: Option<&String>| filled(own).or_else(|| filled(base));
    let weight = variant.and_then(|v| num(v.weight.as_ref()));
    let sides = |length: Option<&BigDecimal>, width: Option<&BigDecimal>, height| {
        [num(length), num(width), num(height)]
    };
    let own_sides = variant.map(|v| sides(v.length.as_ref(), v.width.as_ref(), v.height.as_ref()));
    let own_sized = own_sides.is_some_and(|sides| sides.iter().all(Option::is_some));
    Facts {
        name: variant.map_or_else(
            || product.name.clone(),
            |v| format!("{} - {}", product.name, v.name),
        ),
        sku: pick(variant.and_then(|v| v.sku.as_ref()), product.sku.as_ref()),
        barcode: pick(
            variant.and_then(|v| v.barcode.as_ref()),
            product.barcode.as_ref(),
        ),
        image: pick(
            variant.and_then(|v| v.image_url.as_ref()),
            product.featured_image_url.as_ref(),
        ),
        cost: variant
            .and_then(|v| num(v.cost_price.as_ref()))
            .or_else(|| num(product.cost_price.as_ref())),
        weight: weight.or_else(|| num(product.weight.as_ref())),
        weight_unit: if weight.is_some() {
            variant.and_then(|v| v.weight_unit.clone())
        } else {
            product.weight_unit.clone()
        },
        sides: match own_sides {
            Some(sides) if own_sized => sides,
            _ => sides(
                product.length.as_ref(),
                product.width.as_ref(),
                product.height.as_ref(),
            ),
        },
        size_unit: if own_sized {
            variant.and_then(|v| v.dimension_unit.clone())
        } else {
            product.dimension_unit.clone()
        },
        fragile: says_fragile(product.shipping_class.as_deref(), product.tags.as_ref()),
    }
}

/// Names of the members with these user ids.
pub(crate) async fn member_names<C: ConnectionTrait>(
    db: &C,
    users: &[String],
) -> Result<HashMap<String, String>, DbErr> {
    if users.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<(String, Option<String>)> = workspace_members::Entity::find()
        .select_only()
        .columns([
            workspace_members::Column::UserId,
            workspace_members::Column::Name,
        ])
        .filter(workspace_members::Column::UserId.is_in(users.iter().map(String::as_str)))
        .into_tuple()
        .all(db)
        .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(user, name)| Some((user, name?)))
        .collect())
}

/// A live warehouse.
#[derive(Debug, Clone, Serialize)]
pub(crate) struct Warehouse {
    pub(crate) id: String,
    pub(crate) name: String,
    #[serde(skip)]
    pub(crate) managed: bool,
}

/// The live warehouses, the default first.
pub(crate) async fn warehouses_of<C: ConnectionTrait>(db: &C) -> Result<Vec<Warehouse>, DbErr> {
    use warehouses::Column;
    let rows: Vec<(String, String, Option<bool>, Option<String>)> = warehouses::Entity::find()
        .select_only()
        .columns([
            Column::Id,
            Column::Name,
            Column::IsDefault,
            Column::ManagedByConnectionId,
        ])
        .filter(Column::DeletedAt.is_null())
        .order_by_asc(Column::CreatedAt)
        .limit(100)
        .into_tuple()
        .all(db)
        .await?;
    let mut rows: Vec<(bool, Warehouse)> = rows
        .into_iter()
        .map(|(id, name, default, owner)| {
            let managed = owner.is_some_and(|owner| !owner.is_empty());
            (default == Some(true), Warehouse { id, name, managed })
        })
        .collect();
    rows.sort_by_key(|(default, _)| !default);
    Ok(rows.into_iter().map(|(_, warehouse)| warehouse).collect())
}

/// The asked warehouse, else the default, else the first.
pub(crate) fn chosen(warehouses: &[Warehouse], asked: Option<&str>) -> Option<Warehouse> {
    match asked.filter(|id| !id.is_empty()) {
        Some(id) => warehouses.iter().find(|w| w.id == id).cloned(),
        None => warehouses.first().cloned(),
    }
}

/// Lines picked from a bucket whose list has not shipped: still on the books,
/// no longer on the shelf.
pub(crate) async fn picked_not_shipped<C: ConnectionTrait>(
    db: &C,
    buckets: &[String],
) -> Result<HashMap<String, i64>, DbErr> {
    use pick_list_items::Column;
    if buckets.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<(Option<String>, Option<i32>)> = pick_list_items::Entity::find()
        .select_only()
        .columns([Column::InventoryId, Column::QuantityPicked])
        .filter(Column::InventoryId.is_in(buckets.iter().map(String::as_str)))
        .filter(Column::QuantityPicked.gt(0))
        .filter(
            Column::PickListId.in_subquery(
                sea_orm::sea_query::Query::select()
                    .column(pick_lists::Column::Id)
                    .from(pick_lists::Entity)
                    .and_where(pick_lists::Column::DeletedAt.is_null())
                    .and_where(pick_lists::Column::Status.is_in([
                        "pending",
                        "assigned",
                        "in_progress",
                        "completed",
                        "packed",
                    ]))
                    .to_owned(),
            ),
        )
        .into_tuple()
        .all(db)
        .await?;
    let mut picked: HashMap<String, i64> = HashMap::new();
    for (bucket, quantity) in rows {
        if let Some(bucket) = bucket {
            *picked.entry(bucket).or_default() += units(quantity);
        }
    }
    Ok(picked)
}

/// Live buckets that hold something, of one warehouse or all.
pub(crate) async fn stocked<C: ConnectionTrait>(
    db: &C,
    warehouse: Option<&str>,
    products: Option<&[String]>,
) -> Result<Vec<inventory::Model>, DbErr> {
    use inventory::Column;
    let mut filter = Condition::all()
        .add(Column::DeletedAt.is_null())
        .add(Column::QuantityOnHand.gt(0));
    if let Some(warehouse) = warehouse {
        filter = filter.add(Column::WarehouseId.eq(warehouse));
    }
    if let Some(products) = products {
        filter = filter.add(Column::ProductId.is_in(products.iter().map(String::as_str)));
    }
    inventory::Entity::find()
        .filter(filter)
        .order_by_asc(Column::CreatedAt)
        .order_by_asc(Column::Id)
        .limit(20_000)
        .all(db)
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_day_is_the_workspaces_day() {
        let zone = TimeZone::get("Europe/Amsterdam").expect("zone");
        let now = time::macros::datetime!(2026-06-10 22:30 UTC);
        let clock = Clock::at(zone, now);
        assert_eq!(day(clock.today), "2026-06-11");
        assert_eq!(
            clock.start_of(clock.today),
            time::macros::datetime!(2026-06-10 22:00)
        );
    }

    #[test]
    fn fragile_is_what_the_product_says() {
        assert!(says_fragile(Some("Fragile"), None));
        assert!(says_fragile(None, Some(&json!(["glas", "breekbaar"]))));
        assert!(!says_fragile(Some("letterbox"), Some(&json!(["glass"]))));
    }
}
