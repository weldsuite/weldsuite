//! `GET /money`: what a partner and WeldSuite owe each other, by the calendar
//! month in UTC, and the statement each month closes with
//! (`partner_statements`, ADR BILL-008 and BILL-023).
//!
//! - **WeldSuite collects:** a payout, the partner's part of what customers
//!   paid for their plan. Counted from the invoices of paid charges, less what
//!   went back. What changes after a month closed (a refund, a chargeback, a
//!   payment recorded late) counts in the next statement: a line says how much
//!   of each payment it counted.
//! - **The partner collects:** an invoice for WeldSuite's part of what the
//!   licences cost, by the day, whether or not the customers paid the partner.
//!   A customer counts from the day somebody joined its workspace, and a day at
//!   the most its terms cost on it, so pausing overnight saves nothing.
//!
//! Extra AI credits the partner gave a customer ([`super::credits`]) come off
//! the payout, or go on the invoice.
//!
//! [`close_months`] writes the statements. Nothing here moves money.

use std::collections::{BTreeMap, HashMap, HashSet};

use axum::extract::State;
use http::HeaderMap;
use sea_orm::prelude::BigDecimal;
use sea_orm::sea_query::OnConflict;
use sea_orm::{ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder};
use sea_orm::{JoinType, QuerySelect, TryInsertResult};
use serde::Serialize;
use serde_json::{Value, json};
use time::{Date, Duration, OffsetDateTime, PrimitiveDateTime};
use weldsuite_db::{OrmConn, PgPool, orm, orm_error};
use weldsuite_events::iso_timestamp;
use weldsuite_kit::generate_id;
use weldsuite_schema::master::{
    billing_invoices, billing_payments, partner_credit_grants, partner_statement_lines,
    partner_statements, partners, plans, user_workspaces, workspace_licence_changes,
    workspace_licences, workspaces,
};

use super::account::{COLLECTS_PARTNER, vat_percent};
use super::terms::{cents, contract_at, share_bps, stated_price};
use super::{Answer, Need, PartnerState, data, failed, member};
use crate::caller::OnboardingCaller;

/// A payout is made on this day of the next month.
const PAYOUT_DAY: i64 = 5;

/// A partner pays its invoice in this many days.
const INVOICE_DAYS: i64 = 30;

/// How many closed months an invoice is still made for, had the job not run.
const CATCH_UP: usize = 3;

/// The statements the portal lists.
const EARLIER: u64 = 24;

// ── the month ───────────────────────────────────────────────────────────────

/// A calendar month in UTC, by its first day.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Month(Date);

impl Month {
    fn of(at: OffsetDateTime) -> Self {
        let day = at.to_offset(time::UtcOffset::UTC).date();
        Self(day.replace_day(1).unwrap_or(day))
    }

    fn days(self) -> u8 {
        self.0.month().length(self.0.year())
    }

    fn next(self) -> Self {
        Self(self.0 + Duration::days(i64::from(self.days())))
    }

    fn previous(self) -> Self {
        Self::of(self.start() - Duration::DAY)
    }

    fn start(self) -> OffsetDateTime {
        self.0.midnight().assume_utc()
    }

    fn end(self) -> OffsetDateTime {
        self.next().start()
    }
}

// ── the partner collects: by the day ────────────────────────────────────────

/// What a licence costs from a moment on.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
struct Terms {
    plan: String,
    users: i32,
    /// Cents per user a month.
    price: i64,
    paused: bool,
}

impl Terms {
    /// Cents for a whole month.
    fn cost(&self) -> i64 {
        if self.paused {
            0
        } else {
            i64::from(self.users.max(0)) * self.price.max(0)
        }
    }

    /// After the change `snapshot` of the workspace's history records.
    fn after(&self, snapshot: &Value) -> Self {
        let mut next = self.clone();
        if let Some(terms) = snapshot["terms"].as_object() {
            if let Some(plan) = terms.get("plan").and_then(Value::as_str) {
                plan.clone_into(&mut next.plan);
            }
            if let Some(users) = terms.get("users").and_then(Value::as_i64) {
                next.users = i32::try_from(users).unwrap_or(i32::MAX);
            }
            if let Some(price) = terms.get("price").and_then(Value::as_i64) {
                next.price = price;
            }
        }
        if let Some(status) = snapshot["status"].as_str() {
            next.paused = status != "active";
        }
        next
    }
}

