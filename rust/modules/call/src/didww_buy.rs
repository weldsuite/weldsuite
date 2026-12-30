//! Buying a number at DIDWW (ADR CALL-012): price, the registration check,
//! the charge (on the plan's payment method, or from bought credits;
//! ADR CALL-014, [`crate::number_billing`]), the order, and finishing the order once DIDWW has
//! completed it, in the request when it is quick and from DIDWW's callback
//! when it isn't. A regulated number is then submitted for verification;
//! a rejected one can be submitted again, and an active one registered for
//! emergency calling. Releasing a number ends it at DIDWW.
//!
//! Money first, then the order: a definitive refusal by DIDWW gives the
//! money back and removes the number; an answer that never came leaves the
//! number `ordering` with its charge, because the order may exist and its
//! callback finishes it.

// Handlers here fail with the response they answer, as the call module does.
#![allow(clippy::result_large_err)]

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::{HeaderMap, StatusCode};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::{Value, json};
use time::PrimitiveDateTime;
use weldsuite_catalogs::entity_events::{
    EventName, VOIP_PHONE_NUMBER_CREATED, VOIP_PHONE_NUMBER_UPDATED,
};
use weldsuite_core_domain::credits::{Consumed, LedgerEntry, purchase_credits, refund_credits};
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_didww::{
    Did, Didww, DidwwError, NewEmergencyVerification, NewOrder, NewVerification, Order,
    OrderStatus, Pick, Problem, Validation, Verification,
};
use weldsuite_kit::validation::{Presence, Text};
use weldsuite_kit::{ApiError, Created, CreditShortfall, Data, generate_id};
use weldsuite_schema::master::credit_transactions;
use weldsuite_schema::tenant::{
    voip_phone_numbers as numbers, voip_registration_documents as documents,
};

use crate::didww_registration::{Registration, dry_run, load_registration};
use crate::didww_search::is_didww_id;
use crate::didww_support::{
    PROVIDER, Tokens, client, failed, find_number, internal_failure, next_month, pro_rata,
    read_number, registration_incomplete, tokens_for, unavailable, year_month,
};
use crate::number_billing::{NumberBilling, NumberPurchase};
use crate::numbers::price_list;
use crate::registry::{self, Bought, OwnRow};
use crate::{CallState, Caller, validate};

/// How long a buy waits for DIDWW to complete the order before it answers
/// with the number still `ordering`.
const ORDER_WAIT_ATTEMPTS: u32 = 5;
const ORDER_WAIT_STEP: std::time::Duration = std::time::Duration::from_secs(2);

/// What finishing and verifying a number needs, from a request or a callback.
pub(crate) struct Ctx<'a> {
    pub(crate) didww: &'a Didww,
    pub(crate) db: &'a PgPool,
    pub(crate) master: &'a PgPool,
    /// `workspaces.id`.
    pub(crate) workspace_id: &'a str,
    /// What the workspace's registry rows are keyed by.
    pub(crate) registry_ref: &'a str,
    /// The plan's charge, where plans are billed.
    pub(crate) billing: Option<&'a dyn NumberBilling>,
    /// Publishes an entity event for the request (or the system).
    pub(crate) publish: &'a (dyn Fn(EventName, &str, &Value) + Sync),
}

impl Ctx<'_> {
    /// What DIDWW sends back in its callback to find the number by.
    fn reference(&self, row_id: &str) -> String {
        format!("{}:{row_id}", self.workspace_id)
    }

    fn callback_url(&self) -> String {
        self.didww.settings().callback_url()
    }

    fn announce(&self, row: &numbers::Model) {
        (self.publish)(
            VOIP_PHONE_NUMBER_UPDATED,
            &row.id,
            &json!({
                "id": row.id,
                "phoneNumber": row.phone_number,
                "status": row.status,
                "verificationStatus": row.verification_status,
                "emergencyStatus": row.emergency_status,
            }),
        );
    }
}

fn purchase_key(row_id: &str, created: PrimitiveDateTime) -> String {
    format!("phone-number:{row_id}:{}", year_month(created))
}

async fn update_row(db: &PgPool, id: &str, set: numbers::ActiveModel) -> Result<(), DbErr> {
    numbers::Entity::update_many()
        .set(set)
        .filter(numbers::Column::Id.eq(id))
        .exec(&orm(db))
        .await?;
    Ok(())
}

async fn reload(db: &PgPool, id: &str) -> Result<numbers::Model, String> {
    find_number(db, id)
        .await
        .map_err(|error| error.to_string())?
        .ok_or_else(|| format!("number {id} is gone"))
}

// ── buying ──────────────────────────────────────────────────────────────────

/// `POST /phone-numbers/buy`.
struct Buy {
    group_id: String,
    sku_id: String,
    country_code: String,
    number_type: String,
    reservation_id: Option<String>,
    available_number_id: Option<String>,
    number: Option<String>,
    identity_id: Option<String>,
    address_id: Option<String>,
    service_description: Option<String>,
    display_name: Option<String>,
}

