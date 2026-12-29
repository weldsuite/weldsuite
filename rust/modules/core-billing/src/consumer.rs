//! What private people buying a plan are owed as consumers: workspaces with
//! `audience = personal` only, never a business one. The periods and texts
//! follow a draft that is still under legal review, so every period is one
//! constant here and every text is a translation string.
//!
//! - **A right of withdrawal** ([`WITHDRAWAL_DAYS`]): from the order until
//!   the end of the 14th day after it, or of the next working day when that
//!   is a weekend or a public holiday ([`withdrawal`]). [`withdraw`]
//!   (`POST /api/billing/withdraw`) ends the plan at once, refunds everything
//!   paid for it, and confirms it by email.
//! - **No charge before it is over:** a trial ends, and is charged, the
//!   morning after ([`Withdrawal::first_charge`], used by `trial::start`).
//! - **A yearly plan can be left on any day after its first year**
//!   ([`end_now`], `POST /api/billing/end-now`), with the unused days
//!   refunded. Its first year ends at its end, like every other cancellation
//!   (`engine::cancel`).
//! - **Emails** ([`crate::notify::ConsumerMail`]): a confirmation of every
//!   order with the withdrawal form, of a withdrawal and of a plan stopped,
//!   and a reminder [`RENEWAL_REMINDER_DAYS`] before a yearly plan renews
//!   ([`remind_yearly`]). One nobody took waits in its charge's metadata
//!   (`consumerMail`) for the next renewal run.
//!
//! A refund goes back to the payment it came from. It is written as due on
//! the charge (`metadata.consumerRefund`) in the transaction that ends the
//! plan, and sent after it; the renewal job retries the ones that failed. A
//! charge still being collected then is refunded once it is paid, and is
//! never owed when it fails. The credit note of an invoiced charge is made by
//! hand, as for `weldsuite admin billing refund`.

use http::StatusCode;
use jiff::ToSpan as _;
use jiff::civil::{Date, Weekday};
use jiff::tz::TimeZone;
use sea_orm::sea_query::extension::postgres as pg;
use sea_orm::sea_query::{Expr, ExprTrait as _};
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, JoinType, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_db::{OrmConn, PgPool, orm, utc_timestamp};
use weldsuite_kit::ApiError;
use weldsuite_mollie::Money;
use weldsuite_schema::master::{billing_accounts, billing_payments, workspaces};

use crate::account::Account;
use crate::buyer::BillingDetails;
use crate::engine::{self, BRAND};
use crate::extras;
use crate::lines::{Charge, LineKind};
use crate::notify::{self, ConsumerMail, ConsumerMailKind};
use crate::period::{Cycle, iso, parse_iso, prorate};
use crate::plans::{CURRENCY, Plan};
use crate::renewals::{self, RenewalReport};
use crate::store::{ChargeRow, Hold, Purpose, jsonb_set};
use crate::trial;
use crate::workspace::{PERSONAL_AUDIENCE, Workspace};
use crate::{BillingResult, BillingState, Language};

/// Days after the day of the order in which it can be withdrawn from.
pub const WITHDRAWAL_DAYS: i32 = 14;

/// How many days before a yearly plan renews its owner is reminded.
pub const RENEWAL_REMINDER_DAYS: i64 = 30;

/// Whose days these are: the seller's and nearly every customer's.
const ZONE: &str = "Europe/Amsterdam";

/// When, on the day after the withdrawal period, a trial's first charge is
/// made. In the morning, so its date is the same in UTC.
const FIRST_CHARGE_HOUR: i8 = 8;

/// How long an email nobody takes is tried again.
const MAIL_RETRY_DAYS: i64 = 3;

/// What a refund says on the customer's statement, and how a refund asked for
/// earlier is known again.
const REFUND_DESCRIPTION: &str = "WeldSuite: plan refund";

// ── the withdrawal period ───────────────────────────────────────────────────

/// The withdrawal period of one order.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Withdrawal {
    /// Noon on its last day: what texts and dates name.
    pub last_day: OffsetDateTime,
    /// Midnight after its last day.
    pub closes: OffsetDateTime,
    /// The morning after its last day: the first a trial is charged.
    pub first_charge: OffsetDateTime,
}

/// The withdrawal period of an order placed at `ordered`: the day of the
/// order doesn't count, and a last day that is no working day moves to the
/// next one (Regulation 1182/71).
pub fn withdrawal(ordered: OffsetDateTime) -> Withdrawal {
    let zone = TimeZone::get(ZONE).unwrap_or(TimeZone::UTC);
    let day = jiff::Timestamp::from_second(ordered.unix_timestamp())
        .unwrap_or(jiff::Timestamp::UNIX_EPOCH)
        .to_zoned(zone.clone())
        .date();
    let mut last = day.saturating_add(WITHDRAWAL_DAYS.days());
    while !is_working_day(last) {
        last = last.saturating_add(1.day());
    }
    let next = last.saturating_add(1.day());
    let at = |date: Date, hour: i8| {
        date.at(hour, 0, 0, 0)
            .to_zoned(zone.clone())
            .ok()
            .and_then(|zoned| {
                OffsetDateTime::from_unix_timestamp(zoned.timestamp().as_second()).ok()
            })
            .unwrap_or(ordered + time::Duration::days(i64::from(WITHDRAWAL_DAYS) + 1))
    };
    Withdrawal {
        last_day: at(last, 12),
        closes: at(next, 0),
        first_charge: at(next, FIRST_CHARGE_HOUR),
    }
}

