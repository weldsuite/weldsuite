//! `/api/billing/*` on Mollie: app-api's paths and response shapes
//! (`apps/workers/app-api/src/routes/billing/index.ts`), with the
//! differences ADR BILL-014 names:
//!
//! - `POST /checkout` answers `{ url }` for a new subscription, or
//!   `{ success, scheduled?, effectiveAt? }` / `{ paymentRequired, paymentUrl }`
//!   for a change of a running one; 400 `BILLING_DETAILS_REQUIRED` first
//!   when the invoice details are missing.
//! - `POST /seats` adds `effectiveAt` to a decrease that waits for the
//!   period end.
//! - `POST /payment-methods/setup-intent` answers `{ url }` (a Mollie hosted
//!   checkout) instead of a Stripe client secret.
//! - `GET /subscription` adds `pricePerCycle` (cents, before VAT) and
//!   `currency` while a paid period runs, and `paymentMethodRequired`
//!   (`{ dueAt, pastDue }`) while a paid plan without a payment method
//!   renews within `BILLING_RENEWAL_NOTICE_DAYS` or runs on its grace period;
//!   and the trial (ADR BILL-020): `trialAvailable` while a new workspace
//!   waits for its trial, `trialDays`, and `trialEndsAt` while one runs.
//! - New: `POST /trial` (`{ url }`, the card checkout that starts a new
//!   workspace's trial), `GET /checkout/:id` (how a checkout ended), `POST
//!   /outstanding/checkout` (pay a past-due charge), `GET
//!   /invoices/:id/document` (the printable WeldBooks invoice), `GET /vat`
//!   (the VAT number and the VAT the next checkout charges; with
//!   `?country=&vatNumber=`, the VAT of billing details not saved yet), and
//!   the pay links at `/public/billing/pay/:token`.
//!
//! Permissions as on Global: `billing:manage` spends, `billing:read` views;
//! the subscription, plans and limits are open to every member.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::{delete, get, post};
use http::header::{ACCEPT_LANGUAGE, CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_TYPE};
use http::{HeaderMap, HeaderValue, StatusCode};
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{
    ColumnTrait, DbErr, EntityTrait, FromQueryResult, JoinType, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde_json::{Map, Value, json};
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_core_domain::plan_extras::ExtraKind;
use weldsuite_core_domain::plan_limits::utc_month_range;
use weldsuite_core_domain::plan_terms::Audience;
use weldsuite_core_domain::{meters, plan_catalogue};
use weldsuite_db::{OrmConn, PgPool, apps_on_plan, includes_app, is_first_party, orm};
use weldsuite_kit::validation::Presence;
use weldsuite_kit::{ApiError, Data};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::master::{
    billing_accounts, billing_invoices, billing_payments, partners, workspace_credits,
    workspace_licences, workspace_usage, workspaces,
};
use weldsuite_schema::tenant::workspace_installed_apps;

use crate::access::{answer, validate};
use crate::account::Account;
use crate::buyer;
use crate::engine::{self, Actor, CheckoutAnswer, CheckoutInput, http_of};
use crate::free::Proof;
use crate::numbers;
use crate::payment_method::payment_method_needed;
use crate::period::{Cycle, iso};
use crate::plans::Plan;
use crate::resale::Resale;
use crate::store::ChargeRow;
use crate::trial::TrialMethod;
use crate::vat::VatCheck;
use crate::workspace::{self, Workspace};
use crate::{BillingResult, BillingState, Caller};

pub(crate) fn router<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<BillingState>
where
    Q: PermissionQueries + 'static,
{
    let manage = || gate.require(["billing:manage"]);
    let read = || gate.require(["billing:read"]);
    Router::new()
        .route("/subscription", get(subscription))
        .route("/plans", get(plans))
        .route("/plans-page", get(plans_page))
        .route("/managed", get(managed))
        .route("/limits", get(limits))
        .route("/phone-numbers", get(phone_numbers).route_layer(read()))
        .route("/domains", get(empty_list))
        .route(
            "/phone-subscription",
            get(phone_subscription).route_layer(read()),
        )
        .route("/seat-price", get(seat_price).route_layer(read()))
        .route("/vat", get(vat).route_layer(read()))
        .route("/invoices", get(invoices).route_layer(read()))
        .route(
            "/invoices/{id}/document",
            get(invoice_document).route_layer(read()),
        )
        .route("/payments", get(payments).route_layer(read()))
        .route("/payment-methods", get(payment_methods).route_layer(read()))
        .route("/validate-downgrade", post(validate_downgrade))
        .route("/checkout", post(checkout).route_layer(manage()))
        .route("/trial", post(trial).route_layer(manage()))
        .route("/free", post(start_free).route_layer(manage()))
        .route("/free/code", post(send_free_code).route_layer(manage()))
        .route("/checkout/{id}", get(checkout_status).route_layer(read()))
        .route("/seats", post(update_seats).route_layer(manage()))
        .route("/extras", post(update_extras).route_layer(manage()))
        .route("/cancel", post(cancel).route_layer(manage()))
        .route("/withdraw", post(withdraw).route_layer(manage()))
        .route("/end-now", post(end_now).route_layer(manage()))
        .route("/reactivate", post(reactivate).route_layer(manage()))
        .route(
            "/payment-methods/setup-intent",
            post(setup_intent).route_layer(manage()),
        )
        .route(
            "/payment-methods/{id}/default",
            post(set_default_method).route_layer(manage()),
        )
        .route(
            "/payment-methods/{id}",
            delete(remove_method).route_layer(manage()),
        )
        .route(
            "/outstanding/checkout",
            post(outstanding_checkout).route_layer(manage()),
        )
}

pub(crate) fn public_router() -> Router<BillingState> {
    Router::new().route(
        &format!("{}/{{token}}", crate::paylink::PAY_PATH),
        get(pay_link),
    )
}

fn now() -> OffsetDateTime {
    OffsetDateTime::now_utc()
}

fn data(value: Value) -> Response {
    Data(value).into_response()
}

fn no_store(response: Response) -> Response {
    let mut response = response;
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn workspace_of(state: &BillingState, caller: &Caller) -> BillingResult<Workspace> {
    Workspace::load(&caller.master(state), &caller.workspace_id)
        .await?
        .ok_or_else(|| ApiError::not_found("Workspace", None).into())
}

fn actor(caller: &Caller) -> Actor {
    Actor {
        workspace_id: caller.workspace_id.clone(),
        user_id: Some(caller.user_id.clone()),
        tenant: Some(caller.db.clone()),
    }
}

// ── reads ───────────────────────────────────────────────────────────────────

/// The subscription, plus what only Mollie billing has: the change waiting
/// for the period end, and an open (past-due) charge with its pay link.
async fn subscription_value(state: &BillingState, caller: &Caller) -> BillingResult<Value> {
    let master = caller.master(state);
    let workspace = workspace_of(state, caller).await?;
    let plan = match &workspace.plan_id {
        Some(id) => Plan::load(&master, id).await?,
        None => None,
    };
    let used = workspace::active_members(&master, &workspace.id).await?;
    let mut body = workspace.subscription_json(plan.as_ref(), used);
    body["provider"] = json!("mollie");
    body["trialDays"] = json!(crate::trial::TRIAL_DAYS);
    body["consumer"] = crate::consumer::subscription_json(&master, &workspace, now()).await?;
    body["scheduledChange"] = Value::Null;
    body["outstanding"] = Value::Null;
    body["paymentMethodRequired"] = Value::Null;
    body["extras"] = Value::Null;
    if let Some(account) = Account::load(&master, &workspace.id).await? {
        // What the running period costs, before VAT unless the plan's price
        // includes it (`priceIncludesVat`): the seat price it was bought at
        // times the seats. Global's subscription has no such field,
        // so the platform reads it only where it is there. A comp pays
        // nothing and gets none.
        let current = now();
        // No payment method to charge the renewal on (a workspace that moved
        // from Global): add one before `dueAt`, the renewal, or the end of
        // the grace period once the renewal was refused (`pastDue`).
        if let Some(needed) = payment_method_needed(
            &workspace,
            &account,
            plan.as_ref(),
            current,
            state.settings.renewal_notice_days,
            state.settings.grace_days,
        ) {
            body["paymentMethodRequired"] = json!({
                "dueAt": iso(needed.due_at),
                "pastDue": needed.past_due,
            });
        }
        if workspace.has_running_subscription(current)
            && !workspace.comp_active(current)
            && let Some(unit) = account.unit_amount
        {
            body["pricePerCycle"] = json!(i64::from(unit) * i64::from(workspace.purchased_seats));
            body["currency"] = json!(account.currency);
        }
        body["extras"] =
            crate::extras::subscription_json(&master, &workspace, &account, plan.as_ref(), current)
                .await?;
        if let Some(change) = account.scheduled() {
            let next = match &change.plan_id {
                Some(id) => Plan::load(&master, id).await?,
                None => plan.clone(),
            };
            body["scheduledChange"] = json!({
                "planId": change.plan_id.clone().or_else(|| workspace.plan_id.clone()),
                "planName": next.as_ref().map(|p| p.name.as_str()),
                "flatPrice": next.as_ref().is_some_and(|p| p.terms().flat_price),
                "seats": change.seats.unwrap_or_else(|| i64::from(workspace.purchased_seats)),
                "cycle": change.cycle.map_or_else(|| workspace.cycle().as_str(), Cycle::as_str),
                "effectiveAt": workspace.period_end,
            });
        }
        if let Some(open) = &account.past_due_payment_id
            && let Some(row) = ChargeRow::load(&master, open).await?
        {
            body["outstanding"] = json!({
                "amount": row.amount,
                "currency": row.currency,
                "since": account.past_due_since,
                "payUrl": state.settings.pay_links.url(
                    &state.settings.public_url,
                    &row.id,
                    now().unix_timestamp(),
                ),
            });
        }
    }
    Ok(body)
}

async fn subscription(State(state): State<BillingState>, caller: Caller) -> Response {
    answer(subscription_value(&state, &caller).await.map(data))
}

/// The plans the caller's workspace can buy: every active one, or its
/// partner's one plan at its price.
async fn plans_for(caller: &Caller, master: &PgPool) -> BillingResult<Vec<Plan>> {
    let all = Plan::active(master).await?;
    let Some(workspace) = Workspace::load(master, &caller.workspace_id).await? else {
        return Ok(all);
    };
    Ok(match Resale::load(master, &workspace).await? {
        Some(resale) => all.iter().filter_map(|plan| resale.offer(plan)).collect(),
        None => all,
    })
}

/// Whose plans the caller's workspace is offered.
async fn audience_of(
    state: &BillingState,
    caller: &Caller,
    master: &PgPool,
) -> BillingResult<Audience> {
    let workspace = workspace_of(state, caller).await?;
    let plan = match &workspace.plan_id {
        Some(id) => Plan::load(master, id).await?,
        None => None,
    };
    Ok(workspace.audience(plan.as_ref()))
}

async fn plans(State(state): State<BillingState>, caller: Caller) -> Response {
    answer(
        async {
            let master = caller.master(&state);
            let all = plans_for(&caller, &master).await?;
            let audience = audience_of(&state, &caller, &master).await?;
            Ok(data(Value::Array(
                all.iter()
                    .filter(|plan| plan.offered_to(audience, None))
                    .map(Plan::list_json)
                    .collect(),
            )))
        }
        .await,
    )
}

async fn plans_page(State(state): State<BillingState>, caller: Caller) -> Response {
    answer(
        async {
            let master = caller.master(&state);
            let all = plans_for(&caller, &master).await?;
            let subscription = subscription_value(&state, &caller).await.ok();
            let current = subscription
                .as_ref()
                .and_then(|subscription| subscription["planId"].as_str());
            // A new workspace that hasn't started a plan yet.
            let waiting = subscription
                .as_ref()
                .is_some_and(|subscription| subscription["trialAvailable"] == true);
            // As `free::start` decides it.
            let proof = if waiting {
                crate::free::proof(&state, &master, &caller.user_id).await?
            } else {
                Proof::Impossible
            };
            let free_open = proof != Proof::Impossible;
            // Not the subscription's `audience`: that is only what the
            // workspace states itself, and its plan can say it too.
            let audience = audience_of(&state, &caller, &master)
                .await
                .unwrap_or_default();
            Ok(data(json!({
                "plans": all
                    .iter()
                    .filter(|plan| {
                        plan.offered_to(audience, current)
                            || (free_open && plan.starts_free(audience))
                    })
                    .map(Plan::page_json)
                    .collect::<Vec<_>>(),
                "subscription": subscription,
                "pricing": { "country": Value::Null, "currency": crate::plans::CURRENCY, "taxIncluded": false },
                "partnerManaged": Value::Null,
                // Free asks this person for a mobile number, of one of
                // these countries.
                "freePhone": (proof == Proof::Phone).then(|| json!({
                    "countries": weldsuite_core_domain::free_phones::countries(),
                })),
            })))
        }
        .await,
    )
}

/// The partner `GET /managed` names: `jsonb_build_object('id', p.id, …)`,
/// and its status.
#[derive(Debug, FromQueryResult, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Partner {
    id: String,
    name: String,
    logo_url: Option<String>,
    website_url: Option<String>,
    support_email: Option<String>,
    support_url: Option<String>,
    #[serde(skip)]
    status: String,
}

/// `GET /managed`: null for a directly billed workspace (every one on the
/// EU edition today); a partner workspace's partner and licence otherwise.
async fn managed(State(state): State<BillingState>, caller: Caller) -> Response {
    answer(
        async {
            let db = orm(&caller.master(&state));
            let partner = workspaces::Entity::find()
                .select_only()
                .columns([
                    partners::Column::Id,
                    partners::Column::Name,
                    partners::Column::LogoUrl,
                    partners::Column::WebsiteUrl,
                    partners::Column::SupportEmail,
                    partners::Column::SupportUrl,
                    partners::Column::Status,
                ])
                .join(
                    JoinType::InnerJoin,
                    workspaces::Entity::belongs_to(partners::Entity)
                        .from(workspaces::Column::PartnerId)
                        .to(partners::Column::Id)
                        .into(),
                )
                .filter(workspaces::Column::Id.eq(&caller.workspace_id))
                .filter(workspaces::Column::BillingMode.eq("partner"))
                .into_model::<Partner>()
                .one(&db)
                .await?;
            let Some(partner) = partner else {
                return Ok(data(Value::Null));
            };
            let partner_status = partner.status.clone();
            let partner = json!(partner);
            let licence: Option<(String, Value, i32, Option<i32>)> =
                workspace_licences::Entity::find()
                    .select_only()
                    .columns([
                        workspace_licences::Column::Status,
                        workspace_licences::Column::AllowedApps,
                        workspace_licences::Column::MonthlyCredits,
                        workspace_licences::Column::MaxSeats,
                    ])
                    .filter(workspace_licences::Column::WorkspaceId.eq(&caller.workspace_id))
                    .into_tuple()
                    .one(&db)
                    .await?;
            let licence = licence.map(|(status, allowed_apps, monthly_credits, max_seats)| {
                json!({
                    "status": status,
                    "allowedApps": allowed_apps,
                    "monthlyCredits": monthly_credits,
                    "maxSeats": max_seats,
                })
            });
            let balance: Option<i32> = workspace_credits::Entity::find()
                .select_only()
                .column(workspace_credits::Column::CurrentBalance)
                .filter(workspace_credits::Column::WorkspaceId.eq(&caller.workspace_id))
                .into_tuple()
                .one(&db)
                .await?;
            let master = caller.master(&state);
            let members = workspace::active_members(&master, &caller.workspace_id).await?;
            let licence = licence.unwrap_or_else(
                || json!({ "status": "ended", "allowedApps": [], "monthlyCredits": 0, "maxSeats": null }),
            );
            let read_only = partner_status == "suspended" || licence["status"] != "active";
            Ok(data(json!({
                "partner": partner,
                "partnerStatus": partner_status,
                "licence": licence,
                "creditsUsedThisPeriod": 0,
                "creditBalance": balance.unwrap_or(0),
                "activeMembers": members,
                "readOnly": read_only,
            })))
        }
        .await,
    )
}

async fn limits(State(state): State<BillingState>, caller: Caller) -> Response {
    answer(
        async {
            let master = caller.master(&state);
            let workspace = workspace_of(&state, &caller).await?;
            let plan = match &workspace.plan_id {
                Some(id) => Plan::load(&master, id).await?,
                None => None,
            };
            let features = plan.as_ref().map_or_else(|| json!({}), Plan::features);
            let members = workspace::active_members(&master, &workspace.id).await?;
            // The plan catalogue (ADR BILL-017), and this month's use of
            // each meter the engine counts.
            let (catalogue_plan, allowances) =
                plan_catalogue::load_plan_allowances(&master, &workspace.id).await?;
            let seats = plan_catalogue::pooled_seats(
                catalogue_plan.paid,
                i64::from(workspace.purchased_seats),
                catalogue_plan.pooled_members(members),
            );
            let at = now();
            let usage = meters::usage_this_month(&master, &workspace.id, at).await?;
            let meter_rows =
                meter_usage_json(catalogue_plan.is_private(), &allowances, seats, &usage);
            let (period_start, period_end) = utc_month_range(at);
            let db = orm(&master);
            let usage: Option<(i32, i32)> = workspace_usage::Entity::find()
                .select_only()
                .columns([
                    workspace_usage::Column::EmailsSentThisMonth,
                    workspace_usage::Column::AiCreditsUsedThisMonth,
                ])
                .filter(workspace_usage::Column::WorkspaceId.eq(&workspace.id))
                .into_tuple()
                .one(&db)
                .await
                .unwrap_or(None);
            let credits: Option<(i32, i32)> = workspace_credits::Entity::find()
                .select_only()
                .columns([
                    workspace_credits::Column::CurrentBalance,
                    workspace_credits::Column::MonthlyAllocation,
                ])
                .filter(workspace_credits::Column::WorkspaceId.eq(&workspace.id))
                .into_tuple()
                .one(&db)
                .await?;
            let extra = extra_places(&master, &workspace.id, plan.as_ref()).await?;
            let number = |key: &str| features.get(key).and_then(Value::as_i64).unwrap_or(0);
            Ok(data(json!({
                "planId": plan.as_ref().map(|p| p.id.clone()),
                "planName": plan.as_ref().map_or("Free", |p| p.name.as_str()),
                "removeBranding": plan.as_ref().is_some_and(|p| p.remove_branding)
                    || features.get("removeBranding").and_then(Value::as_bool).unwrap_or(false),
                "maxMembers": plan
                    .as_ref()
                    .and_then(|p| p.max_users)
                    .map(|max| i64::from(max) + extra),
                // More places can be bought on top of them (`POST /extras`).
                "extraMembersLeft": plan
                    .as_ref()
                    .and_then(|p| p.extras().get(ExtraKind::Member))
                    .map_or(0, |offer| (offer.max - extra).max(0)),
                "flatPrice": plan.as_ref().is_some_and(|p| p.terms().flat_price),
                "purchasedSeats": workspace.purchased_seats,
                "emailsPerMonth": number("emailsPerMonth"),
                "aiCreditsPerMonth": number("aiCreditsPerMonth"),
                "monthlyCredits": plan.as_ref().and_then(|p| p.monthly_credits).unwrap_or(0),
                "currentUsage": {
                    "memberCount": members,
                    "emailsSentThisMonth": usage.map_or(0, |u| u.0),
                    "aiCreditsUsedThisMonth": usage.map_or(0, |u| u.1),
                    "creditsBalance": credits.map_or(0, |c| c.0),
                    "creditsMonthlyAllocation": credits.map_or(0, |c| c.1),
                },
                "allowances": allowances.json(seats),
                "meters": meter_rows,
                "usagePeriod": { "start": iso(period_start), "end": iso(period_end) },
            })))
        }
        .await,
    )
}

/// `meters` in `GET /limits` (`planMeterUsageSchema`): each meter the engine
/// counts, in the catalogue's order, with this month's use, the pooled
/// allowance (`null`: unlimited), the blocks and tokens paid past it, and how
/// this install runs the meter (`shadow`, `stop` or `enforce`).
fn meter_usage_json(
    private: bool,
    allowances: &plan_catalogue::PlanAllowances,
    seats: i64,
    usage: &[meters::MeterUsage],
) -> Vec<Value> {
    let enforce = meters::meters_enforce();
    let spends = allowances.past_allowance == plan_catalogue::PastAllowance::Spend;
    meters::Meter::ALL
        .into_iter()
        .map(|meter| {
            let row = usage.iter().find(|row| row.meter == meter.key());
            let mode = enforce
                .mode(meter)
                .on_plan(private)
                .for_plan(spends)
                .as_str();
            json!({
                "meter": meter.key(),
                "used": row.map_or(0, |row| row.used),
                "allowance": allowances.meters.get(meter.key()).map(|limit| limit.pooled(seats)),
                "blocksCharged": row.map_or(0, |row| row.blocks_charged),
                "tokensCharged": row.map_or(0, |row| row.tokens_charged),
                "mode": mode,
            })
        })
        .collect()
}

/// Domains are listed by WeldHost, not here.
async fn empty_list() -> Response {
    data(json!([]))
}

/// `GET /phone-numbers`: the numbers the workspace pays a monthly price for
/// (ADR CALL-014), from the master registry.
async fn phone_numbers(State(state): State<BillingState>, caller: Caller) -> Response {
    answer(
        async {
            let workspace = workspace_of(&state, &caller).await?;
            let rows = numbers::billed_numbers(&caller.master(&state), &workspace).await?;
            let list = rows
                .iter()
                .map(|number| {
                    json!({
                        "id": number.voip_phone_number_id,
                        "phoneNumber": number.phone_number,
                        "countryCode": number.country_code,
                        "numberType": number.number_type,
                        "monthlyPriceTokens": number.monthly_price_tokens,
                        "paidUntil": number.paid_until.map(|at| iso(at.assume_utc())),
                        "pausedAt": number.paused_at.map(|at| iso(at.assume_utc())),
                    })
                })
                .collect();
            Ok(no_store(data(Value::Array(list))))
        }
        .await,
    )
}

/// `GET /phone-subscription`: what those numbers cost a month together, in
/// cents before VAT; `null` without any.
async fn phone_subscription(State(state): State<BillingState>, caller: Caller) -> Response {
    answer(
        async {
            let workspace = workspace_of(&state, &caller).await?;
            let rows = numbers::billed_numbers(&caller.master(&state), &workspace).await?;
            let total: i64 = rows
                .iter()
                .filter_map(|number| number.monthly_price_tokens)
                .map(i64::from)
                .sum();
            Ok(no_store(data(if rows.is_empty() {
                Value::Null
            } else {
                json!({ "exists": true, "totalMonthly": total })
            })))
        }
        .await,
    )
}

/// What one seat costs on the running period: the price it was bought at.
async fn seat_price(State(state): State<BillingState>, caller: Caller) -> Response {
    answer(
        async {
            let master = caller.master(&state);
            let workspace = workspace_of(&state, &caller).await?;
            let account = Account::load(&master, &workspace.id).await?;
            let value = match account.and_then(|a| a.unit_amount.map(|unit| (unit, a.currency))) {
                Some((unit, currency)) if workspace.has_running_subscription(now()) => json!({
                    "amount": unit,
                    "currency": currency,
                    "interval": workspace.cycle().interval(),
                }),
                _ => Value::Null,
            };
            Ok(no_store(data(value)))
        }
        .await,
    )
}

/// `GET /vat`: the VAT the next checkout would charge, from the billing
/// details and VIES (`buyer::VatPreview`). The checkout summary shows it with
/// the VAT number before the customer goes to Mollie.
async fn vat(
    State(state): State<BillingState>,
    caller: Caller,
    RawQuery(query): RawQuery,
) -> Response {
    answer(
        async {
            let question = buyer::vat_question(query.as_deref())?;
            let workspace = workspace_of(&state, &caller).await?;
            let details = buyer::load(&caller.db, &workspace.name).await?;
            let http = caller.http(&state);
            let seller = &state.settings.seller;
            let preview = if let Some(question) = question {
                // The form's country and number, before they are saved.
                let check = buyer::check_vat_number(
                    http.as_ref(),
                    question.vat_number.as_deref(),
                    &question.country,
                )
                .await;
                buyer::preview_for(&details, question, seller, check)
            } else {
                let check = match &details {
                    Ok(details) => buyer::check_vat(http.as_ref(), details).await,
                    Err(_) => VatCheck::None,
                };
                buyer::preview(details, seller, check)
            };
            Ok(no_store(data(json!(preview))))
        }
        .await,
    )
}

fn page_params(query: Option<&str>, default_limit: i64) -> (i64, i64) {
    let mut limit = default_limit;
    let mut page: i64 = 1;
    for (key, value) in url::form_urlencoded::parse(query.unwrap_or_default().as_bytes()) {
        match key.as_ref() {
            "limit" => limit = value.parse().unwrap_or(default_limit),
            "page" => page = value.parse().unwrap_or(1),
            _ => {}
        }
    }
    let limit = limit.clamp(1, 100);
    (limit, (page.max(1) - 1).saturating_mul(limit))
}

/// A `GET /invoices` row: app-api's `jsonb_build_object(…)`, the
/// timestamps as `to_char(…, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')` printed them.
#[derive(Debug, FromQueryResult, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct InvoiceRow {
    id: String,
    number: Option<String>,
    amount: i32,
    currency: Option<String>,
    status: Option<String>,
    #[serde(with = "weldsuite_schema::js::timestamp::option")]
    period_start: Option<PrimitiveDateTime>,
    #[serde(with = "weldsuite_schema::js::timestamp::option")]
    period_end: Option<PrimitiveDateTime>,
    pdf_url: Option<String>,
    hosted_url: Option<String>,
    #[serde(with = "weldsuite_schema::js::timestamp")]
    created_at: PrimitiveDateTime,
    tax_amount: i32,
    subtotal_amount: i32,
    customer_country: Option<String>,
    customer_tax_exempt: Option<String>,
    lines: Option<Value>,
}