fn read_buy(
    issues: &mut weldsuite_kit::validation::Issues,
    fields: &serde_json::Map<String, Value>,
) -> Buy {
    let id = |issues: &mut weldsuite_kit::validation::Issues, key: &str, presence| {
        issues
            .text_with(fields, key, presence, Text::trimmed(Some(1), Some(64)))
            .into_option()
    };
    let group_id = id(issues, "groupId", Presence::Required).unwrap_or_default();
    let sku_id = id(issues, "skuId", Presence::Required).unwrap_or_default();
    let country_code = issues
        .text(fields, "countryCode", Presence::Required, Some(2), Some(2))
        .into_option()
        .unwrap_or_default();
    let number_type = issues
        .choice(
            fields,
            "numberType",
            Presence::Required,
            &["local", "national", "mobile", "toll_free"],
        )
        .into_option()
        .unwrap_or_default();
    let number = issues
        .text_with(
            fields,
            "number",
            Presence::Optional,
            Text::trimmed(Some(5), Some(20)),
        )
        .into_option();
    if number
        .as_deref()
        .is_some_and(|number| !number.bytes().all(|b| b.is_ascii_digit()))
    {
        issues.custom("number", "Enter the number as digits");
    }
    Buy {
        group_id,
        sku_id,
        country_code,
        number_type,
        reservation_id: id(issues, "reservationId", Presence::Optional),
        available_number_id: id(issues, "availableNumberId", Presence::Optional),
        number,
        identity_id: id(issues, "identityId", Presence::Optional),
        address_id: id(issues, "addressId", Presence::Optional),
        service_description: issues
            .text_with(
                fields,
                "serviceDescription",
                Presence::Optional,
                Text::trimmed(Some(1), Some(500)),
            )
            .into_option(),
        display_name: issues
            .text_with(
                fields,
                "displayName",
                Presence::Optional,
                Text::trimmed(Some(1), Some(100)),
            )
            .into_option(),
    }
}

fn problem(field: &str, message: &str) -> Problem {
    Problem {
        field: Some(field.to_owned()),
        message: message.to_owned(),
    }
}

/// An order DIDWW refused outright (not an answer that never came).
fn order_refused(error: &DidwwError) -> bool {
    matches!(error.status(), Some(400..=499))
}

/// The tokens a purchase charged, read from the ledger (positive).
async fn charged(master: &PgPool, key: &str) -> Result<Option<i64>, DbErr> {
    let amount: Option<i32> = credit_transactions::Entity::find()
        .select_only()
        .column(credit_transactions::Column::Amount)
        .filter(credit_transactions::Column::IdempotencyKey.eq(key))
        .into_tuple()
        .one(&orm(master))
        .await?;
    Ok(amount.map(|amount| i64::from(amount).abs()))
}

/// What a number's first charge needs.
struct First<'a> {
    row: &'a numbers::Model,
    user_id: &'a str,
    /// What the plan's invoice calls the number.
    name: &'a str,
    tokens: Tokens,
    metadata: Value,
}

/// The first charge, before the order: on the plan's payment method for the
/// rest of its month, or, where the plan doesn't bill the workspace, from
/// bought credits for the rest of the calendar month. `Err` is the refusal to
/// answer with.
async fn pay(ctx: &Ctx<'_>, first: First<'_>) -> Result<(), Response> {
    if let Some(billing) = ctx.billing {
        let billed = billing
            .charge(NumberPurchase {
                workspace_id: ctx.workspace_id,
                user_id: first.user_id,
                number_id: &first.row.id,
                name: first.name,
                monthly: first.tokens.monthly,
                setup: first.tokens.setup,
            })
            .await
            .map_err(IntoResponse::into_response)?;
        if billed {
            return Ok(());
        }
    }
    let row = first.row;
    let paid = purchase_credits(
        ctx.master,
        &LedgerEntry {
            workspace_id: ctx.workspace_id,
            amount: pro_rata(first.tokens.monthly, row.created_at) + first.tokens.setup,
            service_type: Some("phone_number"),
            idempotency_key: Some(purchase_key(&row.id, row.created_at)),
            reference_id: Some(&row.id),
            reference_type: Some("voip_phone_number"),
            description: Some(format!(
                "Phone number {} {}",
                row.country_code,
                row.number_type.as_deref().unwrap_or_default()
            )),
            metadata: Some(first.metadata),
        },
        Some(first.user_id),
    )
    .await;
    match paid {
        Ok(Consumed::Ok { .. }) => Ok(()),
        Ok(Consumed::Insufficient {
            current_balance,
            required,
        }) =>
        {
            #[allow(clippy::cast_precision_loss)]
            Err(ApiError::insufficient_credits(Some(CreditShortfall {
                current_balance: Some(current_balance as f64),
                required: Some(required as f64),
                shortfall: Some((required - current_balance) as f64),
            }))
            .into_response())
        }
        Err(error) => Err(internal_failure(&error, "Failed to buy the number")),
    }
}

/// Gives a purchase's money back, once: the plan's charge is refunded, or the
/// credits are returned (that refund has a key of its own).
async fn give_back(ctx: &Ctx<'_>, row: &numbers::Model, reason: &str) -> Result<(), String> {
    if let Some(billing) = ctx.billing
        && billing.refund(ctx.workspace_id, &row.id).await?
    {
        return Ok(());
    }
    let key = purchase_key(&row.id, row.created_at);
    let amount = charged(ctx.master, &key)
        .await
        .map_err(|error| error.to_string())?
        .unwrap_or(0);
    if amount <= 0 {
        return Ok(());
    }
    refund_credits(
        ctx.master,
        &LedgerEntry {
            workspace_id: ctx.workspace_id,
            amount,
            service_type: Some("phone_number"),
            idempotency_key: Some(format!("{key}:refund")),
            reference_id: Some(&row.id),
            reference_type: Some("voip_phone_number"),
            description: Some(reason.to_owned()),
            metadata: None,
        },
    )
    .await
    .map(|_| ())
    .map_err(|error| error.to_string())
}