fn is_working_day(day: Date) -> bool {
    !matches!(day.weekday(), Weekday::Saturday | Weekday::Sunday) && !is_public_holiday(day)
}

/// Public holidays of the Netherlands and of Belgium together: the longer
/// period of the two holds for everyone.
fn is_public_holiday(day: Date) -> bool {
    const FIXED: [(i8, i8); 10] = [
        (1, 1),
        (4, 27),
        (5, 1),
        (5, 5),
        (7, 21),
        (8, 15),
        (11, 1),
        (11, 11),
        (12, 25),
        (12, 26),
    ];
    // Good Friday, Easter Monday, Ascension Day and Whit Monday, in days from
    // Easter Sunday.
    const FROM_EASTER: [i32; 4] = [-2, 1, 39, 50];
    let easter = easter_sunday(day.year());
    FIXED.contains(&(day.month(), day.day()))
        || FROM_EASTER
            .iter()
            .any(|days| easter.saturating_add(days.days()) == day)
}

/// Easter Sunday of `year` (the anonymous Gregorian computus).
fn easter_sunday(year: i16) -> Date {
    let year_number = i32::from(year);
    let golden = year_number % 19;
    let (century, of_century) = (year_number / 100, year_number % 100);
    let drift = (century - (century + 8) / 25 + 1) / 3;
    let moon = (19 * golden + century - century / 4 - drift + 15) % 30;
    let weekday = (32 + 2 * (century % 4) + 2 * (of_century / 4) - moon - of_century % 4) % 7;
    let shift = (golden + 11 * moon + 22 * weekday) / 451;
    let since_march = moon + weekday - 7 * shift + 114;
    let month = i8::try_from(since_march / 31).unwrap_or(4);
    let day = i8::try_from(since_march % 31 + 1).unwrap_or(1);
    Date::new(year, month, day).unwrap_or(Date::ZERO)
}

// ── what is owed back ───────────────────────────────────────────────────────

/// `metadata.consumerRefund`: what a charge gives back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RefundMark {
    cents: i64,
    /// Not sent to Mollie yet, or not payable back yet.
    due: bool,
    /// `withdrawn`, or `stopped` after a renewed year.
    reason: String,
    /// ISO: when the customer asked.
    at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    user_id: Option<String>,
}

const REFUND_KEY: &str = "consumerRefund";
const MAIL_KEY: &str = "consumerMail";

fn refund_mark(metadata: Option<&Value>) -> Option<RefundMark> {
    metadata
        .and_then(|metadata| metadata.get(REFUND_KEY))
        .and_then(|mark| serde_json::from_value(mark.clone()).ok())
}

/// Whether the customer left the plan or the extras `row` pays for: it is refunded, and
/// never owed when it fails or is charged back.
pub(crate) fn gives_back(row: &ChargeRow) -> bool {
    refund_mark(row.metadata.as_ref()).is_some() || extras::all_given_back(row)
}

/// One charge and the cents of it that go back.
struct Owed {
    row: billing_payments::Model,
    cents: i64,
}

/// What is left of a paid charge after its refunds, those of its extras that
/// are still to be sent included.
pub(crate) fn open_cents(row: &billing_payments::Model) -> i64 {
    i64::from(row.amount)
        - i64::from(row.refunded_amount)
        - extras::due_cents(row.metadata.as_ref())
}

fn charge_of(row: &billing_payments::Model) -> Option<Charge> {
    serde_json::from_value(row.metadata.as_ref()?.get("charge")?.clone()).ok()
}

/// The plan's charges paid since `since`, and those not paid yet: everything
/// on its bill, and no domains or credits, which are orders of their own. A
/// checkout nobody paid is no order.
async fn plan_charges(
    db: &impl ConnectionTrait,
    workspace_id: &str,
    since: Option<OffsetDateTime>,
) -> Result<Vec<billing_payments::Model>, DbErr> {
    use billing_payments::Column as P;
    let mut query = billing_payments::Entity::find()
        .filter(P::Provider.eq("mollie"))
        .filter(P::WorkspaceId.eq(workspace_id))
        .filter(P::Kind.is_in([
            Purpose::Checkout.as_str(),
            Purpose::Change.as_str(),
            Purpose::Renewal.as_str(),
            Purpose::PayLink.as_str(),
            Purpose::Addon.as_str(),
        ]))
        .filter(P::Amount.gt(0))
        .filter(P::ProviderPaymentId.is_not_null())
        .filter(
            Condition::any().add(P::Status.eq("succeeded")).add(
                Condition::all()
                    .add(P::Status.eq("processing"))
                    .add(P::Kind.ne(Purpose::Checkout.as_str())),
            ),
        );
    if let Some(since) = since {
        query = query.filter(
            Condition::any()
                .add(P::PaidAt.gte(utc_timestamp(since)))
                .add(P::Status.eq("processing")),
        );
    }
    query.order_by_asc(P::CreatedAt).all(db).await
}

/// The order the running plan started with: the last trial or checkout paid.
async fn order_of(
    db: &impl ConnectionTrait,
    workspace_id: &str,
) -> Result<Option<(billing_payments::Model, OffsetDateTime)>, DbErr> {
    use billing_payments::Column as P;
    let row = billing_payments::Entity::find()
        .filter(P::Provider.eq("mollie"))
        .filter(P::WorkspaceId.eq(workspace_id))
        .filter(P::Kind.is_in([Purpose::Checkout.as_str(), Purpose::Trial.as_str()]))
        .filter(P::Status.eq("succeeded"))
        .filter(P::PaidAt.is_not_null())
        .order_by_desc(P::PaidAt)
        .one(db)
        .await?;
    Ok(row.and_then(|row| {
        let at = row.paid_at?.assume_utc();
        Some((row, at))
    }))
}

