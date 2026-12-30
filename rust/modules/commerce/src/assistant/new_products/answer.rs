//! What a person does with one draft of a list: into the shop, keep, or drop.

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use sea_orm::EntityTrait;
use serde::Deserialize;
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::{PRODUCT_DELETED, PRODUCT_UPDATED};
use weldsuite_catalogs::permission_keys::PRODUCTS_DELETE;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::Data;
use weldsuite_schema::tenant::products;

use super::{KEY, without_marker};
use crate::assistant::{body, done, gone};
use crate::products::{deleted_event, updated_event};
use crate::tables::PRODUCTS;
use crate::wire::invalid;
use crate::{Caller, CommerceState, Refusal, now};

#[derive(Debug, Deserialize)]
struct Input {
    how: String,
}

/// A live draft of this batch.
pub(super) async fn draft(
    db: &PgPool,
    batch: &str,
    product: &str,
) -> Result<products::Model, Refusal> {
    let found = products::Entity::find_by_id(product)
        .one(&orm(db))
        .await?
        .filter(|p| p.deleted_at.is_none() && p.status == "draft")
        .filter(|p| {
            p.custom_fields
                .as_ref()
                .is_some_and(|f| f[KEY]["batchId"] == batch)
        });
    found.ok_or_else(gone)
}

/// Writes `props` on a product and publishes it.
pub(super) async fn patch(
    state: &CommerceState,
    caller: &Caller,
    id: &str,
    props: Vec<(&str, Value)>,
) -> Result<(), Refusal> {
    let existing = PRODUCTS
        .find_live(&caller.db, id)
        .await?
        .ok_or_else(|| Refusal::not_found("Product", id))?;
    let mut data = Map::new();
    let mut values = Map::new();
    PRODUCTS.set(&mut values, "updatedAt", json!(now()));
    for (prop, value) in props {
        data.insert(prop.to_owned(), value.clone());
        PRODUCTS.set(&mut values, prop, value);
    }
    PRODUCTS
        .patch(
            &caller.db,
            id,
            values,
            true,
            &["updatedAt", "publishedAt", "deletedAt"],
        )
        .await?;
    if data.contains_key("deletedAt") {
        caller.publish(state, PRODUCT_DELETED, id, &deleted_event(id, &existing));
    } else {
        data.remove("customFields");
        caller.publish(
            state,
            PRODUCT_UPDATED,
            id,
            &updated_event(id, &data, &existing),
        );
    }
    Ok(())
}

pub(super) async fn answer(
    State(state): State<CommerceState>,
    caller: Caller,
    Path((batch, product)): Path<(String, String)>,
    headers: HeaderMap,
    bytes: Bytes,
) -> Response {
    const FAILED: &str = "Failed to answer the new product";
    let result = async {
        let input: Input = body(&headers, &bytes)?;
        let found = draft(&caller.db, &batch, &product).await?;
        let custom = without_marker(found.custom_fields.as_ref());
        let props = match input.how.as_str() {
            "publish" => {
                if weldsuite_commerce_domain::db::cents_or_zero(Some(&found.price)) <= 0 {
                    return Err(invalid("how", "Give the product a price first"));
                }
                vec![
                    ("status", json!("active")),
                    ("publishedAt", json!(now())),
                    ("customFields", custom),
                ]
            }
            "keep" => vec![("customFields", custom)],
            "drop" => {
                done::require(&caller, PRODUCTS_DELETE)?;
                vec![("deletedAt", json!(now()))]
            }
            _ => return Err(invalid("how", "That is not an answer to this question")),
        };
        patch(&state, &caller, &product, props).await?;
        Ok::<_, Refusal>(json!({ "productId": product }))
    }
    .await;
    match result {
        Ok(data) => Data(data).into_response(),
        Err(refusal) => refusal.respond(FAILED),
    }
}