/// What a customer's licence costs in a month.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Used {
    /// The last terms it was charged on.
    terms: Terms,
    days: u8,
    /// Cents.
    amount: i64,
}

/// The cost of `month` from the terms in the order they started. Days still to
/// come cost what the last terms do. `None` when no day costs anything.
fn used(
    history: &[(OffsetDateTime, Terms)],
    from: OffsetDateTime,
    until: Option<OffsetDateTime>,
    month: Month,
) -> Option<Used> {
    let (mut days, mut sum, mut last) = (0, 0, None);
    for offset in 0..month.days() {
        let start = month.start() + Duration::days(i64::from(offset));
        let end = start + Duration::DAY;
        if from >= end || until.is_some_and(|until| until <= start) {
            continue;
        }
        let at_start = history.iter().rfind(|(at, _)| *at <= start);
        let during = history.iter().filter(|(at, _)| *at > start && *at < end);
        let dearest = at_start
            .into_iter()
            .chain(during)
            .map(|(_, terms)| terms)
            .max_by_key(|terms| terms.cost())
            .filter(|terms| terms.cost() > 0);
        if let Some(terms) = dearest {
            days += 1;
            sum += terms.cost();
            last = Some(terms);
        }
    }
    let per = i64::from(month.days());
    last.map(|terms| Used {
        terms: terms.clone(),
        days,
        amount: (sum + per / 2) / per,
    })
}

// ── WeldSuite collects: what customers paid ─────────────────────────────────

/// The part of an invoice that is the plan at the partner's price, in cents
/// before VAT: not credits, domains or add-ons, which `WeldSuite` sells itself.
fn plan_amount(lines: Option<&Value>) -> i64 {
    lines
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|line| matches!(line["kind"].as_str(), Some("plan" | "proration")))
        .filter_map(|line| line["amount"].as_i64())
        .sum()
}

/// What is left of `amount` after `refunded` of the `charged` cents went back.
fn left(amount: i64, charged: i64, refunded: i64) -> i64 {
    if charged <= 0 {
        return amount;
    }
    let kept = (charged - refunded).clamp(0, charged);
    (amount * kept + charged / 2).div_euclid(charged)
}

/// One payment of a customer: what it is worth now, before VAT.
struct Payment {
    id: String,
    workspace_id: String,
    amount: i64,
}

/// What customers paid for their plans before `end`.
async fn payments(
    master: &PgPool,
    sold: &[Sold],
    end: OffsetDateTime,
) -> Result<Vec<Payment>, DbErr> {
    use billing_invoices::Column;
    let since: HashMap<&str, OffsetDateTime> = sold
        .iter()
        .map(|sold| (sold.id.as_str(), sold.licence.created_at))
        .collect();
    let end = PrimitiveDateTime::new(end.date(), end.time());
    let invoices = billing_invoices::Entity::find()
        .filter(Column::WorkspaceId.is_in(since.keys().copied()))
        .filter(Column::Provider.eq("weldbooks"))
        .filter(Column::PaidAt.lt(end))
        .order_by_asc(Column::PaidAt)
        .all(&orm(master))
        .await?;
    let charges: HashMap<String, billing_payments::Model> = billing_payments::Entity::find()
        .filter(billing_payments::Column::InvoiceId.is_in(invoices.iter().map(|i| &i.id)))
        .all(&orm(master))
        .await?
        .into_iter()
        .filter_map(|charge| Some((charge.invoice_id.clone()?, charge)))
        .collect();
    Ok(invoices
        .into_iter()
        // Paid before the partner sold it: not the partner's.
        .filter(|invoice| {
            let since = since.get(invoice.workspace_id.as_str());
            let paid = invoice.paid_at.map(PrimitiveDateTime::assume_utc);
            since.zip(paid).is_some_and(|(since, paid)| paid >= *since)
        })
        .filter_map(|invoice| {
            let plan = plan_amount(invoice.lines.as_ref());
            let charge = charges.get(&invoice.id);
            let amount = charge.map_or(plan, |charge| {
                if charge.status == "succeeded" {
                    let refunded = i64::from(charge.refunded_amount);
                    left(plan, i64::from(charge.amount), refunded)
                } else {
                    0
                }
            });
            (plan != 0).then_some(Payment {
                id: invoice.id,
                workspace_id: invoice.workspace_id,
                amount,
            })
        })
        .collect())
}

/// What the partner's statements counted so far.
#[derive(Default)]
struct Counted {
    /// Of each payment.
    payments: HashMap<String, i64>,
    grants: HashSet<String>,
}

