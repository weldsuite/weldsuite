//! Matching bank statement lines to the books (`accounting-reconciliation`,
//! `accounting-bank-match`, `accounting-bank-similarity`): suggestions for a
//! line (open invoices and bills, payments not yet tied to a bank line,
//! deposits, the entity's reconciliation rules), the automatic matcher over
//! an account's open lines, tying a line to an invoice or bill (a new
//! payment), a payment or a deposit, and undoing a match.
//!
//! The banking routes and the bank feeds (a sync runs the matcher over the
//! lines it brought in) share it. Rows are `Value`s as Drizzle returns them
//! (the entities, serialized); floating-point sums run in the worker's order,
//! so the confidences come out bit for bit.

use sea_orm::sea_query::{Expr, Func};
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect, Select,
};
use serde_json::{Map, Value, json};
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_db::{OrmConn, PgPool, orm, utc_timestamp};
use weldsuite_ports::OutboundHttp;
use weldsuite_schema::tenant::{
    bank_accounts, bank_deposits, bank_transactions, bills, invoices, journal_lines, parties,
    payments,
};

use crate::assistant::{AssistantSettings, Task};
use crate::bank_categorize::{Categorize, categorize};
use crate::document_posting::{owned, text, update_with_entry};
use crate::entity_context::resolve_entity_base_currency;
use crate::fx::is_foreign_currency;
use crate::js::{
    js_date_millis, math_round, millis_of, number_text, parse_float, round_money, to_fixed,
};
use crate::payments::{
    AllocationInput, PaymentDifference, RecordPaymentInput, payment_net_amount, record_payment,
    void_payment,
};
use crate::posting::{AlsoWrite, PostError, ReverseArgs, refused, reverse_journal_entry};
use crate::reconciliation_rules::{
    action, find_matching_rule, load_active_rules, record_rule_match,
};
use crate::tables::BANK_TRANSACTIONS;

/// `reconciliation_type` of a line linked to a payment recorded earlier.
pub const PAYMENT_LINK: &str = "payment_link";
/// `reconciliation_type` of a line linked to a bank deposit.
pub const DEPOSIT_LINK: &str = "deposit";

fn posting(message: impl Into<String>) -> PostError {
    PostError::Posting(message.into())
}

/// The rows of `select`, as Drizzle returns them.
async fn rows<E>(db: &PgPool, select: Select<E>) -> Result<Vec<Value>, DbErr>
where
    E: EntityTrait,
    E::Model: serde::Serialize,
{
    select
        .all(&orm(db))
        .await?
        .into_iter()
        .map(|model| serde_json::to_value(model).map_err(|error| DbErr::Json(error.to_string())))
        .collect()
}

/// The first row of `select`, as Drizzle returns it.
async fn row<E>(db: &PgPool, select: Select<E>) -> Result<Option<Value>, DbErr>
where
    E: EntityTrait,
    E::Model: serde::Serialize,
{
    select
        .one(&orm(db))
        .await?
        .map(|model| serde_json::to_value(model).map_err(|error| DbErr::Json(error.to_string())))
        .transpose()
}

/// `new Date()` once: as `toISOString()` (the reset row, the void date), and
/// as the `timestamp` columns hold it.
fn now_both() -> (String, PrimitiveDateTime) {
    let at = OffsetDateTime::now_utc();
    (weldsuite_events::iso_timestamp(at), utc_timestamp(at))
}

/// `column::numeric between $low::numeric and $high::numeric`, or nothing
/// without bounds.
fn near(column: Expr, bounds: Option<(&str, &str)>) -> Option<Expr> {
    use sea_orm::ExprTrait as _;
    bounds.map(|(low, high)| {
        column.cast_as("numeric").between(
            Expr::val(low).cast_as("numeric"),
            Expr::val(high).cast_as("numeric"),
        )
    })
}

// ── Names ───────────────────────────────────────────────────────────────────

const LEGAL_SUFFIXES: &[&str] = &[
    "inc",
    "incorporated",
    "llc",
    "llp",
    "lp",
    "ltd",
    "limited",
    "corp",
    "corporation",
    "co",
    "company",
    "plc",
    "pllc",
    "pc",
    "bv",
    "nv",
    "gmbh",
    "ag",
    "sa",
    "sarl",
    "the",
    "and",
    "of",
    "dba",
];

const BANK_NOISE: &[&str] = &[
    "ach",
    "credit",
    "debit",
    "cr",
    "dr",
    "pmt",
    "pymt",
    "payment",
    "payments",
    "deposit",
    "dep",
    "web",
    "ppd",
    "ccd",
    "ctx",
    "online",
    "onl",
    "transfer",
    "xfer",
    "wire",
    "incoming",
    "outgoing",
    "from",
    "to",
    "ref",
    "reference",
    "id",
    "check",
    "chk",
    "pos",
    "purchase",
    "card",
    "recurring",
    "preauthorized",
    "preauth",
    "remote",
    "mobile",
    "bill",
    "pay",
    "trn",
    "trace",
    "orig",
    "co",
    "name",
    "inv",
    "invoice",
    "no",
    "num",
    "number",
    "for",
    "thank",
    "you",
];

/// `nameTokens(value, { dropNoise })`: lower-case tokens without
/// punctuation, bare numbers, legal suffixes (and the bank's own words).
pub fn name_tokens(value: Option<&str>, drop_noise: bool) -> Vec<String> {
    let Some(value) = value.filter(|v| !v.is_empty()) else {
        return Vec::new();
    };
    let lower = value.to_lowercase().replace('&', " and ");
    let cleaned: String = lower
        .chars()
        .map(|c| {
            if c.is_ascii_lowercase() || c.is_ascii_digit() || crate::jurisdictions::is_js_space(c)
            {
                c
            } else {
                ' '
            }
        })
        .collect();
    cleaned
        .split(crate::jurisdictions::is_js_space)
        .filter(|t| !t.is_empty())
        .filter(|t| !t.bytes().all(|b| b.is_ascii_digit()))
        .filter(|t| !LEGAL_SUFFIXES.contains(t))
        .filter(|t| !(drop_noise && BANK_NOISE.contains(t)))
        .map(str::to_owned)
        .collect()
}

/// `tokensMatch`: equal, or the longer starts with the shorter (4+ letters).
fn tokens_match(a: &str, b: &str) -> bool {
    if a == b {
        return true;
    }
    let (short, long) = if a.len() <= b.len() { (a, b) } else { (b, a) };
    short.len() >= 4 && long.starts_with(short)
}

#[allow(clippy::cast_precision_loss)]
fn coverage(needles: &[String], haystack: &[String]) -> f64 {
    if needles.is_empty() {
        return 0.0;
    }
    let found = needles
        .iter()
        .filter(|n| haystack.iter().any(|h| tokens_match(n, h)))
        .count();
    found as f64 / needles.len() as f64
}

/// `nameSimilarity(line, contactName)`: how well a bank line names a
/// contact, 0 to 1.
pub fn name_similarity(
    counterparty_name: Option<&str>,
    description: Option<&str>,
    contact_name: Option<&str>,
) -> f64 {
    let contact = name_tokens(contact_name, false);
    if contact.is_empty() {
        return 0.0;
    }
    let mut best = 0.0;
    let counterparty = name_tokens(counterparty_name, true);
    if !counterparty.is_empty() {
        // `(a + b) / 2`, as the worker averages.
        #[allow(clippy::manual_midpoint)]
        {
            best = (coverage(&contact, &counterparty) + coverage(&counterparty, &contact)) / 2.0;
        }
    }
    let described = name_tokens(description, true);
    if !described.is_empty() {
        let held = coverage(&contact, &described);
        let weight = if contact.len() == 1 && described.len() > 4 {
            0.7
        } else {
            0.9
        };
        best = f64::max(best, held * weight);
    }
    math_round(best * 100.0) / 100.0
}

/// `nameConfidence(similarity)`.
pub fn name_confidence(similarity: f64) -> Option<(f64, &'static str)> {
    if similarity >= 0.8 {
        Some((0.3, "name matches"))
    } else if similarity >= 0.5 {
        Some((0.15, "name partly matches"))
    } else {
        None
    }
}

/// `daysApart(a, b)`: days between two dates (ISO text), ignoring the time
/// of day.
pub fn days_apart(a: &str, b: &str) -> i64 {
    let day = |v: &str| {
        js_date_millis(v)
            .or_else(|| millis_of(v))
            .map_or(i64::MIN / 2, |ms| ms.div_euclid(86_400_000))
    };
    (day(a) - day(b)).abs()
}

// ── Candidates ──────────────────────────────────────────────────────────────

