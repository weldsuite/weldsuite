//! `GET /questions` and `POST /questions/{id}/answer`: the orders that wait
//! for a person, one question each, and their answers. The questions are the
//! rows of [`super::orders`] that wait; an answer goes through the same
//! domain functions as the order's own page.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::HeaderMap;
use serde::Deserialize;
use serde_json::{Value, json};
use time::{Duration, OffsetDateTime};
use weldsuite_catalogs::entity_events::{
    COMMERCE_COMPANY_SETTINGS_UPDATED, EventName, ORDER_CANCELLED, ORDER_UPDATED,
};
use weldsuite_catalogs::permission_keys::{COMPANIES_UPDATE, ORDERS_READ, ORDERS_UPDATE};
use weldsuite_commerce_domain::vat::Taxation;
use weldsuite_commerce_domain::{accounts, approvals, money, orders::write};
use weldsuite_core_domain::app_assistant::{self, Did};
use weldsuite_db::OrmConn;
use weldsuite_emails::EmailLocale;
use weldsuite_kit::Data;
use weldsuite_kit::validation::Field;
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use super::{APP, body, done, gone, orders, settings};
use crate::payments::Settle;
use crate::wire::{invalid, refuse};
use crate::{Caller, CommerceState, Refusal, decide};

mod build;
pub(crate) use build::build;

/// The most questions on one screen.
const LIMIT: i64 = 50;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<CommerceState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/questions",
            get(list).route_layer(gate.require([ORDERS_READ])),
        )
        .route(
            "/questions/{id}/answer",
            post(answer).route_layer(gate.require([ORDERS_UPDATE])),
        )
}

/// The waiting orders' questions, the longest waiting first.
pub(crate) async fn waiting(
    caller: &Caller,
    answered: &orders::Answered,
    limit: i64,
) -> Result<Vec<Value>, Refusal> {
    let rows = orders::rows(
        &caller.db,
        answered,
        orders::Filter {
            view: "waiting",
            limit,
            oldest_first: true,
            ..orders::Filter::default()
        },
    )
    .await?;
    build(
        &caller.db,
        &rows,
        &settings(&caller.db).await?,
        &caller.user_id,
    )
    .await
}

async fn list(caller: Caller) -> Response {
    const FAILED: &str = "Failed to fetch the questions about orders";
    let result = async {
        let answered = orders::Answered::load(&caller.db).await?;
        waiting(&caller, &answered, LIMIT).await
    }
    .await;
    match result {
        Ok(questions) => Data(questions).into_response(),
        Err(refusal) => refusal.respond(FAILED),
    }
}

/// What a question is about: its kind and what follows it in its id.
pub(crate) fn parts(id: &str) -> Option<(&str, &str)> {
    let (kind, rest) = id.split_once(':')?;
    matches!(
        kind,
        "approval" | "address" | "payment" | "product" | "stock"
    )
    .then_some((kind, rest))
    .filter(|(_, rest)| !rest.is_empty())
}

/// The order a question is about.
async fn order_of(caller: &Caller, id: &str) -> Result<Option<String>, Refusal> {
    use sea_orm::{EntityTrait, QuerySelect};
    use weldsuite_schema::tenant::order_items;

    Ok(match parts(id) {
        Some(("approval" | "address" | "payment", order)) => Some(order.to_owned()),
        Some(("stock", rest)) => rest.split_once(':').map(|(order, _)| order.to_owned()),
        Some(("product", item)) => {
            order_items::Entity::find_by_id(item)
                .select_only()
                .column(order_items::Column::OrderId)
                .into_tuple()
                .one(&weldsuite_db::orm(&caller.db))
                .await?
        }
        _ => None,
    })
}