async fn counted(master: &PgPool, partner_id: &str) -> Result<Counted, DbErr> {
    let breakdowns: Vec<Value> = partner_statement_lines::Entity::find()
        .select_only()
        .column(partner_statement_lines::Column::Breakdown)
        .join(
            JoinType::InnerJoin,
            partner_statement_lines::Entity::belongs_to(partner_statements::Entity)
                .from(partner_statement_lines::Column::StatementId)
                .to(partner_statements::Column::Id)
                .into(),
        )
        .filter(partner_statements::Column::PartnerId.eq(partner_id))
        .into_tuple()
        .all(&orm(master))
        .await?;
    let mut counted = Counted::default();
    for breakdown in &breakdowns {
        for (id, amount) in breakdown["payments"].as_object().into_iter().flatten() {
            *counted.payments.entry(id.clone()).or_default() += amount.as_i64().unwrap_or(0);
        }
        let grants = breakdown["grants"].as_array().into_iter().flatten();
        let ids = grants.filter_map(Value::as_str).map(str::to_owned);
        counted.grants.extend(ids);
    }
    Ok(counted)
}

/// Extra credits a customer got: the grants' ids and what they cost, in cents.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
struct Extra {
    grants: Vec<String>,
    amount: i64,
}

/// The extra credits given before `end` that no statement counted.
async fn extras(
    master: &PgPool,
    partner_id: &str,
    counted: &Counted,
    end: OffsetDateTime,
) -> Result<HashMap<String, Extra>, DbErr> {
    use partner_credit_grants::Column;
    let mut extras: HashMap<String, Extra> = HashMap::new();
    for grant in partner_credit_grants::Entity::find()
        .filter(Column::PartnerId.eq(partner_id))
        .filter(Column::CreatedAt.lt(end))
        .order_by_asc(Column::CreatedAt)
        .all(&orm(master))
        .await?
    {
        if !counted.grants.contains(&grant.id) {
            let extra = extras.entry(grant.workspace_id).or_default();
            extra.amount += cents(&grant.amount);
            extra.grants.push(grant.id);
        }
    }
    Ok(extras)
}

// ── the customers ───────────────────────────────────────────────────────────

/// A workspace the partner sells or sold.
struct Sold {
    id: String,
    name: String,
    partner_collects: bool,
    seats: i32,
    subscription: Option<String>,
    deleted_at: Option<OffsetDateTime>,
    licence: workspace_licences::Model,
}

#[derive(sea_orm::FromQueryResult)]
struct Row {
    id: String,
    name: String,
    billing_mode: String,
    purchased_seats: i32,
    subscription_status: Option<String>,
    deleted_at: Option<PrimitiveDateTime>,
}

/// The partner's workspaces with a licence, deleted ones too, by name.
async fn sold(master: &PgPool, partner_id: &str) -> Result<Vec<Sold>, DbErr> {
    use workspaces::Column;
    let rows: Vec<Row> = workspaces::Entity::find()
        .select_only()
        .columns([
            Column::Id,
            Column::Name,
            Column::BillingMode,
            Column::PurchasedSeats,
            Column::SubscriptionStatus,
            Column::DeletedAt,
        ])
        .filter(Column::PartnerId.eq(partner_id))
        .order_by_asc(Column::Name)
        .order_by_asc(Column::Id)
        .into_model()
        .all(&orm(master))
        .await?;
    let mut licences: HashMap<String, workspace_licences::Model> =
        workspace_licences::Entity::find()
            .filter(workspace_licences::Column::PartnerId.eq(partner_id))
            .all(&orm(master))
            .await?
            .into_iter()
            .map(|licence| (licence.workspace_id.clone(), licence))
            .collect();
    Ok(rows
        .into_iter()
        .filter_map(|row| {
            Some(Sold {
                licence: licences.remove(&row.id)?,
                partner_collects: row.billing_mode == COLLECTS_PARTNER,
                seats: row.purchased_seats,
                subscription: row.subscription_status,
                deleted_at: row.deleted_at.map(PrimitiveDateTime::assume_utc),
                id: row.id,
                name: row.name,
            })
        })
        .collect())
}