/// What matching reads of a bank line (`MatchableTransaction`): the row.
#[derive(Debug, Clone)]
pub struct Line<'a>(pub &'a Value);

impl Line<'_> {
    fn text(&self, key: &str) -> Option<&str> {
        text(self.0, key)
    }

    /// `x || ''`-style read where the row has a value that may be empty.
    fn filled(&self, key: &str) -> Option<&str> {
        self.text(key).filter(|v| !v.is_empty())
    }
}

/// `MatchCandidates`.
#[derive(Debug, Clone, Default)]
pub struct Candidates {
    pub invoices: Vec<Value>,
    pub bills: Vec<Value>,
    pub payments: Vec<Value>,
    pub deposits: Vec<Value>,
    /// `id → (name, iban)`.
    pub contacts: Vec<(String, Option<String>, Option<String>)>,
    /// Active reconciliation rules, highest priority first.
    pub rules: Vec<Value>,
    /// The entity's bank accounts: `(id, currency)`.
    pub account_currencies: Vec<(String, Option<String>)>,
    /// The entity's own currency, which rows without one are in.
    pub base_currency: Option<String>,
}

impl Candidates {
    /// Whether an amount of `row` (a document or a payment) can be compared
    /// with the line's: both are in one currency. £3,750 is not €3,750.
    fn in_line_currency(&self, line: &Line<'_>, row: &Value) -> bool {
        let Some(base) = self.base_currency.as_deref() else {
            return true;
        };
        let of_line = line
            .filled("bankAccountId")
            .and_then(|id| self.account_currencies.iter().find(|(a, _)| a == id))
            .and_then(|(_, currency)| currency.as_deref())
            .filter(|c| !c.is_empty())
            .unwrap_or(base);
        let of_row = text(row, "currency")
            .filter(|c| !c.is_empty())
            .unwrap_or(base);
        !is_foreign_currency(of_line, Some(of_row))
    }

    fn contact(&self, id: Option<&str>) -> Option<&(String, Option<String>, Option<String>)> {
        let id = id?;
        self.contacts.iter().find(|(c, _, _)| c == id)
    }
}

/// `amountBounds`: within 2% of the amount.
fn amount_bounds(abs_amount: f64) -> (String, String) {
    (
        number_text(f64::max(abs_amount * 0.98 - 0.01, 0.0)),
        number_text(abs_amount * 1.02 + 0.01),
    )
}

/// `loadMatchCandidates(db, args)`: the open invoices and bills, unlinked
/// payments and unmatched deposits a line could belong to (with `amount`
/// only the ones near it), and the entity's active reconciliation rules.
#[allow(clippy::too_many_lines)] // one query per kind of candidate, as the worker reads them
pub async fn load_candidates(
    db: &PgPool,
    entity_id: Option<&str>,
    bank_account_id: Option<&str>,
    amount: Option<f64>,
    check_number: Option<&str>,
) -> Result<Candidates, DbErr> {
    let limit: u64 = 5000;
    let (low, high) = amount.map(amount_bounds).unzip();
    let bounds = low.as_deref().zip(high.as_deref());
    let entity_id = entity_id.filter(|id| !id.is_empty());
    let invoices = rows(
        db,
        invoices::Entity::find()
            .filter(
                Condition::all()
                    .add(invoices::Column::Status.is_in([
                        "sent",
                        "finalized",
                        "partial",
                        "overdue",
                    ]))
                    .add(invoices::Column::DeletedAt.is_null())
                    .add_option(entity_id.map(|entity| invoices::Column::EntityId.eq(entity)))
                    .add_option(near(Expr::col(invoices::Column::BalanceDue), bounds)),
            )
            .limit(limit),
    )
    .await?;
    let bills = rows(
        db,
        bills::Entity::find()
            .filter(
                Condition::all()
                    .add(bills::Column::Status.is_in(["approved", "partial", "overdue"]))
                    .add(bills::Column::DeletedAt.is_null())
                    .add_option(entity_id.map(|entity| bills::Column::EntityId.eq(entity)))
                    .add_option(near(Expr::col(bills::Column::BalanceDue), bounds)),
            )
            .limit(limit),
    )
    .await?;
    let payments = match entity_id {
        Some(entity) => {
            use sea_orm::ExprTrait as _;
            // `amount::numeric - coalesce(backup_withholding_amount::numeric, 0)`
            let net = Expr::col(payments::Column::Amount)
                .cast_as("numeric")
                .sub(Func::coalesce([
                    Expr::col(payments::Column::BackupWithholdingAmount).cast_as("numeric"),
                    Expr::val(0),
                ]));
            let check = check_number
                .filter(|c| !c.is_empty())
                .filter(|_| low.is_some());
            let near_or_check = near(net, bounds).map(|near| {
                Condition::any()
                    .add(near)
                    .add_option(check.map(|check| payments::Column::CheckNumber.eq(check)))
            });
            rows(
                db,
                payments::Entity::find()
                    .filter(
                        Condition::all()
                            .add(payments::Column::EntityId.eq(entity))
                            .add(payments::Column::DeletedAt.is_null())
                            .add(payments::Column::BankTransactionId.is_null())
                            .add(payments::Column::DepositId.is_null())
                            .add_option(near_or_check),
                    )
                    .limit(limit),
            )
            .await?
        }
        None => Vec::new(),
    };
    let deposits = match (entity_id, bank_account_id.filter(|id| !id.is_empty())) {
        (Some(entity), Some(account)) => {
            rows(
                db,
                bank_deposits::Entity::find()
                    .filter(
                        Condition::all()
                            .add(bank_deposits::Column::EntityId.eq(entity))
                            .add(bank_deposits::Column::BankAccountId.eq(account))
                            .add(bank_deposits::Column::Status.eq("posted"))
                            .add(bank_deposits::Column::DeletedAt.is_null())
                            .add(bank_deposits::Column::BankTransactionId.is_null())
                            .add_option(near(Expr::col(bank_deposits::Column::Amount), bounds)),
                    )
                    .limit(limit),
            )
            .await?
        }
        _ => Vec::new(),
    };
    let rules = match entity_id {
        Some(entity) => load_active_rules(db, entity).await?,
        None => Vec::new(),
    };

    let (account_currencies, base_currency) = match entity_id {
        Some(entity) => (
            bank_accounts::Entity::find()
                .select_only()
                .columns([bank_accounts::Column::Id, bank_accounts::Column::Currency])
                .filter(bank_accounts::Column::EntityId.eq(entity))
                .into_tuple()
                .all(&orm(db))
                .await?,
            Some(resolve_entity_base_currency(db, entity).await?),
        ),
        None => (Vec::new(), None),
    };

    let mut contact_ids: Vec<String> = Vec::new();
    for row in invoices.iter().chain(&bills).chain(&payments) {
        if let Some(id) = text(row, "contactId").filter(|id| !id.is_empty())
            && !contact_ids.iter().any(|c| c == id)
        {
            contact_ids.push(id.to_owned());
        }
    }
    let contacts: Vec<(String, Option<String>, Option<String>)> = if contact_ids.is_empty() {
        Vec::new()
    } else {
        parties::Entity::find()
            .select_only()
            .columns([
                parties::Column::Id,
                parties::Column::DisplayName,
                parties::Column::Iban,
            ])
            .filter(parties::Column::Id.is_in(contact_ids))
            .into_tuple()
            .all(&orm(db))
            .await?
    };
    Ok(Candidates {
        invoices,
        bills,
        payments,
        deposits,
        contacts,
        rules,
        account_currencies,
        base_currency,
    })
}

// ── Suggestions ─────────────────────────────────────────────────────────────

/// `ReconciliationSuggestion`.
#[derive(Debug, Clone, PartialEq)]
pub struct Suggestion {
    /// `invoice`, `bill`, `payment`, `deposit` or `rule`.
    pub kind: &'static str,
    /// The id of the invoice, bill, payment, deposit or rule.
    pub entity_id: String,
    /// The document's number, the payment's check number or reference, the
    /// deposit's memo, the rule's name.
    pub entity_number: Option<String>,
    pub contact_name: Option<String>,
    pub amount: String,
    pub confidence: f64,
    pub reasons: Vec<String>,
    /// A rule's category account: picking the suggestion categorizes the
    /// line to it.
    pub category_account_id: Option<String>,
}

