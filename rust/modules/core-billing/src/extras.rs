//! Extras on a plan, by the month: more people or more storage
//! (`weldsuite-core-domain`'s `plan_extras`, which says what a plan offers and
//! what a workspace has). [`set`] (`POST /api/billing/extras`) takes the
//! quantity the customer wants:
//!
//! - **More** is charged on the mandate at once, for the rest of the month,
//!   today included, and granted once Mollie accepts the payment, as a phone
//!   number is ([`crate::addons::collect`]). Not during a trial: nothing is
//!   charged then, and full storage opens with the first payment.
//! - **Every anchor** bills them for the coming month on the plan's charge
//!   ([`renewal_lines`]), the months of a yearly plan included.
//! - **Fewer** applies on the next anchor. Nothing is deleted: a workspace
//!   over its storage can't add files, and extra places that people use can't
//!   end before those people leave.
//! - **A private person can withdraw** from an extra as from a plan
//!   ([`crate::consumer::withdrawal`]). Lowering the quantity within that
//!   period ends what was ordered last first, at once, and gives back
//!   everything paid for it ([`undo`]): the order's own charge, and its part
//!   of a renewal since. The refunds are kept on those charges
//!   (`ChargeMeta.extra_refunds`) in the transaction that ends the extra, and
//!   sent after it; the renewal job retries the ones that failed.

use http::StatusCode;
use sea_orm::sea_query::Expr;
use sea_orm::sea_query::extension::postgres as pg;
use sea_orm::{
    ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_core_domain::plan_extras::{ExtraKind, ExtraOffer, ExtraOffers, Extras};
use weldsuite_db::{OrmConn, PgPool, orm};
use weldsuite_kit::{ApiError, generate_id};
use weldsuite_mollie::Money;
use weldsuite_ports::OutboundHttp;
use weldsuite_schema::master::billing_payments;

use crate::account::{self, Account};
use crate::addons::collect;
use crate::buyer::{self, BillingDetails};
use crate::consumer;
use crate::engine::{Actor, http_of, refuse_partner, seats_in_use};
use crate::lines::{Charge, Line, LineKind};
use crate::notify::{self, ConsumerMailKind};
use crate::numbers::meta_of;
use crate::period::{add_months_on_anchor, iso, parse_iso, prorate};
use crate::plans::{CURRENCY, Plan};
use crate::renewals;
use crate::store::{ChargeMeta, ChargeRow, Hold, Purpose, jsonb_set};
use crate::workspace::Workspace;
use crate::{BillingError, BillingResult, BillingState, Language, seats};

/// How long an order written but not granted may still be on its way to
/// Mollie, which keeps an idempotency key for an hour.
const ORDER_IN_FLIGHT: time::Duration = time::Duration::minutes(50);

/// How many of the workspace's last charges a withdrawal looks at.
const WITHDRAWABLE_CHARGES: u64 = 200;

/// `ChargeMeta.extra`: the order a charge pays.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExtraOrder {
    pub(crate) kind: ExtraKind,
    /// How many there were, and are with it.
    pub(crate) from: i64,
    pub(crate) to: i64,
    /// ISO: when it was ordered. The withdrawal period runs from here.
    pub(crate) at: String,
}

/// One of `ChargeMeta.extra_refunds`: a part of the charge that goes back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExtraRefund {
    /// Names the refund at Mollie, so it is sent once.
    pub(crate) id: String,
    pub(crate) kind: ExtraKind,
    /// How many were withdrawn from.
    pub(crate) quantity: i64,
    /// Cents, VAT included.
    pub(crate) cents: i64,
    /// Not sent to Mollie yet, or not payable back yet.
    pub(crate) due: bool,
    /// ISO: when the customer asked.
    pub(crate) at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) user_id: Option<String>,
}

/// `Line.addon` of an extra's line.
pub(crate) fn addon_key(kind: ExtraKind) -> String {
    format!("extra_{}", kind.as_str())
}

/// Whether `addon` (`Line.addon`) is an extra.
pub(crate) fn is_extra(addon: &str) -> bool {
    ExtraKind::ALL
        .into_iter()
        .any(|kind| addon_key(kind) == addon)
}

/// `100 GB extra storage`.
fn name(kind: ExtraKind, language: Language) -> &'static str {
    weldsuite_i18n::t(
        language.locale(),
        match kind {
            ExtraKind::Member => "billing.extras.member",
            ExtraKind::Storage100 => "billing.extras.storage100",
            ExtraKind::Storage500 => "billing.extras.storage500",
        },
    )
}

/// `2 × 100 GB extra storage`; one is only named.
fn name_of_several(kind: ExtraKind, quantity: i64, language: Language) -> String {
    let name = name(kind, language);
    if quantity == 1 {
        return name.to_owned();
    }
    weldsuite_i18n::tf(
        language.locale(),
        "billing.extras.several",
        &[
            ("count", &notify::count_text(quantity, language)),
            ("extra", name),
        ],
    )
}

fn extra_line(
    kind: ExtraKind,
    description: String,
    quantity: i64,
    unit: i64,
    period: (OffsetDateTime, OffsetDateTime),
    includes_vat: bool,
) -> Line {
    let line = Line {
        kind: LineKind::Addon,
        description,
        quantity,
        unit_amount: unit,
        amount: quantity * unit,
        gross: None,
        period_start: Some(iso(period.0)),
        period_end: Some(iso(period.1)),
        plan_id: None,
        addon: Some(addon_key(kind)),
    };
    if includes_vat {
        line.including_vat()
    } else {
        line
    }
}

