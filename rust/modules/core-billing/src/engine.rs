//! What the routes and the renewal job do to a subscription: start one with
//! a first payment, change plan or seats, schedule what waits for the period
//! end, save a new payment method, pay a past-due charge, and end a plan.

use http::StatusCode;
use sea_orm::sea_query::extension::postgres as pg;
use sea_orm::sea_query::{Expr, Query};
use sea_orm::{
    ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::json;
use time::OffsetDateTime;
use weldsuite_core_domain::plan_terms::Audience;
use weldsuite_core_domain::wallet::{WalletRules, wallet_rules};
use weldsuite_db::{OrmConn, PgPool, orm, utc_timestamp};
use weldsuite_kit::{ApiError, generate_id};
use weldsuite_mollie::{
    Money, NewCustomer, NewPayment, Payment, Sequence, checkout_locale, with_query,
};
use weldsuite_ports::OutboundHttp;
use weldsuite_schema::master::{billing_accounts, billing_payments, plans, workspaces};

use crate::account::{self, Account, Scheduled};
use crate::buyer::{self, BillingDetails};
use crate::lines::{Charge, Line, LineKind, plan_description};
use crate::period::{Cycle, iso, prorate};
use crate::plans::{CURRENCY, Plan};
use crate::store::{ChargeMeta, ChargeRow, Purpose, status_of};
use crate::vat::{Treatment, VatDecision, net_of, vat_of};
use crate::workspace::{self, Workspace};
use crate::{BillingError, BillingResult, BillingState, Language, credits, seats};

/// The brand on Mollie's checkout and the customer's statement.
pub const BRAND: &str = "WeldSuite";

/// Who acts: a member through a route, or the system (renewals, webhook).
#[derive(Debug, Clone)]
pub struct Actor {
    pub workspace_id: String,
    pub user_id: Option<String>,
    pub tenant: Option<PgPool>,
}

/// What `POST /checkout` (and `/seats`) answer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CheckoutAnswer {
    /// Pay on Mollie's hosted checkout.
    Redirect(String),
    /// Applied now (`scheduled: false`) or at `effective_at`.
    Changed {
        scheduled: bool,
        effective_at: Option<String>,
        purchased_seats: i64,
    },
    /// The mandate couldn't be charged: pay on a hosted checkout instead.
    PaymentRequired { url: String, purchased_seats: i64 },
}

/// What the checkout body asked for.
#[derive(Debug, Clone)]
pub struct CheckoutInput {
    pub plan_id: String,
    pub seats: i64,
    pub cycle: Cycle,
    pub success_url: Option<String>,
    pub cancel_url: Option<String>,
}

pub(crate) fn http_of(
    state: &BillingState,
    request: Option<OutboundHttp>,
) -> BillingResult<OutboundHttp> {
    request.or_else(|| state.http.clone()).ok_or_else(|| {
        BillingError::internal("Payment provider unavailable", "no outbound HTTP client")
    })
}

pub(crate) fn unreachable(error: impl std::fmt::Display) -> BillingError {
    tracing::error!(%error, "billing: Mollie call failed");
    BillingError::Api(ApiError::new(
        StatusCode::BAD_GATEWAY,
        "PAYMENT_PROVIDER_ERROR",
        "The payment provider couldn't be reached. Try again in a moment.",
    ))
}

/// `blockPartnerManaged()`: a partner workspace's billing is its partner's.
pub(crate) fn refuse_partner(workspace: &Workspace) -> BillingResult<()> {
    if workspace.is_partner() {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "PARTNER_MANAGED",
            "This workspace is billed by its partner. Contact them to change your subscription.",
        )
        .into());
    }
    Ok(())
}

/// The workspace's Mollie customer, created on its first checkout.
pub(crate) async fn ensure_customer(
    state: &BillingState,
    master: &PgPool,
    http: &OutboundHttp,
    workspace: &Workspace,
    details: Option<&BillingDetails>,
) -> BillingResult<(Account, String)> {
    let account = Account::ensure(master, &workspace.id).await?;
    if let Some(customer) = account.customer_id.clone() {
        return Ok((account, customer));
    }
    let customer = NewCustomer {
        name: details.map_or_else(|| workspace.name.clone(), |d| d.name.clone()),
        email: details.and_then(|d| d.email.clone()),
        locale: checkout_locale(details.and_then(|d| d.language.as_deref())),
        metadata: json!({ "workspaceId": workspace.id }),
    };
    let id = state
        .mollie
        .create_customer(http, &customer, &account.id)
        .await
        .map_err(unreachable)?;
    Account::set_customer(master, &workspace.id, &id).await?;
    let account = Account::load(master, &workspace.id)
        .await?
        .unwrap_or(account);
    let customer = account.customer_id.clone().unwrap_or(id);
    Ok((account, customer))
}

fn payment_metadata(row: &ChargeRow) -> serde_json::Value {
    json!({ "kind": "billing", "paymentRowId": row.id, "workspaceId": row.workspace_id })
}

/// A first payment on the hosted checkout for `row`: its checkout URL.
#[allow(clippy::too_many_arguments)] // one per part of the payment
pub(crate) async fn first_payment(
    state: &BillingState,
    master: &PgPool,
    http: &OutboundHttp,
    customer_id: &str,
    row: &ChargeRow,
    charge: &Charge,
    return_url: Option<&str>,
    cancel_url: Option<&str>,
    language: Option<&str>,
    methods: Vec<String>,
) -> BillingResult<String> {
    let return_to = return_url.unwrap_or(&state.settings.return_url);
    let redirect = with_query(return_to, "checkout", &row.id).ok_or_else(|| {
        BillingError::internal("Failed to start checkout", "the return URL is invalid")
    })?;
    let amount = Money::from_cents(&charge.currency, charge.gross);
    let description = charge.description(BRAND);
    let payment = NewPayment {
        amount: &amount,
        description: &description,
        redirect_url: Some(&redirect),
        cancel_url,
        webhook_url: &state.settings.webhook_url,
        metadata: payment_metadata(row),
        sequence: Sequence::First {
            customer_id: customer_id.to_owned(),
        },
        methods,
        locale: checkout_locale(language),
        application_fee: None,
    };
    let created = state
        .mollie
        .create(http, &payment, &row.id)
        .await
        .map_err(unreachable)?;
    ChargeRow::set_payment(master, &row.id, &created.id).await?;
    created.checkout_url.ok_or_else(|| {
        BillingError::internal(
            "Failed to start checkout",
            format!("Mollie gave payment {} no checkout", created.id),
        )
    })
}