/// A `GET /payments` row: app-api's `jsonb_build_object(…)`.
#[derive(Debug, FromQueryResult, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PaymentRow {
    id: String,
    amount: i32,
    currency: String,
    status: String,
    payment_method_type: Option<String>,
    payment_method_brand: Option<String>,
    payment_method_last4: Option<String>,
    failure_message: Option<String>,
    refunded_amount: i32,
    invoice_id: Option<String>,
    kind: Option<String>,
    #[serde(with = "weldsuite_schema::js::timestamp")]
    created_at: PrimitiveDateTime,
}

async fn invoices(
    State(state): State<BillingState>,
    caller: Caller,
    RawQuery(query): RawQuery,
) -> Response {
    answer(
        async {
            use billing_invoices::Column as I;
            let (limit, offset) = page_params(query.as_deref(), 10);
            let zero_if_null =
                |column: I| Expr::from(Func::coalesce([Expr::col(column), Expr::val(0)]));
            let rows = billing_invoices::Entity::find()
                .select_only()
                .columns([I::Id, I::Number])
                .column_as(
                    Expr::from(Func::coalesce([
                        Expr::col(I::AmountPaid),
                        Expr::col(I::AmountDue),
                        Expr::val(0),
                    ])),
                    "amount",
                )
                .columns([
                    I::Currency,
                    I::Status,
                    I::PeriodStart,
                    I::PeriodEnd,
                    I::PdfUrl,
                    I::HostedUrl,
                    I::CreatedAt,
                ])
                .column_as(zero_if_null(I::TaxAmount), "tax_amount")
                .column_as(zero_if_null(I::SubtotalAmount), "subtotal_amount")
                .columns([I::CustomerCountry, I::CustomerTaxExempt, I::Lines])
                .filter(I::WorkspaceId.eq(&caller.workspace_id))
                .order_by_desc(I::CreatedAt)
                .limit(u64::try_from(limit).unwrap_or(0))
                .offset(u64::try_from(offset).unwrap_or(0))
                .into_model::<InvoiceRow>()
                .all(&orm(&caller.master(&state)))
                .await?;
            Ok(data(json!(rows)))
        }
        .await,
    )
}