/// When the first of the members each workspace has now joined it.
async fn joined(master: &PgPool, ids: &[&str]) -> Result<HashMap<String, OffsetDateTime>, DbErr> {
    use user_workspaces::Column;
    let rows: Vec<(String, Option<PrimitiveDateTime>, PrimitiveDateTime)> =
        user_workspaces::Entity::find()
            .select_only()
            .columns([Column::WorkspaceId, Column::JoinedAt, Column::CreatedAt])
            .filter(Column::WorkspaceId.is_in(ids.iter().copied()))
            .into_tuple()
            .all(&orm(master))
            .await?;
    let mut first: HashMap<String, OffsetDateTime> = HashMap::new();
    for (id, joined, created) in rows {
        let at = joined.unwrap_or(created).assume_utc();
        first
            .entry(id)
            .and_modify(|known| *known = at.min(*known))
            .or_insert(at);
    }
    Ok(first)
}

/// The slug of each plan.
async fn slugs(master: &PgPool) -> Result<HashMap<String, String>, DbErr> {
    let rows: Vec<(String, String)> = plans::Entity::find()
        .select_only()
        .columns([plans::Column::Id, plans::Column::Slug])
        .into_tuple()
        .all(&orm(master))
        .await?;
    Ok(rows.into_iter().collect())
}

/// The terms a licence states now.
fn terms_now(licence: &workspace_licences::Model, slugs: &HashMap<String, String>) -> Terms {
    Terms {
        plan: licence
            .feature_plan_id
            .as_ref()
            .and_then(|plan| slugs.get(plan).cloned())
            .unwrap_or_default(),
        users: licence.max_seats.unwrap_or(0),
        price: stated_price(&licence.resale_pricing),
        paused: licence.status != "active",
    }
}

/// The terms of each licence over time, from its history.
async fn histories(
    master: &PgPool,
    ids: &[&str],
) -> Result<HashMap<String, Vec<(OffsetDateTime, Terms)>>, DbErr> {
    use workspace_licence_changes::Column;
    let rows: Vec<(String, Value, OffsetDateTime)> = workspace_licence_changes::Entity::find()
        .select_only()
        .columns([Column::WorkspaceId, Column::Snapshot, Column::ChangedAt])
        .filter(Column::WorkspaceId.is_in(ids.iter().copied()))
        .order_by_asc(Column::ChangedAt)
        .order_by_asc(Column::Id)
        .into_tuple()
        .all(&orm(master))
        .await?;
    let mut histories: HashMap<String, Vec<(OffsetDateTime, Terms)>> = HashMap::new();
    for (id, snapshot, at) in rows {
        let history = histories.entry(id).or_default();
        let before = history.last().map(|(_, terms)| terms.clone());
        let terms = before.unwrap_or_default().after(&snapshot);
        history.push((at, terms));
    }
    Ok(histories)
}

// ── a month's lines ─────────────────────────────────────────────────────────

/// A customer in a month, as `MoneyLine` in the portal's `src/lib/types.ts`.
/// Amounts are cents before VAT.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Line {
    workspace_id: String,
    name: String,
    plan: String,
    users: i32,
    amount: i64,
    /// The partner's part of a payout, `WeldSuite`'s of an invoice: with the
    /// extra credits, which take from the one and add to the other.
    part: i64,
    /// What the extra credits cost.
    credits: i64,
    /// `false`: not counted, as the customer still has to pay.
    paid: bool,
    #[serde(skip)]
    days: u8,
    /// What it counts of each payment, by the invoice's id.
    #[serde(skip)]
    payments: BTreeMap<String, i64>,
    /// The extra credits it counts.
    #[serde(skip)]
    grants: Vec<String>,
}

impl Line {
    /// The amount that counts.
    fn counted(&self) -> i64 {
        if self.paid { self.amount } else { 0 }
    }
}

/// A month between a partner and `WeldSuite`.
struct Settlement {
    /// The partner collects, and gets an invoice.
    invoice: bool,
    share_bps: i32,
    vat_percent: u8,
    lines: Vec<Line>,
}

impl Settlement {
    fn amount(&self) -> i64 {
        self.lines.iter().map(Line::counted).sum()
    }

    fn part(&self) -> i64 {
        self.lines.iter().map(|line| line.part).sum()
    }

    fn vat(&self) -> i64 {
        vat(self.part(), i64::from(self.vat_percent))
    }
}

fn vat(part: i64, percent: i64) -> i64 {
    (part * percent + 50).div_euclid(100)
}

/// What the partner keeps of `amount`.
fn kept(amount: i64, share_bps: i32) -> i64 {
    (amount * i64::from(10_000 - share_bps) + 5000).div_euclid(10_000)
}