/// A number that will not be: out of the list, and its picked number free
/// to be bought again (the number is unique across removed rows too).
async fn discard(db: &PgPool, row: &numbers::Model, status: &str) -> Result<(), DbErr> {
    let now = utc_now();
    update_row(
        db,
        &row.id,
        numbers::ActiveModel {
            status: Set(status.to_owned()),
            phone_number: Set(format!("{status}:{}", row.id)),
            deleted_at: Set(Some(now)),
            updated_at: Set(now),
            ..Default::default()
        },
    )
    .await
}

/// `POST /api/telephony/phone-numbers/buy`.
#[allow(clippy::too_many_lines)] // the order of work, step by step
pub(crate) async fn buy(
    State(state): State<CallState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let data = match validate(&headers, &body, read_buy) {
        Ok(data) => data,
        Err(response) => return *response,
    };
    for id in [
        Some(&data.group_id),
        Some(&data.sku_id),
        data.reservation_id.as_ref(),
        data.available_number_id.as_ref(),
    ]
    .into_iter()
    .flatten()
    {
        if !is_didww_id(id) {
            return ApiError::bad_request("This number is not available").into_response();
        }
    }
    let result = async {
        let didww = client(&state).map_err(|response| *response)?;
        let master = caller
            .master(&state)
            .ok_or_else(|| internal_failure(&"no master database", "Failed to buy the number"))?;
        let registry_ref =
            registry::reference(caller.clerk_org_id.as_deref(), &caller.workspace_id);
        let publish = |event: EventName, id: &str, payload: &Value| {
            caller.publish(&state, event, id, payload);
        };
        let ctx = Ctx {
            didww: &didww,
            db: &caller.db,
            master: &master,
            workspace_id: &caller.workspace_id,
            registry_ref: &registry_ref,
            billing: state.number_billing.as_deref(),
            publish: &publish,
        };
        // What the group is, from DIDWW: its country and registration are
        // not taken from the browser.
        let group = didww.did_group(&data.group_id).await.map_err(|error| {
            if error.is_status(404) {
                ApiError::conflict("This number is no longer available").into_response()
            } else {
                failed(&error, "Failed to read a number group")
            }
        })?;
        let country = group
            .country_iso
            .clone()
            .unwrap_or_else(|| data.country_code.clone())
            .to_ascii_uppercase();
        if !country.eq_ignore_ascii_case(&data.country_code)
            || group.number_type != data.number_type
        {
            return Err(ApiError::bad_request("This number is not available").into_response());
        }
        let Some(sku) = group.skus.iter().find(|sku| sku.id == data.sku_id) else {
            return Err(ApiError::conflict("This number is no longer available").into_response());
        };
        let rows = price_list(&master, false)
            .await
            .map_err(|error| internal_failure(&error, "Failed to buy the number"))?;
        let Some(tokens) = tokens_for(&rows, &country, &data.number_type) else {
            return Err(
                ApiError::bad_request("No pricing configured for this phone number type")
                    .into_response(),
            );
        };
        let now = utc_now();

        // The registration, when the group's numbers need one.
        let mut registration = None;
        if let Some(requirement_id) = &group.requirement_id {
            let requirement = didww
                .requirement(requirement_id)
                .await
                .map_err(|error| failed(&error, "Failed to read a requirement"))?;
            let mut missing = Vec::new();
            if data.address_id.is_none() {
                missing.push(problem("addressId", "An address is required"));
            }
            if requirement.service_description_required && data.service_description.is_none() {
                missing.push(problem(
                    "serviceDescription",
                    "Describe how the number will be used",
                ));
            }
            if !missing.is_empty() {
                return Err(registration_incomplete(&missing));
            }
            let loaded = load_registration(
                &caller.db,
                data.identity_id.as_deref(),
                data.address_id.as_deref(),
            )
            .await?;
            if let Validation::Problems(problems) = dry_run(&didww, requirement_id, &loaded).await?
            {
                return Err(registration_incomplete(&problems));
            }
            registration = Some(loaded);
        }

        // The number's row, `ordering`, before any money moves.
        let id = generate_id("vpn");
        let phone = data
            .number
            .as_ref()
            .map_or_else(|| format!("pending:{id}"), |digits| format!("+{digits}"));
        let taken: Option<String> = numbers::Entity::find()
            .select_only()
            .column(numbers::Column::Id)
            .filter(numbers::Column::PhoneNumber.eq(&phone))
            .into_tuple()
            .one(&orm(&caller.db))
            .await
            .map_err(|error| internal_failure(&error, "Failed to buy the number"))?;
        if taken.is_some() {
            return Err(ApiError::conflict("This number is already in use").into_response());
        }
        numbers::Entity::insert(numbers::ActiveModel {
            id: Set(id.clone()),
            provider: Set(PROVIDER.to_owned()),
            phone_number: Set(phone),
            country_code: Set(country.clone()),
            number_type: Set(Some(data.number_type.clone())),
            status: Set("ordering".to_owned()),
            display_name: Set(data.display_name.clone()),
            description: Set(data.service_description.clone()),
            is_default: Set(Some(false)),
            allow_inbound: Set(Some(true)),
            allow_outbound: Set(Some(true)),
            enable_recording: Set(Some(false)),
            provider_requirement_id: Set(group.requirement_id.clone()),
            registration_identity_id: Set(registration
                .as_ref()
                .and_then(|r| r.identity.as_ref().map(|i| i.id.clone()))),
            registration_address_id: Set(registration
                .as_ref()
                .and_then(|r| r.address.as_ref().map(|a| a.id.clone()))),
            created_at: Set(now),
            updated_at: Set(now),
            ..Default::default()
        })
        .exec_without_returning(&orm(&caller.db))
        .await
        .map_err(|error| internal_failure(&error, "Failed to buy the number"))?;
        let row = reload(&caller.db, &id)
            .await
            .map_err(|error| internal_failure(&error, "Failed to buy the number"))?;

        // The charge: the first part of a month and any setup fee.
        let name = data.number.as_ref().map_or_else(
            || {
                let area = if group.area_name.is_empty() {
                    &data.number_type
                } else {
                    &group.area_name
                };
                format!("{country} {area}")
            },
            |digits| format!("+{digits}"),
        );
        let first = First {
            row: &row,
            user_id: &caller.user_id,
            name: &name,
            tokens,
            metadata: json!({ "groupId": data.group_id, "skuId": data.sku_id }),
        };
        if let Err(refused) = pay(&ctx, first).await {
            if let Err(error) = numbers::Entity::delete_by_id(&id)
                .exec(&orm(&caller.db))
                .await
            {
                tracing::error!(%error, "[call] removing an unpaid number failed");
            }
            return Err(refused);
        }

        // The order.
        let pick = match (&data.reservation_id, &data.available_number_id) {
            (Some(reservation), _) => Pick::Reservation(reservation.clone()),
            (None, Some(available)) => Pick::Available(available.clone()),
            (None, None) => Pick::Any,
        };
        let ordered = didww
            .order(&NewOrder {
                sku_id: sku.id.clone(),
                pick,
                external_reference_id: ctx.reference(&id),
                callback_url: ctx.callback_url(),
            })
            .await;
        let order = match ordered {
            Ok(order) => order,
            Err(error) if order_refused(&error) => {
                // Our own DIDWW account (an empty prepaid balance, say) is not
                // the number's fault: picking another one would fail the same
                // way, so the customer is told to come back, not to pick again.
                let account = error.is_account_problem();
                if account {
                    tracing::error!(%error, "[call] DIDWW refused an order: the DIDWW account needs attention");
                } else {
                    tracing::error!(%error, "[call] DIDWW refused an order");
                }
                if let Err(error) =
                    give_back(&ctx, &row, "Phone number could not be ordered").await
                {
                    tracing::error!(%error, "[call] refunding a refused order failed");
                }
                if let Err(error) = numbers::Entity::delete_by_id(&id)
                    .exec(&orm(&caller.db))
                    .await
                {
                    tracing::error!(%error, "[call] removing a refused number failed");
                }
                return Err(if account {
                    ApiError::unavailable("Numbers can't be ordered right now. Try again later")
                } else {
                    ApiError::conflict("This number is no longer available")
                }
                .into_response());
            }
            Err(error) => {
                // No answer: the order may exist, so the charge stays and the
                // callback finishes the number if it does.
                tracing::error!(%error, number = %id, "[call] an order got no answer");
                (ctx.publish)(
                    VOIP_PHONE_NUMBER_CREATED,
                    &id,
                    &json!({ "id": id, "phoneNumber": row.phone_number, "status": row.status }),
                );
                return Ok(created(&state, &caller, &id).await);
            }
        };
        update_row(
            &caller.db,
            &id,
            numbers::ActiveModel {
                provider_order_id: Set(Some(order.id.clone())),
                updated_at: Set(utc_now()),
                ..Default::default()
            },
        )
        .await
        .map_err(|error| internal_failure(&error, "Failed to buy the number"))?;
        (ctx.publish)(
            VOIP_PHONE_NUMBER_CREATED,
            &id,
            &json!({ "id": id, "phoneNumber": row.phone_number, "status": "ordering" }),
        );

        // Orders are asynchronous but usually done within seconds.
        let mut latest = order;
        for _ in 0..ORDER_WAIT_ATTEMPTS {
            if latest.status != OrderStatus::Pending {
                break;
            }
            tokio::time::sleep(ORDER_WAIT_STEP).await;
            match didww.get_order(&latest.id).await {
                Ok(order) => latest = order,
                Err(error) => {
                    tracing::warn!(%error, "[call] reading an order failed");
                    break;
                }
            }
        }
        let row = reload(&caller.db, &id)
            .await
            .map_err(|error| internal_failure(&error, "Failed to buy the number"))?;
        match latest.status {
            OrderStatus::Completed => {
                if let Err(error) = complete(&ctx, &row, &latest).await {
                    // The callback (or the next one) finishes it.
                    tracing::error!(%error, number = %id, "[call] finishing an order failed");
                }
            }
            OrderStatus::Canceled => {
                if let Err(error) = cancel(&ctx, &row).await {
                    tracing::error!(%error, number = %id, "[call] cancelling an order failed");
                }
            }
            _ => {}
        }
        Ok::<_, Response>(created(&state, &caller, &id).await)
    }
    .await;
    result.unwrap_or_else(|response| response)
}