/// A recurring payment on the account's mandate for `row`.
pub(crate) async fn recurring_payment(
    state: &BillingState,
    master: &PgPool,
    http: &OutboundHttp,
    account: &Account,
    row: &ChargeRow,
    charge: &Charge,
) -> Result<Payment, weldsuite_mollie::MollieError> {
    let metadata = payment_metadata(row);
    recurring_payment_with(state, master, http, account, row, charge, metadata).await
}

/// [`recurring_payment`] with the payment's own `metadata`: an auto top-up
/// is a `credit_topup` payment, whose credits the top-up grants
/// (`crate::wallet`).
pub(crate) async fn recurring_payment_with(
    state: &BillingState,
    master: &PgPool,
    http: &OutboundHttp,
    account: &Account,
    row: &ChargeRow,
    charge: &Charge,
    metadata: serde_json::Value,
) -> Result<Payment, weldsuite_mollie::MollieError> {
    let (Some(customer), Some(mandate)) = (account.customer_id.clone(), account.mandate_id.clone())
    else {
        return Err(weldsuite_mollie::MollieError::Refused {
            status: 422,
            detail: "no mandate".to_owned(),
        });
    };
    let amount = Money::from_cents(&charge.currency, charge.gross);
    let description = charge.description(BRAND);
    let payment = NewPayment {
        amount: &amount,
        description: &description,
        redirect_url: None,
        cancel_url: None,
        webhook_url: &state.settings.webhook_url,
        metadata,
        sequence: Sequence::Recurring {
            customer_id: customer,
            mandate_id: mandate,
        },
        methods: Vec::new(),
        locale: None,
        application_fee: None,
    };
    let created = state.mollie.create(http, &payment, &row.id).await?;
    if let Err(error) = ChargeRow::set_payment(master, &row.id, &created.id).await {
        tracing::error!(%error, row = %row.id, payment = %created.id, "billing: payment id not stored");
    }
    Ok(created)
}

/// The plan line for `seats` on `plan` at `unit` cents a seat; including VAT
/// when the plan's price does.
pub(crate) fn plan_line(
    plan: &Plan,
    seats: i64,
    cycle: Cycle,
    unit: i64,
    period: Option<(OffsetDateTime, OffsetDateTime)>,
    language: Language,
) -> Line {
    let terms = plan.terms();
    let line = Line {
        kind: LineKind::Plan,
        description: plan_description(
            &plan.name,
            (!terms.flat_price).then_some(seats),
            cycle.as_str(),
            language.locale(),
        ),
        quantity: seats,
        unit_amount: unit,
        amount: unit * seats,
        gross: None,
        period_start: period.map(|p| iso(p.0)),
        period_end: period.map(|p| iso(p.1)),
        plan_id: Some(plan.id.clone()),
        addon: None,
    };
    if terms.price_includes_vat {
        line.including_vat()
    } else {
        line
    }
}

/// The plan `workspace` is on.
async fn current_plan(master: &PgPool, workspace: &Workspace) -> Result<Option<Plan>, DbErr> {
    match &workspace.plan_id {
        Some(id) => Plan::load(master, id).await,
        None => Ok(None),
    }
}

/// Refuses a plan sold to others than `workspace`: a company can't take a
/// personal plan, nor a private person a business one, whatever the page
/// that asked for it listed.
pub(crate) async fn refuse_other_audience(
    master: &PgPool,
    workspace: &Workspace,
    plan: &Plan,
) -> BillingResult<()> {
    let current = current_plan(master, workspace).await?;
    let audience = workspace.audience(current.as_ref());
    if plan.terms().audience == audience {
        return Ok(());
    }
    let refused = match audience {
        Audience::Business => ApiError::new(
            StatusCode::BAD_REQUEST,
            "PLAN_AUDIENCE",
            format!(
                "The {} plan is for private use. Choose a business plan for this workspace.",
                plan.name
            ),
        ),
        Audience::Personal => ApiError::new(
            StatusCode::BAD_REQUEST,
            "PLAN_AUDIENCE",
            format!(
                "The {} plan is for businesses. Choose a personal plan for this workspace.",
                plan.name
            ),
        ),
    };
    Err(refused.into())
}

/// Members plus open invitations: what seats may not drop below.
pub(crate) async fn seats_in_use(
    state: &BillingState,
    master: &PgPool,
    workspace: &Workspace,
) -> BillingResult<i64> {
    let members = workspace::active_members(master, &workspace.id).await?;
    let pending =
        seats::pending_invitations(state.identity.as_ref(), workspace.organization()).await;
    Ok(members + pending)
}

/// The seat price `plan` is sold at on `cycle`, in cents, or why it can't
/// be bought here: Free has no checkout, a plan without a price is sold on
/// request, and a plan priced in another currency is refused.
pub(crate) fn unit_for(plan: &Plan, cycle: Cycle) -> BillingResult<i64> {
    if plan.is_free() {
        return Err(ApiError::bad_request(
            "The Free plan has no checkout. Cancel your subscription to return to Free.",
        )
        .into());
    }
    let Some(unit) = plan.unit_amount(cycle) else {
        if plan.on_request() {
            return Err(ApiError::bad_request(format!(
                "The {} plan is available on request. Please contact sales.",
                plan.name
            ))
            .into());
        }
        return Err(ApiError::bad_request(format!(
            "The {} plan has no {CURRENCY} price for {} billing.",
            plan.name,
            cycle.as_str()
        ))
        .into());
    };
    Ok(unit)
}

