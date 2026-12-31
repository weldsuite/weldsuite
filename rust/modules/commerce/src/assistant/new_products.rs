//! `/new-products`: draft products filled in from a supplier's list. They are
//! real products with status `draft`, with where every field came from kept in
//! `custom_fields.weldAssistant`, which the storefront never shows.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::HeaderMap;
use serde::Deserialize;
use serde_json::{Value, json};
use weldsuite_catalogs::permission_keys::{PRODUCTS_CREATE, PRODUCTS_READ, PRODUCTS_UPDATE};
use weldsuite_kit::{Created, Data, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use super::files::File;
use super::{Services, body};
use crate::wire::invalid;
use crate::{Caller, CommerceState, Refusal};

mod answer;
mod batch;
mod create;
mod likeness;
mod parse;
mod read;
mod rewrite;

pub(crate) use batch::batches;

/// The most products of one list.
pub(super) const ROWS: usize = 100;

/// A product as it stands in the list.
#[derive(Debug, Clone, Default)]
pub(crate) struct Listed {
    pub(crate) name: String,
    pub(crate) sku: Option<String>,
    pub(crate) barcode: Option<String>,
    /// Cents.
    pub(crate) cost: Option<i64>,
    pub(crate) price: Option<i64>,
    pub(crate) description: Option<String>,
    pub(crate) category: Option<String>,
}

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<CommerceState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/new-products",
            post(add).route_layer(gate.require([PRODUCTS_CREATE])),
        )
        .route(
            "/new-products",
            get(list).route_layer(gate.require([PRODUCTS_READ])),
        )
        .route(
            "/new-products/{batch}",
            get(one).route_layer(gate.require([PRODUCTS_READ])),
        )
        .route(
            "/new-products/{batch}/{product}",
            post(answer::answer).route_layer(gate.require([PRODUCTS_UPDATE])),
        )
        .route(
            "/new-products/{batch}/{product}/rewrite",
            post(rewrite::rewrite).route_layer(gate.require([PRODUCTS_UPDATE])),
        )
        .layer(DefaultBodyLimit::max(15 * 1024 * 1024))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Input {
    text: Option<String>,
    file: Option<File>,
    supplier_name: Option<String>,
    locale: Option<String>,
}

/// The rows of what was added: read as a table when it is one, else by AI.
async fn listed(
    caller: &Caller,
    services: &Services,
    input: &Input,
) -> Result<Vec<Listed>, Refusal> {
    let pasted = input.text.clone().unwrap_or_default();
    let source = match &input.file {
        Some(file) => {
            let read = file
                .read(services, caller, "weldcommerce_price_list_file")
                .await?;
            format!("{read}\n{pasted}")
        }
        None => pasted,
    };
    let source = source.trim();
    if source.is_empty() {
        return Err(invalid("text", "Paste the list or add a file"));
    }
    if source.chars().count() > 60_000 {
        return Err(invalid("text", "The text is too long"));
    }
    let rows = match parse::csv(source) {
        Some(rows) => rows,
        None => read::by_model(caller, services, source).await?,
    };
    if rows.is_empty() {
        return Err(invalid("text", "No products were found in this list"));
    }
    if rows.len() > ROWS {
        return Err(invalid("text", "A list can have at most 100 products"));
    }
    Ok(rows)
}

async fn add(
    State(state): State<CommerceState>,
    caller: Caller,
    services: Services,
    headers: HeaderMap,
    bytes: Bytes,
) -> Response {
    const FAILED: &str = "Failed to add the products";
    let result = async {
        let input: Input = body(&headers, &bytes)?;
        let rows = listed(&caller, &services, &input).await?;
        let source = input
            .supplier_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or_else(|| input.file.as_ref().map(|f| f.name.as_str()))
            .unwrap_or_default()
            .chars()
            .take(255)
            .collect::<String>();
        create::create(
            &state,
            &caller,
            &services,
            create::Batch {
                id: generate_id("npb"),
                source,
                locale: input.locale.clone(),
            },
            rows,
        )
        .await
    }
    .await;
    match result {
        Ok(data) => Created(data).into_response(),
        Err(refusal) => refusal.respond(FAILED),
    }
}

async fn list(caller: Caller) -> Response {
    const FAILED: &str = "Failed to fetch the new products";
    match batches(&caller.db).await {
        Ok(batches) => Data(batches).into_response(),
        Err(refusal) => refusal.respond(FAILED),
    }
}

async fn one(caller: Caller, Path(id): Path<String>) -> Response {
    const FAILED: &str = "Failed to fetch the new products";
    match batch::load(&caller.db, &id).await {
        Ok(Some(batch)) => Data(batch).into_response(),
        Ok(None) => Refusal::not_found("List", &id).respond(FAILED),
        Err(refusal) => refusal.respond(FAILED),
    }
}

/// The marker's place in `custom_fields`.
pub(super) const KEY: &str = "weldAssistant";

/// A batch's marker on a product, and `custom_fields` without it.
pub(super) fn without_marker(custom: Option<&Value>) -> Value {
    let mut fields = custom
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    fields.remove(KEY);
    if fields.is_empty() {
        Value::Null
    } else {
        json!(fields)
    }
}