/// The question with this id, when it is still open (a snoozed one counts).
pub(crate) async fn find(caller: &Caller, id: &str) -> Result<(Value, Value), Refusal> {
    let Some(order) = order_of(caller, id).await? else {
        return Err(gone());
    };
    let answered = orders::Answered::load(&caller.db).await?;
    let rows = orders::rows(
        &caller.db,
        &answered,
        orders::Filter {
            order_id: Some(&order),
            limit: 1,
            ..orders::Filter::default()
        },
    )
    .await?;
    let Some(row) = rows.into_iter().find(|row| row["question"] == id) else {
        return Err(gone());
    };
    let built = build(
        &caller.db,
        std::slice::from_ref(&row),
        &settings(&caller.db).await?,
        &caller.user_id,
    )
    .await?;
    let question = built.into_iter().next().ok_or_else(gone)?;
    Ok((row, question))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Answer {
    how: String,
    amount: Option<f64>,
    address: Option<Address>,
    product_id: Option<String>,
    variant_id: Option<String>,
    comment: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Address {
    address1: String,
    address2: Option<String>,
    city: String,
    postal_code: Option<String>,
    country: String,
}

/// The order's address with the corrected parts; names and phone stay.
fn corrected(old: &Value, new: &Address) -> Result<Value, Refusal> {
    let text = |value: &str, field: &str, max: usize| {
        let value = value.trim();
        if value.is_empty() || value.chars().count() > max {
            Err(invalid(field, "The address is not complete"))
        } else {
            Ok(value.to_owned())
        }
    };
    let country = new.country.trim().to_uppercase();
    if country.len() != 2 {
        return Err(invalid("address", "The address is not complete"));
    }
    let mut out = old.as_object().cloned().unwrap_or_default();
    for old_name in [
        "line1",
        "line2",
        "street",
        "houseNumber",
        "postal_code",
        "zip",
        "countryCode",
    ] {
        out.remove(old_name);
    }
    let cut = |value: Option<&str>| {
        value
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(|v| v.chars().take(255).collect::<String>())
    };
    out.insert(
        "address1".into(),
        json!(text(&new.address1, "address", 255)?),
    );
    out.insert("address2".into(), json!(cut(new.address2.as_deref())));
    out.insert("city".into(), json!(text(&new.city, "address", 100)?));
    out.insert("postalCode".into(), json!(cut(new.postal_code.as_deref())));
    out.insert("country".into(), json!(country));
    Ok(Value::Object(out))
}

/// Publishes the order as it is now.
async fn publish_order(
    state: &CommerceState,
    caller: &Caller,
    order_id: &str,
    event: EventName,
) -> Result<(), Refusal> {
    if let Some(order) = crate::orders::fetch(&caller.db, order_id)
        .await
        .map_err(refuse)?
    {
        caller.publish(state, event, order_id, &crate::orders::event(&order));
    }
    Ok(())
}

/// Takes the question off the list for now (`wait`) or for good (`handled`).
async fn set_aside(
    caller: &Caller,
    question: &str,
    how: &str,
    until: Option<OffsetDateTime>,
) -> Result<(), Refusal> {
    let mut conn = caller.db.acquire().await?;
    app_assistant::answer(
        &OrmConn::new(&mut conn),
        APP,
        question,
        &caller.user_id,
        &app_assistant::Answer {
            how: how.to_owned(),
            until,
        },
    )
    .await?;
    Ok(())
}

async fn decide_approval(
    state: &CommerceState,
    caller: &Caller,
    order_id: &str,
    approve: bool,
    comment: Option<&str>,
    raise: Option<Raise<'_>>,
) -> Result<(), Refusal> {
    let staff = crate::orders::staff_actor(caller).await;
    let by = approvals::Decider {
        person_id: None,
        staff: Some(staff.clone()),
    };
    let mut tx = caller.db.begin().await?;
    if let Some(raise) = &raise {
        accounts::set_company_settings(
            &mut tx,
            raise.company_id,
            Some((raise.to, raise.currency.to_owned())),
        )
        .await
        .map_err(refuse)?;
        app_assistant::record(
            &OrmConn::new(&mut tx),
            Did {
                app: APP,
                what: "raised_limit",
                why: "you_said",
                params: json!({
                    "company": raise.company_name,
                    "from": super::rules::as_number(raise.from),
                    "to": super::rules::as_number(raise.to),
                }),
                entity_type: "company",
                entity_id: raise.company_id,
                undo: Some(json!({
                    "companyId": raise.company_id,
                    "from": money::format(raise.from),
                    "currency": raise.currency,
                })),
            },
        )
        .await?;
    }
    let decided = approvals::decide(&mut tx, order_id, approve, comment, &by)
        .await
        .map_err(refuse)?;
    tx.commit().await?;
    if let Some(raise) = &raise {
        caller.publish(
            state,
            COMMERCE_COMPANY_SETTINGS_UPDATED,
            raise.company_id,
            &json!({ "companyId": raise.company_id }),
        );
    }
    let follow = decide::Followup {
        db: &caller.db,
        events: &state.events,
        ctx: &caller.events,
        config: &state.payments,
        http: state.http.as_ref(),
        mail: &state.mail,
        workspace_id: &caller.workspace_id,
        user_id: &caller.user_id,
        locale: EmailLocale::EN,
    };
    decide::after_decision(&follow, &decided, comment, staff["name"].as_str()).await;
    Ok(())
}

struct Raise<'a> {
    company_id: &'a str,
    company_name: Option<&'a str>,
    currency: &'a str,
    from: money::Cents,
    to: money::Cents,
}

#[allow(
    clippy::too_many_lines,
    reason = "one arm per kind, read top to bottom"
)]
async fn apply(
    state: &CommerceState,
    caller: &Caller,
    row: &Value,
    question: &Value,
    answer: &Answer,
) -> Result<(), Refusal> {
    let id = question["id"].as_str().unwrap_or_default();
    let order = question["orderId"].as_str().unwrap_or_default();
    let kind = question["kind"].as_str().unwrap_or_default();
    let tomorrow = OffsetDateTime::now_utc() + Duration::days(1);
    let comment = answer
        .comment
        .as_deref()
        .map(str::trim)
        .filter(|c| !c.is_empty());
    // As long as the order's own page takes: a reason to cancel is shorter.
    let (most, refusal) = match answer.how.as_str() {
        "cancel_order" => (500, "Must be text of at most 500 characters"),
        _ => (2000, "Must be text of at most 2000 characters"),
    };
    if comment.is_some_and(|c| c.chars().count() > most) {
        return Err(invalid("comment", refusal));
    }
    match (kind, answer.how.as_str()) {
        ("approval", how @ ("approve" | "reject")) => {
            decide_approval(state, caller, order, how == "approve", comment, None).await?;
        }
        ("approval", "raise_limit") => {
            done::require(caller, COMPANIES_UPDATE)?;
            let company = question["companyId"]
                .as_str()
                .ok_or_else(|| invalid("how", "This order has no company limit to raise"))?;
            let to = answer
                .amount
                .and_then(|a| money::parse(&format!("{a:.2}")))
                .filter(|a| *a <= money::MAX_CENTS)
                .ok_or_else(|| invalid("amount", "Give the new limit"))?;
            let total =
                money::parse(&format!("{:.2}", row["total"].as_f64().unwrap_or(0.0))).unwrap_or(0);
            if to < total {
                return Err(invalid("amount", "The new limit is below this order"));
            }
            let mut conn = caller.db.acquire().await?;
            let from = accounts::company_settings(&mut conn, company)
                .await
                .map_err(refuse)?["approvalThreshold"]
                .as_str()
                .and_then(money::parse);
            drop(conn);
            let from =
                from.ok_or_else(|| invalid("how", "This order has no company limit to raise"))?;
            let raise = Raise {
                company_id: company,
                company_name: question["companyName"].as_str(),
                currency: question["currency"].as_str().unwrap_or("EUR"),
                from,
                to,
            };
            decide_approval(state, caller, order, true, comment, Some(raise)).await?;
        }
        ("address", "correct") => {
            let new = answer
                .address
                .as_ref()
                .ok_or_else(|| invalid("address", "The address is not complete"))?;
            let patch = write::Patch {
                shipping_address: Field::Set(corrected(&row["address"], new)?),
                ..write::Patch::default()
            };
            let mut tx = caller.db.begin().await?;
            let tax = Taxation {
                http: state.http.as_ref(),
            };
            write::update(&mut tx, &tax, order, &patch)
                .await
                .map_err(refuse)?;
            tx.commit().await?;
            publish_order(state, caller, order, ORDER_UPDATED).await?;
        }
        ("payment_failed", "send_link") => {
            let settle = Settle {
                events: &state.events,
                ctx: &caller.events,
                db: &caller.db,
                config: &state.payments,
                workspace_id: &caller.workspace_id,
                user_id: &caller.user_id,
                http: state.http.as_ref(),
            };
            let previous = build::last_return_url(&caller.db, order).await?;
            super::rules::send_link(&settle, order, previous.as_deref()).await?;
        }
        ("payment_failed", "wait") => set_aside(caller, id, "wait", Some(tomorrow)).await?,
        ("payment_failed", "cancel_order") => {
            let mut tx = caller.db.begin().await?;
            write::cancel(&mut tx, order, comment)
                .await
                .map_err(refuse)?;
            tx.commit().await?;
            publish_order(state, caller, order, ORDER_CANCELLED).await?;
        }
        ("unknown_product", "is_product") => {
            let product = answer
                .product_id
                .as_deref()
                .ok_or_else(|| invalid("productId", "Choose the product"))?;
            let item = question["orderItemId"].as_str().unwrap_or_default();
            let mut tx = caller.db.begin().await?;
            write::link_item(&mut tx, order, item, product, answer.variant_id.as_deref())
                .await
                .map_err(refuse)?;
            tx.commit().await?;
            publish_order(state, caller, order, ORDER_UPDATED).await?;
        }
        ("no_stock", "wait") => {
            // Until the next delivery is due, else tomorrow.
            let until = question["expectedOn"]
                .as_str()
                .and_then(build::midnight)
                .filter(|at| *at > tomorrow)
                .unwrap_or(tomorrow);
            set_aside(caller, id, "wait", Some(until)).await?;
        }
        ("address" | "unknown_product" | "no_stock", "handled") => {
            set_aside(caller, id, "handled", None).await?;
        }
        _ => return Err(invalid("how", "That is not an answer to this question")),
    }
    Ok(())
}