/// What an anchor bills for `extras` on `plan` over `period`, the month from
/// it.
pub(crate) fn renewal_lines(
    plan: &Plan,
    extras: &Extras,
    period: (OffsetDateTime, OffsetDateTime),
    language: Language,
) -> Vec<Line> {
    let includes_vat = plan.terms().price_includes_vat;
    plan.extras()
        .iter()
        .filter_map(|(kind, offer)| {
            let quantity = extras.quantity(kind);
            (quantity > 0).then(|| {
                extra_line(
                    kind,
                    name(kind, language).to_owned(),
                    quantity,
                    offer.price,
                    period,
                    includes_vat,
                )
            })
        })
        .collect()
}

// ── what can be given back ──────────────────────────────────────────────────

/// A paid charge, or one being collected, as [`undo`] reads it.
#[derive(Debug, Clone)]
struct PaidCharge {
    row_id: String,
    meta: ChargeMeta,
    /// What is left of it after its refunds.
    open: i64,
}

/// A refund to write on a charge.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Undone {
    row_id: String,
    quantity: i64,
    cents: i64,
}

fn given_back(meta: &ChargeMeta, kind: ExtraKind) -> (i64, i64) {
    meta.extra_refunds
        .iter()
        .filter(|refund| refund.kind == kind)
        .fold((0, 0), |(quantity, cents), refund| {
            (quantity + refund.quantity, cents + refund.cents)
        })
}

/// What `kind`'s line on the charge came to, VAT included, with its quantity.
fn line_of(meta: &ChargeMeta, kind: ExtraKind) -> Option<(&Line, i64)> {
    let key = addon_key(kind);
    let line = meta
        .charge
        .lines
        .iter()
        .find(|line| line.addon.as_deref() == Some(key.as_str()))?;
    let gross = line
        .gross
        .unwrap_or_else(|| line.amount + line.tax(meta.charge.vat.rate_bps));
    Some((line, gross))
}

/// The part of `kind`'s line that `quantity` of it cost; the last of them
/// takes what rounding left.
fn share(meta: &ChargeMeta, kind: ExtraKind, quantity: i64) -> i64 {
    let Some((line, gross)) = line_of(meta, kind) else {
        return 0;
    };
    let (returned, cents) = given_back(meta, kind);
    let left = line.quantity - returned;
    if quantity >= left {
        return (gross - cents).max(0);
    }
    gross * quantity / line.quantity.max(1)
}

/// Lowers `kind` from `current` to `target` by withdrawing from its orders,
/// the last one first, as far as their withdrawal period goes: the quantity
/// that leaves, and what goes back on which charge.
fn undo(
    charges: &[PaidCharge],
    kind: ExtraKind,
    current: i64,
    target: i64,
    now: OffsetDateTime,
) -> (i64, Vec<Undone>) {
    let mut orders: Vec<(&PaidCharge, &ExtraOrder, OffsetDateTime)> = charges
        .iter()
        .filter_map(|charge| {
            let order = charge.meta.extra.as_ref().filter(|o| o.kind == kind)?;
            let at = parse_iso(&order.at)?;
            (now < consumer::withdrawal(at).closes).then_some((charge, order, at))
        })
        .collect();
    orders.sort_by_key(|(_, _, at)| std::cmp::Reverse(*at));

    let mut left = current;
    let mut undone: Vec<Undone> = Vec::new();
    for (charge, order, ordered) in orders {
        let holds = order.to - given_back(&charge.meta, kind).0;
        // What is above this order was there before the withdrawal period.
        if left <= target || holds < left {
            break;
        }
        let quantity = left - target.max(order.from);
        if quantity <= 0 {
            continue;
        }
        left -= quantity;
        undone.push(Undone {
            row_id: charge.row_id.clone(),
            quantity,
            cents: share(&charge.meta, kind, quantity).min(charge.open),
        });
        for renewal in charges.iter().filter(|c| c.meta.extra.is_none()) {
            let since = line_of(&renewal.meta, kind)
                .and_then(|(line, _)| parse_iso(line.period_start.as_deref()?))
                .is_some_and(|start| start >= ordered);
            if !since {
                continue;
            }
            // Two orders may take their part of the same renewal.
            let taken: i64 = undone
                .iter()
                .filter(|u| u.row_id == renewal.row_id)
                .map(|u| u.cents)
                .sum();
            let cents = share(&renewal.meta, kind, quantity).min(renewal.open - taken);
            if cents > 0 {
                undone.push(Undone {
                    row_id: renewal.row_id.clone(),
                    quantity,
                    cents,
                });
            }
        }
    }
    (left, undone)
}

/// The refunds due on a charge that Mollie hasn't been asked for yet.
pub(crate) fn due_cents(metadata: Option<&Value>) -> i64 {
    refunds_in(metadata)
        .iter()
        .filter(|refund| refund.due)
        .map(|refund| refund.cents)
        .sum()
}

/// What of `kind`'s line went back already.
pub(crate) fn returned_cents(metadata: Option<&Value>, addon: &str) -> i64 {
    refunds_in(metadata)
        .iter()
        .filter(|refund| addon_key(refund.kind) == addon)
        .map(|refund| refund.cents)
        .sum()
}

fn refunds_in(metadata: Option<&Value>) -> Vec<ExtraRefund> {
    metadata
        .and_then(|metadata| metadata.get(REFUNDS_KEY))
        .and_then(|refunds| serde_json::from_value(refunds.clone()).ok())
        .unwrap_or_default()
}

