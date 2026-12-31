//! The contract's `ShopItem` for products and variants, and finding them by
//! words.

use std::collections::HashMap;

use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{inventory, product_variants, products};

use super::text::words;

/// A product or one of its variants.
#[derive(Debug, Clone)]
pub(crate) struct Sellable {
    pub(crate) product_id: String,
    pub(crate) variant_id: Option<String>,
    /// The product's name, with the variant's behind it.
    pub(crate) name: String,
    pub(crate) sku: Option<String>,
    pub(crate) image_url: Option<String>,
}

impl Sellable {
    pub(crate) fn key(&self) -> (String, Option<String>) {
        (self.product_id.clone(), self.variant_id.clone())
    }

    pub(crate) fn json(&self) -> Value {
        json!({
            "productId": self.product_id,
            "variantId": self.variant_id,
            "name": self.name,
            "sku": self.sku,
            "imageUrl": self.image_url,
        })
    }
}

fn variant_name(product: &str, variant: &str) -> String {
    if variant.trim().is_empty() {
        product.to_owned()
    } else {
        format!("{product} ({variant})")
    }
}

/// The variants of `products` (live ones) with their products' names.
async fn with_variants(db: &PgPool, found: Vec<products::Model>) -> Result<Vec<Sellable>, DbErr> {
    let ids: Vec<&str> = found
        .iter()
        .filter(|p| p.has_variants.unwrap_or(false))
        .map(|p| p.id.as_str())
        .collect();
    let variants = if ids.is_empty() {
        Vec::new()
    } else {
        product_variants::Entity::find()
            .filter(product_variants::Column::ProductId.is_in(ids))
            .filter(product_variants::Column::DeletedAt.is_null())
            .order_by_asc(product_variants::Column::Position)
            .order_by_asc(product_variants::Column::Id)
            .all(&orm(db))
            .await?
    };
    let mut out = Vec::new();
    for product in found {
        let own: Vec<&product_variants::Model> = variants
            .iter()
            .filter(|v| v.product_id == product.id)
            .collect();
        if own.is_empty() {
            out.push(Sellable {
                product_id: product.id,
                variant_id: None,
                name: product.name,
                sku: product.sku,
                image_url: product.featured_image_url,
            });
            continue;
        }
        for variant in own {
            out.push(Sellable {
                product_id: product.id.clone(),
                variant_id: Some(variant.id.clone()),
                name: variant_name(&product.name, &variant.name),
                sku: variant.sku.clone().or_else(|| product.sku.clone()),
                image_url: variant
                    .image_url
                    .clone()
                    .or_else(|| product.featured_image_url.clone()),
            });
        }
    }
    Ok(out)
}

/// Products and variants by id.
pub(crate) async fn by_ids(
    db: &PgPool,
    ids: &[String],
) -> Result<HashMap<(String, Option<String>), Sellable>, DbErr> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let found = products::Entity::find()
        .filter(products::Column::Id.is_in(ids.iter().map(String::as_str)))
        .all(&orm(db))
        .await?;
    let plain: Vec<Sellable> = found
        .iter()
        .map(|p| Sellable {
            product_id: p.id.clone(),
            variant_id: None,
            name: p.name.clone(),
            sku: p.sku.clone(),
            image_url: p.featured_image_url.clone(),
        })
        .collect();
    let mut out: HashMap<_, _> = plain.into_iter().map(|s| (s.key(), s)).collect();
    for item in with_variants(db, found).await? {
        out.insert(item.key(), item);
    }
    Ok(out)
}

/// The most products read to match words against.
const POOL: u64 = 400;
/// The most words searched for.
const SEARCHED: usize = 40;

/// Live products (and their variants) whose SKU is one of `skus` or whose
/// name holds one of the words of `texts`.
pub(crate) async fn matching(
    db: &PgPool,
    skus: &[String],
    texts: &[&str],
) -> Result<Vec<Sellable>, DbErr> {
    let mut wanted: Vec<String> = texts
        .iter()
        .flat_map(|text| words(text))
        .filter(|w| w.chars().count() >= 3)
        .collect();
    wanted.sort();
    wanted.dedup();
    wanted.truncate(SEARCHED);
    let mut any = Condition::any();
    for word in &wanted {
        any = any.add(products::Column::Name.ilike(weldsuite_kit::contains_pattern(word)));
    }
    let skus: Vec<String> = skus.iter().filter(|s| !s.is_empty()).cloned().collect();
    if !skus.is_empty() {
        let of_variants = product_variants::Entity::find()
            .select_only()
            .column(product_variants::Column::ProductId)
            .filter(product_variants::Column::Sku.is_in(skus.clone()))
            .filter(product_variants::Column::DeletedAt.is_null());
        any = any
            .add(products::Column::Sku.is_in(skus))
            .add(products::Column::Id.in_subquery(sea_orm::QueryTrait::into_query(of_variants)));
    } else if wanted.is_empty() {
        return Ok(Vec::new());
    }
    let found = products::Entity::find()
        .filter(products::Column::DeletedAt.is_null())
        .filter(products::Column::Status.ne("archived"))
        .filter(any)
        .order_by_asc(products::Column::Name)
        .limit(POOL)
        .all(&orm(db))
        .await?;
    with_variants(db, found).await
}