impl Suggestion {
    /// The suggestion as the matcher returns it (`{ type, entityId, …,
    /// reason, reasons, categoryAccountId? }`).
    pub fn to_json(&self) -> Value {
        let mut out = json!({
            "type": self.kind,
            "entityId": self.entity_id,
            "entityNumber": self.entity_number,
            "contactName": self.contact_name,
            "amount": self.amount,
            "confidence": crate::js::number_value(self.confidence),
            "reason": self.reasons.join(", "),
            "reasons": self.reasons,
        });
        if let Some(account) = &self.category_account_id {
            out["categoryAccountId"] = json!(account);
        }
        out
    }
}

fn suggestion(
    kind: &'static str,
    entity_id: &str,
    entity_number: Option<String>,
    contact_name: Option<String>,
    amount: String,
    confidence: f64,
    reasons: Vec<String>,
) -> Suggestion {
    Suggestion {
        kind,
        entity_id: entity_id.to_owned(),
        entity_number,
        contact_name,
        amount,
        confidence: confidence.clamp(0.0, 1.0),
        reasons,
        category_account_id: None,
    }
}

/// `scoreAmountMatch(balanceDue, absAmount)`.
fn score_amount(balance_due: f64, abs_amount: f64) -> Option<(f64, &'static str)> {
    if (balance_due - abs_amount).abs() < 0.01 {
        return Some((0.4, "exact amount match"));
    }
    if (balance_due - abs_amount).abs() / abs_amount < 0.02 {
        return Some((0.2, "close amount match"));
    }
    None
}

/// `nameMatch(transaction, contactName)`.
fn name_match(line: &Line<'_>, contact_name: Option<&str>) -> Option<(f64, &'static str)> {
    // `description ?? reference`
    let description = line.text("description").or_else(|| line.text("reference"));
    name_confidence(name_similarity(
        line.text("counterpartyName"),
        description,
        contact_name,
    ))
}

/// `paymentWindow(txnDate, issueDate, dueDate)`.
fn payment_window(
    line_date: Option<&str>,
    issue: Option<&str>,
    due: Option<&str>,
) -> Option<(f64, &'static str)> {
    let when = millis_of(line_date?)?;
    let issued = millis_of(issue?)?;
    if when < issued - 3 * 86_400_000 {
        return Some((-0.1, "dated before the document"));
    }
    let end = due.and_then(millis_of).unwrap_or(issued) + 60 * 86_400_000;
    (when <= end).then_some((0.05, "inside the payment window"))
}

fn parse_amount(row: &Value, key: &str) -> f64 {
    parse_float(text(row, key).filter(|v| !v.is_empty()).unwrap_or("0"))
}

fn match_documents(
    pool: &Candidates,
    abs_amount: f64,
    line: &Line<'_>,
    invoice: bool,
) -> Vec<Suggestion> {
    let rows = if invoice { &pool.invoices } else { &pool.bills };
    let entity = line.filled("entityId");
    let mut out = Vec::new();
    for doc in rows {
        if entity.is_some() && text(doc, "entityId") != entity {
            continue;
        }
        if !pool.in_line_currency(line, doc) {
            continue;
        }
        let balance = parse_amount(doc, "balanceDue");
        let Some((mut confidence, reason)) = score_amount(balance, abs_amount) else {
            continue;
        };
        let mut reasons = vec![reason.to_owned()];
        let reference = line
            .filled("reference")
            .or_else(|| line.filled("description"))
            .unwrap_or_default();
        if invoice {
            let number = text(doc, "invoiceNumber").filter(|n| !n.is_empty());
            if let Some(number) = number
                && reference.contains(number)
            {
                confidence += 0.4;
                reasons.push("invoice number in reference".to_owned());
            }
            if let (Some(e2e), Some(number)) = (line.filled("endToEndId"), number)
                && e2e.contains(number)
            {
                confidence += 0.3;
                reasons.push("invoice number in end-to-end ID".to_owned());
            }
        } else if let Some(external) = text(doc, "externalReference").filter(|r| !r.is_empty())
            && reference.contains(external)
        {
            confidence += 0.4;
            reasons.push("external reference in description".to_owned());
        }
        let contact = pool.contact(text(doc, "contactId"));
        if let (Some(iban), Some(contact_iban)) = (
            line.filled("counterpartyIban"),
            contact
                .and_then(|c| c.2.as_deref())
                .filter(|i| !i.is_empty()),
        ) && contact_iban == iban
        {
            confidence += 0.3;
            reasons.push(format!(
                "counterparty IBAN matches {}",
                if invoice { "contact" } else { "vendor" }
            ));
        }
        let contact_name = text(doc, "contactName")
            .map(str::to_owned)
            .or_else(|| contact.and_then(|c| c.1.clone()));
        if let Some((boost, reason)) = name_match(line, contact_name.as_deref()) {
            confidence += boost;
            reasons.push(format!(
                "{reason} the {}",
                if invoice { "customer" } else { "vendor" }
            ));
        }
        if let Some((boost, reason)) = payment_window(
            line.text("date"),
            text(doc, "issueDate"),
            text(doc, "dueDate"),
        ) {
            confidence += boost;
            reasons.push(reason.to_owned());
        }
        if confidence > 0.0 {
            let number = text(
                doc,
                if invoice {
                    "invoiceNumber"
                } else {
                    "billNumber"
                },
            )
            .map(str::to_owned);
            let amount = text(doc, "balanceDue")
                .filter(|v| !v.is_empty())
                .unwrap_or("0")
                .to_owned();
            out.push(suggestion(
                if invoice { "invoice" } else { "bill" },
                text(doc, "id").unwrap_or_default(),
                number,
                contact_name,
                amount,
                confidence,
                reasons,
            ));
        }
    }
    out
}

/// `normalizeCheckNumber`: no spaces or leading zeros, lower-case.
fn normalize_check(value: Option<&str>) -> String {
    let compact: String = value
        .unwrap_or_default()
        .chars()
        .filter(|c| !crate::jurisdictions::is_js_space(*c))
        .collect();
    let zeros = compact.bytes().take_while(|b| *b == b'0').count();
    let drop = if zeros == 0 {
        0
    } else if compact
        .as_bytes()
        .get(zeros)
        .is_some_and(u8::is_ascii_digit)
    {
        zeros
    } else {
        zeros - 1
    };
    compact[drop..].to_lowercase()
}

fn match_payments(
    pool: &Candidates,
    line: &Line<'_>,
    abs_amount: f64,
    received: bool,
) -> Vec<Suggestion> {
    let Some(entity) = line.filled("entityId") else {
        return Vec::new();
    };
    let check = normalize_check(line.text("checkNumber"));
    let direction = if received { "received" } else { "sent" };
    let mut out = Vec::new();
    for payment in &pool.payments {
        if text(payment, "type") != Some(direction) || text(payment, "entityId") != Some(entity) {
            continue;
        }
        if !pool.in_line_currency(line, payment) {
            continue;
        }
        let bank_amount = payment_net_amount(payment);
        let withheld = parse_float(text(payment, "backupWithholdingAmount").unwrap_or("0")) > 0.0;
        let amount_matches = (bank_amount - abs_amount).abs() < 0.01;
        let check_matches =
            !check.is_empty() && normalize_check(text(payment, "checkNumber")) == check;
        if !amount_matches && !check_matches {
            continue;
        }
        let mut reasons = Vec::new();
        let mut confidence = 0.0;
        if amount_matches {
            confidence += 0.4;
            reasons.push(
                if withheld {
                    "exact amount match after backup withholding"
                } else {
                    "exact amount match"
                }
                .to_owned(),
            );
        }
        if check_matches {
            confidence += if amount_matches { 0.5 } else { 0.3 };
            reasons.push(
                if amount_matches {
                    "check number matches"
                } else {
                    "check number matches but the amount differs"
                }
                .to_owned(),
            );
        }
        let contact_name = pool
            .contact(text(payment, "contactId"))
            .and_then(|c| c.1.clone());
        if let Some((boost, reason)) = name_match(line, contact_name.as_deref()) {
            confidence += boost;
            reasons.push(format!("{reason} the payment's contact"));
        }
        if let (Some(date), Some(paid)) = (line.filled("date"), text(payment, "date")) {
            let gap = days_apart(date, paid);
            if gap <= 30 {
                confidence += 0.1;
                reasons.push("dates within 30 days".to_owned());
            } else if gap > 90 {
                confidence -= 0.1;
            }
        }
        if !check_matches {
            confidence = f64::min(confidence, 0.75);
        }
        if confidence > 0.0 {
            let number = owned(payment, "checkNumber").or_else(|| owned(payment, "reference"));
            out.push(suggestion(
                "payment",
                text(payment, "id").unwrap_or_default(),
                number,
                contact_name,
                to_fixed(bank_amount, 2),
                confidence,
                reasons,
            ));
        }
    }
    out
}