/// Refuses `seats` on `plan` above the plan's cap or below the members and
/// open invitations the workspace has. On a flat price the plan's cap, with the
/// extra places bought on top, is what those must fit in.
pub(crate) async fn refuse_too_few_seats(
    state: &BillingState,
    master: &PgPool,
    workspace: &Workspace,
    plan: &Plan,
    seats: i64,
) -> BillingResult<()> {
    if plan.terms().flat_price {
        let Some(max) = plan.member_cap() else {
            return Ok(());
        };
        let extra = Account::load(master, &workspace.id)
            .await?
            .map_or(0, |account| account.extra_members(plan));
        let max = max + extra;
        let in_use = seats_in_use(state, master, workspace).await?;
        if in_use > max {
            return Err(ApiError::bad_request(format!(
                "The {} plan is for up to {max} people — you have {in_use} active members. Remove members first.",
                plan.name
            ))
            .into());
        }
        return Ok(());
    }
    if let Some(refusal) = plan_cap_violation(plan, seats) {
        return Err(refusal.into());
    }
    let in_use = seats_in_use(state, master, workspace).await?;
    if seats < in_use {
        return Err(ApiError::bad_request(format!(
            "Cannot purchase {seats} seats — you have {in_use} active members. Remove members first."
        ))
        .into());
    }
    Ok(())
}

fn plan_cap_violation(plan: &Plan, seats: i64) -> Option<ApiError> {
    plan.max_users
        .filter(|max| *max > 0 && seats > i64::from(*max))
        .map(|max| {
            ApiError::bad_request(format!(
                "The {} plan allows a maximum of {max} seats. Please reduce your seat count or choose a higher plan.",
                plan.name
            ))
        })
}

/// `POST /checkout`: a new subscription (hosted checkout), or a change of a
/// running one.
#[allow(clippy::too_many_lines)] // the checks, then one of two flows
pub async fn checkout(
    state: &BillingState,
    master: &PgPool,
    http: Option<OutboundHttp>,
    actor: &Actor,
    input: &CheckoutInput,
    now: OffsetDateTime,
) -> BillingResult<CheckoutAnswer> {
    let Some(workspace) = Workspace::load(master, &actor.workspace_id).await? else {
        return Err(ApiError::not_found("Workspace", None).into());
    };
    refuse_partner(&workspace)?;
    let Some(plan) = Plan::load(master, &input.plan_id).await? else {
        return Err(ApiError::not_found("Plan", None).into());
    };
    refuse_other_audience(master, &workspace, &plan).await?;
    let unit = crate::resale::unit_for(master, &workspace, &plan, input.cycle).await?;
    let seats = plan.terms().billed_seats(input.seats);
    refuse_too_few_seats(state, master, &workspace, &plan, seats).await?;
    crate::numbers::refuse_stranded_numbers(master, &workspace, &plan).await?;
    let Some(tenant) = &actor.tenant else {
        return Err(BillingError::internal(
            "Failed to start checkout",
            "no tenant database",
        ));
    };
    let details = match buyer::load(tenant, &workspace.name).await? {
        Ok(details) => details,
        Err(missing) => return Err(buyer::details_required(&missing).into()),
    };
    let http = http_of(state, http)?;
    let account = Account::load(master, &workspace.id).await?;
    if workspace.has_running_subscription(now)
        && let Some(account) = account.filter(|a| a.next_charge_at.is_some())
    {
        return change(
            state,
            master,
            &http,
            actor,
            &workspace,
            &account,
            &plan,
            seats,
            input.cycle,
            &details,
            now,
        )
        .await;
    }

    let vat = buyer::vat_for(Some(&http), &state.settings.seller, &details).await;
    let language = details.language();
    let charge = Charge::new(
        CURRENCY,
        vec![plan_line(&plan, seats, input.cycle, unit, None, language)],
        vat,
    );
    let (_, customer) = ensure_customer(state, master, &http, &workspace, Some(&details)).await?;
    let meta = ChargeMeta {
        purpose: Purpose::Checkout,
        charge: charge.clone(),
        plan_id: Some(plan.id.clone()),
        seats: Some(seats),
        cycle: Some(input.cycle.as_str().to_owned()),
        unit_amount: Some(unit),
        period_start: None,
        period_end: None,
        settles: None,
        user_id: actor.user_id.clone(),
        language: Some(language.as_str().to_owned()),
        customer: Some(details.clone()),
        applied: None,
        charged_back: None,
        credits: None,
        package_id: None,
        auto_top_up: None,
        domain: None,
        hold: None,
        numbers: Vec::new(),
        extra: None,
        extra_refunds: Vec::new(),
        ad_source: None,
    };
    let row = ChargeRow::create(
        master,
        &workspace.id,
        &format!("checkout:{}", generate_id("chk")),
        &meta,
    )
    .await?;
    let url = first_payment(
        state,
        master,
        &http,
        &customer,
        &row,
        &charge,
        input.success_url.as_deref(),
        input.cancel_url.as_deref(),
        Some(language.as_str()),
        Vec::new(),
    )
    .await?;
    tracing::info!(workspace = %workspace.id, row = %row.id, plan = %plan.id, seats, "billing: checkout started");
    Ok(CheckoutAnswer::Redirect(url))
}

/// Refuses changes while a charge is open.
fn refuse_past_due(account: &Account) -> BillingResult<()> {
    if account.past_due_payment_id.is_some() {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "PAYMENT_OUTSTANDING",
            "A payment is outstanding. Pay it first, then change your plan.",
        )
        .into());
    }
    Ok(())
}