/// Whether the customer withdrew from all that `row` pays for.
pub(crate) fn all_given_back(row: &ChargeRow) -> bool {
    let refunds = refunds_in(row.metadata.as_ref());
    !refunds.is_empty()
        && refunds.iter().map(|refund| refund.cents).sum::<i64>() >= i64::from(row.amount)
}

const REFUNDS_KEY: &str = "extraRefunds";

/// The charges [`undo`] may give back from, paid or being collected: the last
/// ones, which reach back well before any withdrawal period.
async fn withdrawable_charges(
    db: &impl ConnectionTrait,
    workspace: &Workspace,
) -> Result<Vec<PaidCharge>, DbErr> {
    use billing_payments::Column as P;
    if !workspace.is_personal() {
        return Ok(Vec::new());
    }
    let rows = billing_payments::Entity::find()
        .filter(P::Provider.eq("mollie"))
        .filter(P::WorkspaceId.eq(&workspace.id))
        .filter(P::Kind.is_in([
            Purpose::Addon.as_str(),
            Purpose::Renewal.as_str(),
            Purpose::PayLink.as_str(),
        ]))
        .filter(P::Status.is_in(["succeeded", "processing"]))
        .order_by_desc(P::CreatedAt)
        .limit(WITHDRAWABLE_CHARGES)
        .all(db)
        .await?;
    Ok(rows
        .into_iter()
        .filter_map(|row| {
            let meta: ChargeMeta = serde_json::from_value(row.metadata.clone()?).ok()?;
            let counts = match meta.purpose {
                // Granted, and so running.
                Purpose::Addon => meta.applied == Some(true),
                // A page to pay on that nobody finished took nothing.
                Purpose::PayLink => row.status == "succeeded",
                _ => true,
            };
            // Charged back: a pay link that was paid stands in for it.
            (counts && meta.charged_back != Some(true)).then(|| PaidCharge {
                open: consumer::open_cents(&row),
                row_id: row.id,
                meta,
            })
        })
        .collect())
}

/// Writes `undone` on its charges, inside the transaction that ends the
/// extra. One still being collected that gives everything back gets no
/// invoice.
async fn mark_refunds(
    tx: &impl ConnectionTrait,
    undone: &[Undone],
    kind: ExtraKind,
    user_id: Option<&str>,
    now: OffsetDateTime,
) -> Result<(), DbErr> {
    use billing_payments::Column as P;
    for item in undone.iter().filter(|item| item.cents > 0) {
        let Some(row) = ChargeRow::lock(tx, &item.row_id).await? else {
            continue;
        };
        let mut refunds = refunds_in(row.metadata.as_ref());
        refunds.push(ExtraRefund {
            id: generate_id("xrf"),
            kind,
            quantity: item.quantity,
            cents: item.cents,
            due: true,
            at: iso(now),
            user_id: user_id.map(str::to_owned),
        });
        let all: i64 = refunds.iter().map(|refund| refund.cents).sum();
        let mut metadata = jsonb_set(
            Expr::col(P::Metadata),
            REFUNDS_KEY,
            Expr::val(json!(refunds)),
        );
        if !row.is_paid() && all >= i64::from(row.amount) {
            metadata = jsonb_set(metadata, "hold", Expr::val(json!(Hold::Refund)));
        }
        billing_payments::Entity::update_many()
            .col_expr(P::Metadata, metadata)
            .col_expr(P::UpdatedAt, Expr::current_timestamp())
            .filter(P::Id.eq(&row.id))
            .exec(tx)
            .await?;
    }
    Ok(())
}

/// Sends the refunds due on a charge to Mollie, once the charge is paid. How
/// many were sent; one that failed stays due for the next renewal run.
pub(crate) async fn send_refunds(state: &BillingState, row_id: &str) -> usize {
    match try_send_refunds(state, row_id).await {
        Ok(sent) => sent,
        Err(error) => {
            tracing::error!(
                ?error,
                row = row_id,
                "billing: an extra's refund is NOT sent yet, the renewal job retries"
            );
            0
        }
    }
}

async fn try_send_refunds(state: &BillingState, row_id: &str) -> BillingResult<usize> {
    let Some(row) = ChargeRow::load(&state.master, row_id).await? else {
        return Ok(0);
    };
    let due: Vec<ExtraRefund> = refunds_in(row.metadata.as_ref())
        .into_iter()
        .filter(|refund| refund.due)
        .collect();
    let (false, true, Some(payment_id)) = (
        due.is_empty(),
        row.is_paid(),
        row.provider_payment_id.as_deref(),
    ) else {
        return Ok(0);
    };
    let failed = |error: weldsuite_mollie::MollieError| {
        BillingError::internal("Failed to refund an extra", error)
    };
    let http = http_of(state, None)?;
    let known = state
        .mollie
        .refunds(&http, payment_id)
        .await
        .map_err(failed)?;
    for refund in &due {
        let description = format!("WeldSuite: extra refund {}", refund.id);
        let there = known.iter().any(|sent| {
            sent.description.as_deref() == Some(description.as_str())
                && !matches!(sent.status.as_str(), "failed" | "canceled")
        });
        if !there {
            state
                .mollie
                .refund(
                    &http,
                    payment_id,
                    &Money::from_cents(&row.currency, refund.cents),
                    &description,
                    &format!("refund:extra:{}", refund.id),
                )
                .await
                .map_err(failed)?;
        }
        record_refund(&state.master, &row.id, refund, !there).await?;
        tracing::warn!(row = %row.id, workspace = %row.workspace_id, cents = refund.cents, invoiced = row.invoice_id.is_some(), "billing: extra refunded; an invoiced one needs its credit note in WeldBooks, in the issuer workspace");
    }
    Ok(due.len())
}