fn match_deposits(pool: &Candidates, line: &Line<'_>, abs_amount: f64) -> Vec<Suggestion> {
    let (Some(entity), Some(account)) = (line.filled("entityId"), line.filled("bankAccountId"))
    else {
        return Vec::new();
    };
    pool.deposits
        .iter()
        .filter(|d| {
            text(d, "entityId") == Some(entity)
                && text(d, "bankAccountId") == Some(account)
                && (parse_amount(d, "amount") - abs_amount).abs() < 0.01
        })
        .map(|deposit| {
            let mut reasons = vec!["deposit total matches".to_owned()];
            let mut confidence = 0.6;
            if let (Some(date), Some(made)) = (line.filled("date"), text(deposit, "date"))
                && days_apart(date, made) <= 7
            {
                confidence += 0.15;
                reasons.push("deposit dated within a week".to_owned());
            }
            suggestion(
                "deposit",
                text(deposit, "id").unwrap_or_default(),
                owned(deposit, "memo"),
                None,
                text(deposit, "amount").unwrap_or_default().to_owned(),
                confidence,
                reasons,
            )
        })
        .collect()
}

/// `matchRule(pool, transaction)`: the highest-priority reconciliation rule
/// that matches the line, as a suggestion to categorize it.
fn match_rule(pool: &Candidates, line: &Line<'_>) -> Option<Suggestion> {
    let rule = find_matching_rule(line.0, &pool.rules)?;
    let category = action(rule, "categoryAccountId").filter(|a| !a.is_empty())?;
    let amount = parse_float(line.filled("amount").unwrap_or("0")).abs();
    Some(Suggestion {
        category_account_id: Some(category.to_owned()),
        ..suggestion(
            "rule",
            text(rule, "id").unwrap_or_default(),
            owned(rule, "name"),
            None,
            to_fixed(amount, 2),
            0.7,
            vec!["reconciliation rule matches".to_owned()],
        )
    })
}