/// The printable invoice: the copy in the files bucket.
async fn invoice_document(
    State(state): State<BillingState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            let row: Option<(Option<String>, Option<String>)> = billing_invoices::Entity::find()
                .select_only()
                .columns([
                    billing_invoices::Column::DocumentKey,
                    billing_invoices::Column::Number,
                ])
                .filter(billing_invoices::Column::Id.eq(&id))
                .filter(billing_invoices::Column::WorkspaceId.eq(&caller.workspace_id))
                .into_tuple()
                .one(&orm(&caller.master(&state)))
                .await?;
            let Some((Some(key), number)) = row else {
                return Err(ApiError::not_found("Invoice", None).into());
            };
            let Some(files) = &state.files else {
                return Err(ApiError::unavailable("Invoice documents are not stored on this install").into());
            };
            let object = files
                .get_boxed(&key)
                .await
                .map_err(|error| crate::BillingError::internal("Failed to read the invoice", error))?;
            let Some(object) = object else {
                return Err(ApiError::not_found("Invoice", None).into());
            };
            let content_type = object
                .info
                .content_type
                .clone()
                .unwrap_or_else(|| "text/html; charset=utf-8".to_owned());
            let name = number.unwrap_or(id).replace(['"', '\\', '/'], "_");
            let extension = if content_type.starts_with("application/pdf") { "pdf" } else { "html" };
            let mut response = object.bytes.into_response();
            let headers = response.headers_mut();
            if let Ok(value) = HeaderValue::from_str(&content_type) {
                headers.insert(CONTENT_TYPE, value);
            }
            if let Ok(value) = HeaderValue::from_str(&format!("inline; filename=\"{name}.{extension}\"")) {
                headers.insert(CONTENT_DISPOSITION, value);
            }
            headers.insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
            // Printable HTML on the platform's own origin: no scripts, no
            // same-origin access, whatever the document holds.
            headers.insert(
                http::header::CONTENT_SECURITY_POLICY,
                HeaderValue::from_static("sandbox allow-popups allow-modals; default-src 'none'; img-src data: https:; style-src 'unsafe-inline'"),
            );
            headers.insert(
                http::header::X_CONTENT_TYPE_OPTIONS,
                HeaderValue::from_static("nosniff"),
            );
            Ok(response)
        }
        .await,
    )
}