/// The number as the API shows it, with the status 201 of a purchase.
async fn created(state: &CallState, caller: &Caller, id: &str) -> Response {
    match read_number(state, caller, id).await {
        Ok(Some(number)) => Created(json!({ "number": number })).into_response(),
        Ok(None) => ApiError::not_found("Phone number", Some(id)).into_response(),
        Err(error) => internal_failure(&error, "Failed to buy the number"),
    }
}

// ── finishing an order ──────────────────────────────────────────────────────

/// The order is completed: the number is ours. Takes its digits from the DID,
/// routes it to the inbound trunk, records it for inbound calls and billing,
/// and makes it `active`, or submits its registration for review. Safe to run
/// again: a number that left `ordering` is left alone.
pub(crate) async fn complete(
    ctx: &Ctx<'_>,
    row: &numbers::Model,
    order: &Order,
) -> Result<(), String> {
    if row.status != "ordering" {
        return Ok(());
    }
    let dids = ctx
        .didww
        .dids_of_order(&order.id)
        .await
        .map_err(|error| error.to_string())?;
    let did = dids
        .into_iter()
        .next()
        .ok_or("the completed order has no number yet")?;
    let trunk = ctx.didww.settings().inbound_trunk_id.clone();
    if did.trunk_id.as_deref() != Some(trunk.as_str()) {
        ctx.didww
            .route_did_to_trunk(&did.id, &trunk)
            .await
            .map_err(|error| error.to_string())?;
    }
    add_channels(ctx.didww, &did).await;
    let phone = format!("+{}", did.number);
    let rows = price_list(ctx.master, false)
        .await
        .map_err(|error| error.to_string())?;
    let monthly = tokens_for(
        &rows,
        &row.country_code,
        row.number_type.as_deref().unwrap_or_default(),
    )
    .map(|tokens| tokens.monthly)
    .ok_or("no price is set for the number's country and type")?;
    let monthly = i32::try_from(monthly).map_err(|_| "the monthly price is out of range")?;
    let now = utc_now();
    // The plan's charge is invoiced now, and says how far it pays. Before the
    // number leaves `ordering`, so a failure is tried again.
    let plan_paid = match ctx.billing {
        Some(billing) => billing.delivered(ctx.workspace_id, &row.id).await?,
        None => None,
    };
    let needs_registration = row.provider_requirement_id.is_some();
    update_row(
        ctx.db,
        &row.id,
        numbers::ActiveModel {
            phone_number: Set(phone.clone()),
            formatted_number: Set(Some(phone.clone())),
            provider_phone_number_id: Set(Some(did.id.clone())),
            provider_connection_id: Set(Some(trunk)),
            provider_order_id: Set(Some(order.id.clone())),
            status: Set(if needs_registration {
                "pending"
            } else {
                "active"
            }
            .to_owned()),
            updated_at: Set(now),
            ..Default::default()
        },
    )
    .await
    .map_err(|error| error.to_string())?;
    let registered = registry::register_bought(
        Some(ctx.master),
        Bought {
            phone_number: &phone,
            clerk_org_id: ctx.registry_ref,
            voip_phone_number_id: &row.id,
            provider: PROVIDER,
            country_code: &row.country_code,
            number_type: row.number_type.as_deref().unwrap_or_default(),
            monthly_price_tokens: monthly,
            paid_until: plan_paid.unwrap_or_else(|| next_month(now)),
        },
    )
    .await?;
    if !registered {
        return Err(format!("{phone} is registered to another workspace"));
    }
    if needs_registration
        && let Err(response) = submit_for(ctx, row.id.as_str(), &SubmitInput::default()).await
    {
        // Left `pending` without a verification: it can be submitted again.
        tracing::error!(status = %response.status(), number = %row.id, "[call] submitting a registration failed");
    }
    let row = reload(ctx.db, &row.id).await?;
    ctx.announce(&row);
    Ok(())
}