/// The refund is with Mollie: no longer due, and counted on the charge where
/// this run asked for it (else Mollie's next call says).
async fn record_refund(
    master: &PgPool,
    row_id: &str,
    sent: &ExtraRefund,
    asked_now: bool,
) -> BillingResult<()> {
    use billing_payments::Column as P;
    let mut tx = master.begin().await?;
    {
        let conn = OrmConn::new(&mut tx);
        let Some(row) = ChargeRow::lock(&conn, row_id).await? else {
            return Ok(());
        };
        let mut refunds = refunds_in(row.metadata.as_ref());
        for refund in refunds.iter_mut().filter(|refund| refund.id == sent.id) {
            refund.due = false;
        }
        let mut update = billing_payments::Entity::update_many()
            .col_expr(
                P::Metadata,
                jsonb_set(
                    Expr::col(P::Metadata),
                    REFUNDS_KEY,
                    Expr::val(json!(refunds)),
                ),
            )
            .col_expr(P::UpdatedAt, Expr::current_timestamp());
        if asked_now {
            update = update.col_expr(
                P::RefundedAmount,
                sea_orm::ExprTrait::add(
                    Expr::col(P::RefundedAmount),
                    i32::try_from(sent.cents).unwrap_or(i32::MAX),
                ),
            );
        }
        update.filter(P::Id.eq(row_id)).exec(&conn).await?;
    }
    tx.commit().await?;
    Ok(())
}

/// The paid charges with a refund still due, for the renewal job.
pub(crate) async fn unsent_refunds(master: &PgPool, limit: u64) -> Result<Vec<String>, DbErr> {
    use billing_payments::Column as P;
    billing_payments::Entity::find()
        .select_only()
        .column(P::Id)
        .filter(P::Provider.eq("mollie"))
        .filter(P::Status.eq("succeeded"))
        .filter(pg::PgExpr::contains(
            Expr::col(P::Metadata),
            Expr::val(json!({ REFUNDS_KEY: [{ "due": true }] })),
        ))
        .order_by_asc(P::UpdatedAt)
        .limit(limit)
        .into_tuple()
        .all(&orm(master))
        .await
}

// ── ordering and ending ─────────────────────────────────────────────────────

/// What [`set`] did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExtraSet {
    /// How many there are now.
    pub quantity: i64,
    /// How many there will be, and from when (ISO), when that is fewer.
    pub scheduled: Option<(i64, String)>,
    /// Charged now, in cents, VAT included.
    pub charged: i64,
    /// What goes back, in cents, VAT included.
    pub refund: i64,
}

fn conflict(code: &'static str, message: &'static str) -> BillingError {
    ApiError::new(StatusCode::CONFLICT, code, message).into()
}

fn payment_refused() -> BillingError {
    ApiError::new(
        StatusCode::PAYMENT_REQUIRED,
        "PAYMENT_FAILED",
        "Your payment method was refused. Update it on the billing page, then order the extra again.",
    )
    .into()
}

fn changed_meanwhile() -> BillingError {
    conflict(
        "EXTRAS_CHANGED",
        "Your extras changed in the meantime. Reload the page and try again.",
    )
}

/// The plan's extras can be changed by the workspace itself: it runs, and the
/// workspace pays for it.
fn billed(workspace: &Workspace, account: &Account, now: OffsetDateTime) -> bool {
    !workspace.is_partner()
        && !workspace.comp_active(now)
        && account.next_charge_at.is_some()
        && workspace.has_running_subscription(now)
}

/// Why nothing can be added now, though the plan offers it.
fn refusal(workspace: &Workspace) -> Option<(&'static str, BillingError)> {
    if workspace.is_trialing() {
        return Some((
            "trial",
            conflict(
                "EXTRAS_AFTER_TRIAL",
                "You can add extras once your trial is over and the plan's first payment is made.",
            ),
        ));
    }
    if workspace.cancel_at_period_end {
        return Some((
            "ending",
            conflict(
                "PLAN_ENDING",
                "Your plan is set to end. Keep the plan first, then add extras.",
            ),
        ));
    }
    None
}

/// `POST /api/billing/extras`: the workspace wants `quantity` of `kind`.
pub async fn set(
    state: &BillingState,
    master: &PgPool,
    http: Option<OutboundHttp>,
    actor: &Actor,
    kind: ExtraKind,
    quantity: i64,
    now: OffsetDateTime,
) -> BillingResult<ExtraSet> {
    let Some(workspace) = Workspace::load(master, &actor.workspace_id).await? else {
        return Err(ApiError::not_found("Workspace", None).into());
    };
    refuse_partner(&workspace)?;
    let account = Account::load(master, &workspace.id)
        .await?
        .filter(|account| billed(&workspace, account, now));
    let (Some(account), Some(plan_id)) = (account, workspace.plan_id.clone()) else {
        return Err(ApiError::bad_request("No active subscription").into());
    };
    let Some(plan) = Plan::load(master, &plan_id).await? else {
        return Err(ApiError::not_found("Plan", None).into());
    };
    let Some(offer) = plan.extras().get(kind) else {
        return Err(ApiError::bad_request(format!(
            "The {} plan doesn't offer this extra.",
            plan.name
        ))
        .into());
    };
    if account.past_due_payment_id.is_some() {
        return Err(conflict(
            "PAYMENT_OUTSTANDING",
            "A payment is outstanding. Pay it first, then change your extras.",
        ));
    }
    let change = Change {
        state,
        master,
        actor,
        workspace: &workspace,
        plan: &plan,
        kind,
        now,
    };
    if quantity > account.extras.quantity(kind) {
        change.order(http, &account, offer, quantity).await
    } else {
        change.lower(quantity).await
    }
}