/// The partner sends its customers its own invoices, so `WeldSuite` sends it
/// one. A partner that never chose does what its customers' billing says.
fn invoiced(partner: &partners::Model, sold: &[Sold]) -> bool {
    match partner.collects.as_deref() {
        Some(collects) => collects == COLLECTS_PARTNER,
        None => sold.iter().any(|sold| sold.partner_collects),
    }
}

async fn invoice_lines(
    master: &PgPool,
    sold: &[Sold],
    mut extras: HashMap<String, Extra>,
    share_bps: i32,
    month: Month,
) -> Result<Vec<Line>, DbErr> {
    let sold: Vec<&Sold> = sold
        .iter()
        .filter(|sold| sold.partner_collects)
        .filter(|sold| sold.licence.created_at < month.end())
        .filter(|sold| sold.deleted_at.is_none_or(|at| at > month.start()))
        .collect();
    let ids: Vec<&str> = sold.iter().map(|sold| sold.id.as_str()).collect();
    let joined = joined(master, &ids).await?;
    let mut histories = histories(master, &ids).await?;
    let slugs = slugs(master).await?;
    Ok(sold
        .into_iter()
        .filter_map(|sold| {
            let extra = extras.remove(&sold.id).unwrap_or_default();
            // Deleting a workspace takes its members, and only one of them can.
            let from = joined
                .get(&sold.id)
                .copied()
                .or_else(|| sold.deleted_at.map(|_| sold.licence.created_at));
            let history = histories
                .remove(&sold.id)
                .filter(|history| history.iter().any(|(_, terms)| terms.price > 0))
                .unwrap_or_else(|| {
                    vec![(sold.licence.created_at, terms_now(&sold.licence, &slugs))]
                });
            let used = match from.and_then(|from| used(&history, from, sold.deleted_at, month)) {
                Some(used) => used,
                None if extra.amount == 0 => return None,
                None => Used {
                    terms: terms_now(&sold.licence, &slugs),
                    days: 0,
                    amount: 0,
                },
            };
            Some(Line {
                workspace_id: sold.id.clone(),
                name: sold.name.clone(),
                plan: used.terms.plan,
                users: used.terms.users,
                amount: used.amount,
                part: used.amount - kept(used.amount, share_bps) + extra.amount,
                credits: extra.amount,
                paid: true,
                days: used.days,
                payments: BTreeMap::new(),
                grants: extra.grants,
            })
        })
        .collect())
}

async fn payout_lines(
    master: &PgPool,
    counted: &Counted,
    sold: &[Sold],
    mut extras: HashMap<String, Extra>,
    share_bps: i32,
    month: Month,
) -> Result<Vec<Line>, DbErr> {
    let slugs = slugs(master).await?;
    let mut new: HashMap<String, BTreeMap<String, i64>> = HashMap::new();
    for payment in payments(master, sold, month.end()).await? {
        let change = payment.amount - counted.payments.get(&payment.id).copied().unwrap_or(0);
        if change != 0 {
            let of_workspace = new.entry(payment.workspace_id).or_default();
            of_workspace.insert(payment.id, change);
        }
    }
    Ok(sold
        .iter()
        .filter(|sold| !sold.partner_collects)
        .filter_map(|sold| {
            let payments = new.remove(&sold.id).unwrap_or_default();
            let extra = extras.remove(&sold.id).unwrap_or_default();
            let paid = !payments.is_empty();
            let pays = matches!(sold.subscription.as_deref(), Some("active" | "past_due"));
            if !paid && extra.amount == 0 && (!pays || sold.deleted_at.is_some()) {
                return None;
            }
            let terms = terms_now(&sold.licence, &slugs);
            let users = if sold.seats > 0 {
                sold.seats
            } else {
                terms.users
            };
            let amount = if paid {
                payments.values().sum()
            } else {
                i64::from(users) * terms.price
            };
            Some(Line {
                workspace_id: sold.id.clone(),
                name: sold.name.clone(),
                plan: terms.plan,
                users,
                amount,
                part: if paid { kept(amount, share_bps) } else { 0 } - extra.amount,
                credits: extra.amount,
                paid,
                days: month.days(),
                payments,
                grants: extra.grants,
            })
        })
        .collect())
}