/// Gives a bought number channels to be called on: the cheapest offer comes
/// with none, and DIDWW then refuses every call to it. The number is bought
/// and paid either way, so a failure is logged for the install's operator and
/// doesn't hold it up.
async fn add_channels(didww: &Didww, did: &Did) {
    if let Some(group) = &didww.settings().capacity_group_id {
        if let Err(error) = didww.add_did_to_capacity_group(&did.id, group).await {
            tracing::error!(%error, did = %did.id, channels = did.channels, "[call] adding a number to the capacity group failed");
        }
    } else if did.channels == 0 {
        tracing::error!(did = %did.id, "[call] a bought number has no channels and can't be called: set DIDWW_CAPACITY_GROUP_ID");
    }
}

/// The order was canceled: the money goes back, the number goes.
pub(crate) async fn cancel(ctx: &Ctx<'_>, row: &numbers::Model) -> Result<(), String> {
    if row.status != "ordering" {
        return Ok(());
    }
    give_back(ctx, row, "Phone number order was canceled").await?;
    discard(ctx.db, row, "failed")
        .await
        .map_err(|error| error.to_string())?;
    let row = reload_any(ctx.db, &row.id).await?;
    ctx.announce(&row);
    Ok(())
}

/// A number whether or not it was removed.
async fn reload_any(db: &PgPool, id: &str) -> Result<numbers::Model, String> {
    numbers::Entity::find_by_id(id)
        .one(&orm(db))
        .await
        .map_err(|error| error.to_string())?
        .ok_or_else(|| format!("number {id} is gone"))
}