/// A change of a running subscription (ADR BILL-014, decision 6): dearer
/// now and prorated, cheaper or another cycle at the period end.
#[allow(clippy::too_many_arguments, clippy::too_many_lines)] // one flow, one place
pub(crate) async fn change(
    state: &BillingState,
    master: &PgPool,
    http: &OutboundHttp,
    actor: &Actor,
    workspace: &Workspace,
    account: &Account,
    plan: &Plan,
    seats: i64,
    cycle: Cycle,
    details: &BillingDetails,
    now: OffsetDateTime,
) -> BillingResult<CheckoutAnswer> {
    refuse_past_due(account)?;
    // Nothing is charged before a trial ends: any change applies at once.
    if workspace.is_trialing() {
        return crate::trial::change_during_trial(
            state, master, workspace, account, plan, seats, cycle,
        )
        .await;
    }
    let current_seats = i64::from(workspace.purchased_seats);
    let Some((start, end)) = workspace.period() else {
        return Err(BillingError::internal(
            "Failed to change the plan",
            "no period",
        ));
    };
    let current_plan = current_plan(master, workspace).await?;
    let current_cycle = workspace.cycle();
    let current_unit = account
        .unit_amount
        .map(i64::from)
        .or_else(|| {
            current_plan
                .as_ref()
                .and_then(|p| p.unit_amount(current_cycle))
        })
        .unwrap_or(0);
    let same_plan = workspace.plan_id.as_deref() == Some(plan.id.as_str());
    let scheduled_answer = |effective: OffsetDateTime| CheckoutAnswer::Changed {
        scheduled: true,
        effective_at: Some(iso(effective)),
        purchased_seats: current_seats,
    };

    if cycle != current_cycle {
        let mut tx = master.begin().await?;
        account::schedule(
            &OrmConn::new(&mut tx),
            &workspace.id,
            Some(&Scheduled {
                plan_id: (!same_plan).then(|| plan.id.clone()),
                seats: (seats != current_seats).then_some(seats),
                cycle: Some(cycle),
            }),
        )
        .await?;
        clear_cancel(&OrmConn::new(&mut tx), &workspace.id).await?;
        tx.commit().await?;
        return Ok(scheduled_answer(end));
    }

    let unit = if same_plan {
        current_unit
    } else {
        plan.unit_amount(cycle).unwrap_or(0)
    };
    // Two totals compare only when both include VAT or neither does.
    let includes_vat = plan.terms().price_includes_vat;
    let vat_was_in_price = current_plan
        .as_ref()
        .is_some_and(|p| p.terms().price_includes_vat);
    let mut old_total = current_unit * current_seats;
    if vat_was_in_price != includes_vat {
        let vat = buyer::vat_for(Some(http), &state.settings.seller, details).await;
        old_total = if includes_vat {
            old_total + vat_of(old_total, vat.rate_bps)
        } else {
            net_of(old_total, vat.rate_bps)
        };
    }
    let new_total = unit * seats;
    if new_total < old_total {
        let mut tx = master.begin().await?;
        account::schedule(
            &OrmConn::new(&mut tx),
            &workspace.id,
            Some(&Scheduled {
                plan_id: (!same_plan).then(|| plan.id.clone()),
                seats: (seats != current_seats).then_some(seats),
                cycle: None,
            }),
        )
        .await?;
        clear_cancel(&OrmConn::new(&mut tx), &workspace.id).await?;
        tx.commit().await?;
        return Ok(scheduled_answer(end));
    }

    let prorated = prorate(new_total - old_total, start, end, now);
    let language = details.language();
    let meta = |charge: Charge, purpose: Purpose| ChargeMeta {
        purpose,
        charge,
        plan_id: Some(plan.id.clone()),
        seats: Some(seats),
        cycle: Some(cycle.as_str().to_owned()),
        unit_amount: Some(unit),
        period_start: Some(iso(now)),
        period_end: Some(iso(end)),
        settles: None,
        user_id: actor.user_id.clone(),
        language: Some(language.as_str().to_owned()),
        customer: Some(details.clone()),
        applied: None,
        charged_back: None,
        credits: None,
        package_id: None,
        auto_top_up: None,
        domain: None,
        hold: None,
        numbers: Vec::new(),
        extra: None,
        extra_refunds: Vec::new(),
        ad_source: None,
    };
    if prorated <= 0 {
        let mut tx = master.begin().await?;
        apply_change(&OrmConn::new(&mut tx), &workspace.id, &plan.id, seats, unit).await?;
        clear_cancel(&OrmConn::new(&mut tx), &workspace.id).await?;
        tx.commit().await?;
        seats::write_cap(
            state.identity.as_ref(),
            workspace.organization(),
            seats::seat_cap(plan, seats, account.extra_members(plan)),
        )
        .await;
        return Ok(CheckoutAnswer::Changed {
            scheduled: false,
            effective_at: None,
            purchased_seats: seats,
        });
    }

    let vat = buyer::vat_for(Some(http), &state.settings.seller, details).await;
    let description = if plan.terms().flat_price {
        weldsuite_i18n::tf(
            language.locale(),
            "billing.proration.flatUpgrade",
            &[("plan", &plan.name)],
        )
    } else if same_plan {
        weldsuite_i18n::tf(
            language.locale(),
            "billing.proration.seatChange",
            &[
                ("plan", &plan.name),
                ("from", &current_seats.to_string()),
                ("to", &seats.to_string()),
            ],
        )
    } else {
        weldsuite_i18n::tf(
            language.locale(),
            "billing.proration.upgrade",
            &[("plan", &plan.name), ("seats", &seats.to_string())],
        )
    };
    let line = Line {
        kind: LineKind::Proration,
        description,
        quantity: 1,
        unit_amount: prorated,
        amount: prorated,
        gross: includes_vat.then_some(prorated),
        period_start: Some(iso(now)),
        period_end: Some(iso(end)),
        plan_id: Some(plan.id.clone()),
        addon: None,
    };
    let charge = Charge::new(CURRENCY, vec![line], vat);
    // One row per change of this period, from what it was to what it becomes,
    // on this day: a double click or two admins at once reuse the same row,
    // and so the same Mollie payment (its id is the idempotency key), instead
    // of charging the proration twice.
    let today = iso(now);
    let change_key = format!(
        "change:{}:{}:{}:{current_seats}:{}:{seats}:{}:{}",
        workspace.id,
        iso(start),
        workspace.plan_id.as_deref().unwrap_or("-"),
        plan.id,
        &today[..10.min(today.len())],
        // The amount too: a retry the same day with other VAT (VIES back,
        // billing details fixed) is another charge, not the stored row.
        charge.gross,
    );
    let row = ChargeRow::create(
        master,
        &workspace.id,
        &change_key,
        &meta(charge.clone(), Purpose::Change),
    )
    .await?;

    let accepted = if account.can_charge() {
        match recurring_payment(state, master, http, account, &row, &charge).await {
            Ok(payment) => Some(payment),
            Err(error) if error.is_refusal() => {
                tracing::warn!(%error, workspace = %workspace.id, "billing: mandate refused the change charge");
                None
            }
            Err(error) => return Err(unreachable(error)),
        }
    } else {
        None
    };
    if let Some(payment) = accepted.filter(|p| p.status.is_accepted()) {
        let mut tx = master.begin().await?;
        {
            let conn = OrmConn::new(&mut tx);
            apply_change(&conn, &workspace.id, &plan.id, seats, unit).await?;
            clear_cancel(&conn, &workspace.id).await?;
            mark_applied(&conn, &row.id).await?;
            if payment.status != weldsuite_mollie::PaymentStatus::Paid {
                ChargeRow::record(
                    &conn,
                    &row.id,
                    status_of(&payment.status),
                    &payment.details,
                    None,
                    None,
                    0,
                )
                .await?;
            }
        }
        tx.commit().await?;
        // Paid at once (a card): settled here, invoice included; otherwise
        // the webhook settles it.
        if payment.status == weldsuite_mollie::PaymentStatus::Paid {
            crate::settle::settle_payment(state, &payment, now).await?;
        }
        seats::write_cap(
            state.identity.as_ref(),
            workspace.organization(),
            seats::seat_cap(plan, seats, account.extra_members(plan)),
        )
        .await;
        tracing::info!(workspace = %workspace.id, row = %row.id, prorated, "billing: change charged and applied");
        return Ok(CheckoutAnswer::Changed {
            scheduled: false,
            effective_at: None,
            purchased_seats: seats,
        });
    }

    // The mandate couldn't be charged: the same charge on a hosted checkout,
    // which also leaves a new mandate.
    let retry = ChargeRow::create(
        master,
        &workspace.id,
        &format!("{change_key}:checkout"),
        &meta(charge.clone(), Purpose::Change),
    )
    .await?;
    let customer = account
        .customer_id
        .clone()
        .ok_or_else(|| BillingError::internal("Failed to change the plan", "no Mollie customer"))?;
    let url = first_payment(
        state,
        master,
        http,
        &customer,
        &retry,
        &charge,
        None,
        None,
        Some(language.as_str()),
        Vec::new(),
    )
    .await?;
    Ok(CheckoutAnswer::PaymentRequired {
        url,
        purchased_seats: current_seats,
    })
}

