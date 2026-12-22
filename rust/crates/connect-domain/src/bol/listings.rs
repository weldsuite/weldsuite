//! A product for sale on bol: published by its EAN, with a price of its own.
//!
//! The listing is a `product_sales_channels` row (the offer's id and price)
//! and a `bol_product` mapping (how orders find the product, and the stock
//! bol has). The mapping outlives the listing: an order placed before the
//! offer was taken off still finds its product.
//!
//! Publishing looks for an offer of the account with this EAN first and takes
//! that over. So an account that sold on bol before keeps its offers, and
//! publishing again after a lost answer does not make a second one.

use sea_orm::prelude::BigDecimal;
use sea_orm::sea_query::OnConflict;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder,
};
use serde_json::{Value, json};
use weldsuite_commerce_domain::money::Cents;
use weldsuite_db::{Keyring, PgPool, orm, utc_now};
use weldsuite_events::iso_timestamp;
use weldsuite_kit::generate_id;
use weldsuite_ports::OutboundHttp;
use weldsuite_schema::tenant::{
    integration_entity_mappings as mappings, product_sales_channels as listings, product_variants,
    products,
};

use super::client::{Bol, pricing};
use super::push::{OfferState, reserved, sellable, stock_json};
use super::{Delivery, PROVIDER, ean_of, mapping_types};
use crate::clients::{ConnectorError, decrypt_credentials};
use crate::connections::{connection_row, get_connection};
use crate::mappers::slice_units;

/// bol's bounds of a price, in cents.
pub const MIN_PRICE: Cents = 100;
pub const MAX_PRICE: Cents = 999_900;

/// Why a product cannot go on bol.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Blocker {
    NoEan,
    InvalidEan,
    HasVariants,
}

impl Blocker {
    pub fn code(self) -> &'static str {
        match self {
            Self::NoEan => "NO_EAN",
            Self::InvalidEan => "INVALID_EAN",
            Self::HasVariants => "HAS_VARIANTS",
        }
    }
}

/// What stopped a call.
#[derive(Debug)]
pub enum ListingError {
    ProductNotFound,
    /// No such bol connection.
    ConnectionNotFound,
    /// The product is not on this account.
    NotListed,
    /// The product is not for sale in WeldSuite.
    Archived,
    Blocked(Blocker),
    /// Another product of the workspace has this EAN's offer.
    TakenByOther,
    /// bol refused, or could not be reached.
    Bol(ConnectorError),
    Database(DbErr),
}

impl From<DbErr> for ListingError {
    fn from(error: DbErr) -> Self {
        Self::Database(error)
    }
}

impl From<ConnectorError> for ListingError {
    fn from(error: ConnectorError) -> Self {
        Self::Bol(error)
    }
}

/// What the calls need: the workspace's database and how to reach bol.
#[derive(Clone, Copy)]
pub struct Shop<'a> {
    pub db: &'a PgPool,
    pub http: Option<&'a OutboundHttp>,
    pub keyring: &'a Keyring,
}