async fn payments(
    State(state): State<BillingState>,
    caller: Caller,
    RawQuery(query): RawQuery,
) -> Response {
    answer(
        async {
            use billing_payments::Column as P;
            let (limit, offset) = page_params(query.as_deref(), 20);
            let rows = billing_payments::Entity::find()
                .select_only()
                .columns([
                    P::Id,
                    P::Amount,
                    P::Currency,
                    P::Status,
                    P::PaymentMethodType,
                    P::PaymentMethodBrand,
                    P::PaymentMethodLast4,
                    P::FailureMessage,
                    P::RefundedAmount,
                    P::InvoiceId,
                    P::Kind,
                    P::CreatedAt,
                ])
                .filter(P::WorkspaceId.eq(&caller.workspace_id))
                .filter(
                    sea_orm::Condition::any()
                        .add(P::Provider.ne("mollie"))
                        .add(P::Amount.gt(0)),
                )
                .order_by_desc(P::CreatedAt)
                .limit(u64::try_from(limit).unwrap_or(0))
                .offset(u64::try_from(offset).unwrap_or(0))
                .into_model::<PaymentRow>()
                .all(&orm(&caller.master(&state)))
                .await?;
            Ok(data(json!(rows)))
        }
        .await,
    )
}

/// The workspace's mandates, as Global's payment methods: `card` or
/// `sepa_debit`, the brand and the last four, and which renewals charge.
async fn payment_methods(State(state): State<BillingState>, caller: Caller) -> Response {
    answer(
        async {
            let master = caller.master(&state);
            let Some(account) = Account::load(&master, &caller.workspace_id).await? else {
                return Ok(no_store(data(json!([]))));
            };
            let Some(customer) = account.customer_id.clone() else {
                return Ok(no_store(data(json!([]))));
            };
            let http = http_of(&state, caller.http(&state))?;
            let mandates = state
                .mollie
                .mandates(&http, &customer)
                .await
                .map_err(|error| {
                    crate::BillingError::internal("Failed to load payment methods", error)
                })?;
            let methods: Vec<Value> = mandates
                .iter()
                .filter(|mandate| mandate.is_usable())
                .map(|mandate| {
                    let (exp_month, exp_year) = mandate
                        .details
                        .expiry
                        .as_deref()
                        .and_then(|date| {
                            let mut parts = date.split('-');
                            let year: i64 = parts.next()?.parse().ok()?;
                            let month: i64 = parts.next()?.parse().ok()?;
                            Some((Some(month), Some(year)))
                        })
                        .unwrap_or((None, None));
                    json!({
                        "id": mandate.id,
                        "type": match mandate.method.as_deref() {
                            Some("creditcard") => "card",
                            Some("directdebit") => "sepa_debit",
                            Some(other) => other,
                            None => "unknown",
                        },
                        "brand": mandate.details.brand.as_deref().map(str::to_ascii_lowercase),
                        "last4": mandate.details.last4,
                        "label": mandate.details.label,
                        "expMonth": exp_month,
                        "expYear": exp_year,
                        "isDefault": account.mandate_id.as_deref() == Some(mandate.id.as_str()),
                    })
                })
                .collect();
            Ok(no_store(data(Value::Array(methods))))
        }
        .await,
    )
}