async fn answer(
    State(state): State<CommerceState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    bytes: Bytes,
) -> Response {
    const FAILED: &str = "Failed to answer the question";
    let result = async {
        let input: Answer = body(&headers, &bytes)?;
        let (row, question) = find(&caller, &id).await?;
        apply(&state, &caller, &row, &question, &input).await?;
        let order = question["orderId"].clone();
        Ok::<_, Refusal>(json!({ "id": id, "how": input.how, "orderId": order }))
    }
    .await;
    match result {
        Ok(data) => Data(data).into_response(),
        Err(refusal) => refusal.respond(FAILED),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_question_id_names_its_kind() {
        assert_eq!(parts("approval:ord_1"), Some(("approval", "ord_1")));
        assert_eq!(parts("stock:ord_1:prod_2"), Some(("stock", "ord_1:prod_2")));
        assert_eq!(parts("refund:ord_1"), None);
        assert_eq!(parts("address:"), None);
    }

    #[test]
    fn a_corrected_address_keeps_the_name_and_drops_the_old_parts() {
        let old = json!({ "name": "A", "line1": "Old", "zip": "1", "countryCode": "nl" });
        let new = Address {
            address1: "Kade 1".into(),
            address2: None,
            city: "Delft".into(),
            postal_code: Some("2611 AA".into()),
            country: "nl".into(),
        };
        let out = corrected(&old, &new).ok().expect("complete");
        assert_eq!(out["name"], "A");
        assert_eq!(out["country"], "NL");
        assert!(out.get("line1").is_none() && out.get("zip").is_none());
    }
}