/// `POST /seats`: the seat count, through [`change`].
pub async fn set_seats(
    state: &BillingState,
    master: &PgPool,
    http: Option<OutboundHttp>,
    actor: &Actor,
    seat_count: i64,
    now: OffsetDateTime,
) -> BillingResult<CheckoutAnswer> {
    let Some(workspace) = Workspace::load(master, &actor.workspace_id).await? else {
        return Err(ApiError::not_found("Workspace", None).into());
    };
    refuse_partner(&workspace)?;
    let account = Account::load(master, &workspace.id).await?;
    let (Some(account), Some(plan_id)) = (
        account.filter(|a| a.next_charge_at.is_some() && workspace.has_running_subscription(now)),
        workspace.plan_id.clone(),
    ) else {
        return Err(ApiError::bad_request("No active subscription").into());
    };
    let Some(plan) = Plan::load(master, &plan_id).await? else {
        return Err(ApiError::not_found("Plan", None).into());
    };
    if plan.terms().flat_price {
        return Err(ApiError::bad_request(format!(
            "The {} plan has one price for everyone in the workspace. There are no seats to change.",
            plan.name
        ))
        .into());
    }
    let in_use = seats_in_use(state, master, &workspace).await?;
    if seat_count < in_use {
        return Err(ApiError::bad_request(format!(
            "Cannot reduce to {seat_count} seats — you have {in_use} active members. Remove members first."
        ))
        .into());
    }
    if let Some(max) = plan
        .max_users
        .filter(|max| *max > 0 && seat_count > i64::from(*max))
    {
        return Err(ApiError::bad_request(format!(
            "The {} plan allows a maximum of {max} seats. Please upgrade your plan for more seats.",
            plan.name
        ))
        .into());
    }
    if seat_count == i64::from(workspace.purchased_seats) && account.scheduled_seats.is_none() {
        return Ok(CheckoutAnswer::Changed {
            scheduled: false,
            effective_at: None,
            purchased_seats: seat_count,
        });
    }
    let Some(tenant) = &actor.tenant else {
        return Err(BillingError::internal(
            "Failed to update seats",
            "no tenant database",
        ));
    };
    let details = match buyer::load(tenant, &workspace.name).await? {
        Ok(details) => details,
        Err(missing) => return Err(buyer::details_required(&missing).into()),
    };
    let http = http_of(state, http)?;
    change(
        state,
        master,
        &http,
        actor,
        &workspace,
        &account,
        &plan,
        seat_count,
        workspace.cycle(),
        &details,
        now,
    )
    .await
}

/// A workspace's plan, seats and period before a change: `(plan_id,
/// purchased_seats, period start, period end)`.
type BeforeChange = (
    Option<String>,
    i32,
    Option<time::PrimitiveDateTime>,
    Option<time::PrimitiveDateTime>,
);

