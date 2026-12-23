//! `/api/products/:id/marketplaces`: a product for sale on the workspace's
//! marketplace accounts (bol), each with a price of its own. The accounts are
//! connectors (Settings → Integrations); what is sent to bol and kept of it
//! is `weldsuite_connect_domain::bol`.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, put};
use http::{HeaderMap, StatusCode};
use sea_orm::EntityTrait;
use serde_json::Map;
use weldsuite_catalogs::entity_events::PRODUCT_UPDATED;
use weldsuite_catalogs::permission_keys::{PRODUCTS_READ, PRODUCTS_UPDATE};
use weldsuite_connect_domain::bol::listings::{
    self, Blocker, ListingError, MAX_PRICE, MIN_PRICE, Shop,
};
use weldsuite_connect_domain::clients::Kind;
use weldsuite_db::orm;
use weldsuite_kit::validation::Presence;
use weldsuite_kit::{ApiError, Data};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::products;

use crate::tables::PRODUCTS;
use crate::wire::{self, read_money};
use crate::{Caller, CommerceState, Refusal, validate};

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<CommerceState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/{id}/marketplaces",
            get(list).route_layer(gate.require([PRODUCTS_READ])),
        )
        .route(
            "/{id}/marketplaces/{connection_id}",
            put(publish)
                .delete(unpublish)
                .route_layer(gate.require([PRODUCTS_UPDATE])),
        )
        .route(
            "/{id}/marketplaces/{connection_id}/status",
            get(status).route_layer(gate.require([PRODUCTS_READ])),
        )
}

fn refusal(error: ListingError, product_id: &str, connection_id: &str) -> Refusal {
    match error {
        ListingError::ProductNotFound => Refusal::not_found("Product", product_id),
        ListingError::ConnectionNotFound => Refusal::not_found("Connection", connection_id),
        ListingError::NotListed => ApiError::new(
            StatusCode::NOT_FOUND,
            "NOT_LISTED",
            "This product is not for sale on this account",
        )
        .into(),
        ListingError::Archived => {
            ApiError::bad_request("An archived product cannot be sold on a marketplace").into()
        }
        ListingError::Blocked(Blocker::NoEan) => {
            ApiError::bad_request("Give the product an EAN as its barcode first").into()
        }
        ListingError::Blocked(Blocker::InvalidEan) => {
            ApiError::bad_request("The barcode of this product is not a valid EAN").into()
        }
        ListingError::Blocked(Blocker::HasVariants) => {
            ApiError::bad_request("A product with variants cannot be sold on bol yet").into()
        }
        ListingError::TakenByOther => ApiError::conflict(
            "Another product with the same EAN is already for sale on this account",
        )
        .into(),
        // bol's own words: they say what is wrong with the offer.
        ListingError::Bol(error) => match error.kind {
            Kind::Permanent | Kind::Auth => ApiError::bad_request(error.message).into(),
            Kind::RateLimit | Kind::Transient => ApiError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "MARKETPLACE_UNAVAILABLE",
                "bol cannot be reached right now. Try again in a minute",
            )
            .into(),
        },
        ListingError::Database(error) => Refusal::Database(error),
    }
}

fn shop<'a>(caller: &'a Caller, state: &'a CommerceState) -> Shop<'a> {
    Shop {
        db: &caller.db,
        http: state.http.as_ref(),
        keyring: &state.keyring,
    }
}

async fn list(caller: Caller, Path(id): Path<String>) -> Response {
    match listings::overview(&caller.db, &id).await {
        Ok(overview) => Data(overview).into_response(),
        Err(error) => refusal(error, &id, "").respond("Failed to fetch the marketplaces"),
    }
}

/// `product:updated`, as for a change of its other prices.
async fn announce(caller: &Caller, state: &CommerceState, id: &str) -> Result<(), Refusal> {
    let product = products::Entity::find_by_id(id)
        .one(&orm(&caller.db))
        .await?;
    if let Some(product) = product {
        let product = PRODUCTS.model(&product)?;
        caller.publish(
            state,
            PRODUCT_UPDATED,
            id,
            &crate::products::updated_event(id, &Map::new(), &product),
        );
    }
    Ok(())
}

async fn publish(
    State(state): State<CommerceState>,
    caller: Caller,
    Path((id, connection_id)): Path<(String, String)>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let result = async {
        let price = validate(&headers, &body, |issues, fields| {
            read_money(issues, fields, "price", Presence::Required).into_option()
        })?
        .filter(|cents| (MIN_PRICE..=MAX_PRICE).contains(cents))
        .ok_or_else(|| wire::invalid("price", "bol takes prices from 1.00 to 9999.00"))?;
        let entry = listings::publish(&shop(&caller, &state), &id, &connection_id, price)
            .await
            .map_err(|error| refusal(error, &id, &connection_id))?;
        announce(&caller, &state, &id).await?;
        Ok::<_, Refusal>(entry)
    }
    .await;
    match result {
        Ok(entry) => Data(entry).into_response(),
        Err(refusal) => refusal.respond("Failed to put the product on the marketplace"),
    }
}

async fn unpublish(
    State(state): State<CommerceState>,
    caller: Caller,
    Path((id, connection_id)): Path<(String, String)>,
) -> Response {
    let result = async {
        listings::unpublish(&shop(&caller, &state), &id, &connection_id)
            .await
            .map_err(|error| refusal(error, &id, &connection_id))?;
        announce(&caller, &state, &id).await
    }
    .await;
    match result {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(refusal) => refusal.respond("Failed to take the product off the marketplace"),
    }
}

async fn status(
    State(state): State<CommerceState>,
    caller: Caller,
    Path((id, connection_id)): Path<(String, String)>,
) -> Response {
    match listings::status(&shop(&caller, &state), &id, &connection_id).await {
        Ok(status) => Data(status).into_response(),
        Err(error) => refusal(error, &id, &connection_id)
            .respond("Failed to fetch the status on the marketplace"),
    }
}