/// One request to change the quantity of `kind`.
struct Change<'a> {
    state: &'a BillingState,
    master: &'a PgPool,
    actor: &'a Actor,
    workspace: &'a Workspace,
    plan: &'a Plan,
    kind: ExtraKind,
    now: OffsetDateTime,
}

impl Change<'_> {
    /// Why more of it can't be ordered now.
    fn refuse_order(
        &self,
        account: &Account,
        offer: ExtraOffer,
        quantity: i64,
    ) -> BillingResult<()> {
        if let Some((_, refused)) = refusal(self.workspace) {
            return Err(refused);
        }
        if quantity > offer.max {
            return Err(ApiError::bad_request(format!(
                "You can add at most {} of this extra to your plan.",
                offer.max
            ))
            .into());
        }
        if !account.can_charge() {
            return Err(ApiError::new(
                StatusCode::PAYMENT_REQUIRED,
                "PAYMENT_METHOD_REQUIRED",
                "A payment method is required before adding extras",
            )
            .into());
        }
        Ok(())
    }

    /// More of it: charged for the rest of the month, then granted.
    async fn order(
        &self,
        http: Option<OutboundHttp>,
        account: &Account,
        offer: ExtraOffer,
        quantity: i64,
    ) -> BillingResult<ExtraSet> {
        let (state, now, kind) = (self.state, self.now, self.kind);
        self.refuse_order(account, offer, quantity)?;
        let Some(tenant) = &self.actor.tenant else {
            return Err(BillingError::internal(
                "Failed to order an extra",
                "no tenant database",
            ));
        };
        let details = match buyer::load(tenant, &self.workspace.name).await? {
            Ok(details) => details,
            Err(missing) => return Err(buyer::details_required(&missing).into()),
        };
        let Some(end) = account.next_charge() else {
            return Err(ApiError::bad_request("No active subscription").into());
        };
        let from = account.extras.quantity(kind);
        let start = add_months_on_anchor(end, -1, account.anchor());
        let per_unit = prorate(offer.price, start, end, now);
        let order = ExtraOrder {
            kind,
            from,
            to: quantity,
            at: iso(now),
        };
        if per_unit <= 0 {
            // Today is the anchor: the renewal bills them.
            let mut tx = self.master.begin().await?;
            let granted = grant(&OrmConn::new(&mut tx), &self.workspace.id, &order).await?;
            tx.commit().await?;
            if !granted {
                return Err(changed_meanwhile());
            }
            write_member_cap(state, &self.workspace.id).await;
            return Ok(ExtraSet {
                quantity,
                scheduled: None,
                charged: 0,
                refund: 0,
            });
        }
        let http = http_of(state, http)?;
        let vat = buyer::vat_for(Some(&http), &state.settings.seller, &details).await;
        let language = details.language();
        let description = weldsuite_i18n::tf(
            language.locale(),
            "billing.extras.restOfMonth",
            &[("extra", name(kind, language))],
        );
        let charge = Charge::new(
            CURRENCY,
            vec![extra_line(
                kind,
                description,
                quantity - from,
                per_unit,
                (now, end),
                self.plan.terms().price_includes_vat,
            )],
            vat,
        );
        let meta = ChargeMeta {
            extra: Some(order),
            ..meta_of(
                Purpose::Addon,
                charge,
                (now, end),
                details,
                self.actor.user_id.as_deref(),
                Vec::new(),
            )
        };
        let (row, meta) = self.write_order(meta, end).await?;
        let granted = collect(
            state,
            &http,
            account,
            &row,
            &meta.charge,
            now,
            payment_refused,
        )
        .await?;
        if granted {
            after_grant(state, &row, now).await;
        }
        tracing::info!(workspace = %self.workspace.id, row = %row.id, kind = kind.as_str(), from, to = quantity, "billing: extra ordered");
        Ok(ExtraSet {
            quantity,
            scheduled: None,
            charged: meta.charge.gross,
            refund: 0,
        })
    }

    /// Writes the order's charge under the account's lock, so two requests at
    /// once can't both be charged for the same step. The same order asked
    /// again while its payment is on its way to Mollie (a double click, an
    /// answer that was lost) is the row already there; its id is Mollie's
    /// idempotency key. Another order then waits.
    async fn write_order(
        &self,
        meta: ChargeMeta,
        end: OffsetDateTime,
    ) -> BillingResult<(ChargeRow, ChargeMeta)> {
        let order = meta
            .extra
            .as_ref()
            .ok_or_else(|| BillingError::internal("Failed to order an extra", "no order"))?;
        let mut tx = self.master.begin().await?;
        let found = {
            let conn = OrmConn::new(&mut tx);
            let account = Account::lock(&conn, &self.workspace.id).await?;
            if !account.is_some_and(|account| {
                account.next_charge() == Some(end)
                    && account.extras.quantity(self.kind) == order.from
                    && account.past_due_payment_id.is_none()
            }) {
                return Err(changed_meanwhile());
            }
            self.order_row(&conn, &meta, order, end).await?
        };
        tx.commit().await?;
        Ok(found)
    }

    async fn order_row(
        &self,
        tx: &impl ConnectionTrait,
        meta: &ChargeMeta,
        order: &ExtraOrder,
        end: OffsetDateTime,
    ) -> BillingResult<(ChargeRow, ChargeMeta)> {
        use billing_payments::Column as P;
        let base = format!(
            "extra:{}:{}:{}:{}",
            self.workspace.id,
            self.kind.as_str(),
            iso(end),
            order.from,
        );
        for attempt in 0.. {
            let key = format!("{base}:{attempt}");
            let earlier = billing_payments::Entity::find()
                .filter(P::IdempotencyKey.eq(&key))
                .one(tx)
                .await?;
            let Some(earlier) = earlier else {
                let row = ChargeRow::create_in(tx, &self.workspace.id, &key, meta).await?;
                return Ok((row, meta.clone()));
            };
            let row = ChargeRow::from(earlier);
            let unsent = row.provider_payment_id.is_none();
            let stored = row.meta().filter(|stored| {
                stored.applied != Some(true)
                    && (row.status == "processing" || (row.status == "canceled" && unsent))
            });
            // Granted before (and lowered since), or refused.
            let Some(stored) = stored else {
                continue;
            };
            let written = stored.extra.as_ref().and_then(|o| parse_iso(&o.at));
            let in_flight = written.is_some_and(|at| self.now - at < ORDER_IN_FLIGHT);
            if !in_flight && unsent {
                continue;
            }
            let same = stored.extra.as_ref().is_some_and(|o| o.to == order.to)
                && stored.charge.gross == meta.charge.gross;
            if in_flight && same {
                return Ok((row, stored));
            }
            if row.status == "canceled" {
                continue;
            }
            return Err(conflict(
                "EXTRAS_IN_PROGRESS",
                "Another order of this extra is still being paid. Wait a moment, then try again.",
            ));
        }
        Err(changed_meanwhile())
    }

    /// Fewer of it, or a reduction that was planned taken back.
    async fn lower(&self, quantity: i64) -> BillingResult<ExtraSet> {
        let (state, now, kind) = (self.state, self.now, self.kind);
        if kind == ExtraKind::Member
            && let Some(cap) = self.plan.member_cap()
        {
            let in_use = seats_in_use(state, self.master, self.workspace).await?;
            if in_use > cap + quantity {
                return Err(ApiError::bad_request(format!(
                    "You have {in_use} active members and need these extra places. Remove members first."
                ))
                .into());
            }
        }
        // Read first: the details come from the tenant database, or a charge.
        let details = renewals::details_for(state, self.workspace).await?;

        let mut tx = self.master.begin().await?;
        let conn = OrmConn::new(&mut tx);
        let Some(account) = Account::lock(&conn, &self.workspace.id)
            .await?
            .filter(|account| account.next_charge_at.is_some())
        else {
            return Err(changed_meanwhile());
        };
        let current = account.extras.quantity(kind);
        if quantity > current {
            return Err(changed_meanwhile());
        }
        let planned = account.scheduled_extras.stated(kind).unwrap_or(current);
        let (left, undone) = if quantity < planned {
            let charges = withdrawable_charges(&conn, self.workspace).await?;
            undo(&charges, kind, current, quantity, now)
        } else {
            (current, Vec::new())
        };
        let refund = undone.iter().map(|item| item.cents).sum();
        let extras = if left == 0 {
            account.extras.clone().without(kind)
        } else {
            account.extras.clone().with(kind, left)
        };
        let scheduled = if quantity < left {
            account.scheduled_extras.clone().with(kind, quantity)
        } else {
            account.scheduled_extras.clone().without(kind)
        };
        account::set_extras(&conn, &self.workspace.id, &extras, &scheduled).await?;
        mark_refunds(&conn, &undone, kind, self.actor.user_id.as_deref(), now).await?;
        let mail = match undone.first() {
            Some(first) => {
                let mail = self
                    .withdrawn_mail(details.as_ref(), current - left, refund)
                    .await?;
                consumer::keep_mail(&conn, &first.row_id, &mail).await?;
                Some((first.row_id.clone(), mail))
            }
            None => None,
        };
        tx.commit().await?;

        write_member_cap(state, &self.workspace.id).await;
        for item in &undone {
            send_refunds(state, &item.row_id).await;
        }
        if let Some((row_id, mail)) = &mail {
            consumer::deliver(state, Some(row_id), mail).await;
        }
        tracing::info!(workspace = %self.workspace.id, kind = kind.as_str(), current, left, quantity, refund, "billing: extra lowered");
        Ok(ExtraSet {
            quantity: left,
            scheduled: (quantity < left)
                .then(|| account.next_charge().map(|at| (quantity, iso(at))))
                .flatten(),
            charged: 0,
            refund,
        })
    }

    async fn withdrawn_mail(
        &self,
        details: Option<&BillingDetails>,
        quantity: i64,
        refund: i64,
    ) -> BillingResult<notify::ConsumerMail> {
        let mut base = consumer::mail_base(self.master, self.workspace, details).await?;
        let language = base.language;
        base.plan_name = name_of_several(self.kind, quantity, language);
        let mut mail = consumer::mail_of(
            self.state,
            self.workspace,
            base,
            ConsumerMailKind::ExtraWithdrawn,
            self.now,
        );
        mail.yearly = false;
        mail.amount = (refund > 0).then(|| notify::money_text(refund, CURRENCY, language));
        Ok(mail)
    }
}