/// The unused part of the plan and its extras on `charge` on `now`, a day that
/// counts as used. `metadata` says what of an extra went back before.
fn unused_cents(charge: &Charge, metadata: Option<&Value>, now: OffsetDateTime) -> i64 {
    let tomorrow = now + time::Duration::days(1);
    charge
        .lines
        .iter()
        .filter_map(|line| {
            let returned = match (line.kind, line.addon.as_deref()) {
                (LineKind::Plan | LineKind::Proration, _) => 0,
                (LineKind::Addon, Some(addon)) if extras::is_extra(addon) => {
                    extras::returned_cents(metadata, addon)
                }
                _ => return None,
            };
            let start = parse_iso(line.period_start.as_deref()?)?;
            let end = parse_iso(line.period_end.as_deref()?)?;
            let gross = line
                .gross
                .unwrap_or_else(|| line.amount + line.tax(charge.vat.rate_bps));
            (start <= now && now < end).then(|| prorate(gross - returned, start, end, tomorrow))
        })
        .sum()
}

/// What stopping a renewed yearly plan today gives back, charge by charge;
/// `None` when it can't be stopped before its period ends: another cycle, a
/// trial, or its first year.
async fn unused_year(
    db: &impl ConnectionTrait,
    workspace: &Workspace,
    now: OffsetDateTime,
) -> BillingResult<Option<Vec<Owed>>> {
    if workspace.cycle() != Cycle::Yearly || workspace.is_trialing() {
        return Ok(None);
    }
    let Some((start, _)) = workspace.period() else {
        return Ok(None);
    };
    let ordered = order_of(db, &workspace.id).await?.map(|(_, at)| at);
    let charges = plan_charges(db, &workspace.id, ordered).await?;
    // A year was paid before this one. The day keeps a checkout, paid the
    // moment its own year starts, out of it.
    let first_year = !charges.iter().any(|row| {
        let yearly = row
            .metadata
            .as_ref()
            .and_then(|metadata| metadata.get("cycle"))
            .and_then(Value::as_str)
            == Some(Cycle::Yearly.as_str());
        yearly
            && row.status == "succeeded"
            && row
                .paid_at
                .is_some_and(|at| at.assume_utc() < start - time::Duration::days(1))
    });
    if first_year {
        return Ok(None);
    }
    Ok(Some(
        charges
            .into_iter()
            .filter_map(|row| {
                let unused = unused_cents(&charge_of(&row)?, row.metadata.as_ref(), now);
                let cents = Ord::min(unused, open_cents(&row));
                (cents > 0).then_some(Owed { row, cents })
            })
            .collect(),
    ))
}

/// What an order's withdrawal gives back: everything paid for it, with what
/// iDEAL or Bancontact paid to start its trial.
async fn paid_since_order(
    db: &impl ConnectionTrait,
    workspace: &Workspace,
    ordered: OffsetDateTime,
) -> BillingResult<Vec<Owed>> {
    use billing_payments::Column as P;
    let started = billing_payments::Entity::find()
        .filter(P::Provider.eq("mollie"))
        .filter(P::WorkspaceId.eq(&workspace.id))
        .filter(P::Kind.eq(Purpose::Trial.as_str()))
        .filter(P::Status.eq("succeeded"))
        .filter(P::Amount.gt(0))
        .filter(P::ProviderPaymentId.is_not_null())
        .filter(P::PaidAt.gte(utc_timestamp(ordered)))
        .order_by_asc(P::CreatedAt)
        .all(db)
        .await?;
    Ok(started
        .into_iter()
        .chain(plan_charges(db, &workspace.id, Some(ordered)).await?)
        .filter_map(|row| {
            let cents = open_cents(&row);
            (cents > 0).then_some(Owed { row, cents })
        })
        .collect())
}

/// What goes back, as the customer is told: of what was paid or is being
/// collected. A hosted payment page nobody finished took no money.
fn total(owed: &[Owed]) -> i64 {
    owed.iter()
        .filter(|owed| owed.row.status == "succeeded" || being_collected(&owed.row))
        .map(|owed| owed.cents)
        .sum()
}

/// Charged on the mandate, and not paid yet (a direct debit takes days).
fn being_collected(row: &billing_payments::Model) -> bool {
    let kind = row.kind.as_deref();
    let applied = row
        .metadata
        .as_ref()
        .and_then(|metadata| metadata.get("applied"))
        == Some(&Value::Bool(true));
    kind == Some(Purpose::Renewal.as_str())
        || kind == Some(Purpose::Addon.as_str())
        || (kind == Some(Purpose::Change.as_str()) && applied)
}

/// A private person's own plan runs, paid by them.
fn covers(workspace: &Workspace, now: OffsetDateTime) -> bool {
    workspace.is_personal()
        && !workspace.is_partner()
        && !workspace.comp_active(now)
        && workspace.has_running_subscription(now)
}