/// `month` as it stands. A month that isn't over counts what customers paid so
/// far, or what the licences will cost if nothing changes.
async fn settlement(
    master: &PgPool,
    partner: &partners::Model,
    month: Month,
    now: OffsetDateTime,
) -> Result<Settlement, DbErr> {
    let sold = sold(master, &partner.id).await?;
    let invoice = invoiced(partner, &sold);
    let at = now.min(month.end() - Duration::SECOND);
    let share_bps = share_bps(contract_at(master, &partner.id, at).await?.as_ref());
    let counted = counted(master, &partner.id).await?;
    let extras = extras(master, &partner.id, &counted, month.end()).await?;
    let lines = if invoice {
        invoice_lines(master, &sold, extras, share_bps, month).await?
    } else {
        payout_lines(master, &counted, &sold, extras, share_bps, month).await?
    };
    Ok(Settlement {
        invoice,
        share_bps,
        vat_percent: vat_percent(partner.country.as_deref()),
        lines,
    })
}

/// What the partner is paid for this month as it stands now, in cents.
pub(super) async fn next_payout(master: &PgPool, partner: &partners::Model) -> Result<i64, DbErr> {
    let now = OffsetDateTime::now_utc();
    let month = settlement(master, partner, Month::of(now), now).await?;
    Ok(month.part())
}

// ── GET /money ──────────────────────────────────────────────────────────────

/// `MoneyDocument` in the portal's `src/lib/types.ts`.
fn earlier(statement: &partner_statements::Model) -> Value {
    let snapshot = &statement.contract_snapshot;
    let part = if snapshot["collects"] == COLLECTS_PARTNER {
        cents(&statement.total_due)
    } else {
        cents(&statement.total_margin)
    };
    let percent = snapshot["vatPercent"].as_i64().unwrap_or(0);
    let (status, date) = match statement.paid_at {
        Some(at) => ("paid", at),
        None => ("due", statement.due_at.unwrap_or(statement.period_end)),
    };
    json!({
        "id": statement.id,
        "month": Month::of(statement.period_start).0.to_string(),
        "status": status,
        "date": iso_timestamp(date),
        "total": part + vat(part, percent),
        // No file yet: it needs a numbered invoice.
        "hasDocument": false,
    })
}

pub(super) async fn read(
    State(state): State<PartnerState>,
    caller: OnboardingCaller,
    headers: HeaderMap,
) -> Answer {
    use partner_statements::Column;
    let member = member(&state, caller, &headers, Need::Read).await?;
    let now = OffsetDateTime::now_utc();
    let month = Month::of(now);
    let current = settlement(&state.master, &member.partner, month, now)
        .await
        .map_err(failed)?;
    let statements = partner_statements::Entity::find()
        .filter(Column::PartnerId.eq(&member.partner.id))
        .filter(Column::Status.is_not_in(["draft", "void"]))
        .order_by_desc(Column::PeriodStart)
        .limit(EARLIER)
        .all(&orm(&state.master))
        .await
        .map_err(failed)?;
    let settles_on = if current.invoice {
        month.next().0
    } else {
        month.next().0 + Duration::days(PAYOUT_DAY - 1)
    };
    let (part, vat) = (current.part(), current.vat());
    Ok(data(json!({
        "month": month.0.to_string(),
        "amount": current.amount(),
        "part": part,
        "vat": vat,
        "total": part + vat,
        "settlesOn": settles_on.to_string(),
        "earlier": statements.iter().map(earlier).collect::<Vec<_>>(),
        "lines": current.lines,
    })))
}

// ── closing a month ─────────────────────────────────────────────────────────

/// What a run of [`close_months`] did.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct ClosedMonths {
    pub closed: usize,
    pub failed: usize,
}

/// Writes the statement of each partner's months that are over and have none.
/// Safe to run at any time, and beside another run. A month with nothing to
/// settle gets none; when more went back than came in, the next payout is
/// lower.
///
/// # Errors
///
/// The database's, when the partners can't be read. One partner's failure is
/// logged and counted.
pub async fn close_months(master: &PgPool, now: OffsetDateTime) -> Result<ClosedMonths, DbErr> {
    let mut report = ClosedMonths::default();
    for partner in partners::Entity::find().all(&orm(master)).await? {
        match close_partner(master, &partner, now).await {
            Ok(closed) => report.closed += closed,
            Err(error) => {
                report.failed += 1;
                tracing::error!(%error, partner = %partner.id, "partner: month not closed");
            }
        }
    }
    Ok(report)
}