/// The order is paid, or accepted by Mollie: the workspace has the extra from
/// now on. False when the plan ended meanwhile, and nothing was granted.
pub(crate) async fn grant(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
    order: &ExtraOrder,
) -> Result<bool, DbErr> {
    let Some(account) = Account::lock(tx, workspace_id)
        .await?
        .filter(|account| account.next_charge_at.is_some())
    else {
        return Ok(false);
    };
    let quantity = account.extras.quantity(order.kind).max(order.to);
    account::set_extras(
        tx,
        workspace_id,
        &account.extras.clone().with(order.kind, quantity),
        &account.scheduled_extras.clone().without(order.kind),
    )
    .await?;
    Ok(true)
}

/// Once an order is granted and committed: the seat cap at the identity
/// provider, and a private person's confirmation of it.
pub(crate) async fn after_grant(state: &BillingState, row: &ChargeRow, now: OffsetDateTime) {
    write_member_cap(state, &row.workspace_id).await;
    if let Err(error) = mail_order(state, row, now).await {
        tracing::error!(?error, row = %row.id, "billing: confirmation of an extra not written");
    }
}

/// Writes the membership cap of a workspace's plan and extras.
async fn write_member_cap(state: &BillingState, workspace_id: &str) {
    let cap = async {
        let master = &state.master;
        let (Some(workspace), Some(account)) = (
            Workspace::load(master, workspace_id).await?,
            Account::load(master, workspace_id).await?,
        ) else {
            return Ok(None);
        };
        let plan = match &workspace.plan_id {
            Some(id) => Plan::load(master, id).await?,
            None => None,
        };
        Ok::<_, DbErr>(plan.map(|plan| {
            let cap = seats::seat_cap(
                &plan,
                i64::from(workspace.purchased_seats),
                account.extra_members(&plan),
            );
            (workspace.organization().to_owned(), cap)
        }))
    }
    .await;
    match cap {
        Ok(Some((organization, cap))) => {
            seats::write_cap(state.identity.as_ref(), &organization, cap).await;
        }
        Ok(None) => {}
        Err(error) => {
            tracing::warn!(%error, workspace = workspace_id, "billing: the membership cap wasn't written");
        }
    }
}