/// `findMatches(db, schema, transaction, candidates)`: the suggestions for
/// a line, most confident first; `pool` matches many lines against one
/// load.
pub async fn find_matches(
    db: &PgPool,
    line: &Value,
    pool: Option<&Candidates>,
) -> Result<Vec<Suggestion>, DbErr> {
    let line = Line(line);
    let amount = parse_float(line.filled("amount").unwrap_or("0"));
    if amount == 0.0 || amount.is_nan() {
        return Ok(Vec::new());
    }
    let abs_amount = amount.abs();
    let loaded;
    let pool = if let Some(pool) = pool {
        pool
    } else {
        loaded = load_candidates(
            db,
            line.text("entityId"),
            line.text("bankAccountId"),
            Some(abs_amount),
            line.text("checkNumber"),
        )
        .await?;
        &loaded
    };
    let mut suggestions = if amount > 0.0 {
        let mut out = match_documents(pool, abs_amount, &line, true);
        out.extend(match_payments(pool, &line, abs_amount, true));
        out.extend(match_deposits(pool, &line, abs_amount));
        out
    } else {
        let mut out = match_documents(pool, abs_amount, &line, false);
        out.extend(match_payments(pool, &line, abs_amount, false));
        out
    };
    suggestions.extend(match_rule(pool, &line));
    suggestions.sort_by(|a, b| {
        b.confidence
            .partial_cmp(&a.confidence)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    Ok(suggestions)
}

// ── Tying a line to the books ───────────────────────────────────────────────

/// What a match recorded or linked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Matched {
    pub id: String,
    pub journal_entry_id: Option<String>,
}

/// A document lookup: id, entity, contact, open balance (as Postgres prints
/// it, `balance_due::text`).
type DocumentRow = (String, Option<String>, Option<String>, Option<String>);

/// The live invoice (or bill) `id` as a [`DocumentRow`].
async fn document_row(db: &PgPool, invoice: bool, id: &str) -> Result<Option<DocumentRow>, DbErr> {
    use sea_orm::ExprTrait as _;
    let db = &orm(db);
    if invoice {
        invoices::Entity::find()
            .select_only()
            .columns([
                invoices::Column::Id,
                invoices::Column::EntityId,
                invoices::Column::ContactId,
            ])
            .column_as(
                Expr::col(invoices::Column::BalanceDue).cast_as("text"),
                "balance_due",
            )
            .filter(invoices::Column::Id.eq(id))
            .filter(invoices::Column::DeletedAt.is_null())
            .into_tuple()
            .one(db)
            .await
    } else {
        bills::Entity::find()
            .select_only()
            .columns([
                bills::Column::Id,
                bills::Column::EntityId,
                bills::Column::ContactId,
            ])
            .column_as(
                Expr::col(bills::Column::BalanceDue).cast_as("text"),
                "balance_due",
            )
            .filter(bills::Column::Id.eq(id))
            .filter(bills::Column::DeletedAt.is_null())
            .into_tuple()
            .one(db)
            .await
    }
}

/// The oldest payment of the document not yet tied to a bank line or deposit
/// that moved `paid` through the bank (the net of any backup withholding).
/// The line's bank account: its currency (outer `None` when the account is
/// gone) and the ledger account it sits on.
async fn line_bank(
    db: &PgPool,
    txn: &Value,
) -> Result<(Option<Option<String>>, Option<String>), DbErr> {
    let bank: Option<(Option<String>, Option<String>)> = bank_accounts::Entity::find()
        .select_only()
        .columns([
            bank_accounts::Column::Currency,
            bank_accounts::Column::LedgerAccountId,
        ])
        .filter(bank_accounts::Column::Id.eq(text(txn, "bankAccountId")))
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(match bank {
        Some((currency, ledger)) => (Some(currency), ledger),
        None => (None, None),
    })
}

/// The currency a bank line's amount is in: its bank account's, else the
/// entity's own.
pub async fn line_currency(db: &PgPool, txn: &Value) -> Result<String, DbErr> {
    let (currency, _) = line_bank(db, txn).await?;
    currency_or_base(db, txn, currency.flatten()).await
}

async fn currency_or_base(
    db: &PgPool,
    txn: &Value,
    account: Option<String>,
) -> Result<String, DbErr> {
    match account.filter(|c| !c.is_empty()) {
        Some(currency) => Ok(currency),
        None => resolve_entity_base_currency(db, text(txn, "entityId").unwrap_or_default()).await,
    }
}

/// `findUnlinkedBankPayment`: a payment recorded by hand for the document that
/// this bank line is the proof of: not linked to a line or a deposit yet, not
/// a voided check, the same net amount, and the money went through this
/// line's bank (the payment names this bank account and its journal entry
/// booked the bank's ledger account). A check or cash receipt waiting in
/// Undeposited Funds, a payment posted to a cash account or to another bank is
/// never reused: linking it would leave the bank's ledger account without the
/// money.
async fn unlinked_payment_for(
    db: &PgPool,
    txn: &Value,
    invoice: bool,
    document_id: &str,
    paid: f64,
    ledger_account_id: Option<&str>,
) -> Result<Option<String>, DbErr> {
    let Some(ledger_account_id) = ledger_account_id else {
        return Ok(None);
    };
    // `(case when type = 'received' then invoice_id else bill_id end) = $3`
    let document = if invoice {
        payments::Column::InvoiceId.eq(document_id)
    } else {
        payments::Column::BillId.eq(document_id)
    };
    let candidates = rows(
        db,
        payments::Entity::find()
            .filter(
                Condition::all()
                    .add(payments::Column::EntityId.eq(text(txn, "entityId")))
                    .add(payments::Column::BankAccountId.eq(text(txn, "bankAccountId")))
                    .add(payments::Column::DeletedAt.is_null())
                    .add(payments::Column::BankTransactionId.is_null())
                    .add(payments::Column::DepositId.is_null())
                    .add(payments::Column::Type.eq(if invoice { "received" } else { "sent" }))
                    .add(document)
                    .add(
                        Condition::any()
                            .add(payments::Column::CheckStatus.is_null())
                            .add(payments::Column::CheckStatus.ne("voided")),
                    ),
            )
            .order_by_asc(payments::Column::Date)
            .order_by_asc(payments::Column::CreatedAt),
    )
    .await?;
    for payment in candidates {
        if (payment_net_amount(&payment) - paid).abs() >= 0.005 {
            continue;
        }
        let Some(entry_id) = text(&payment, "journalEntryId") else {
            continue;
        };
        let bank_line: Option<String> = journal_lines::Entity::find()
            .select_only()
            .column(journal_lines::Column::Id)
            .filter(journal_lines::Column::JournalEntryId.eq(entry_id))
            .filter(journal_lines::Column::AccountId.eq(ledger_account_id))
            .filter(journal_lines::Column::DeletedAt.is_null())
            .into_tuple()
            .one(&orm(db))
            .await?;
        if bank_line.is_some() {
            return Ok(text(&payment, "id").map(str::to_owned));
        }
    }
    Ok(None)
}

/// What booking a bank line a second time answers.
pub(crate) const LINE_TAKEN: &str = "Transaction is already reconciled or excluded";

/// Locks the bank line inside the transaction that books it, and refuses when
/// another request booked it since it was read: two people (or a match by
/// hand and the automatic one) would otherwise book the same money twice.
pub(crate) async fn claim_line(conn: &OrmConn<'_>, id: &str) -> Result<(), DbErr> {
    use bank_transactions::Column as Line;
    let free: Option<String> = bank_transactions::Entity::find_by_id(id.to_owned())
        .select_only()
        .column(Line::Id)
        .filter(
            Condition::any().add(Line::Status.eq("unreconciled")).add(
                // Catching up books imported lines that have no entry yet.
                Condition::all()
                    .add(Line::JournalEntryId.is_null())
                    .add(Line::ReconciledPaymentId.is_null()),
            ),
        )
        .lock_exclusive()
        .into_tuple()
        .one(conn)
        .await?;
    free.map(drop).ok_or_else(|| refused(LINE_TAKEN))
}

/// [`claim_line`] as the first thing an entry writes.
pub(crate) fn claim_line_first(id: String) -> AlsoWrite {
    Box::new(move |conn, _posted| {
        Box::pin(async move { claim_line(&OrmConn::new(conn), &id).await })
    })
}

/// `reconcileBankTransactionToDocument`: a new payment (money in against
/// an invoice, out against a bill), posted, settling the document and the
/// line in one go. (`!(amount > 0)` keeps JavaScript's NaN handling.)
#[allow(clippy::neg_cmp_op_on_partial_ord)]
pub async fn reconcile_to_document(
    db: &PgPool,
    http: Option<&OutboundHttp>,
    txn: &Value,
    invoice: bool,
    document_id: &str,
    reconciliation_type: Option<&str>,
    user_id: Option<String>,
) -> Result<Matched, PostError> {
    if text(txn, "status") != Some("unreconciled") {
        return Err(posting("Transaction is already reconciled or excluded"));
    }
    let amount = parse_float(text(txn, "amount").unwrap_or("0"));
    if invoice && !(amount > 0.0) {
        return Err(posting("Only money coming in can be matched to an invoice"));
    }
    if !invoice && !(amount < 0.0) {
        return Err(posting("Only money going out can be matched to a bill"));
    }
    let doc = document_row(db, invoice, document_id).await?;
    let Some((doc_id, doc_entity, contact_id, balance_due)) = doc else {
        return Err(posting(if invoice {
            "Invoice not found"
        } else {
            "Bill not found"
        }));
    };
    if doc_entity.as_deref() != text(txn, "entityId") {
        return Err(posting(format!(
            "Linked {} belongs to a different accounting entity",
            if invoice { "invoice" } else { "bill" }
        )));
    }
    let (currency, ledger_account_id) = line_bank(db, txn).await?;
    let currency = currency_or_base(db, txn, currency.flatten()).await?;
    let paid = round_money(amount.abs());

    // The document may already be paid by a payment recorded by hand before
    // the line arrived. Posting the line as a new payment would book the bank
    // twice, so link that payment to the line instead (the same as matching
    // the line to the payment).
    if let Some(payment_id) = unlinked_payment_for(
        db,
        txn,
        invoice,
        &doc_id,
        paid,
        ledger_account_id.as_deref(),
    )
    .await?
    {
        return reconcile_to_payment(db, txn, &payment_id).await;
    }

    // Anything above the open balance stays on the contact as an unapplied credit.
    let allocated = round_money(f64::min(
        paid,
        parse_float(balance_due.as_deref().unwrap_or("0")),
    ));
    let check_number = owned(txn, "checkNumber");
    let has_check = check_number.as_deref().is_some_and(|c| !c.is_empty());
    let result = record_payment(
        db,
        http,
        RecordPaymentInput {
            entity_id: text(txn, "entityId").unwrap_or_default().to_owned(),
            received: invoice,
            amount: paid,
            currency: Some(currency),
            date: text(txn, "date").unwrap_or_default().to_owned(),
            payment_method: Some(if has_check { "check" } else { "bank_transfer" }.to_owned()),
            check_number: check_number.clone(),
            check_status: (!invoice && has_check).then(|| "cleared".to_owned()),
            reference: owned(txn, "reference")
                .or_else(|| owned(txn, "endToEndId"))
                .or_else(|| owned(txn, "description")),
            contact_id,
            bank_account_id: owned(txn, "bankAccountId"),
            bank_transaction_id: owned(txn, "id"),
            deposit_to: Some("bank".to_owned()),
            reconciliation_type: Some(reconciliation_type.unwrap_or("manual").to_owned()),
            allocations: if allocated > 0.0 {
                vec![AllocationInput {
                    invoice_id: invoice.then(|| doc_id.clone()),
                    bill_id: (!invoice).then(|| doc_id.clone()),
                    amount: allocated,
                }]
            } else {
                Vec::new()
            },
            user_id,
            ..RecordPaymentInput::default()
        },
    )
    .await?;
    Ok(Matched {
        id: result.payment_id,
        journal_entry_id: result.journal_entry_id,
    })
}

/// `reconcileBankTransactionToPayment`: tie a line to a payment recorded
/// before it arrived; only links (a printed check becomes cleared).
#[allow(clippy::neg_cmp_op_on_partial_ord)]
#[allow(clippy::too_many_lines)]
pub async fn reconcile_to_payment(
    db: &PgPool,
    txn: &Value,
    payment_id: &str,
) -> Result<Matched, PostError> {
    if text(txn, "status") != Some("unreconciled") {
        return Err(posting("Transaction is already reconciled or excluded"));
    }
    let payment = row(
        db,
        payments::Entity::find_by_id(payment_id.to_owned())
            .filter(payments::Column::DeletedAt.is_null()),
    )
    .await?;
    let Some(payment) = payment else {
        return Err(posting("Payment not found"));
    };
    if text(&payment, "entityId") != text(txn, "entityId") {
        return Err(posting(
            "The payment belongs to a different accounting entity",
        ));
    }
    if text(&payment, "bankTransactionId").is_some_and(|v| !v.is_empty()) {
        return Err(posting("This payment is already matched to a bank line"));
    }
    if text(&payment, "depositId").is_some_and(|v| !v.is_empty()) {
        return Err(posting(
            "This payment is part of a bank deposit. Match the deposit to the bank line instead.",
        ));
    }
    let amount = parse_float(text(txn, "amount").unwrap_or("0"));
    let received = text(&payment, "type") == Some("received");
    if if received {
        !(amount > 0.0)
    } else {
        !(amount < 0.0)
    } {
        return Err(posting(if received {
            "Only money coming in can be matched to a payment received"
        } else {
            "Only money going out can be matched to a payment sent"
        }));
    }
    let bank_amount = payment_net_amount(&payment);
    if (round_money(amount.abs()) - bank_amount).abs() >= 0.005 {
        let withheld = parse_float(text(&payment, "backupWithholdingAmount").unwrap_or("0"));
        let gross = parse_float(text(&payment, "amount").unwrap_or_default());
        return Err(posting(if withheld > 0.0 {
            format!(
                "The payment is for {} ({} less {} backup withholding) but the bank line is {}.",
                to_fixed(bank_amount, 2),
                to_fixed(gross, 2),
                to_fixed(withheld, 2),
                to_fixed(amount.abs(), 2)
            )
        } else {
            format!(
                "The payment is for {} but the bank line is {}.",
                to_fixed(bank_amount, 2),
                to_fixed(amount.abs(), 2)
            )
        }));
    }
    let (_, stamp) = now_both();
    let clears_check = text(&payment, "paymentMethod") == Some("check")
        && text(&payment, "checkStatus") == Some("printed");
    let mut tx = db.begin().await?;
    {
        use bank_transactions::Column as Line;
        let conn = OrmConn::new(&mut tx);
        let line = bank_transactions::Entity::update_many()
            .col_expr(Line::Status, Expr::val("reconciled"))
            .col_expr(Line::ReconciliationType, Expr::val(PAYMENT_LINK))
            .col_expr(Line::ReconciledPaymentId, Expr::val(text(&payment, "id")))
            .col_expr(
                Line::ReconciledInvoiceId,
                Expr::val(text(&payment, "invoiceId")),
            )
            .col_expr(Line::ReconciledBillId, Expr::val(text(&payment, "billId")))
            .col_expr(
                Line::JournalEntryId,
                Expr::val(text(&payment, "journalEntryId")),
            )
            .col_expr(Line::ContactId, Expr::val(text(&payment, "contactId")))
            .col_expr(Line::UpdatedAt, Expr::val(stamp))
            .filter(Line::Id.eq(text(txn, "id")))
            .filter(Line::Status.eq("unreconciled"))
            .exec(&conn)
            .await?;
        if line.rows_affected == 0 {
            return Err(posting(LINE_TAKEN));
        }
        let mut linked = payments::Entity::update_many().col_expr(
            payments::Column::BankTransactionId,
            Expr::val(text(txn, "id")),
        );
        if clears_check {
            linked = linked.col_expr(payments::Column::CheckStatus, Expr::val("cleared"));
        }
        let linked = linked
            .col_expr(payments::Column::UpdatedAt, Expr::val(stamp))
            .filter(payments::Column::Id.eq(text(&payment, "id")))
            .filter(payments::Column::BankTransactionId.is_null())
            .exec(&conn)
            .await?;
        if linked.rows_affected == 0 {
            return Err(posting("This payment is already matched to a bank line"));
        }
    }
    tx.commit().await?;
    Ok(Matched {
        id: text(&payment, "id").unwrap_or_default().to_owned(),
        journal_entry_id: owned(&payment, "journalEntryId"),
    })
}

/// `reconcileBankTransactionToDeposit`: tie an incoming line to the bank
/// deposit it came from; only links.
#[allow(clippy::neg_cmp_op_on_partial_ord)]
pub async fn reconcile_to_deposit(
    db: &PgPool,
    txn: &Value,
    deposit_id: &str,
) -> Result<Matched, PostError> {
    if text(txn, "status") != Some("unreconciled") {
        return Err(posting("Transaction is already reconciled or excluded"));
    }
    let amount = parse_float(text(txn, "amount").unwrap_or("0"));
    if !(amount > 0.0) {
        return Err(posting("Only money coming in can be matched to a deposit"));
    }
    let deposit = row(
        db,
        bank_deposits::Entity::find_by_id(deposit_id.to_owned())
            .filter(bank_deposits::Column::DeletedAt.is_null()),
    )
    .await?;
    let Some(deposit) = deposit else {
        return Err(posting("Deposit not found"));
    };
    if text(&deposit, "entityId") != text(txn, "entityId") {
        return Err(posting(
            "The deposit belongs to a different accounting entity",
        ));
    }
    if text(&deposit, "status") != Some("posted") {
        return Err(posting("This deposit has been voided"));
    }
    if text(&deposit, "bankTransactionId").is_some_and(|v| !v.is_empty()) {
        return Err(posting("This deposit is already matched to a bank line"));
    }
    if text(&deposit, "bankAccountId") != text(txn, "bankAccountId") {
        return Err(posting(
            "The deposit was made to a different bank account than the bank line",
        ));
    }
    let deposit_amount = parse_float(text(&deposit, "amount").unwrap_or_default());
    if (round_money(amount) - round_money(deposit_amount)).abs() >= 0.005 {
        return Err(posting(format!(
            "The deposit is for {} but the bank line is {}.",
            to_fixed(deposit_amount, 2),
            to_fixed(amount, 2)
        )));
    }
    let (_, stamp) = now_both();
    let mut tx = db.begin().await?;
    {
        use bank_transactions::Column as Line;
        let conn = OrmConn::new(&mut tx);
        let line = bank_transactions::Entity::update_many()
            .col_expr(Line::Status, Expr::val("reconciled"))
            .col_expr(Line::ReconciliationType, Expr::val(DEPOSIT_LINK))
            .col_expr(Line::DepositId, Expr::val(text(&deposit, "id")))
            .col_expr(
                Line::JournalEntryId,
                Expr::val(text(&deposit, "journalEntryId")),
            )
            .col_expr(Line::UpdatedAt, Expr::val(stamp))
            .filter(Line::Id.eq(text(txn, "id")))
            .filter(Line::Status.eq("unreconciled"))
            .exec(&conn)
            .await?;
        if line.rows_affected == 0 {
            return Err(posting(LINE_TAKEN));
        }
        let linked = bank_deposits::Entity::update_many()
            .col_expr(
                bank_deposits::Column::BankTransactionId,
                Expr::val(text(txn, "id")),
            )
            .col_expr(bank_deposits::Column::UpdatedAt, Expr::val(stamp))
            .filter(bank_deposits::Column::Id.eq(text(&deposit, "id")))
            .filter(bank_deposits::Column::BankTransactionId.is_null())
            .exec(&conn)
            .await?;
        if linked.rows_affected == 0 {
            return Err(posting("This deposit is already matched to a bank line"));
        }
    }
    tx.commit().await?;
    Ok(Matched {
        id: text(&deposit, "id").unwrap_or_default().to_owned(),
        journal_entry_id: owned(&deposit, "journalEntryId"),
    })
}

// ── Several documents, either way round (Rust only) ─────────────────────────

/// How well a bank line fits one open document: the signals of
/// [`find_matches`] (amount, the number in the reference, the IBAN, the
/// name, the payment window), but any amount still counts, so a partial
/// payment is listed too. Used from both sides: the documents a line could
/// settle, and the lines that could have paid a document. `contact` is the
/// document's contact (name, IBAN).
pub fn score_line_for_document(
    line: &Value,
    doc: &Value,
    invoice: bool,
    contact: Option<(&str, Option<&str>)>,
) -> (f64, Vec<String>) {
    let line = Line(line);
    let abs_amount = parse_float(line.filled("amount").unwrap_or("0")).abs();
    let mut confidence = 0.0;
    let mut reasons: Vec<String> = Vec::new();
    if abs_amount > 0.0
        && let Some((score, reason)) = score_amount(parse_amount(doc, "balanceDue"), abs_amount)
    {
        confidence += score;
        reasons.push(reason.to_owned());
    }
    let reference = line
        .filled("reference")
        .or_else(|| line.filled("description"))
        .unwrap_or_default();
    if invoice {
        let number = text(doc, "invoiceNumber").filter(|n| !n.is_empty());
        if let Some(number) = number
            && reference.contains(number)
        {
            confidence += 0.4;
            reasons.push("invoice number in reference".to_owned());
        }
        if let (Some(e2e), Some(number)) = (line.filled("endToEndId"), number)
            && e2e.contains(number)
        {
            confidence += 0.3;
            reasons.push("invoice number in end-to-end ID".to_owned());
        }
    } else if let Some(external) = text(doc, "externalReference").filter(|r| !r.is_empty())
        && reference.contains(external)
    {
        confidence += 0.4;
        reasons.push("external reference in description".to_owned());
    }
    if let (Some(iban), Some(contact_iban)) = (
        line.filled("counterpartyIban"),
        contact.and_then(|c| c.1).filter(|i| !i.is_empty()),
    ) && contact_iban == iban
    {
        confidence += 0.3;
        reasons.push(format!(
            "counterparty IBAN matches {}",
            if invoice { "contact" } else { "vendor" }
        ));
    }
    let contact_name = text(doc, "contactName")
        .filter(|n| !n.is_empty())
        .or_else(|| contact.map(|c| c.0));
    if let Some((boost, reason)) = name_match(&line, contact_name) {
        confidence += boost;
        reasons.push(format!(
            "{reason} the {}",
            if invoice { "customer" } else { "vendor" }
        ));
    }
    if let Some((boost, reason)) = payment_window(
        line.text("date"),
        text(doc, "issueDate"),
        text(doc, "dueDate"),
    ) {
        confidence += boost;
        reasons.push(reason.to_owned());
    }
    (confidence.clamp(0.0, 1.0), reasons)
}

/// One document a bank line settles in [`reconcile_to_documents`]: an
/// invoice (a credit note too, refunded by money going out) or a bill, and
/// the part of the line it takes, in the line's currency.
#[derive(Debug, Clone, PartialEq)]
pub struct DocumentShare {
    pub invoice: bool,
    pub id: String,
    pub amount: f64,
}

/// Where [`reconcile_to_documents`] books the gap between a line and its
/// documents: an account (bank costs, a payment discount, rounding) and the
/// journal line's description.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct DifferenceAccount {
    pub account_id: String,
    pub description: Option<String>,
}