// ── the verification ────────────────────────────────────────────────────────

/// What a submission may name instead of the number's own registration.
#[derive(Default)]
pub(crate) struct SubmitInput {
    pub(crate) identity_id: Option<String>,
    pub(crate) address_id: Option<String>,
    pub(crate) service_description: Option<String>,
    pub(crate) onetime_document_id: Option<String>,
}

/// The encrypted files of the identity's one-time forms, newest of each
/// type first; `explicit` (a document the buyer named) wins for its type.
/// A file DIDWW has already deleted (24 hours after the upload) is left out,
/// so the check asks for the form again.
async fn onetime_files(
    db: &PgPool,
    identity_id: &str,
    explicit: Option<&str>,
) -> Result<Vec<String>, DbErr> {
    let rows = documents::Entity::find()
        .filter(documents::Column::IdentityId.eq(identity_id))
        .filter(documents::Column::Kind.eq("supporting_document"))
        .filter(documents::Column::DeletedAt.is_null())
        .order_by_desc(documents::Column::CreatedAt)
        .all(&orm(db))
        .await?;
    let now = utc_now();
    // A one-time form has no permanent document: its "document" is the file.
    let rows: Vec<&documents::Model> = rows
        .iter()
        .filter(|row| row.provider_file_id.as_deref() == Some(row.provider_document_id.as_str()))
        .filter(|row| row.expires_at.is_none_or(|expires| expires > now))
        .collect();
    let mut chosen: Vec<&documents::Model> = Vec::new();
    for row in rows.iter().copied() {
        if chosen
            .iter()
            .all(|kept| kept.document_type_id != row.document_type_id)
        {
            chosen.push(row);
        }
    }
    if let Some(named) = rows
        .iter()
        .copied()
        .find(|row| Some(row.id.as_str()) == explicit)
    {
        chosen.retain(|kept| kept.document_type_id != named.document_type_id);
        chosen.push(named);
    }
    Ok(chosen
        .into_iter()
        .filter_map(|row| row.provider_file_id.clone())
        .collect())
}

/// Submits the number's registration for DIDWW's review: the check, then a
/// verification of the number's DID at the address. Writes what DIDWW
/// answered to the number, and tells the caller what is missing when the
/// check fails.
pub(crate) async fn submit_for(
    ctx: &Ctx<'_>,
    number_id: &str,
    input: &SubmitInput,
) -> Result<Verification, Response> {
    let row = find_number(ctx.db, number_id)
        .await
        .map_err(|error| internal_failure(&error, "Failed to read the number"))?
        .ok_or_else(|| ApiError::not_found("Phone number", Some(number_id)).into_response())?;
    let (Some(requirement_id), Some(did_id)) = (
        row.provider_requirement_id.clone(),
        row.provider_phone_number_id.clone(),
    ) else {
        return Err(ApiError::conflict("This number does not need to be verified").into_response());
    };
    let registration = load_registration(
        ctx.db,
        input
            .identity_id
            .as_deref()
            .or(row.registration_identity_id.as_deref()),
        input
            .address_id
            .as_deref()
            .or(row.registration_address_id.as_deref()),
    )
    .await?;
    let Some(address) = registration.address.as_ref() else {
        return Err(registration_incomplete(&[problem(
            "addressId",
            "An address is required",
        )]));
    };
    let description = input
        .service_description
        .clone()
        .or_else(|| row.description.clone());
    let requirement = ctx
        .didww
        .requirement(&requirement_id)
        .await
        .map_err(|error| failed(&error, "Failed to read a requirement"))?;
    if requirement.service_description_required && description.is_none() {
        return Err(registration_incomplete(&[problem(
            "serviceDescription",
            "Describe how the number will be used",
        )]));
    }
    if let Validation::Problems(problems) =
        dry_run(ctx.didww, &requirement_id, &registration).await?
    {
        return Err(registration_incomplete(&problems));
    }
    let files = match &registration.identity {
        Some(identity) => onetime_files(ctx.db, &identity.id, input.onetime_document_id.as_deref())
            .await
            .map_err(|error| internal_failure(&error, "Failed to read the documents"))?,
        None => Vec::new(),
    };
    let onetime_form = registration.identity.as_ref().and_then(|identity| {
        if identity.identity_type == "business" {
            requirement.business_onetime_document.as_ref()
        } else {
            requirement.personal_onetime_document.as_ref()
        }
    });
    if onetime_form.is_some() && files.is_empty() {
        return Err(registration_incomplete(&[problem(
            "onetimeDocument",
            "Upload the signed form for this number",
        )]));
    }
    let verification = ctx
        .didww
        .create_address_verification(&NewVerification {
            address_id: address.provider_address_id.clone(),
            did_ids: vec![did_id],
            onetime_file_ids: files,
            service_description: description,
            external_reference_id: ctx.reference(&row.id),
            callback_url: ctx.callback_url(),
        })
        .await
        .map_err(|error| failed(&error, "Failed to submit the registration"))?;
    let now = utc_now();
    update_row(
        ctx.db,
        &row.id,
        numbers::ActiveModel {
            verification_id: Set(Some(verification.id.clone())),
            verification_status: Set(Some(verification.status.clone())),
            verification_reject_reasons: Set(None),
            verification_reject_comment: Set(None),
            verification_submitted_at: Set(Some(now)),
            registration_identity_id: Set(registration.identity.as_ref().map(|i| i.id.clone())),
            registration_address_id: Set(Some(address.id.clone())),
            updated_at: Set(now),
            ..Default::default()
        },
    )
    .await
    .map_err(|error| internal_failure(&error, "Failed to save the verification"))?;
    Ok(verification)
}