async fn mail_order(
    state: &BillingState,
    row: &ChargeRow,
    now: OffsetDateTime,
) -> BillingResult<()> {
    let master = &state.master;
    let Some(meta) = row.meta() else {
        return Ok(());
    };
    let (Some(order), Some(workspace), Some(account)) = (
        &meta.extra,
        Workspace::load(master, &row.workspace_id)
            .await?
            .filter(Workspace::is_personal),
        Account::load(master, &row.workspace_id).await?,
    ) else {
        return Ok(());
    };
    let plan = match &workspace.plan_id {
        Some(id) => Plan::load(master, id).await?,
        None => None,
    };
    let Some(offer) = plan.and_then(|plan| plan.extras().get(order.kind)) else {
        return Ok(());
    };
    let quantity = order.to - order.from;
    let mut base = consumer::mail_base(master, &workspace, meta.customer.as_ref()).await?;
    let language = base.language;
    base.plan_name = name_of_several(order.kind, quantity, language);
    let mut mail = consumer::mail_of(state, &workspace, base, ConsumerMailKind::ExtraOrdered, now);
    let ordered = parse_iso(&order.at).unwrap_or(now);
    mail.yearly = false;
    mail.amount = Some(notify::money_text(
        offer.price * quantity,
        CURRENCY,
        language,
    ));
    mail.paid = Some(notify::money_text(meta.charge.gross, CURRENCY, language));
    mail.ordered_on = notify::date_text(ordered, language);
    if let Some(next) = account.next_charge() {
        mail.date = notify::date_text(next, language);
    }
    mail.withdraw_until = Some(notify::date_text(
        consumer::withdrawal(ordered).last_day,
        language,
    ));
    consumer::keep_mail(&orm(master), &row.id, &mail).await?;
    consumer::deliver(state, Some(&row.id), &mail).await;
    Ok(())
}

// ── what the billing page shows ─────────────────────────────────────────────

/// `extras` of `GET /api/billing/subscription`: null where the plan offers
/// none or the workspace doesn't pay for it itself. `unavailable` says why
/// nothing can be added now (`trial`, `ending`, `past_due`); `includesVat`
/// whether `price` and `chargeNow` have VAT in them; `lower` what each
/// smaller quantity does: how many are left at once, and what goes back.
pub(crate) async fn subscription_json(
    master: &PgPool,
    workspace: &Workspace,
    account: &Account,
    plan: Option<&Plan>,
    now: OffsetDateTime,
) -> BillingResult<Value> {
    let offers = plan.map(Plan::extras).unwrap_or_default();
    let (Some(end), false) = (
        account
            .next_charge()
            .filter(|_| billed(workspace, account, now)),
        offers.is_empty(),
    ) else {
        return Ok(Value::Null);
    };
    let unavailable = if account.past_due_payment_id.is_some() {
        Some("past_due")
    } else {
        refusal(workspace).map(|(reason, _)| reason)
    };
    let start = add_months_on_anchor(end, -1, account.anchor());
    let charges = withdrawable_charges(&orm(master), workspace).await?;
    let items: Vec<Value> = offers
        .iter()
        .map(|(kind, offer)| {
            let quantity = account.extras.quantity(kind);
            let lower: Vec<Value> = (0..quantity)
                .map(|target| {
                    let (left, undone) = undo(&charges, kind, quantity, target, now);
                    json!({
                        "quantity": target,
                        "left": left,
                        "refund": undone.iter().map(|item| item.cents).sum::<i64>(),
                    })
                })
                .collect();
            json!({
                "kind": kind.as_str(),
                "price": offer.price,
                "max": offer.max,
                "quantity": quantity,
                "scheduledQuantity": account.scheduled_extras.stated(kind),
                "chargeNow": prorate(offer.price, start, end, now),
                "lower": lower,
            })
        })
        .collect();
    Ok(json!({
        "currency": CURRENCY,
        "includesVat": plan.is_some_and(|plan| plan.terms().price_includes_vat),
        "nextChargeAt": iso(end),
        "unavailable": unavailable,
        "items": items,
    }))
}