/// The people `workspace_id` may have on `plan` on top of the plan's own.
async fn extra_places(
    master: &PgPool,
    workspace_id: &str,
    plan: Option<&Plan>,
) -> Result<i64, DbErr> {
    let Some(plan) = plan.filter(|plan| plan.terms().flat_price) else {
        return Ok(0);
    };
    Ok(Account::load(master, workspace_id)
        .await?
        .map_or(0, |account| account.extra_members(plan)))
}

/// The installed apps the workspace can't open on `plan`: its list leaves
/// them out and staff granted no exception. Their data stays.
async fn locked_apps(master: &PgPool, caller: &Caller, plan: &Plan) -> Result<Vec<String>, DbErr> {
    let apps = apps_on_plan(master, &caller.workspace_id, plan.features.as_ref()).await?;
    let Some(apps) = apps else {
        return Ok(Vec::new());
    };
    let installed: Vec<String> = workspace_installed_apps::Entity::find()
        .select_only()
        .column(workspace_installed_apps::Column::AppCode)
        .filter(workspace_installed_apps::Column::IsActive.eq(true))
        .filter(workspace_installed_apps::Column::DeletedAt.is_null())
        .order_by_asc(workspace_installed_apps::Column::DisplayOrder)
        .into_tuple()
        .all(&orm(&caller.db))
        .await?;
    Ok(installed
        .into_iter()
        .filter(|code| is_first_party(code) && !includes_app(&apps, code))
        .collect())
}