/// `POST /api/telephony/phone-numbers/:id/verification`: submit the
/// registration again, after a rejection or a first submission that failed.
pub(crate) async fn resubmit(
    State(state): State<CallState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = match validate(&headers, &body, |issues, fields| {
        let mut text = |key: &str, max: usize| {
            issues
                .text_with(
                    fields,
                    key,
                    Presence::Optional,
                    Text::trimmed(Some(1), Some(max)),
                )
                .into_option()
        };
        SubmitInput {
            identity_id: text("identityId", 64),
            address_id: text("addressId", 64),
            service_description: text("serviceDescription", 500),
            onetime_document_id: text("onetimeDocumentId", 64),
        }
    }) {
        Ok(input) => input,
        Err(response) => return *response,
    };
    let result = async {
        let (ctx_parts, row) = open(&state, &caller, &id).await?;
        if row.provider_requirement_id.is_none() {
            return Err(
                ApiError::conflict("This number does not need to be verified").into_response(),
            );
        }
        if row.status != "pending" || row.verification_status.as_deref() == Some("pending") {
            return Err(
                ApiError::conflict("This number's registration can't be submitted now")
                    .into_response(),
            );
        }
        let publish = |event: EventName, id: &str, payload: &Value| {
            caller.publish(&state, event, id, payload);
        };
        let ctx = ctx_parts.with(&caller, &publish);
        submit_for(&ctx, &id, &input).await?;
        let row = reload(&caller.db, &id)
            .await
            .map_err(|error| internal_failure(&error, "Failed to read the number"))?;
        ctx.announce(&row);
        number_response(&state, &caller, &id).await
    }
    .await;
    result.unwrap_or_else(|response| response)
}

async fn number_response(
    state: &CallState,
    caller: &Caller,
    id: &str,
) -> Result<Response, Response> {
    match read_number(state, caller, id).await {
        Ok(Some(number)) => Ok(Data(json!({ "number": number })).into_response()),
        Ok(None) => Err(ApiError::not_found("Phone number", Some(id)).into_response()),
        Err(error) => Err(internal_failure(&error, "Failed to read the number")),
    }
}

/// What a request resolves once: the carrier, the master database and the
/// registry reference, borrowed into a [`Ctx`] with [`Parts::with`].
struct Parts {
    didww: Didww,
    master: PgPool,
    registry_ref: String,
}

impl Parts {
    fn with<'a>(
        &'a self,
        caller: &'a Caller,
        publish: &'a (dyn Fn(EventName, &str, &Value) + Sync),
    ) -> Ctx<'a> {
        Ctx {
            didww: &self.didww,
            db: &caller.db,
            master: &self.master,
            workspace_id: &caller.workspace_id,
            registry_ref: &self.registry_ref,
            // Its numbers are bought: nothing is charged or given back here.
            billing: None,
            publish,
        }
    }
}

/// A DIDWW number of the workspace, with what a request needs to act on it.
async fn open(
    state: &CallState,
    caller: &Caller,
    id: &str,
) -> Result<(Parts, numbers::Model), Response> {
    let didww = client(state).map_err(|response| *response)?;
    let master = caller
        .master(state)
        .ok_or_else(|| internal_failure(&"no master database", "Failed to read the number"))?;
    let row = find_number(&caller.db, id)
        .await
        .map_err(|error| internal_failure(&error, "Failed to read the number"))?
        .filter(|row| row.provider == PROVIDER)
        .ok_or_else(|| ApiError::not_found("Phone number", Some(id)).into_response())?;
    Ok((
        Parts {
            didww,
            master,
            registry_ref: registry::reference(caller.clerk_org_id.as_deref(), &caller.workspace_id),
        },
        row,
    ))
}

// ── emergency calling ───────────────────────────────────────────────────────

fn emergency_unavailable() -> Response {
    ApiError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        "EMERGENCY_UNAVAILABLE",
        "Emergency calling is not available for this number",
    )
    .into_response()
}

