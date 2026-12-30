//! `/offers`: stock an offer would help to sell, by fixed rules over what was
//! sold, what is left and what expires. No model: every number is counted.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::HeaderMap;
use serde::Deserialize;
use serde_json::json;
use time::{Duration, OffsetDateTime};
use weldsuite_catalogs::entity_events::DISCOUNT_CREATED;
use weldsuite_catalogs::permission_keys::{
    DISCOUNTS_CREATE, DISCOUNTS_READ, DISCOUNTS_UPDATE, PRODUCTS_READ,
};
use weldsuite_core_domain::app_assistant::{self, Did};
use weldsuite_db::{OrmConn, orm};
use weldsuite_kit::{Created, Data, random_string};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use super::{APP, body, date_of};
use crate::discounts::{insert_offer, offer_event};
use crate::wire::invalid;
use crate::{Caller, CommerceState, Refusal};

mod find;
pub(crate) use find::{Idea, ideas};

/// The most offers listed.
const SHOWN: usize = 20;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<CommerceState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/offers",
            get(list).route_layer(gate.require([DISCOUNTS_READ, PRODUCTS_READ])),
        )
        .route(
            "/offers/{id}",
            get(one).route_layer(gate.require([DISCOUNTS_READ, PRODUCTS_READ])),
        )
        .route(
            "/offers/{id}/start",
            post(start).route_layer(gate.require([DISCOUNTS_CREATE])),
        )
        .route(
            "/offers/{id}/dismiss",
            post(dismiss).route_layer(gate.require([DISCOUNTS_UPDATE])),
        )
}

async fn list(caller: Caller) -> Response {
    const FAILED: &str = "Failed to fetch offer ideas";
    match ideas(&caller.db).await {
        Ok(found) => {
            Data(found.iter().take(SHOWN).map(Idea::row).collect::<Vec<_>>()).into_response()
        }
        Err(refusal) => refusal.respond(FAILED),
    }
}

async fn found(caller: &Caller, id: &str) -> Result<Idea, Refusal> {
    ideas(&caller.db)
        .await?
        .into_iter()
        .find(|idea| idea.item.product_id == id)
        .ok_or_else(|| Refusal::not_found("Offer", id))
}

async fn one(caller: Caller, Path(id): Path<String>) -> Response {
    const FAILED: &str = "Failed to fetch the offer idea";
    match found(&caller, &id).await {
        Ok(idea) => Data(idea.full()).into_response(),
        Err(refusal) => refusal.respond(FAILED),
    }
}

#[derive(Debug, Deserialize)]
struct Start {
    percent: u32,
    until: String,
    code: Option<String>,
}

const CODE_ALPHABET: &str = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

async fn start(
    State(state): State<CommerceState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    bytes: Bytes,
) -> Response {
    const FAILED: &str = "Failed to start the offer";
    let result = async {
        let input: Start = body(&headers, &bytes)?;
        if !(1..=90).contains(&input.percent) {
            return Err(invalid("percent", "Choose between 1 and 90 percent"));
        }
        let today = OffsetDateTime::now_utc().date();
        let until = date_of(&input.until)
            .filter(|until| *until >= today && *until <= today + Duration::days(366))
            .ok_or_else(|| invalid("until", "Choose a date from today up to a year ahead"))?;
        let code = input
            .code
            .as_deref()
            .map(str::trim)
            .filter(|c| !c.is_empty())
            .map_or_else(
                || format!("OFFER-{}", random_string(6, CODE_ALPHABET)),
                str::to_uppercase,
            );
        if code.chars().count() > 50 {
            return Err(invalid("code", "The code is too long"));
        }
        // The idea may be gone by now; the person still decides about the product.
        let idea = found(&caller, &id).await?;
        let mut tx = caller.db.begin().await?;
        let row = insert_offer(
            &mut tx,
            &caller.user_id,
            &idea.item.name,
            &code,
            input.percent,
            &id,
            &format!("{until}T23:59:59.000Z"),
        )
        .await?;
        let discount = row["id"].as_str().unwrap_or_default().to_owned();
        app_assistant::record(
            &OrmConn::new(&mut tx),
            Did {
                app: APP,
                what: "started_offer",
                why: "you_said",
                params: json!({
                    "product": idea.item.name,
                    "percent": input.percent,
                    "until": until.to_string(),
                }),
                entity_type: "discount",
                entity_id: &discount,
                undo: Some(json!({ "discountId": discount })),
            },
        )
        .await?;
        tx.commit().await?;
        caller.publish(&state, DISCOUNT_CREATED, &discount, &offer_event(&row));
        Ok::<_, Refusal>(json!({ "discountId": discount }))
    }
    .await;
    match result {
        Ok(data) => Created(data).into_response(),
        Err(refusal) => refusal.respond(FAILED),
    }
}

async fn dismiss(caller: Caller, Path(id): Path<String>) -> Response {
    const FAILED: &str = "Failed to dismiss the offer idea";
    let result = async {
        found(&caller, &id).await?;
        app_assistant::answer(
            &orm(&caller.db),
            APP,
            &format!("offer:{id}"),
            &caller.user_id,
            &app_assistant::Answer {
                how: "dismissed".to_owned(),
                until: Some(OffsetDateTime::now_utc() + Duration::days(30)),
            },
        )
        .await?;
        Ok::<_, Refusal>(json!({ "id": id }))
    }
    .await;
    match result {
        Ok(data) => Data(data).into_response(),
        Err(refusal) => refusal.respond(FAILED),
    }
}