async fn validate_downgrade(
    State(state): State<BillingState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let target = validate(&headers, &body, |issues, body| {
                issues
                    .text(body, "targetPlanId", Presence::Optional, Some(1), None)
                    .into_option()
                    .or_else(|| issues.text(body, "planId", Presence::Optional, Some(1), None).into_option())
            })?;
            let Some(target) = target else {
                return Err(ApiError::bad_request("targetPlanId is required").into());
            };
            let master = caller.master(&state);
            let Some(plan) = Plan::load(&master, &target).await? else {
                return Err(ApiError::not_found("Target plan", None).into());
            };
            let members = workspace::active_members(&master, &caller.workspace_id).await?;
            let mut blockers = Vec::new();
            let extra = extra_places(&master, &caller.workspace_id, Some(&plan)).await?;
            if let Some(max) = plan
                .member_cap()
                .map(|max| max + extra)
                .filter(|max| members > *max)
            {
                let over = members - max;
                blockers.push(format!(
                    "You have {members} member{} but the {} plan only allows {max}. Please remove {over} member{} first.",
                    if members == 1 { "" } else { "s" },
                    plan.name,
                    if over == 1 { "" } else { "s" },
                ));
            }
            let locked = locked_apps(&master, &caller, &plan).await?;
            let numbers = crate::numbers::stranded_numbers(
                &master,
                &caller.workspace_id,
                plan.features.as_ref(),
            )
            .await?;
            Ok(data(json!({
                "canDowngrade": blockers.is_empty() && numbers.is_empty(),
                "blockers": blockers,
                "numbersToRelease": numbers,
                "lockedApps": locked,
            })))
        }
        .await,
    )
}

// ── writes ──────────────────────────────────────────────────────────────────

/// A return address on the platform's own origin, or none (the default).
fn own_url(state: &BillingState, url: Option<String>) -> Option<String> {
    url.filter(|url| {
        url.starts_with(&format!("{}/", state.settings.public_url))
            || url == &state.settings.public_url
    })
}

fn checkout_body(answer: CheckoutAnswer) -> Value {
    match answer {
        CheckoutAnswer::Redirect(url) => json!({ "url": url }),
        CheckoutAnswer::Changed {
            scheduled,
            effective_at,
            purchased_seats,
        } => json!({
            "success": true,
            "scheduled": scheduled,
            "effectiveAt": effective_at,
            "purchasedSeats": purchased_seats,
        }),
        CheckoutAnswer::PaymentRequired {
            url,
            purchased_seats,
        } => json!({
            "paymentRequired": true,
            "paymentUrl": url,
            "purchasedSeats": purchased_seats,
        }),
    }
}

/// The body of `POST /checkout` and `POST /trial`: a plan, seats and cycle,
/// and where Mollie returns to (only the platform's own URLs).
fn checkout_input(
    state: &BillingState,
    headers: &HeaderMap,
    body: &Bytes,
) -> BillingResult<CheckoutInput> {
    let input = validate(headers, body, |issues, body| {
        let plan_id = issues.text(body, "planId", Presence::Required, Some(1), None);
        let seats = issues.integer(body, "seats", Presence::Required, Some(1));
        let cycle = issues.choice(body, "cycle", Presence::Required, &["monthly", "yearly"]);
        let success_url = issues.text(body, "successUrl", Presence::Optional, None, None);
        let cancel_url = issues.text(body, "cancelUrl", Presence::Optional, None, None);
        Some(CheckoutInput {
            plan_id: plan_id.into_option()?,
            seats: seats.into_option()?,
            cycle: Cycle::parse(&cycle.into_option()?)?,
            success_url: success_url.into_option(),
            cancel_url: cancel_url.into_option(),
        })
    })?;
    let Some(mut input) = input else {
        return Err(ApiError::bad_request("Invalid checkout").into());
    };
    input.success_url = own_url(state, input.success_url.take());
    input.cancel_url = own_url(state, input.cancel_url.take());
    Ok(input)
}