/// Tie a line to one or more documents as one payment (money in against
/// invoices; out against bills, or refunding credit notes), posted, settling
/// the documents and the line in one go.
///
/// When the documents take more than the line, the gap goes to `difference`
/// (refused without one); when they take less, the rest goes to `difference`
/// or, without one, stays on the contact as an unapplied credit. One document
/// for exactly the line links a payment recorded by hand before the line
/// arrived, as [`reconcile_to_document`] does.
pub async fn reconcile_to_documents(
    db: &PgPool,
    http: Option<&OutboundHttp>,
    txn: &Value,
    documents: &[DocumentShare],
    difference: Option<DifferenceAccount>,
    user_id: Option<String>,
) -> Result<Matched, PostError> {
    if text(txn, "status") != Some("unreconciled") {
        return Err(posting("Transaction is already reconciled or excluded"));
    }
    let amount = parse_float(text(txn, "amount").unwrap_or("0"));
    if amount == 0.0 || amount.is_nan() {
        return Err(posting("A bank line without an amount can't be matched"));
    }
    if documents.is_empty() {
        return Err(posting("Pick at least one invoice or bill"));
    }
    let received = amount > 0.0;
    let paid = round_money(amount.abs());
    let mut allocated = 0.0;
    for share in documents {
        if share.amount.is_nan() || round_money(share.amount) <= 0.0 {
            return Err(posting("Every amount must be greater than zero"));
        }
        allocated = round_money(allocated + round_money(share.amount));
    }
    let gap = round_money(allocated - paid);
    let difference = match difference.filter(|d| !d.account_id.is_empty()) {
        Some(account) if gap.abs() >= 0.01 => Some(PaymentDifference {
            account_id: account.account_id,
            amount: gap,
            description: account.description,
        }),
        _ => None,
    };
    if difference.is_none() && gap >= 0.01 {
        return Err(posting(format!(
            "The documents add up to {} but the bank line is {}. Lower an amount or book the difference to an account.",
            to_fixed(allocated, 2),
            to_fixed(paid, 2)
        )));
    }
    let (currency, ledger_account_id) = line_bank(db, txn).await?;
    let currency = currency_or_base(db, txn, currency.flatten()).await?;
    // A payment recorded by hand for exactly this line is linked, not booked twice.
    if let [share] = documents
        && difference.is_none()
        && gap.abs() < 0.01
        && let Some(payment_id) = unlinked_payment_for(
            db,
            txn,
            share.invoice,
            &share.id,
            paid,
            ledger_account_id.as_deref(),
        )
        .await?
    {
        return reconcile_to_payment(db, txn, &payment_id).await;
    }
    let check_number = owned(txn, "checkNumber");
    let has_check = check_number.as_deref().is_some_and(|c| !c.is_empty());
    let result = record_payment(
        db,
        http,
        RecordPaymentInput {
            entity_id: text(txn, "entityId").unwrap_or_default().to_owned(),
            received,
            amount: paid,
            currency: Some(currency),
            date: text(txn, "date").unwrap_or_default().to_owned(),
            payment_method: Some(if has_check { "check" } else { "bank_transfer" }.to_owned()),
            check_number: check_number.clone(),
            check_status: (!received && has_check).then(|| "cleared".to_owned()),
            reference: owned(txn, "reference")
                .or_else(|| owned(txn, "endToEndId"))
                .or_else(|| owned(txn, "description")),
            bank_account_id: owned(txn, "bankAccountId"),
            bank_transaction_id: owned(txn, "id"),
            deposit_to: Some("bank".to_owned()),
            reconciliation_type: Some("manual".to_owned()),
            allocations: documents
                .iter()
                .map(|share| AllocationInput {
                    invoice_id: share.invoice.then(|| share.id.clone()),
                    bill_id: (!share.invoice).then(|| share.id.clone()),
                    amount: round_money(share.amount),
                })
                .collect(),
            difference,
            user_id,
            ..RecordPaymentInput::default()
        },
    )
    .await?;
    Ok(Matched {
        id: result.payment_id,
        journal_entry_id: result.journal_entry_id,
    })
}