/// `consumer` of `GET /api/billing/subscription`: null for a business
/// workspace. `order` is what an order placed now would come with, `withdraw`
/// and `endNow` what the running plan can still do.
pub(crate) async fn subscription_json(
    master: &PgPool,
    workspace: &Workspace,
    now: OffsetDateTime,
) -> BillingResult<Value> {
    if !workspace.is_personal() {
        return Ok(Value::Null);
    }
    let db = orm(master);
    let order = withdrawal(now);
    let mut body = json!({
        "order": {
            "withdrawUntil": iso(order.last_day),
            "trialEndsAt": iso(order.first_charge),
        },
        "withdraw": Value::Null,
        "endNow": Value::Null,
    });
    if !covers(workspace, now) {
        return Ok(body);
    }
    if let Some((_, ordered)) = order_of(&db, &workspace.id).await? {
        let period = withdrawal(ordered);
        if now < period.closes {
            let refund = total(&paid_since_order(&db, workspace, ordered).await?);
            body["withdraw"] = json!({
                "until": iso(period.last_day),
                "refund": refund,
                "currency": CURRENCY,
            });
        }
    }
    if let Some(owed) = unused_year(&db, workspace, now).await? {
        body["endNow"] = json!({ "refund": total(&owed), "currency": CURRENCY });
    }
    Ok(body)
}

// ── leaving ─────────────────────────────────────────────────────────────────

/// What leaving gave back.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Left {
    /// Cents, VAT included.
    pub refund: i64,
}

fn refused(code: &'static str, message: &'static str) -> crate::BillingError {
    ApiError::new(StatusCode::CONFLICT, code, message).into()
}

/// `POST /api/billing/withdraw`: the customer withdraws from their order. The
/// plan ends now (Free), and everything paid for it goes back.
pub async fn withdraw(
    state: &BillingState,
    master: &PgPool,
    workspace_id: &str,
    user_id: Option<&str>,
    now: OffsetDateTime,
) -> BillingResult<Left> {
    leave(state, master, workspace_id, user_id, now, Leaving::Withdraw).await
}