/// Product, variant, available, on hand, allocated, quarantined.
type StockLine = (
    String,
    Option<String>,
    Option<i32>,
    i32,
    Option<i32>,
    Option<bool>,
);

/// Free stock by product and variant (`None`: the product itself), for what
/// is tracked: the warehouse's when it has lines, else the product's own count.
pub(crate) async fn free_stock(
    db: &PgPool,
    product_ids: &[String],
) -> Result<HashMap<(String, Option<String>), i64>, DbErr> {
    let mut out = HashMap::new();
    if product_ids.is_empty() {
        return Ok(out);
    }
    let conn = orm(db);
    let lines: Vec<StockLine> = inventory::Entity::find()
        .select_only()
        .columns([
            inventory::Column::ProductId,
            inventory::Column::VariantId,
            inventory::Column::QuantityAvailable,
            inventory::Column::QuantityOnHand,
            inventory::Column::QuantityAllocated,
            inventory::Column::IsQuarantined,
        ])
        .filter(inventory::Column::ProductId.is_in(product_ids.iter().map(String::as_str)))
        .filter(inventory::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&conn)
        .await?;
    let mut warehouse: HashMap<(String, Option<String>), i64> = HashMap::new();
    for (product, variant, available, on_hand, allocated, quarantined) in lines {
        if quarantined.unwrap_or(false) {
            continue;
        }
        let free = i64::from(available.unwrap_or_else(|| on_hand - allocated.unwrap_or(0)));
        *warehouse.entry((product.clone(), None)).or_default() += free;
        if variant.is_some() {
            *warehouse.entry((product, variant)).or_default() += free;
        }
    }
    let found = products::Entity::find()
        .filter(products::Column::Id.is_in(product_ids.iter().map(String::as_str)))
        .all(&conn)
        .await?;
    let variants = product_variants::Entity::find()
        .filter(product_variants::Column::ProductId.is_in(product_ids.iter().map(String::as_str)))
        .filter(product_variants::Column::DeletedAt.is_null())
        .all(&conn)
        .await?;
    for product in found {
        if !product.track_inventory.unwrap_or(false) {
            continue;
        }
        let key = (product.id.clone(), None);
        let own = product.inventory_quantity.map(i64::from);
        if let Some(free) = warehouse.get(&key).copied().or(own) {
            out.insert(key, free);
        }
    }
    for variant in variants {
        let tracked = variant.track_inventory.unwrap_or(false)
            || out.contains_key(&(variant.product_id.clone(), None));
        if !tracked {
            continue;
        }
        let key = (variant.product_id.clone(), Some(variant.id.clone()));
        let own = variant.inventory_quantity.map(i64::from);
        if let Some(free) = warehouse.get(&key).copied().or(own) {
            out.insert(key, free);
        }
    }
    Ok(out)
}

/// How much of `name` the words of `said` cover, 0 to 1.
pub(crate) fn likeness(name: &str, said: &[String]) -> f64 {
    let own = words(name);
    if own.is_empty() || said.is_empty() {
        return 0.0;
    }
    let same = |a: &str, b: &str| {
        a == b
            || (a.chars().count() >= 3 && b.strip_prefix(a).is_some_and(|r| r.chars().count() <= 2))
            || (b.chars().count() >= 3 && a.strip_prefix(b).is_some_and(|r| r.chars().count() <= 2))
    };
    let hit = own
        .iter()
        .filter(|w| said.iter().any(|s| same(w, s)))
        .count();
    let covered = said
        .iter()
        .filter(|s| own.iter().any(|w| same(w, s)))
        .count();
    #[allow(clippy::cast_precision_loss, reason = "a handful of words")]
    let score = f64::midpoint(
        hit as f64 / own.len() as f64,
        covered as f64 / said.len() as f64,
    );
    score
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_closest_name_scores_highest() {
        let said = words("4 blue bowls large");
        assert!(likeness("Blue bowl large", &said) > likeness("Blue plate large", &said));
        assert!(likeness("Cup", &said) < f64::EPSILON);
    }
}