/// The extras of `offers` an anchor bills and leaves running: what was
/// planned applies, and what the plan doesn't offer falls away.
pub(crate) fn on_anchor(account: &Account, offers: &ExtraOffers) -> Extras {
    account
        .extras
        .after(&account.scheduled_extras)
        .on_plan(offers)
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;

    use super::*;
    use crate::vat::{Seller, VatCheck, decide};

    /// A charge of `quantity` storage packs at `gross` in all, VAT included.
    fn charge(
        row_id: &str,
        purpose: Purpose,
        quantity: i64,
        gross: i64,
        start: OffsetDateTime,
        order: Option<(i64, i64)>,
    ) -> PaidCharge {
        let kind = ExtraKind::Storage100;
        let mut line = extra_line(
            kind,
            "100 GB".to_owned(),
            quantity,
            gross / quantity,
            (start, start + time::Duration::days(30)),
            true,
        );
        line.gross = Some(gross);
        let charge = Charge::new(
            CURRENCY,
            vec![line],
            decide(&Seller::new("NL", true), "NL", VatCheck::None),
        );
        let details: BillingDetails = serde_json::from_value(json!({
            "name": "J. de Vries", "country": "NL", "addressLine1": "Dorpsstraat 1",
            "postalCode": "1234 AB", "city": "Ede",
        }))
        .expect("details");
        PaidCharge {
            row_id: row_id.to_owned(),
            open: gross,
            meta: ChargeMeta {
                applied: Some(true),
                extra: order.map(|(from, to)| ExtraOrder {
                    kind,
                    from,
                    to,
                    at: iso(start),
                }),
                ..meta_of(purpose, charge, (start, start), details, None, Vec::new())
            },
        }
    }

    fn cents(undone: &[Undone]) -> Vec<(&str, i64)> {
        undone
            .iter()
            .map(|item| (item.row_id.as_str(), item.cents))
            .collect()
    }

    #[test]
    fn a_withdrawal_undoes_the_last_order_first() {
        // Three packs: one ordered long ago, one on the 1st, one on the 3rd.
        let charges = [
            charge(
                "old",
                Purpose::Addon,
                1,
                150,
                datetime!(2027-01-05 10:00 UTC),
                Some((0, 1)),
            ),
            charge(
                "first",
                Purpose::Addon,
                1,
                100,
                datetime!(2027-03-01 10:00 UTC),
                Some((1, 2)),
            ),
            charge(
                "last",
                Purpose::Addon,
                1,
                90,
                datetime!(2027-03-03 10:00 UTC),
                Some((2, 3)),
            ),
        ];
        let kind = ExtraKind::Storage100;
        let now = datetime!(2027-03-05 10:00 UTC);
        let (left, undone) = undo(&charges, kind, 3, 2, now);
        assert_eq!((left, cents(&undone)), (2, vec![("last", 90)]));
        // The old one stays until the anchor.
        let (left, undone) = undo(&charges, kind, 3, 0, now);
        assert_eq!(
            (left, cents(&undone)),
            (1, vec![("last", 90), ("first", 100)])
        );
        // The first order's period is over on the 16th, the last one's not.
        let (left, undone) = undo(&charges, kind, 3, 0, datetime!(2027-03-16 10:00 UTC));
        assert_eq!((left, cents(&undone)), (2, vec![("last", 90)]));
        let (left, undone) = undo(&charges, kind, 3, 0, datetime!(2027-03-20 10:00 UTC));
        assert_eq!((left, undone.len()), (3, 0));
    }

    #[test]
    fn a_withdrawal_gives_its_part_of_a_renewal_back() {
        let kind = ExtraKind::Storage100;
        let mut charges = [
            charge(
                "order",
                Purpose::Addon,
                2,
                25,
                datetime!(2027-03-01 10:00 UTC),
                Some((1, 3)),
            ),
            charge(
                "renewal",
                Purpose::Renewal,
                3,
                600,
                datetime!(2027-03-04 10:00 UTC),
                None,
            ),
            charge(
                "before",
                Purpose::Renewal,
                1,
                200,
                datetime!(2027-02-04 10:00 UTC),
                None,
            ),
        ];
        let now = datetime!(2027-03-06 10:00 UTC);
        let (left, undone) = undo(&charges, kind, 3, 2, now);
        assert_eq!(
            (left, cents(&undone)),
            (2, vec![("order", 12), ("renewal", 200)])
        );
        // Then the other one: what rounding left goes back too.
        for item in &undone {
            let row = charges
                .iter_mut()
                .find(|c| c.row_id == item.row_id)
                .expect("row");
            row.open -= item.cents;
            row.meta.extra_refunds.push(ExtraRefund {
                id: "xrf_1".to_owned(),
                kind,
                quantity: item.quantity,
                cents: item.cents,
                due: false,
                at: iso(now),
                user_id: None,
            });
        }
        let (left, undone) = undo(&charges, kind, 2, 0, now);
        assert_eq!(
            (left, cents(&undone)),
            (1, vec![("order", 13), ("renewal", 200)])
        );
    }
}