/// `POST /api/billing/end-now`: a yearly plan past its first year stops today
/// (Free), and its unused days go back.
pub async fn end_now(
    state: &BillingState,
    master: &PgPool,
    workspace_id: &str,
    user_id: Option<&str>,
    now: OffsetDateTime,
) -> BillingResult<Left> {
    leave(state, master, workspace_id, user_id, now, Leaving::EndNow).await
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Leaving {
    Withdraw,
    EndNow,
}

async fn leave(
    state: &BillingState,
    master: &PgPool,
    workspace_id: &str,
    user_id: Option<&str>,
    now: OffsetDateTime,
    leaving: Leaving,
) -> BillingResult<Left> {
    // Read first: the details come from the tenant database, or from a charge.
    let Some(before) = Workspace::load(master, workspace_id).await? else {
        return Err(ApiError::not_found("Workspace", None).into());
    };
    let details = renewals::details_for(state, &before).await?;

    let mut tx = master.begin().await?;
    let conn = OrmConn::new(&mut tx);
    // The account, then the workspace: the order the renewal job locks them.
    Account::lock(&conn, &before.id).await?;
    let Some(workspace) = Workspace::lock(&conn, &before.id).await? else {
        return Err(ApiError::not_found("Workspace", None).into());
    };
    let order = order_of(&conn, &workspace.id).await?;
    let running = covers(&workspace, now);
    let owed = match leaving {
        Leaving::Withdraw => {
            let Some((_, ordered)) = order
                .as_ref()
                .filter(|(_, ordered)| running && now < withdrawal(*ordered).closes)
            else {
                return Err(refused(
                    "WITHDRAWAL_CLOSED",
                    "The withdrawal period of this plan is over. You can still cancel the plan.",
                ));
            };
            paid_since_order(&conn, &workspace, *ordered).await?
        }
        Leaving::EndNow => {
            let owed = if running {
                unused_year(&conn, &workspace, now).await?
            } else {
                None
            };
            let Some(owed) = owed else {
                return Err(refused(
                    "END_NOW_UNAVAILABLE",
                    "This plan can't be stopped before the period you paid for ends. Cancel it to stop it from renewing.",
                ));
            };
            owed
        }
    };
    let reason = match leaving {
        Leaving::Withdraw => "withdrawn",
        Leaving::EndNow => "stopped",
    };
    for item in &owed {
        mark_refund(&conn, item, reason, user_id, now).await?;
    }
    drop_unsent(&conn, &workspace.id).await?;
    let refund = total(&owed);
    let mail = left_mail(
        state,
        master,
        &workspace,
        details.as_ref(),
        leaving,
        refund,
        now,
    )
    .await?;
    // Kept until someone takes it, on the order or on what it gives back.
    let keeper = order
        .map(|(row, _)| row.id)
        .or_else(|| owed.first().map(|item| item.row.id.clone()));
    if let Some(keeper) = &keeper {
        keep_mail(&conn, keeper, &mail).await?;
    }
    let ending = engine::end_in(state, &conn, &workspace, now).await?;
    tx.commit().await?;
    engine::after_end(state, master, &workspace, &ending, now).await;

    for item in &owed {
        send_refund(state, &item.row.id).await;
    }
    deliver(state, keeper.as_deref(), &mail).await;
    tracing::info!(
        workspace = %workspace.id,
        refund,
        reason,
        "billing: a private customer left their plan"
    );
    Ok(Left { refund })
}

/// The charge gives `item.cents` back, from now on; one still being collected
/// that gives everything back gets no invoice.
async fn mark_refund(
    tx: &impl ConnectionTrait,
    item: &Owed,
    reason: &str,
    user_id: Option<&str>,
    now: OffsetDateTime,
) -> Result<(), DbErr> {
    use billing_payments::Column as P;
    let mark = RefundMark {
        cents: item.cents,
        due: true,
        reason: reason.to_owned(),
        at: iso(now),
        user_id: user_id.map(str::to_owned),
    };
    let mut metadata = jsonb_set(Expr::col(P::Metadata), REFUND_KEY, Expr::val(json!(mark)));
    if item.row.status != "succeeded" && item.cents == i64::from(item.row.amount) {
        metadata = jsonb_set(metadata, "hold", Expr::val(json!(Hold::Refund)));
    }
    billing_payments::Entity::update_many()
        .col_expr(P::Metadata, metadata)
        .col_expr(P::UpdatedAt, Expr::current_timestamp())
        .filter(P::Id.eq(&item.row.id))
        .exec(tx)
        .await?;
    Ok(())
}

/// Plan charges that never reached Mollie are not sent any more.
async fn drop_unsent(tx: &impl ConnectionTrait, workspace_id: &str) -> Result<(), DbErr> {
    use billing_payments::Column as P;
    billing_payments::Entity::update_many()
        .col_expr(P::Status, Expr::value("canceled"))
        .col_expr(P::UpdatedAt, Expr::current_timestamp())
        .filter(P::Provider.eq("mollie"))
        .filter(P::WorkspaceId.eq(workspace_id))
        .filter(P::Kind.eq(Purpose::Renewal.as_str()))
        .filter(P::Status.eq("processing"))
        .filter(P::ProviderPaymentId.is_null())
        .exec(tx)
        .await?;
    Ok(())
}

/// Sends the refund due on a charge to Mollie, once the charge is paid. A
/// refund already there (an answer that was lost) is only recorded. A failure
/// stays due for the next renewal run.
pub(crate) async fn send_refund(state: &BillingState, row_id: &str) -> bool {
    match try_send_refund(state, row_id).await {
        Ok(sent) => sent,
        Err(error) => {
            tracing::error!(
                ?error,
                row = row_id,
                "billing: a private customer's refund is NOT sent yet, the renewal job retries"
            );
            false
        }
    }
}

async fn try_send_refund(state: &BillingState, row_id: &str) -> BillingResult<bool> {
    let master = &state.master;
    let Some(row) = billing_payments::Entity::find_by_id(row_id.to_owned())
        .one(&orm(master))
        .await?
    else {
        return Ok(false);
    };
    let Some(mark) = refund_mark(row.metadata.as_ref()).filter(|mark| mark.due) else {
        return Ok(false);
    };
    let Some(payment_id) = row
        .provider_payment_id
        .as_deref()
        .filter(|_| row.status == "succeeded")
    else {
        return Ok(false);
    };
    let before = i64::from(row.refunded_amount);
    let cents = Ord::min(mark.cents, i64::from(row.amount) - before);
    if cents <= 0 {
        record_refund(master, &row.id, &mark, None).await?;
        return Ok(false);
    }
    let failed = |error: weldsuite_mollie::MollieError| {
        crate::BillingError::internal("Failed to refund a plan", error)
    };
    let http = engine::http_of(state, None)?;
    let known = state
        .mollie
        .refunds(&http, payment_id)
        .await
        .map_err(failed)?
        .into_iter()
        .any(|refund| {
            refund.description.as_deref() == Some(REFUND_DESCRIPTION)
                && !matches!(refund.status.as_str(), "failed" | "canceled")
        });
    if !known {
        state
            .mollie
            .refund(
                &http,
                payment_id,
                &Money::from_cents(&row.currency, cents),
                REFUND_DESCRIPTION,
                &format!("refund:consumer:{}", row.id),
            )
            .await
            .map_err(failed)?;
    }
    record_refund(master, &row.id, &mark, (!known).then_some(before + cents)).await?;
    if row.invoice_id.is_some() || cents < i64::from(row.amount) {
        tracing::warn!(row = %row.id, workspace = %row.workspace_id, cents, "billing: plan refunded; make the credit note in WeldBooks, in the issuer workspace");
    } else {
        tracing::info!(row = %row.id, workspace = %row.workspace_id, cents, "billing: plan refunded, never invoiced");
    }
    Ok(true)
}

/// The refund is with Mollie: no longer due, and `refunded` cents back in
/// all where this run asked for it (else Mollie's next call says).
async fn record_refund(
    master: &PgPool,
    row_id: &str,
    mark: &RefundMark,
    refunded: Option<i64>,
) -> Result<(), DbErr> {
    use billing_payments::Column as P;
    let sent = RefundMark {
        due: false,
        ..mark.clone()
    };
    let mut update = billing_payments::Entity::update_many()
        .col_expr(
            P::Metadata,
            jsonb_set(Expr::col(P::Metadata), REFUND_KEY, Expr::val(json!(sent))),
        )
        .col_expr(P::UpdatedAt, Expr::current_timestamp());
    if let Some(refunded) = refunded {
        update = update.col_expr(
            P::RefundedAmount,
            Expr::value(i32::try_from(refunded).unwrap_or(i32::MAX)),
        );
    }
    update.filter(P::Id.eq(row_id)).exec(&orm(master)).await?;
    Ok(())
}

// ── the emails ──────────────────────────────────────────────────────────────

/// Everything one of the emails says but its amount and date.
pub(crate) struct MailBase {
    recipients: Vec<String>,
    pub(crate) language: Language,
    pub(crate) plan_name: String,
}

pub(crate) async fn mail_base(
    master: &PgPool,
    workspace: &Workspace,
    details: Option<&BillingDetails>,
) -> BillingResult<MailBase> {
    let plan_name = match &workspace.plan_id {
        Some(id) => Plan::load(master, id).await?.map(|plan| plan.name),
        None => None,
    };
    Ok(MailBase {
        recipients: notify::recipients(
            master,
            &workspace.id,
            details.and_then(|details| details.email.as_deref()),
        )
        .await?,
        language: details.map_or(Language::EN, BillingDetails::language),
        plan_name: plan_name.unwrap_or_else(|| BRAND.to_owned()),
    })
}

pub(crate) fn mail_of(
    state: &BillingState,
    workspace: &Workspace,
    base: MailBase,
    kind: ConsumerMailKind,
    now: OffsetDateTime,
) -> ConsumerMail {
    ConsumerMail {
        kind,
        workspace_id: workspace.id.clone(),
        workspace_name: workspace.name.clone(),
        recipients: base.recipients,
        language: base.language,
        plan_name: base.plan_name,
        yearly: workspace.cycle() == Cycle::Yearly,
        amount: None,
        paid: None,
        ordered_on: notify::date_text(now, base.language),
        date: notify::date_text(now, base.language),
        withdraw_until: None,
        billing_url: state.settings.return_url.clone(),
        contact: state.settings.consumer_contact.clone(),
        terms_url: state.settings.consumer_terms_url.clone(),
        written_at: iso(now),
    }
}

async fn left_mail(
    state: &BillingState,
    master: &PgPool,
    workspace: &Workspace,
    details: Option<&BillingDetails>,
    leaving: Leaving,
    refund: i64,
    now: OffsetDateTime,
) -> BillingResult<ConsumerMail> {
    let base = mail_base(master, workspace, details).await?;
    let language = base.language;
    let kind = match leaving {
        Leaving::Withdraw => ConsumerMailKind::Withdrawn,
        Leaving::EndNow => ConsumerMailKind::Stopped,
    };
    let mut mail = mail_of(state, workspace, base, kind, now);
    mail.amount = (refund > 0).then(|| notify::money_text(refund, CURRENCY, language));
    Ok(mail)
}

/// A private person's order was confirmed by Mollie (a trial started, or a
/// plan paid at the checkout): its confirmation, once.
pub(crate) async fn mail_order(state: &BillingState, row: &ChargeRow, now: OffsetDateTime) {
    if let Err(error) = try_mail_order(state, row, now).await {
        tracing::error!(?error, row = %row.id, "billing: order confirmation not written");
    }
}

async fn try_mail_order(
    state: &BillingState,
    row: &ChargeRow,
    now: OffsetDateTime,
) -> BillingResult<()> {
    let master = &state.master;
    let Some(workspace) = Workspace::load(master, &row.workspace_id)
        .await?
        .filter(Workspace::is_personal)
    else {
        return Ok(());
    };
    let meta = row.meta();
    let details = meta.as_ref().and_then(|meta| meta.customer.clone());
    let ordered = ChargeRow::load(master, &row.id)
        .await?
        .and_then(|row| row.paid_at.as_deref().and_then(parse_iso))
        .unwrap_or(now);
    let base = mail_base(master, &workspace, details.as_ref()).await?;
    let language = base.language;
    let trialing = workspace.is_trialing();
    let kind = if trialing {
        ConsumerMailKind::TrialStarted
    } else {
        ConsumerMailKind::Subscribed
    };
    let mut mail = mail_of(state, &workspace, base, kind, now);
    let amount = if trialing {
        match (&details, Account::load(master, &workspace.id).await?) {
            (Some(details), Some(account)) => {
                trial::first_charge(state, &workspace, &account, details)
                    .await?
                    .map(|first| first.charge.gross)
            }
            _ => None,
        }
    } else {
        Some(i64::from(row.amount))
    };
    mail.amount = amount.map(|cents| notify::money_text(cents, CURRENCY, language));
    mail.ordered_on = notify::date_text(ordered, language);
    // The first payment of a trial; otherwise when the plan renews.
    if let Some((_, end)) = workspace.period() {
        mail.date = notify::date_text(end, language);
    }
    mail.withdraw_until = Some(notify::date_text(withdrawal(ordered).last_day, language));
    keep_mail(&orm(master), &row.id, &mail).await?;
    deliver(state, Some(&row.id), &mail).await;
    Ok(())
}

/// Writes `mail` on a charge until someone took it.
pub(crate) async fn keep_mail(
    db: &impl ConnectionTrait,
    row_id: &str,
    mail: &ConsumerMail,
) -> Result<(), DbErr> {
    use billing_payments::Column as P;
    billing_payments::Entity::update_many()
        .col_expr(
            P::Metadata,
            jsonb_set(Expr::col(P::Metadata), MAIL_KEY, Expr::val(json!(mail))),
        )
        .col_expr(P::UpdatedAt, Expr::current_timestamp())
        .filter(P::Id.eq(row_id))
        .exec(db)
        .await?;
    Ok(())
}

/// Sends `mail`, and takes it off the charge that keeps it. Whether someone
/// took it.
pub(crate) async fn deliver(
    state: &BillingState,
    row_id: Option<&str>,
    mail: &ConsumerMail,
) -> bool {
    if !notify::send_consumer(state.mailer.as_ref(), mail).await {
        return false;
    }
    if let Some(row_id) = row_id
        && let Err(error) = forget_mail(&state.master, row_id).await
    {
        tracing::error!(%error, row = row_id, "billing: a sent email is still marked, it may be sent again");
    }
    true
}

async fn forget_mail(master: &PgPool, row_id: &str) -> Result<(), DbErr> {
    use billing_payments::Column as P;
    billing_payments::Entity::update_many()
        .col_expr(
            P::Metadata,
            Expr::col(P::Metadata).sub(Expr::val(MAIL_KEY).cast_as("text")),
        )
        .filter(P::Id.eq(row_id))
        .exec(&orm(master))
        .await?;
    Ok(())
}

// ── the renewal job ─────────────────────────────────────────────────────────

/// Refunds still due on paid charges, and emails nobody took yet.
pub(crate) async fn retry(
    state: &BillingState,
    now: OffsetDateTime,
    report: &mut RenewalReport,
) -> BillingResult<()> {
    use billing_payments::Column as P;
    let field = |key: &str| pg::PgExpr::get_json_field(Expr::col(P::Metadata), key.to_owned());
    let limit = u64::try_from(renewals::BATCH).unwrap_or(u64::MAX);
    let due: Vec<String> = billing_payments::Entity::find()
        .select_only()
        .column(P::Id)
        .filter(P::Provider.eq("mollie"))
        .filter(P::Status.eq("succeeded"))
        .filter(pg::PgExpr::cast_json_field(field(REFUND_KEY), "due").eq("true"))
        .order_by_asc(P::UpdatedAt)
        .limit(limit)
        .into_tuple()
        .all(&orm(&state.master))
        .await?;
    for row_id in due {
        if send_refund(state, &row_id).await {
            report.consumer_refunds += 1;
        }
    }
    for row_id in extras::unsent_refunds(&state.master, limit).await? {
        report.consumer_refunds += extras::send_refunds(state, &row_id).await;
    }
    let unsent: Vec<(String, Value)> = billing_payments::Entity::find()
        .select_only()
        .column(P::Id)
        .column_as(field(MAIL_KEY), "mail")
        .filter(P::Provider.eq("mollie"))
        .filter(field(MAIL_KEY).is_not_null())
        .order_by_asc(P::UpdatedAt)
        .limit(limit)
        .into_tuple()
        .all(&orm(&state.master))
        .await?;
    for (row_id, mail) in unsent {
        let mail = serde_json::from_value::<ConsumerMail>(mail)
            .ok()
            .filter(|mail| {
                parse_iso(&mail.written_at)
                    .is_some_and(|at| at > now - time::Duration::days(MAIL_RETRY_DAYS))
            });
        if let Some(mail) = mail {
            if deliver(state, Some(&row_id), &mail).await {
                report.consumer_mails += 1;
            }
        } else {
            tracing::error!(row = %row_id, "billing: a private customer's email was never taken, given up");
            forget_mail(&state.master, &row_id).await?;
        }
    }
    Ok(())
}

/// Private people's yearly plans that renew within [`RENEWAL_REMINDER_DAYS`]:
/// one email each with the price, the date and how to stop. Skipped: a plan
/// set to end, a trial (it has its own reminder), past due or comped. The
/// reminder is claimed in `billing_accounts.dunning_reminded_at` as the
/// moment it is sent; the warning for a plan without a payment method, closer
/// to the renewal, claims the renewal itself there and is sent too.
pub(crate) async fn remind_yearly(
    state: &BillingState,
    now: OffsetDateTime,
    report: &mut RenewalReport,
) -> BillingResult<()> {
    let master = &state.master;
    for workspace_id in renewing_yearly(master, now).await? {
        let (Some(workspace), Some(account)) = (
            Workspace::load(master, &workspace_id).await?,
            Account::load(master, &workspace_id).await?,
        ) else {
            continue;
        };
        let Some((_, renews_at)) = workspace.period() else {
            continue;
        };
        let Some(details) = renewals::details_for(state, &workspace).await? else {
            tracing::warn!(workspace = %workspace_id, "billing: no billing details for the yearly reminder, tried next run");
            continue;
        };
        let Some(next) = trial::first_charge(state, &workspace, &account, &details).await? else {
            continue;
        };
        if next.charge.gross <= 0 || !claim_reminder(master, &workspace_id, now, renews_at).await? {
            continue;
        }
        let base = mail_base(master, &workspace, Some(&details)).await?;
        let language = base.language;
        let mut mail = mail_of(state, &workspace, base, ConsumerMailKind::Renewal, now);
        mail.plan_name = next.plan_name;
        mail.yearly = next.cycle == Cycle::Yearly;
        mail.amount = Some(notify::money_text(
            next.charge.gross,
            &next.charge.currency,
            language,
        ));
        mail.date = notify::date_text(renews_at, language);
        let keeper = order_of(&orm(master), &workspace_id)
            .await?
            .map(|(row, _)| row.id);
        if let Some(keeper) = &keeper {
            keep_mail(&orm(master), keeper, &mail).await?;
        }
        if deliver(state, keeper.as_deref(), &mail).await {
            report.yearly_reminders += 1;
        }
    }
    Ok(())
}

/// Nothing was sent about the renewal at `period_end` yet: what
/// `dunning_reminded_at` holds is older than the reminder's window.
fn unreminded(before: OffsetDateTime) -> Condition {
    use billing_accounts::Column as A;
    Condition::any()
        .add(A::DunningRemindedAt.is_null())
        .add(A::DunningRemindedAt.lt(utc_timestamp(before)))
}

async fn renewing_yearly(master: &PgPool, now: OffsetDateTime) -> Result<Vec<String>, DbErr> {
    use workspaces::Column as W;
    let window = time::Duration::days(RENEWAL_REMINDER_DAYS);
    billing_accounts::Entity::find()
        .select_only()
        .column(billing_accounts::Column::WorkspaceId)
        .join(
            JoinType::InnerJoin,
            billing_accounts::Entity::belongs_to(workspaces::Entity)
                .from(billing_accounts::Column::WorkspaceId)
                .to(W::Id)
                .into(),
        )
        .filter(
            Condition::all()
                .add(billing_accounts::Column::NextChargeAt.is_not_null())
                .add(billing_accounts::Column::PastDueSince.is_null())
                // Anything claimed in the window up to now is this renewal's.
                .add(unreminded(now - window))
                .add(W::Audience.eq(PERSONAL_AUDIENCE))
                .add(W::SubscriptionCycle.eq(Cycle::Yearly.as_str()))
                .add(W::SubscriptionStatus.eq("active"))
                .add(W::SubscriptionCancelAtPeriodEnd.eq(false))
                .add(W::SubscriptionCurrentPeriodEnd.gt(utc_timestamp(now)))
                .add(W::SubscriptionCurrentPeriodEnd.lte(utc_timestamp(now + window)))
                .add(W::BillingMode.ne("partner"))
                .add(renewals::comp_in_force(now).not()),
        )
        .order_by_asc(W::SubscriptionCurrentPeriodEnd)
        .limit(u64::try_from(renewals::BATCH).unwrap_or(u64::MAX))
        .into_tuple()
        .all(&orm(master))
        .await
}

/// Claims the reminder in one statement, so overlapping runs send it once.
async fn claim_reminder(
    master: &PgPool,
    workspace_id: &str,
    now: OffsetDateTime,
    renews_at: OffsetDateTime,
) -> Result<bool, DbErr> {
    use billing_accounts::Column as A;
    let window = time::Duration::days(RENEWAL_REMINDER_DAYS);
    let claimed = billing_accounts::Entity::update_many()
        .col_expr(A::DunningRemindedAt, Expr::value(utc_timestamp(now)))
        .col_expr(A::UpdatedAt, Expr::current_timestamp())
        .filter(A::WorkspaceId.eq(workspace_id))
        .filter(A::PastDueSince.is_null())
        .filter(unreminded(renews_at - window))
        .exec(&orm(master))
        .await?;
    Ok(claimed.rows_affected > 0)
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;

    use super::*;

    fn last(ordered: OffsetDateTime) -> String {
        iso(withdrawal(ordered).last_day)[..10].to_owned()
    }

    #[test]
    fn the_period_ends_after_the_fourteenth_day() {
        // Ordered on a Tuesday: the last day is the Tuesday two weeks later.
        let period = withdrawal(datetime!(2027-02-02 09:30:00 UTC));
        assert_eq!(period.last_day, datetime!(2027-02-16 11:00:00 UTC));
        assert_eq!(period.closes, datetime!(2027-02-16 23:00:00 UTC));
        assert_eq!(period.first_charge, datetime!(2027-02-17 07:00:00 UTC));
        // Always later than fourteen times 24 hours.
        let late = datetime!(2027-02-02 22:59:00 UTC);
        assert!(withdrawal(late).first_charge > late + time::Duration::days(14));
    }

    #[test]
    fn the_day_of_the_order_is_the_one_in_amsterdam() {
        // 23:30 UTC is the next day there.
        assert_eq!(last(datetime!(2027-02-02 23:30:00 UTC)), "2027-02-17");
        // And in summer time.
        let period = withdrawal(datetime!(2027-06-01 10:00:00 UTC));
        assert_eq!(period.closes, datetime!(2027-06-15 22:00:00 UTC));
    }

    #[test]
    fn a_last_day_that_is_no_working_day_moves_on() {
        // Saturday 20 February 2027 becomes Monday the 22nd.
        assert_eq!(last(datetime!(2027-02-06 10:00:00 UTC)), "2027-02-22");
        // Christmas Day 2026 is a Friday, then Boxing Day and a Sunday.
        assert_eq!(last(datetime!(2026-12-11 10:00:00 UTC)), "2026-12-28");
        // Good Friday 26 March 2027, the weekend and Easter Monday.
        assert_eq!(last(datetime!(2027-03-12 10:00:00 UTC)), "2027-03-30");
        // Ascension Day (Thursday 6 May 2027).
        assert_eq!(last(datetime!(2027-04-22 10:00:00 UTC)), "2027-05-07");
    }

    #[test]
    fn easter_is_found() {
        for (year, month, day) in [(2026, 4, 5), (2027, 3, 28), (2028, 4, 16), (2038, 4, 25)] {
            assert_eq!(easter_sunday(year), Date::constant(year, month, day));
        }
    }

    #[test]
    fn unused_days_leave_today_out() {
        let line = |amount: i64, start: OffsetDateTime| crate::lines::Line {
            kind: LineKind::Plan,
            description: "Family, yearly".to_owned(),
            quantity: 1,
            unit_amount: amount,
            amount,
            gross: Some(amount),
            period_start: Some(iso(start)),
            period_end: Some(iso(datetime!(2029-01-01 10:00:00 UTC))),
            plan_id: None,
            addon: None,
        };
        let charge = Charge::new(
            CURRENCY,
            vec![
                line(36_500, datetime!(2028-01-02 10:00:00 UTC)),
                // Not started yet.
                line(36_500, datetime!(2028-12-01 10:00:00 UTC)),
            ],
            crate::vat::decide(
                &crate::vat::Seller::new("NL", false),
                "NL",
                crate::vat::VatCheck::None,
            ),
        );
        // 365 days in all; on the first of them, 364 are unused.
        assert_eq!(
            unused_cents(&charge, None, datetime!(2028-01-02 12:00:00 UTC)),
            36_400
        );
        assert_eq!(
            unused_cents(&charge, None, datetime!(2029-01-01 11:00:00 UTC)),
            0
        );
    }
}