/// `POST /api/telephony/phone-numbers/:id/emergency { identityId?,
/// addressId? }`: registers an active number for emergency calling.
#[allow(clippy::too_many_lines)] // the request, step by step
pub(crate) async fn emergency(
    State(state): State<CallState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = match validate(&headers, &body, |issues, fields| {
        let mut text = |key: &str| {
            issues
                .text_with(
                    fields,
                    key,
                    Presence::Optional,
                    Text::trimmed(Some(1), Some(64)),
                )
                .into_option()
        };
        SubmitInput {
            identity_id: text("identityId"),
            address_id: text("addressId"),
            ..SubmitInput::default()
        }
    }) {
        Ok(input) => input,
        Err(response) => return *response,
    };
    let result = async {
        let (parts, row) = open(&state, &caller, &id).await?;
        if row.status != "active" {
            return Err(ApiError::conflict("The number must be active first").into_response());
        }
        let Some(did_id) = row.provider_phone_number_id.clone() else {
            return Err(ApiError::conflict("The number must be active first").into_response());
        };
        let didww = &parts.didww;
        let did = didww
            .did(&did_id)
            .await
            .map_err(|error| failed(&error, "Failed to read a number"))?;
        let Some(group_id) = did.did_group_id else {
            return Err(emergency_unavailable());
        };
        let group = didww
            .did_group(&group_id)
            .await
            .map_err(|error| failed(&error, "Failed to read a number group"))?;
        if !group.features.iter().any(|feature| feature == "emergency") {
            return Err(emergency_unavailable());
        }
        let country = didww
            .country(&row.country_code)
            .await
            .map_err(|error| failed(&error, "Failed to read a country"))?
            .ok_or_else(emergency_unavailable)?;
        match didww
            .emergency_requirements(&country.id, row.number_type.as_deref().unwrap_or("local"))
            .await
        {
            Ok(found) if found.is_empty() => return Err(emergency_unavailable()),
            Ok(_) => {}
            Err(error) if error.is_status(403) => return Err(emergency_unavailable()),
            Err(error) => return Err(failed(&error, "Failed to read emergency requirements")),
        }
        let registration: Registration = load_registration(
            &caller.db,
            input
                .identity_id
                .as_deref()
                .or(row.registration_identity_id.as_deref()),
            input
                .address_id
                .as_deref()
                .or(row.registration_address_id.as_deref()),
        )
        .await?;
        let Some(address) = registration.address.as_ref() else {
            return Err(registration_incomplete(&[problem(
                "addressId",
                "An address is required",
            )]));
        };
        let publish = |event: EventName, id: &str, payload: &Value| {
            caller.publish(&state, event, id, payload);
        };
        let ctx = parts.with(&caller, &publish);
        let verification = didww
            .create_emergency_verification(&NewEmergencyVerification {
                address_id: address.provider_address_id.clone(),
                did_ids: vec![did_id],
                external_reference_id: ctx.reference(&row.id),
                callback_url: ctx.callback_url(),
            })
            .await
            .map_err(|error| {
                if error.is_status(403) {
                    emergency_unavailable()
                } else {
                    failed(&error, "Failed to register for emergency calling")
                }
            })?;
        update_row(
            &caller.db,
            &row.id,
            numbers::ActiveModel {
                emergency_verification_id: Set(Some(verification.verification.id.clone())),
                emergency_status: Set(Some(verification.verification.status.clone())),
                emergency_service_id: Set(verification.service_id.clone()),
                updated_at: Set(utc_now()),
                ..Default::default()
            },
        )
        .await
        .map_err(|error| internal_failure(&error, "Failed to save the registration"))?;
        let row = reload(&caller.db, &id)
            .await
            .map_err(|error| internal_failure(&error, "Failed to read the number"))?;
        ctx.announce(&row);
        number_response(&state, &caller, &id).await
    }
    .await;
    result.unwrap_or_else(|response| response)
}

// ── releasing ───────────────────────────────────────────────────────────────

/// Ends a number at DIDWW (it is terminated, billing stops there) and here:
/// `released`, off the list, out of the inbound registry and the renewals.
/// The month paid is not refunded. A number that was never ordered through
/// is refused (409): its order is still open.
pub(crate) async fn release(
    state: &CallState,
    caller: &Caller,
    row: &numbers::Model,
) -> Result<(), Response> {
    let Some(did_id) = row.provider_phone_number_id.as_deref() else {
        return Err(ApiError::conflict("This number is still being ordered").into_response());
    };
    let didww = client(state).map_err(|_| unavailable().into_response())?;
    if let Err(error) = didww.terminate_did(did_id).await
        && !error.is_status(404)
    {
        return Err(failed(&error, "Failed to release a number"));
    }
    let now = utc_now();
    update_row(
        &caller.db,
        &row.id,
        numbers::ActiveModel {
            status: Set("released".to_owned()),
            deleted_at: Set(Some(now)),
            updated_at: Set(now),
            ..Default::default()
        },
    )
    .await
    .map_err(|error| internal_failure(&error, "Failed to delete phone number"))?;
    let reference = registry::reference(caller.clerk_org_id.as_deref(), &caller.workspace_id);
    let own = OwnRow {
        phone_number: &row.phone_number,
        clerk_org_id: &reference,
        voip_phone_number_id: &row.id,
    };
    if let Err(error) = registry::stop_billing(caller.master(state).as_ref(), own).await {
        tracing::error!(%error, "[call] stopping a released number's billing failed");
    }
    Ok(())
}