async fn close_partner(
    master: &PgPool,
    partner: &partners::Model,
    now: OffsetDateTime,
) -> Result<usize, DbErr> {
    use partner_statements::Column;
    let mut months = Vec::with_capacity(CATCH_UP);
    let mut month = Month::of(now);
    for _ in 0..CATCH_UP {
        month = month.previous();
        months.push(month);
    }
    let done: Vec<OffsetDateTime> = partner_statements::Entity::find()
        .select_only()
        .column(Column::PeriodStart)
        .filter(Column::PartnerId.eq(&partner.id))
        .filter(Column::PeriodStart.gte(month.start()))
        .into_tuple()
        .all(&orm(master))
        .await?;
    let last = months.first().copied();
    let mut closed = 0;
    for month in months.into_iter().rev() {
        if done.contains(&month.start()) {
            continue;
        }
        let settlement = settlement(master, partner, month, now).await?;
        // A payout counts everything paid until its month ended, so the last
        // month's makes up for one that was missed.
        if !settlement.invoice && Some(month) != last {
            continue;
        }
        if settlement.part() > 0 && write(master, partner, month, &settlement, now).await? {
            closed += 1;
        }
    }
    Ok(closed)
}

fn money(cents: i64) -> BigDecimal {
    BigDecimal::new(cents.into(), 2)
}

/// Stores a closed month; `false` when another run did.
async fn write(
    master: &PgPool,
    partner: &partners::Model,
    month: Month,
    settlement: &Settlement,
    now: OffsetDateTime,
) -> Result<bool, DbErr> {
    use partner_statements::Column;
    let counted = settlement.lines.iter();
    let counted = counted.filter(|line| line.paid || line.credits > 0);
    let (amount, part) = (settlement.amount(), settlement.part());
    let (collects, due, margin, due_at) = if settlement.invoice {
        let due_at = now + Duration::days(INVOICE_DAYS);
        (COLLECTS_PARTNER, part, amount - part, due_at)
    } else {
        let due_at = month.end() + Duration::days(PAYOUT_DAY - 1);
        ("weldsuite", amount - part, part, due_at)
    };
    let id = generate_id("pst");
    let mut tx = master.begin().await.map_err(orm_error)?;
    let db = OrmConn::new(&mut tx);
    let inserted = partner_statements::Entity::insert(partner_statements::ActiveModel {
        id: Set(id.clone()),
        partner_id: Set(partner.id.clone()),
        period_start: Set(month.start()),
        period_end: Set(month.end()),
        currency: Set("EUR".to_owned()),
        status: Set("final".to_owned()),
        total_resale: Set(money(amount)),
        total_due: Set(money(due)),
        total_margin: Set(money(margin)),
        due_at: Set(Some(due_at)),
        contract_snapshot: Set(json!({
            "collects": collects,
            "revenueShareBps": settlement.share_bps,
            "vatPercent": settlement.vat_percent,
        })),
        finalized_at: Set(Some(now)),
        ..Default::default()
    })
    .on_conflict(
        OnConflict::columns([Column::PartnerId, Column::PeriodStart])
            .do_nothing()
            .to_owned(),
    )
    .try_insert()
    .exec_without_returning(&db)
    .await?;
    if !matches!(inserted, TryInsertResult::Inserted(rows) if rows > 0) {
        return Ok(false);
    }
    let lines = counted.map(|line| {
        let amount = line.counted();
        let (due, margin) = if settlement.invoice {
            (line.part, amount - line.part)
        } else {
            (amount - line.part, line.part)
        };
        partner_statement_lines::ActiveModel {
            id: Set(generate_id("psl")),
            statement_id: Set(id.clone()),
            workspace_id: Set(line.workspace_id.clone()),
            workspace_name: Set(line.name.clone()),
            days_active: Set(i32::from(line.days)),
            days_in_period: Set(i32::from(month.days())),
            seats_billed: Set(line.users),
            resale: Set(money(amount)),
            share_amount: Set(money(due - line.credits)),
            // No price here is below the plan's minimum (`super::terms`).
            floor_amount: Set(money(0)),
            credit_floor_amount: Set(money(0)),
            extra_credits_amount: Set(money(line.credits)),
            due: Set(money(due)),
            margin: Set(money(margin)),
            breakdown: Set(
                json!({ "plan": line.plan, "payments": line.payments, "grants": line.grants }),
            ),
        }
    });
    partner_statement_lines::Entity::insert_many(lines)
        .exec_without_returning(&db)
        .await?;
    tx.commit().await.map_err(orm_error)?;
    tracing::info!(partner = %partner.id, statement = %id, collects, part, "partner: month closed");
    Ok(true)
}