/// `POST /trial` (ADR BILL-020): `{ url }`, the checkout that starts the new
/// workspace's trial; 409 `TRIAL_UNAVAILABLE` once it had one. `method` is
/// `card` (charged nothing) or `bank` (iDEAL or Bancontact, which can't be);
/// a screen from before it was asked gets `bank`.
async fn trial(
    State(state): State<BillingState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let input = checkout_input(&state, &headers, &body)?;
            let method = validate(&headers, &body, |issues, body| {
                issues
                    .choice(body, "method", Presence::Optional, &TrialMethod::NAMES)
                    .into_option()
            })?;
            let method = method
                .and_then(|name| TrialMethod::parse(&name))
                .unwrap_or(TrialMethod::Bank);
            let master = caller.master(&state);
            let url = crate::trial::checkout(
                &state,
                &master,
                caller.http(&state),
                &actor(&caller),
                &input,
                method,
            )
            .await?;
            Ok(data(json!({ "url": url })))
        }
        .await,
    )
}

/// `POST /free`: starts a private person's new workspace on their free plan,
/// without a payment method; `{ planId }`. 409 `FREE_UNAVAILABLE` for any
/// other workspace, 409 `FREE_ALREADY_USED` when they have one. Somebody with
/// an address of ours sends the `code` of [`send_free_code`]: 409
/// `FREE_PHONE_REQUIRED` without it, 409 `FREE_PHONE_USED` when the number is
/// somebody else's.
async fn start_free(
    State(state): State<BillingState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let code = validate(&headers, &body, |issues, body| {
                issues
                    .text(body, "code", Presence::Optional, None, Some(20))
                    .into_option()
            })?;
            let master = caller.master(&state);
            let plan_id =
                crate::free::start(&state, &master, &actor(&caller), code.as_deref(), now())
                    .await?;
            Ok(data(json!({ "planId": plan_id })))
        }
        .await,
    )
}

/// `POST /free/code { number, country }`: texts the code that proves the
/// number; `{ sent: true }`. The country is that of a number without its
/// calling code.
async fn send_free_code(
    State(state): State<BillingState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let input = validate(&headers, &body, |issues, body| {
                let number = issues.text(body, "number", Presence::Required, Some(1), Some(40));
                let country = issues.text(body, "country", Presence::Required, Some(2), Some(2));
                Some((number.into_option()?, country.into_option()?))
            })?;
            let (number, country) = input.unwrap_or_default();
            let locale = headers
                .get(ACCEPT_LANGUAGE)
                .and_then(|value| value.to_str().ok())
                .and_then(weldsuite_i18n::Locale::from_accept_language)
                .unwrap_or_default();
            crate::free::send_code(
                &state,
                &caller.master(&state),
                &actor(&caller),
                (&country, &number),
                locale,
                now(),
            )
            .await?;
            Ok(data(json!({ "sent": true })))
        }
        .await,
    )
}

async fn checkout(
    State(state): State<BillingState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let input = checkout_input(&state, &headers, &body)?;
            let master = caller.master(&state);
            let result = engine::checkout(
                &state,
                &master,
                caller.http(&state),
                &actor(&caller),
                &input,
                now(),
            )
            .await?;
            Ok(data(checkout_body(result)))
        }
        .await,
    )
}

async fn checkout_status(
    State(state): State<BillingState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            let master = caller.master(&state);
            let row = ChargeRow::load(&master, &id)
                .await?
                .filter(|row| row.workspace_id == caller.workspace_id)
                .ok_or_else(|| ApiError::not_found("Checkout", None))?;
            let purpose = row.kind.clone().unwrap_or_default();
            let status = if row.is_paid() {
                "paid".to_owned()
            } else {
                match http_of(&state, caller.http(&state)) {
                    Ok(http) => match crate::settle::refresh(&state, &http, &row, now()).await? {
                        Some(payment) => match payment.status.as_str() {
                            "paid" => "paid",
                            "canceled" => "canceled",
                            "expired" => "expired",
                            "failed" => "failed",
                            _ => "pending",
                        }
                        .to_owned(),
                        None => "unknown".to_owned(),
                    },
                    Err(_) => "unknown".to_owned(),
                }
            };
            Ok(no_store(data(json!({
                "id": row.id,
                "status": status,
                "purpose": if purpose == "pay_link" { "pay_link".to_owned() } else { purpose },
            }))))
        }
        .await,
    )
}

async fn update_seats(
    State(state): State<BillingState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let seat_count = validate(&headers, &body, |issues, body| {
                issues
                    .integer(body, "seatCount", Presence::Required, Some(1))
                    .into_option()
            })?;
            let Some(seat_count) = seat_count else {
                return Err(ApiError::bad_request("Seat count must be at least 1").into());
            };
            let master = caller.master(&state);
            let result = engine::set_seats(
                &state,
                &master,
                caller.http(&state),
                &actor(&caller),
                seat_count,
                now(),
            )
            .await?;
            let body = match result {
                CheckoutAnswer::Changed {
                    scheduled,
                    effective_at,
                    purchased_seats,
                } => {
                    let mut body = Map::new();
                    body.insert("purchasedSeats".to_owned(), json!(purchased_seats));
                    if scheduled {
                        body.insert("effectiveAt".to_owned(), json!(effective_at));
                        body.insert("scheduledSeats".to_owned(), json!(seat_count));
                    }
                    Value::Object(body)
                }
                CheckoutAnswer::PaymentRequired {
                    url,
                    purchased_seats,
                } => json!({
                    "purchasedSeats": purchased_seats,
                    "paymentRequired": true,
                    "paymentUrl": url,
                }),
                CheckoutAnswer::Redirect(url) => json!({
                    "purchasedSeats": seat_count,
                    "paymentRequired": true,
                    "paymentUrl": url,
                }),
            };
            Ok(data(body))
        }
        .await,
    )
}

/// `POST /extras`: the quantity of one extra ([`crate::extras`]).
async fn update_extras(
    State(state): State<BillingState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let kinds = ExtraKind::ALL.map(ExtraKind::as_str);
            let input = validate(&headers, &body, |issues, body| {
                let kind = issues.choice(body, "kind", Presence::Required, &kinds);
                let quantity = issues.integer(body, "quantity", Presence::Required, Some(0));
                Some((
                    ExtraKind::parse(&kind.into_option()?)?,
                    quantity.into_option()?,
                ))
            })?;
            let Some((kind, quantity)) = input else {
                return Err(ApiError::bad_request("Invalid extra").into());
            };
            let done = crate::extras::set(
                &state,
                &caller.master(&state),
                caller.http(&state),
                &actor(&caller),
                kind,
                quantity,
                now(),
            )
            .await?;
            Ok(data(json!({
                "quantity": done.quantity,
                "scheduledQuantity": done.scheduled.as_ref().map(|(quantity, _)| *quantity),
                "effectiveAt": done.scheduled.as_ref().map(|(_, at)| at.as_str()),
                "charged": done.charged,
                "refund": done.refund,
            })))
        }
        .await,
    )
}