/// The columns `unreconcileBankTransaction` resets.
fn reset_values(stamp: &str) -> Map<String, Value> {
    let mut set = Map::new();
    set.insert("status".to_owned(), json!("unreconciled"));
    for key in [
        "reconciliationType",
        "reconciledInvoiceId",
        "reconciledBillId",
        "reconciledPaymentId",
        "journalEntryId",
        "categoryAccountId",
        "depositId",
    ] {
        set.insert(key.to_owned(), Value::Null);
    }
    set.insert("updatedAt".to_owned(), json!(stamp));
    set
}

/// `unreconcileBankTransaction`: void the payment the match created, reverse
/// the entry a categorization posted, or unlink a payment or deposit.
pub async fn unreconcile(
    db: &PgPool,
    txn: &Value,
    user_id: Option<String>,
) -> Result<(), PostError> {
    if text(txn, "status") == Some("unreconciled") {
        return Err(posting("Transaction is not reconciled"));
    }
    let (stamp, at) = now_both();
    let id = text(txn, "id").unwrap_or_default().to_owned();
    let reset = reset_values(&stamp);
    let kind = text(txn, "reconciliationType");
    let filled = |key: &str| text(txn, key).filter(|v| !v.is_empty());

    if kind == Some(PAYMENT_LINK)
        && let Some(payment_id) = filled("reconciledPaymentId")
    {
        let payment: Option<(String, Option<String>, Option<String>)> = payments::Entity::find()
            .select_only()
            .columns([
                payments::Column::Id,
                payments::Column::PaymentMethod,
                payments::Column::CheckStatus,
            ])
            .filter(payments::Column::Id.eq(payment_id))
            .into_tuple()
            .one(&orm(db))
            .await?;
        let mut tx = db.begin().await?;
        {
            let conn = OrmConn::new(&mut tx);
            BANK_TRANSACTIONS
                .patch_raw_on(&conn, &id, BANK_TRANSACTIONS.values(&reset), false)
                .await?;
            if let Some((payment, method, status)) = payment {
                let unclear =
                    method.as_deref() == Some("check") && status.as_deref() == Some("cleared");
                let mut unlinked = payments::Entity::update_many().col_expr(
                    payments::Column::BankTransactionId,
                    Expr::val(Option::<String>::None),
                );
                if unclear {
                    unlinked =
                        unlinked.col_expr(payments::Column::CheckStatus, Expr::val("printed"));
                }
                unlinked
                    .col_expr(payments::Column::UpdatedAt, Expr::val(at))
                    .filter(payments::Column::Id.eq(payment.as_str()))
                    .exec(&conn)
                    .await?;
            }
        }
        tx.commit().await?;
        return Ok(());
    }
    if kind == Some(DEPOSIT_LINK)
        && let Some(deposit_id) = filled("depositId")
    {
        let mut tx = db.begin().await?;
        {
            let conn = OrmConn::new(&mut tx);
            BANK_TRANSACTIONS
                .patch_raw_on(&conn, &id, BANK_TRANSACTIONS.values(&reset), false)
                .await?;
            bank_deposits::Entity::update_many()
                .col_expr(
                    bank_deposits::Column::BankTransactionId,
                    Expr::val(Option::<String>::None),
                )
                .col_expr(bank_deposits::Column::UpdatedAt, Expr::val(at))
                .filter(bank_deposits::Column::Id.eq(deposit_id))
                .exec(&conn)
                .await?;
        }
        tx.commit().await?;
        return Ok(());
    }
    if let Some(payment_id) = filled("reconciledPaymentId") {
        void_payment(db, payment_id, user_id, Some(stamp)).await?;
        return Ok(());
    }
    if let Some(entry_id) = filled("journalEntryId") {
        let description = format!("Undo bank line {}", text(txn, "description").unwrap_or(&id));
        reverse_journal_entry(
            db,
            ReverseArgs {
                entry_id: entry_id.to_owned(),
                date: stamp,
                created_by: user_id,
                description: Some(description),
                also_write: vec![update_with_entry(&BANK_TRANSACTIONS, id, reset, None)],
                ..ReverseArgs::default()
            },
        )
        .await?;
        return Ok(());
    }
    BANK_TRANSACTIONS
        .patch_raw(db, &id, BANK_TRANSACTIONS.values(&reset), false)
        .await?;
    Ok(())
}

// ── The automatic matcher ───────────────────────────────────────────────────