/// Plan, seats and seat price now; the period stays.
pub(crate) async fn apply_change(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
    plan_id: &str,
    seats: i64,
    unit: i64,
) -> Result<(), DbErr> {
    // What the workspace was on, for the plan tokens the change adds under
    // live wallet rules (ADR BILL-018).
    let before: Option<BeforeChange> = if wallet_rules() == WalletRules::Live {
        workspaces::Entity::find_by_id(workspace_id.to_owned())
            .select_only()
            .columns([
                workspaces::Column::PlanId,
                workspaces::Column::PurchasedSeats,
                workspaces::Column::SubscriptionCurrentPeriodStart,
                workspaces::Column::SubscriptionCurrentPeriodEnd,
            ])
            .into_tuple()
            .one(tx)
            .await?
    } else {
        None
    };
    // What was scheduled for the period end stays, except what this change
    // replaces now: the seats always, the plan when it changes. A scheduled
    // cycle switch is never replaced (a cycle change is always scheduled).
    // `case when (select plan_id …) is distinct from $2 then null else
    // scheduled_plan_id end`, with `$2` never null: kept only when equal.
    let current_plan = Query::select()
        .column(workspaces::Column::PlanId)
        .from(workspaces::Entity)
        .and_where(workspaces::Column::Id.eq(workspace_id))
        .to_owned();
    billing_accounts::Entity::update_many()
        .col_expr(billing_accounts::Column::ScheduledSeats, Expr::null())
        .col_expr(
            billing_accounts::Column::ScheduledPlanId,
            Expr::case(
                sea_orm::ExprTrait::eq(Expr::from(current_plan), plan_id),
                Expr::col(billing_accounts::Column::ScheduledPlanId),
            )
            .finally(Expr::null())
            .into(),
        )
        .col_expr(
            billing_accounts::Column::UpdatedAt,
            Expr::current_timestamp(),
        )
        .filter(billing_accounts::Column::WorkspaceId.eq(workspace_id))
        .exec(tx)
        .await?;
    workspaces::Entity::update_many()
        .col_expr(workspaces::Column::PlanId, Expr::value(plan_id.to_owned()))
        .col_expr(
            workspaces::Column::PurchasedSeats,
            Expr::value(i32::try_from(seats).unwrap_or(i32::MAX)),
        )
        .col_expr(workspaces::Column::UpdatedAt, Expr::current_timestamp())
        .filter(workspaces::Column::Id.eq(workspace_id))
        .exec(tx)
        .await?;
    account::set_unit_amount(tx, workspace_id, unit).await?;
    if let Some((from_plan, from_seats, Some(start), Some(end))) = before {
        let from = match from_plan {
            Some(id) => plans::Entity::find_by_id(id).one(tx).await?.map(Plan::from),
            None => None,
        };
        let to = plans::Entity::find_by_id(plan_id.to_owned())
            .one(tx)
            .await?
            .map(Plan::from);
        credits::grant_for_change(
            tx,
            workspace_id,
            credits::GrantSize::of(from.as_ref(), i64::from(from_seats)),
            credits::GrantSize::of(to.as_ref(), seats),
            (start.assume_utc(), end.assume_utc()),
            OffsetDateTime::now_utc(),
        )
        .await?;
    }
    Ok(())
}

/// `update workspaces set subscription_cancel_at_period_end = $to, updated_at = now()`.
async fn set_cancel(db: &impl ConnectionTrait, workspace_id: &str, to: bool) -> Result<(), DbErr> {
    workspaces::Entity::update_many()
        .col_expr(
            workspaces::Column::SubscriptionCancelAtPeriodEnd,
            Expr::value(to),
        )
        .col_expr(workspaces::Column::UpdatedAt, Expr::current_timestamp())
        .filter(workspaces::Column::Id.eq(workspace_id))
        .exec(db)
        .await?;
    Ok(())
}

pub(crate) async fn clear_cancel(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
) -> Result<(), DbErr> {
    set_cancel(tx, workspace_id, false).await
}

pub(crate) async fn mark_applied(tx: &impl ConnectionTrait, row_id: &str) -> Result<(), DbErr> {
    let metadata = sea_orm::sea_query::Func::coalesce([
        Expr::col(billing_payments::Column::Metadata),
        Expr::val(json!({})),
    ]);
    billing_payments::Entity::update_many()
        .col_expr(
            billing_payments::Column::Metadata,
            crate::store::jsonb_set(metadata, "applied", Expr::val(json!(true))),
        )
        .col_expr(
            billing_payments::Column::UpdatedAt,
            Expr::current_timestamp(),
        )
        .filter(billing_payments::Column::Id.eq(row_id))
        .exec(tx)
        .await?;
    Ok(())
}

/// `POST /cancel`: ends at the period end.
pub async fn cancel(master: &PgPool, workspace_id: &str, now: OffsetDateTime) -> BillingResult<()> {
    let Some(workspace) = Workspace::load(master, workspace_id).await? else {
        return Err(ApiError::not_found("Workspace", None).into());
    };
    refuse_partner(&workspace)?;
    if !workspace.has_running_subscription(now) {
        return Err(ApiError::bad_request("No active subscription").into());
    }
    set_cancel(&orm(master), &workspace.id, true).await?;
    Ok(())
}

/// `POST /reactivate`: keeps a subscription that was set to end.
pub async fn reactivate(
    master: &PgPool,
    workspace_id: &str,
    now: OffsetDateTime,
) -> BillingResult<()> {
    let Some(workspace) = Workspace::load(master, workspace_id).await? else {
        return Err(ApiError::not_found("Workspace", None).into());
    };
    refuse_partner(&workspace)?;
    if !workspace.has_running_subscription(now) || !workspace.cancel_at_period_end {
        return Err(ApiError::bad_request("No subscription to reactivate").into());
    }
    set_cancel(&orm(master), &workspace.id, false).await?;
    Ok(())
}

pub(crate) fn empty_charge(country: &str) -> Charge {
    Charge::new(
        CURRENCY,
        Vec::new(),
        VatDecision {
            treatment: Treatment::OutsideEu,
            rate_bps: 0,
            country: country.to_owned(),
            rate_country: None,
        },
    )
}

/// `POST /payment-methods/setup-intent`: a zero-amount first payment by card
/// that leaves a new mandate (iDEAL and SEPA Direct Debit mandates come from
/// paying: a checkout, a trial's first payment, or a past-due charge).
pub async fn mandate_checkout(
    state: &BillingState,
    master: &PgPool,
    http: Option<OutboundHttp>,
    actor: &Actor,
) -> BillingResult<String> {
    let Some(workspace) = Workspace::load(master, &actor.workspace_id).await? else {
        return Err(ApiError::not_found("Workspace", None).into());
    };
    refuse_partner(&workspace)?;
    let details = match &actor.tenant {
        Some(tenant) => buyer::load(tenant, &workspace.name).await?.ok(),
        None => None,
    };
    let http = http_of(state, http)?;
    let (_, customer) = ensure_customer(state, master, &http, &workspace, details.as_ref()).await?;
    let language = details
        .as_ref()
        .map_or(Language::EN, BillingDetails::language);
    let charge = empty_charge(details.as_ref().map_or("", |d| d.country.as_str()));
    let meta = ChargeMeta {
        purpose: Purpose::Mandate,
        charge: charge.clone(),
        plan_id: None,
        seats: None,
        cycle: None,
        unit_amount: None,
        period_start: None,
        period_end: None,
        settles: None,
        user_id: actor.user_id.clone(),
        language: Some(language.as_str().to_owned()),
        customer: details.clone(),
        applied: None,
        charged_back: None,
        credits: None,
        package_id: None,
        auto_top_up: None,
        domain: None,
        hold: None,
        numbers: Vec::new(),
        extra: None,
        extra_refunds: Vec::new(),
        ad_source: None,
    };
    let row = ChargeRow::create(
        master,
        &workspace.id,
        &format!("mandate:{}", generate_id("mnd")),
        &meta,
    )
    .await?;
    first_payment(
        state,
        master,
        &http,
        &customer,
        &row,
        &charge,
        None,
        None,
        Some(language.as_str()),
        vec!["creditcard".to_owned()],
    )
    .await
}