#[cfg(test)]
mod tests {
    use time::macros::{date, datetime};

    use super::*;

    const JANUARY: Month = Month(date!(2027 - 01 - 01));

    fn terms(users: i32, paused: bool) -> Terms {
        Terms {
            plan: "business".to_owned(),
            users,
            price: 3100,
            paused,
        }
    }

    #[test]
    fn months_follow_each_other() {
        assert_eq!(Month::of(datetime!(2027-01-31 23:59 UTC)), JANUARY);
        assert_eq!(JANUARY.next().0, date!(2027 - 02 - 01));
        assert_eq!(JANUARY.previous().0, date!(2026 - 12 - 01));
        assert_eq!(JANUARY.next().days(), 28);
    }

    #[test]
    fn a_licence_costs_by_the_day_from_when_somebody_joined() {
        let made = datetime!(2026-12-10 09:00 UTC);
        let history = vec![(made, terms(2, false))];
        let whole = used(&history, made, None, JANUARY).expect("used");
        assert_eq!((whole.days, whole.amount), (31, 6200));
        let joined = datetime!(2027-01-30 18:00 UTC);
        let two = used(&history, joined, None, JANUARY).expect("used");
        assert_eq!((two.days, two.amount), (2, 400));
        let left = Some(datetime!(2027-01-03 00:00 UTC));
        assert_eq!(used(&history, made, left, JANUARY).expect("used").days, 2);
        let february = datetime!(2027-02-01 00:00 UTC);
        assert_eq!(used(&history, february, None, JANUARY), None);
    }

    #[test]
    fn a_day_costs_the_most_it_did() {
        let made = datetime!(2026-12-10 09:00 UTC);
        let history = vec![
            (made, terms(1, false)),
            (datetime!(2027-01-11 12:00 UTC), terms(3, false)),
            (datetime!(2027-01-21 12:00 UTC), terms(3, true)),
            (datetime!(2027-01-30 12:00 UTC), terms(3, false)),
        ];
        // 10 days at 1 user, 11 at 3 until it was paused, and the last 2.
        let used = used(&history, made, None, JANUARY).expect("used");
        assert_eq!((used.days, used.amount), (23, 100 * (10 + 33 + 6)));
        assert_eq!(used.terms.users, 3);
        // Paused at night and back in the morning: every day counts.
        let nights: Vec<_> = (0..31)
            .flat_map(|day| {
                let day = JANUARY.start() + Duration::days(day);
                [
                    (day + Duration::hours(1), terms(1, false)),
                    (day + Duration::hours(23), terms(1, true)),
                ]
            })
            .collect();
        assert_eq!(
            super::used(&nights, made, None, JANUARY)
                .expect("used")
                .amount,
            3100
        );
    }

    #[test]
    fn a_change_keeps_what_it_does_not_name() {
        let first = Terms::default().after(&json!({
            "ownerEmail": "els@linde.test",
            "terms": { "plan": "business", "users": 4, "price": 3100 },
        }));
        assert_eq!(first, terms(4, false));
        let paused = first.after(&json!({ "status": "suspended" }));
        assert_eq!(paused, terms(4, true));
        assert_eq!(paused.cost(), 0);
        assert_eq!(paused.after(&json!({ "status": "active" })), first);
    }

    #[test]
    fn only_the_plan_counts_less_what_went_back() {
        let lines = json!([
            { "kind": "plan", "amount": 9000 },
            { "kind": "proration", "amount": 500 },
            { "kind": "domain", "amount": 1200 },
            { "kind": "credits", "amount": 1000 },
            { "kind": "trial_credit", "amount": -25 },
        ]);
        assert_eq!(plan_amount(Some(&lines)), 9500);
        assert_eq!(plan_amount(None), 0);
        assert_eq!(left(9500, 12_100, 0), 9500);
        assert_eq!(left(9500, 12_100, 6050), 4750);
        assert_eq!(left(9500, 12_100, 20_000), 0);
    }

    #[test]
    fn the_parts_add_up() {
        assert_eq!(kept(9999, 7500), 2500);
        assert_eq!(kept(-9999, 7500), -2500);
        assert_eq!(kept(9999, 10_000), 0);
        assert_eq!(vat(2500, 21), 525);
    }
}