async fn cancel(State(state): State<BillingState>, caller: Caller) -> Response {
    answer(
        async {
            engine::cancel(&caller.master(&state), &caller.workspace_id, now()).await?;
            Ok(data(json!({ "success": true })))
        }
        .await,
    )
}

/// A private person withdraws from their order ([`crate::consumer`]).
async fn withdraw(State(state): State<BillingState>, caller: Caller) -> Response {
    answer(
        async {
            let left = crate::consumer::withdraw(
                &state,
                &caller.master(&state),
                &caller.workspace_id,
                Some(&caller.user_id),
                now(),
            )
            .await?;
            Ok(data(json!({ "success": true, "refund": left.refund })))
        }
        .await,
    )
}

/// A private person stops a renewed yearly plan today.
async fn end_now(State(state): State<BillingState>, caller: Caller) -> Response {
    answer(
        async {
            let left = crate::consumer::end_now(
                &state,
                &caller.master(&state),
                &caller.workspace_id,
                Some(&caller.user_id),
                now(),
            )
            .await?;
            Ok(data(json!({ "success": true, "refund": left.refund })))
        }
        .await,
    )
}

async fn reactivate(State(state): State<BillingState>, caller: Caller) -> Response {
    answer(
        async {
            engine::reactivate(&caller.master(&state), &caller.workspace_id, now()).await?;
            Ok(data(json!({ "success": true })))
        }
        .await,
    )
}

async fn setup_intent(State(state): State<BillingState>, caller: Caller) -> Response {
    answer(
        async {
            let url = engine::mandate_checkout(
                &state,
                &caller.master(&state),
                caller.http(&state),
                &actor(&caller),
            )
            .await?;
            Ok(data(json!({ "url": url })))
        }
        .await,
    )
}

async fn set_default_method(
    State(state): State<BillingState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            let master = caller.master(&state);
            let account = Account::load(&master, &caller.workspace_id)
                .await?
                .filter(|account| account.customer_id.is_some())
                .ok_or_else(|| ApiError::not_found("Payment method", None))?;
            let customer = account.customer_id.clone().unwrap_or_default();
            let http = http_of(&state, caller.http(&state))?;
            let mandate = state
                .mollie
                .mandate(&http, &customer, &id)
                .await
                .map_err(|error| {
                    if error.is_not_found() {
                        crate::BillingError::Api(ApiError::not_found("Payment method", None))
                    } else {
                        crate::BillingError::internal(
                            "Failed to set the default payment method",
                            error,
                        )
                    }
                })?;
            if !mandate.is_usable() {
                return Err(ApiError::bad_request(
                    "This payment method can't be charged any more.",
                )
                .into());
            }
            let mut tx = master.begin().await?;
            crate::account::set_mandate(
                &OrmConn::new(&mut tx),
                &caller.workspace_id,
                &mandate.id,
                mandate.method.as_deref(),
                mandate.details.label.as_deref(),
            )
            .await?;
            tx.commit().await?;
            Ok(data(
                json!({ "success": true, "id": mandate.id, "partial": false }),
            ))
        }
        .await,
    )
}

async fn remove_method(
    State(state): State<BillingState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            let master = caller.master(&state);
            let workspace = workspace_of(&state, &caller).await?;
            let account = Account::load(&master, &caller.workspace_id)
                .await?
                .filter(|account| account.customer_id.is_some())
                .ok_or_else(|| ApiError::not_found("Payment method", None))?;
            if account.mandate_id.as_deref() == Some(id.as_str())
                && workspace.has_running_subscription(now())
                && !workspace.cancel_at_period_end
            {
                return Err(ApiError::new(
                    StatusCode::CONFLICT,
                    "MANDATE_IN_USE",
                    "Your plan renews with this payment method. Add another payment method first, or cancel your plan.",
                )
                .into());
            }
            let http = http_of(&state, caller.http(&state))?;
            let customer = account.customer_id.clone().unwrap_or_default();
            state
                .mollie
                .revoke_mandate(&http, &customer, &id)
                .await
                .map_err(|error| crate::BillingError::internal("Failed to remove the payment method", error))?;
            if account.mandate_id.as_deref() == Some(id.as_str()) {
                billing_accounts::Entity::update_many()
                    .col_expr(billing_accounts::Column::MandateId, Expr::null())
                    .col_expr(billing_accounts::Column::MandateMethod, Expr::null())
                    .col_expr(billing_accounts::Column::MandateLabel, Expr::null())
                    .col_expr(billing_accounts::Column::UpdatedAt, Expr::current_timestamp())
                    .filter(billing_accounts::Column::WorkspaceId.eq(&caller.workspace_id))
                    .exec(&orm(&master))
                    .await?;
            }
            Ok(StatusCode::NO_CONTENT.into_response())
        }
        .await,
    )
}

async fn outstanding_checkout(State(state): State<BillingState>, caller: Caller) -> Response {
    answer(
        async {
            let url = engine::outstanding_checkout(
                &state,
                &caller.master(&state),
                caller.http(&state),
                &caller.workspace_id,
                None,
            )
            .await?
            .ok_or_else(|| ApiError::bad_request("Nothing is outstanding."))?;
            Ok(data(json!({ "url": url })))
        }
        .await,
    )
}

/// `GET /public/billing/pay/:token`: 303 to a Mollie checkout for the
/// charge the link names, or back to the billing page when it is no longer
/// open (already paid, or the link expired).
async fn pay_link(State(state): State<BillingState>, Path(token): Path<String>) -> Response {
    let back = |status: &str| {
        let url = weldsuite_mollie::with_query(&state.settings.return_url, "pay", status)
            .unwrap_or_else(|| state.settings.return_url.clone());
        Redirect::to(&url).into_response()
    };
    let Some(row_id) = state
        .settings
        .pay_links
        .verify(&token, now().unix_timestamp())
    else {
        return back("expired");
    };
    let row = match ChargeRow::load(&state.master, &row_id).await {
        Ok(Some(row)) => row,
        Ok(None) => return back("expired"),
        Err(error) => {
            tracing::error!(%error, "billing: pay link row unreadable");
            return StatusCode::SERVICE_UNAVAILABLE.into_response();
        }
    };
    match engine::outstanding_checkout(
        &state,
        &state.master,
        None,
        &row.workspace_id,
        Some(&row.id),
    )
    .await
    {
        Ok(Some(url)) => Redirect::to(&url).into_response(),
        Ok(None) => back("done"),
        Err(error) => {
            let response = error.respond();
            if response.status().is_server_error() {
                tracing::error!("billing: pay link checkout failed");
            }
            response
        }
    }
}