/// One line's outcome (`ReconciliationResult`).
#[derive(Debug, Clone)]
pub struct AutoResult {
    pub transaction_id: String,
    pub suggestions: Vec<Suggestion>,
    pub reconciled: Option<(&'static str, String)>,
}

impl AutoResult {
    pub fn to_json(&self) -> Value {
        let mut out = Map::new();
        out.insert("transactionId".to_owned(), json!(self.transaction_id));
        out.insert(
            "suggestions".to_owned(),
            Value::Array(self.suggestions.iter().map(Suggestion::to_json).collect()),
        );
        out.insert(
            "autoReconciled".to_owned(),
            json!(self.reconciled.is_some()),
        );
        if let Some((kind, id)) = &self.reconciled {
            out.insert("reconciledEntityType".to_owned(), json!(kind));
            out.insert("reconciledEntityId".to_owned(), json!(id));
        }
        Value::Object(out)
    }
}

/// `autoMatchDocument`: settle the line against its best invoice, bill or
/// payment match when that match is confident enough (0.8 or more). The
/// match it used, or `None` when there was none or it couldn't be posted.
async fn auto_match_document(
    db: &PgPool,
    http: Option<&OutboundHttp>,
    txn: &Value,
    best: Option<&Suggestion>,
    pool: &mut Candidates,
    user_id: Option<&str>,
) -> Option<(&'static str, String)> {
    let best = best.filter(|s| s.confidence >= 0.8)?;
    if !matches!(best.kind, "invoice" | "bill" | "payment") {
        return None;
    }
    let outcome = if best.kind == "payment" {
        reconcile_to_payment(db, txn, &best.entity_id).await
    } else {
        reconcile_to_document(
            db,
            http,
            txn,
            best.kind == "invoice",
            &best.entity_id,
            Some("auto"),
            user_id.map(str::to_owned),
        )
        .await
    };
    if let Err(error) = outcome {
        tracing::warn!(
            line = text(txn, "id").unwrap_or_default(),
            %error,
            "[auto-reconcile] left as a suggestion"
        );
        return None;
    }
    // What was just used can't match the next line.
    let used = |row: &Value| text(row, "id") != Some(best.entity_id.as_str());
    pool.invoices.retain(used);
    pool.bills.retain(used);
    pool.payments.retain(used);
    Some((best.kind, best.entity_id.clone()))
}

/// `autoApplyRule`: categorize the line with the reconciliation rule that
/// matched it, applying the rule's tax rate and contact, and count the
/// match. The rule suggestion it used, or `None`.
async fn auto_apply_rule(
    db: &PgPool,
    txn: &Value,
    suggestions: &[Suggestion],
    pool: &Candidates,
    user_id: Option<&str>,
) -> Option<(&'static str, String)> {
    let matched = suggestions.iter().find(|s| s.kind == "rule")?;
    let rule = pool
        .rules
        .iter()
        .find(|r| text(r, "id") == Some(matched.entity_id.as_str()))?;
    let category = matched.category_account_id.as_deref()?;
    let outcome = async {
        categorize(
            db,
            txn,
            Categorize {
                category_account_id: category,
                contact_id: action(rule, "contactId"),
                tax_rate_id: action(rule, "taxRateId"),
                auto: true,
                user_id,
            },
        )
        .await?;
        record_rule_match(db, &matched.entity_id).await?;
        Ok::<(), PostError>(())
    }
    .await;
    if let Err(error) = outcome {
        tracing::warn!(
            line = text(txn, "id").unwrap_or_default(),
            %error,
            "[auto-reconcile] rule left the line as a suggestion"
        );
        return None;
    }
    Some((matched.kind, matched.entity_id.clone()))
}

/// The most lines one run looks at.
const AUTO_RECONCILE_LINES: u64 = 1000;

/// `autoReconcileBatch(db, schema, bankAccountId, userId)`: match an
/// account's unreconciled lines, the ones that came in last first: lines
/// nothing matches stay unreconciled, and must not keep new ones out. An invoice, bill or payment
/// match at 0.8 or more is recorded, one that can't be posted stays a
/// suggestion; a line without one that a reconciliation rule matches is
/// categorized to the rule's account, and the rule's match count goes up.
///
/// Lines that arrive (`user_id` is `None`) are only booked by the tasks the
/// entity lets the assistant do alone (`crate::assistant`); the rest stay
/// suggestions. A person who runs it has said yes to all of it.
pub async fn auto_reconcile_batch(
    db: &PgPool,
    http: Option<&OutboundHttp>,
    bank_account_id: &str,
    user_id: Option<&str>,
) -> Result<(usize, Vec<AutoResult>), DbErr> {
    // A line a person took back is theirs: only a person's run looks at it.
    let theirs = match user_id {
        Some(_) => Condition::all(),
        None => Condition::any()
            .add(bank_transactions::Column::ReconciliationType.is_null())
            .add(bank_transactions::Column::ReconciliationType.ne(crate::bank_processing::UNDONE)),
    };
    let lines = rows(
        db,
        bank_transactions::Entity::find()
            .filter(bank_transactions::Column::BankAccountId.eq(bank_account_id))
            .filter(theirs)
            .filter(bank_transactions::Column::Status.eq("unreconciled"))
            .filter(bank_transactions::Column::DeletedAt.is_null())
            .order_by_desc(bank_transactions::Column::CreatedAt)
            .order_by_desc(bank_transactions::Column::Date)
            .order_by_desc(bank_transactions::Column::Id)
            .limit(AUTO_RECONCILE_LINES),
    )
    .await?;
    let mut results = Vec::new();
    let mut count = 0;
    let Some(first) = lines.first() else {
        return Ok((count, results));
    };
    let mut pool = load_candidates(
        db,
        text(first, "entityId"),
        Some(bank_account_id),
        None,
        None,
    )
    .await?;
    // What is certain without a document: a transfer to an own account, a
    // payment to the tax authority that names a VAT return.
    let context =
        match crate::bank_processing::auto_context(db, text(first, "entityId").unwrap_or_default())
            .await
        {
            Ok(context) => context,
            Err(error) => {
                tracing::warn!(%error, "[auto-reconcile] own accounts unknown, no transfers");
                crate::bank_processing::AutoContext::default()
            }
        };
    let settings = match user_id {
        Some(_) => AssistantSettings::default(),
        None => AssistantSettings::of(
            crate::entity_settings::load(db, text(first, "entityId").unwrap_or_default())
                .await?
                .as_ref(),
        ),
    };
    for txn in &lines {
        if settings.does_alone(Task::Transfers)
            && let Some(applied) =
                crate::bank_processing::auto_transfer(db, txn, &context, user_id).await
        {
            count += 1;
            results.push(AutoResult {
                transaction_id: text(txn, "id").unwrap_or_default().to_owned(),
                suggestions: Vec::new(),
                reconciled: Some(applied),
            });
            continue;
        }
        let suggestions = find_matches(db, txn, Some(&pool)).await?;
        let mut applied = None;
        if settings.does_alone(Task::MatchDocuments) {
            applied =
                auto_match_document(db, http, txn, suggestions.first(), &mut pool, user_id).await;
        }
        if applied.is_none() && settings.does_alone(Task::TaxPayments) {
            applied = crate::bank_processing::auto_tax_authority(db, txn, &context, user_id).await;
        }
        // A document that clearly fits but waits for a person's yes keeps the
        // line: a rule must not book it another way meanwhile.
        let waits_for_a_document = !settings.does_alone(Task::MatchDocuments)
            && suggestions.first().is_some_and(|best| {
                best.confidence >= 0.8 && matches!(best.kind, "invoice" | "bill" | "payment")
            });
        if applied.is_none() && !waits_for_a_document && settings.does_alone(Task::ApplyRules) {
            applied = auto_apply_rule(db, txn, &suggestions, &pool, user_id).await;
        }
        if applied.is_some() {
            count += 1;
        }
        results.push(AutoResult {
            transaction_id: text(txn, "id").unwrap_or_default().to_owned(),
            suggestions,
            reconciled: applied,
        });
    }
    Ok((count, results))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_compare_as_token_sets() {
        assert_eq!(
            name_tokens(Some("ACH CREDIT Acme & Sons, Inc. 2001"), true),
            vec!["acme", "sons"]
        );
        assert!(
            (name_similarity(Some("ACME CORP"), None, Some("Acme Corporation Inc")) - 1.0).abs()
                < f64::EPSILON
        );
        assert!(name_similarity(Some("ACME"), None, Some("Acme Roofing")) < 0.8);
        assert_eq!(
            name_similarity(
                None,
                Some("ACH CREDIT ACME CORP INV 2001"),
                Some("Acme Corp")
            ),
            0.9
        );
        assert_eq!(name_confidence(0.5), Some((0.15, "name partly matches")));
    }

    #[test]
    fn check_numbers_and_days() {
        assert_eq!(normalize_check(Some(" 001042 ")), "1042");
        assert_eq!(normalize_check(Some("000")), "0");
        assert_eq!(days_apart("2026-02-01T23:00:00.000Z", "2026-02-03"), 2);
    }
}