/// A hosted checkout for the workspace's past-due charge (the billing page's
/// "Pay now" and the emailed pay link). `expected` is the row a pay link
/// names: a link for a charge that is no longer open answers `None`.
pub async fn outstanding_checkout(
    state: &BillingState,
    master: &PgPool,
    http: Option<OutboundHttp>,
    workspace_id: &str,
    expected: Option<&str>,
) -> BillingResult<Option<String>> {
    let Some(account) = Account::load(master, workspace_id).await? else {
        return Ok(None);
    };
    let Some(open_id) = account.past_due_payment_id.clone() else {
        return Ok(None);
    };
    if expected.is_some_and(|expected| expected != open_id) {
        return Ok(None);
    }
    let Some(open) = ChargeRow::load(master, &open_id).await? else {
        return Ok(None);
    };
    let Some(open_meta) = open.meta() else {
        return Err(BillingError::internal(
            "Failed to start checkout",
            "the open charge has no metadata",
        ));
    };
    let http = http_of(state, http)?;
    // A workspace that moved from Global has no Mollie customer until it
    // pays here for the first time: made now, from the charge's details.
    let customer = if let Some(customer) = account.customer_id.clone() {
        customer
    } else {
        let Some(workspace) = Workspace::load(master, workspace_id).await? else {
            return Ok(None);
        };
        ensure_customer(
            state,
            master,
            &http,
            &workspace,
            open_meta.customer.as_ref(),
        )
        .await?
        .1
    };
    // A checkout opened for this charge in the last hour that can still be
    // paid is reused: mail scanners open links before people do.
    let recent = recent_pay_link(master, workspace_id, &open.id).await?;
    if let Some(payment_id) = recent
        && let Ok(payment) = state.mollie.payment(&http, &payment_id).await
        && payment.status == weldsuite_mollie::PaymentStatus::Open
        && let Some(url) = payment.checkout_url
    {
        return Ok(Some(url));
    }
    let meta = ChargeMeta {
        purpose: Purpose::PayLink,
        settles: Some(open.id.clone()),
        applied: None,
        charged_back: None,
        credits: None,
        package_id: None,
        hold: None,
        numbers: Vec::new(),
        ..open_meta.clone()
    };
    let row = ChargeRow::create(
        master,
        workspace_id,
        &format!("pay_link:{}:{}", open.id, generate_id("pay")),
        &meta,
    )
    .await?;
    let url = first_payment(
        state,
        master,
        &http,
        &customer,
        &row,
        &open_meta.charge,
        None,
        None,
        open_meta.language.as_deref(),
        Vec::new(),
    )
    .await?;
    Ok(Some(url))
}

/// The newest pay-link checkout for the open charge `open_id`, opened in the
/// last hour and not paid yet: its Mollie payment.
async fn recent_pay_link(
    master: &PgPool,
    workspace_id: &str,
    open_id: &str,
) -> Result<Option<String>, DbErr> {
    use billing_payments::Column as P;
    use sea_orm::ExprTrait as _;
    // `created_at > now() - interval '1 hour'`, on the database's clock.
    let hour_ago = Expr::current_timestamp().sub(Expr::val("1 hour").cast_as("interval"));
    billing_payments::Entity::find()
        .select_only()
        .column(P::ProviderPaymentId)
        .filter(P::WorkspaceId.eq(workspace_id))
        .filter(P::Kind.eq("pay_link"))
        .filter(P::Status.eq("processing"))
        .filter(pg::PgExpr::cast_json_field(Expr::col(P::Metadata), "settles").eq(open_id))
        .filter(P::ProviderPaymentId.is_not_null())
        .filter(Expr::col(P::CreatedAt).gt(hour_ago))
        .order_by_desc(P::CreatedAt)
        .into_tuple()
        .one(&orm(master))
        .await
}

/// What ending a subscription did (`applySubscriptionEnded`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ended {
    SkippedPartner,
    SkippedInactive,
    GracePeriod,
    DowngradedToFree,
}

/// Days a `paid_plan_required` workspace has to pay before it is deleted.
const DELETION_GRACE_DAYS: i64 = 30;

/// A `paid_plan_required` workspace's plan ended: `canceled`, and deleted
/// [`DELETION_GRACE_DAYS`] after its trial expired (now, unless it had
/// expired before), or on the deletion date it already had. The date.
async fn start_deletion_window(
    tx: &impl ConnectionTrait,
    workspace: &Workspace,
    now: OffsetDateTime,
) -> Result<OffsetDateTime, DbErr> {
    let trial_expired = workspace
        .trial_expired_at
        .as_deref()
        .and_then(crate::period::parse_iso)
        .unwrap_or(now);
    let deletion = workspace
        .scheduled_deletion_at
        .as_deref()
        .and_then(crate::period::parse_iso)
        .unwrap_or(trial_expired + time::Duration::days(DELETION_GRACE_DAYS));
    workspaces::Entity::update_many()
        .col_expr(
            workspaces::Column::SubscriptionStatus,
            Expr::value("canceled"),
        )
        .col_expr(
            workspaces::Column::SubscriptionCancelAtPeriodEnd,
            Expr::value(false),
        )
        .col_expr(
            workspaces::Column::TrialExpiredAt,
            Expr::value(utc_timestamp(trial_expired)),
        )
        .col_expr(
            workspaces::Column::ScheduledDeletionAt,
            Expr::value(utc_timestamp(deletion)),
        )
        .col_expr(workspaces::Column::UpdatedAt, Expr::current_timestamp())
        .filter(workspaces::Column::Id.eq(&workspace.id))
        .exec(tx)
        .await?;
    Ok(deletion)
}