async fn product(db: &PgPool, id: &str) -> Result<products::Model, ListingError> {
    products::Entity::find_by_id(id)
        .filter(products::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?
        .ok_or(ListingError::ProductNotFound)
}

/// The product's EAN, or why it has none bol takes.
async fn eligible(
    db: &PgPool,
    product: &products::Model,
) -> Result<(Option<String>, Option<Blocker>), DbErr> {
    let barcode = product
        .barcode
        .as_deref()
        .map(str::trim)
        .filter(|barcode| !barcode.is_empty());
    let ean = barcode.and_then(ean_of);
    let variants = product_variants::Entity::find()
        .filter(product_variants::Column::ProductId.eq(product.id.as_str()))
        .filter(product_variants::Column::DeletedAt.is_null())
        .count(&orm(db))
        .await?;
    let blocker = if variants > 0 {
        Some(Blocker::HasVariants)
    } else if barcode.is_none() {
        Some(Blocker::NoEan)
    } else if ean.is_none() {
        Some(Blocker::InvalidEan)
    } else {
        None
    };
    Ok((ean, blocker))
}

async fn listing_of(
    db: &PgPool,
    product_id: &str,
    connection_id: &str,
) -> Result<Option<listings::Model>, DbErr> {
    listings::Entity::find()
        .filter(listings::Column::ProductId.eq(product_id))
        .filter(listings::Column::ConnectionId.eq(connection_id))
        .one(&orm(db))
        .await
}

/// `marketplaces[]` of the answer: the account and the product's listing.
async fn entry(
    db: &PgPool,
    connection: &Value,
    listing: Option<listings::Model>,
) -> Result<Value, DbErr> {
    let listing = match listing {
        None => Value::Null,
        Some(listing) => {
            let sent = mappings::Entity::find()
                .filter(mappings::Column::ConnectionId.eq(listing.connection_id.as_str()))
                .filter(mappings::Column::ExternalEntityType.eq(mapping_types::PRODUCT))
                .filter(mappings::Column::ExternalEntityId.eq(listing.external_id.as_str()))
                .one(&orm(db))
                .await?
                .and_then(|mapping| mapping.sync_checksum)
                .and_then(|text| OfferState::read(&text));
            json!({
                "id": listing.id,
                "externalId": listing.external_id,
                "price": listing.price.map(|price| format!("{price:.2}")),
                // Not a number bol refused.
                "stock": sent.filter(|(_, refused)| !refused).map(|(state, _)| state.stock),
                "lastSyncedAt": listing
                    .last_synced_at
                    .map(|at| iso_timestamp(at.assume_utc())),
            })
        }
    };
    Ok(json!({
        "connectionId": connection["id"],
        "provider": PROVIDER,
        "accountName": connection["display_name"].as_str().unwrap_or(PROVIDER),
        "connectionStatus": connection["status"],
        "listing": listing,
    }))
}

/// Where the product can be sold and where it is:
/// `{ ean, blocker, marketplaces }`.
///
/// # Errors
/// No such product, or the database failed.
pub async fn overview(db: &PgPool, product_id: &str) -> Result<Value, ListingError> {
    use weldsuite_schema::tenant::connector_connections as connections;
    let product = product(db, product_id).await?;
    let (ean, blocker) = eligible(db, &product).await?;
    let accounts = connections::Entity::find()
        .filter(connections::Column::Provider.eq(PROVIDER))
        .filter(connections::Column::DeletedAt.is_null())
        .filter(connections::Column::Status.is_not_in(["pending", "disconnected"]))
        .order_by_asc(connections::Column::CreatedAt)
        .order_by_asc(connections::Column::Id)
        .all(&orm(db))
        .await?;
    let mut marketplaces = Vec::with_capacity(accounts.len());
    for account in accounts {
        let connection = connection_row(account)?;
        let id = connection["id"].as_str().unwrap_or_default();
        let listing = listing_of(db, product_id, id).await?;
        marketplaces.push(entry(db, &connection, listing).await?);
    }
    Ok(json!({
        // A barcode that is no EAN is shown as it is, to correct it.
        "ean": ean.or(product.barcode),
        "blocker": blocker.map(Blocker::code),
        "marketplaces": marketplaces,
    }))
}

async fn account(shop: &Shop<'_>, connection_id: &str) -> Result<(Value, Bol), ListingError> {
    let connection = get_connection(shop.db, connection_id)
        .await?
        .filter(|connection| {
            connection["provider"] == PROVIDER && connection["status"] != "disconnected"
        })
        .ok_or(ListingError::ConnectionNotFound)?;
    let credentials = decrypt_credentials(connection.get("credentials"), shop.keyring);
    let bol = Bol::from_credentials(&credentials)?;
    Ok((connection, bol))
}

/// The account's own new offer for the EAN that the seller ships itself.
fn own_offer(offers: &[Value]) -> Option<&str> {
    offers
        .iter()
        .find(|offer| {
            offer["condition"]["category"].as_str().unwrap_or("NEW") == "NEW"
                && offer["fulfilment"]["method"].as_str().unwrap_or("FBR") == "FBR"
        })
        .and_then(|offer| offer["offerId"].as_str())
}

/// Record the offer: the mapping, then the listing.
async fn record(
    db: &PgPool,
    connection: &Value,
    product_id: &str,
    offer_id: &str,
    cents: Cents,
    state: &OfferState,
) -> Result<(), ListingError> {
    let connection_id = connection["id"].as_str().unwrap_or_default();
    let now = utc_now();
    let mut tx = db.begin().await.map_err(weldsuite_db::orm_error)?;
    let conn = weldsuite_db::OrmConn::new(&mut tx);
    mappings::Entity::insert(mappings::ActiveModel {
        id: Set(generate_id("iem")),
        connection_id: Set(connection_id.to_owned()),
        external_entity_type: Set(mapping_types::PRODUCT.to_owned()),
        external_entity_id: Set(offer_id.to_owned()),
        internal_entity_type: Set("product".to_owned()),
        internal_entity_id: Set(product_id.to_owned()),
        last_synced_at: Set(Some(now)),
        sync_checksum: Set(Some(state.text())),
        updated_at: Set(now),
        ..Default::default()
    })
    .on_conflict(
        OnConflict::columns([
            mappings::Column::ConnectionId,
            mappings::Column::ExternalEntityType,
            mappings::Column::ExternalEntityId,
        ])
        .update_columns([
            mappings::Column::InternalEntityId,
            mappings::Column::LastSyncedAt,
            mappings::Column::SyncChecksum,
            mappings::Column::UpdatedAt,
        ])
        .to_owned(),
    )
    .exec_without_returning(&conn)
    .await?;
    listings::Entity::insert(listings::ActiveModel {
        id: Set(generate_id("psch")),
        product_id: Set(product_id.to_owned()),
        connection_id: Set(connection_id.to_owned()),
        provider: Set(PROVIDER.to_owned()),
        display_name: Set(connection["display_name"].as_str().map(str::to_owned)),
        external_id: Set(offer_id.to_owned()),
        status: Set("active".to_owned()),
        listing_status: Set("active".to_owned()),
        price: Set(Some(BigDecimal::new(cents.into(), 2))),
        last_synced_at: Set(Some(now)),
        updated_at: Set(now),
        ..Default::default()
    })
    .on_conflict(
        OnConflict::columns([listings::Column::ProductId, listings::Column::ConnectionId])
            .update_columns([
                listings::Column::DisplayName,
                listings::Column::ExternalId,
                listings::Column::Status,
                listings::Column::ListingStatus,
                listings::Column::Price,
                listings::Column::LastSyncedAt,
                listings::Column::UpdatedAt,
            ])
            .to_owned(),
    )
    .exec_without_returning(&conn)
    .await?;
    tx.commit().await.map_err(weldsuite_db::orm_error)?;
    Ok(())
}

/// Put the product on bol for `cents`, or change its price there. The
/// account's entry of [`overview`].
///
/// # Errors
/// The product cannot go on bol, bol refused, or the database failed.
pub async fn publish(
    shop: &Shop<'_>,
    product_id: &str,
    connection_id: &str,
    cents: Cents,
) -> Result<Value, ListingError> {
    let product = product(shop.db, product_id).await?;
    let (connection, bol) = account(shop, connection_id).await?;
    if product.status == "archived" {
        return Err(ListingError::Archived);
    }
    let ean = match eligible(shop.db, &product).await? {
        (_, Some(blocker)) => return Err(ListingError::Blocked(blocker)),
        (Some(ean), None) => ean,
        (None, None) => return Err(ListingError::Blocked(Blocker::NoEan)),
    };
    let delivery = Delivery::of(&connection);
    let ids = [product.id.clone()];
    let held = reserved(shop.db, connection_id, &ids).await?;
    let stock = sellable(
        &product.status,
        product.track_inventory.unwrap_or(false),
        i64::from(product.inventory_quantity.unwrap_or(0)),
        held.get(&product.id).copied().unwrap_or(0),
    );
    let state = OfferState::new(stock, &delivery);
    let reference = product
        .sku
        .as_deref()
        .map(str::trim)
        .filter(|sku| !sku.is_empty())
        .unwrap_or(&product.id);
    let mut offer = json!({
        "reference": slice_units(reference, 100),
        "onHoldByRetailer": false,
        "unknownProductTitle": slice_units(&product.name, 500),
        "pricing": pricing(cents),
        "fulfilment": delivery.fulfilment(),
        "stock": stock_json(stock),
    });

    let known = listing_of(shop.db, product_id, connection_id)
        .await?
        .map(|listing| listing.external_id);
    let mut published = None;
    if let Some(id) = known {
        match bol.update_offer(shop.http, &id, &offer).await {
            Ok(()) => published = Some(id),
            // Taken off in bol's own dashboard: publish it again.
            Err(error) if error.status == 404 => {}
            Err(error) => return Err(error.into()),
        }
    }
    let id = if let Some(id) = published {
        id
    } else if let Some(id) = own_offer(&bol.offers_of(shop.http, &ean).await?) {
        let taken = listings::Entity::find()
            .filter(listings::Column::ConnectionId.eq(connection_id))
            .filter(listings::Column::ExternalId.eq(id))
            .filter(listings::Column::ProductId.ne(product_id))
            .count(&orm(shop.db))
            .await?;
        if taken > 0 {
            return Err(ListingError::TakenByOther);
        }
        bol.update_offer(shop.http, id, &offer).await?;
        id.to_owned()
    } else {
        offer["ean"] = json!(ean);
        offer["condition"] = json!({ "category": "NEW" });
        bol.create_offer(shop.http, &offer).await?
    };
    record(shop.db, &connection, product_id, &id, cents, &state).await?;
    let listing = listing_of(shop.db, product_id, connection_id).await?;
    Ok(entry(shop.db, &connection, listing).await?)
}

/// Take the product off bol.
///
/// # Errors
/// It is not on this account, bol refused, or the database failed.
pub async fn unpublish(
    shop: &Shop<'_>,
    product_id: &str,
    connection_id: &str,
) -> Result<(), ListingError> {
    let (_, bol) = account(shop, connection_id).await?;
    let listing = listing_of(shop.db, product_id, connection_id)
        .await?
        .ok_or(ListingError::NotListed)?;
    bol.delete_offer(shop.http, &listing.external_id).await?;
    listings::Entity::delete_by_id(listing.id)
        .exec(&orm(shop.db))
        .await?;
    Ok(())
}

/// Whether the offer is for sale and why not, asked from bol now:
/// `{ countries: [{ countryCode, forSale, reasons }] }`.
///
/// # Errors
/// It is not on this account, bol refused, or the database failed.
pub async fn status(
    shop: &Shop<'_>,
    product_id: &str,
    connection_id: &str,
) -> Result<Value, ListingError> {
    let (_, bol) = account(shop, connection_id).await?;
    let listing = listing_of(shop.db, product_id, connection_id)
        .await?
        .ok_or(ListingError::NotListed)?;
    let offer = match bol.offer(shop.http, &listing.external_id).await {
        Ok(offer) => offer,
        Err(error) if error.status == 404 => return Err(ListingError::NotListed),
        Err(error) => return Err(error.into()),
    };
    let sold: Vec<(&str, bool)> = offer["countryAvailabilities"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|c| {
            Some((
                c["countryCode"].as_str()?,
                c["forSale"].as_bool().unwrap_or(false),
            ))
        })
        .collect();
    let reasons = if sold.iter().all(|(_, for_sale)| *for_sale) && !sold.is_empty() {
        Vec::new()
    } else {
        match bol.not_for_sale(shop.http, &listing.external_id).await {
            Ok(reasons) => reasons,
            Err(error) if error.status == 404 => Vec::new(),
            Err(error) => return Err(error.into()),
        }
    };
    let countries: Vec<Value> = ["NL", "BE"]
        .into_iter()
        .filter_map(|country| {
            let why = reasons.iter().find(|r| r["countryCode"] == country);
            let known = sold.iter().find(|(code, _)| *code == country);
            // Not offered in this country at all: nothing to say.
            if known.is_none() && why.is_none() {
                return None;
            }
            let for_sale = known.is_some_and(|(_, for_sale)| *for_sale);
            let why: Vec<Value> = why
                .filter(|_| !for_sale)
                .and_then(|r| r["reasons"].as_array())
                .into_iter()
                .flatten()
                .map(|reason| {
                    let text = |key: &str| reason[key].as_str().unwrap_or_default();
                    json!({
                        "category": text("category"),
                        "code": text("code"),
                        "description": text("description"),
                    })
                })
                .collect();
            Some(json!({ "countryCode": country, "forSale": for_sale, "reasons": why }))
        })
        .collect();
    Ok(json!({ "countries": countries }))
}