/// A private person's workspace no longer needs a paid plan: it has Free to
/// go to. Clears the trial paywall with it; a deletion someone asked for stays.
pub(crate) async fn release_from_paid_plan(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
) -> Result<(), DbErr> {
    use workspaces::Column as W;
    workspaces::Entity::update_many()
        .col_expr(W::PaidPlanRequired, Expr::value(false))
        .col_expr(W::TrialExpiredAt, Expr::null())
        .col_expr(
            W::ScheduledDeletionAt,
            Expr::case(W::DeletionRequestedBy.is_null(), Expr::null())
                .finally(Expr::col(W::ScheduledDeletionAt))
                .into(),
        )
        .filter(W::Id.eq(workspace_id))
        .exec(tx)
        .await?;
    Ok(())
}

/// The subscription ended (cancelled at the period end, or past due beyond
/// the grace period): Global's `applySubscriptionEnded`. A
/// `paid_plan_required` workspace gets the 30-day window before deletion,
/// and its billing owners an email with the date (`trial::mail_deletion`);
/// any other goes to Free, its seats to 0 and its cap to Free's.
///
/// A private person's workspace always goes to their free plan
/// (`Plan::personal_free`), after a trial too: nothing is deleted or locked,
/// and every member stays. The plan's own limits do the rest: over its
/// members nobody new can join, over its storage nothing can be added.
pub async fn end_subscription(
    state: &BillingState,
    master: &PgPool,
    workspace_id: &str,
    now: OffsetDateTime,
) -> BillingResult<Ended> {
    let mut tx = master.begin().await?;
    let Some(workspace) = Workspace::lock(&OrmConn::new(&mut tx), workspace_id).await? else {
        return Ok(Ended::SkippedInactive);
    };
    if workspace.is_partner() {
        return Ok(Ended::SkippedPartner);
    }
    let ending = end_in(state, &OrmConn::new(&mut tx), &workspace, now).await?;
    tx.commit().await?;
    after_end(state, master, &workspace, &ending, now).await;
    Ok(ending.ended)
}

/// What [`end_in`] wrote, for [`after_end`] once it is committed.
pub(crate) struct Ending {
    pub(crate) ended: Ended,
    /// When the workspace is deleted ([`Ended::GracePeriod`]).
    deletion: Option<OffsetDateTime>,
    /// The free plan it moved to ([`Ended::DowngradedToFree`]).
    free: Option<Plan>,
}

/// [`end_subscription`] inside `tx`, which holds the lock on `workspace`: so
/// what ends it commits with it.
pub(crate) async fn end_in(
    state: &BillingState,
    tx: &impl ConnectionTrait,
    workspace: &Workspace,
    now: OffsetDateTime,
) -> BillingResult<Ending> {
    let workspace_id = workspace.id.as_str();
    // Reads the charge the account is past due on, which its end forgets.
    crate::numbers::stop(tx, workspace, now).await?;
    account::end(tx, workspace_id).await?;
    // Unbilled from here on: WeldReach's inboxes pause until a paid plan.
    crate::addons::pause_inboxes(tx, workspace_id).await?;
    if workspace.ends_in_deletion() {
        let deletion = if workspace.is_active {
            Some(start_deletion_window(tx, workspace, now).await?)
        } else {
            None
        };
        return Ok(Ending {
            ended: if deletion.is_some() {
                Ended::GracePeriod
            } else {
                Ended::SkippedInactive
            },
            deletion,
            free: None,
        });
    }
    let free = if workspace.is_personal() {
        release_from_paid_plan(tx, workspace_id).await?;
        Plan::personal_free(&state.master).await?
    } else {
        Plan::free(&state.master).await?
    };
    workspaces::Entity::update_many()
        .col_expr(
            workspaces::Column::PlanId,
            Expr::value(free.as_ref().map(|plan| plan.id.clone())),
        )
        .col_expr(workspaces::Column::PurchasedSeats, Expr::value(0))
        .col_expr(
            workspaces::Column::SubscriptionStatus,
            Expr::value("canceled"),
        )
        .col_expr(workspaces::Column::SubscriptionCycle, Expr::null())
        .col_expr(
            workspaces::Column::SubscriptionCurrentPeriodStart,
            Expr::null(),
        )
        .col_expr(
            workspaces::Column::SubscriptionCurrentPeriodEnd,
            Expr::null(),
        )
        .col_expr(
            workspaces::Column::SubscriptionCancelAtPeriodEnd,
            Expr::value(false),
        )
        .col_expr(workspaces::Column::UpdatedAt, Expr::current_timestamp())
        .filter(workspaces::Column::Id.eq(workspace_id))
        .exec(tx)
        .await?;
    credits::reset_allocation(
        tx,
        workspace_id,
        free.as_ref()
            .and_then(|p| p.monthly_credits)
            .map_or(0, i64::from),
    )
    .await?;
    Ok(Ending {
        ended: Ended::DowngradedToFree,
        deletion: None,
        free,
    })
}

/// What follows once [`end_in`] is committed: the deletion notice, or Free's
/// seat cap at the identity provider.
pub(crate) async fn after_end(
    state: &BillingState,
    master: &PgPool,
    workspace: &Workspace,
    ending: &Ending,
    now: OffsetDateTime,
) {
    if let Some(deletion) = ending.deletion {
        crate::trial::mail_deletion(state, workspace, deletion, workspace.is_trialing()).await;
    }
    if ending.deletion.is_none() && workspace.is_personal() {
        // Its time without use starts now: unused for a year, it is cleaned up.
        weldsuite_db::unused_free::track(master, &workspace.id, now).await;
    }
    if let Some(free) = &ending.free {
        seats::write_cap(
            state.identity.as_ref(),
            workspace.organization(),
            seats::seat_cap(free, 0, 0),
        )
        .await;
    }
    if ending.ended == Ended::DowngradedToFree {
        tracing::info!(workspace = %workspace.id, "billing: subscription ended, now on Free");
    }
}
