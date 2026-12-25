//! The billing owners' emails (ADR BILL-014): dunning (a charge failed, with
//! a pay link; a reminder halfway through the grace period; the plan ended),
//! the notice before the renewal of a plan without a payment method, the
//! invoice of every paid charge (decision 5), the card trial's reminder
//! before its first charge and the notice that a workspace without a paid
//! plan will be deleted (ADR BILL-020, `crate::trial`), and the credit
//! wallet's alerts and failed auto top-ups (ADR BILL-018, `crate::wallet`), and the usage
//! meters' 80% and 100% warnings (ADR BILL-017, `crate::usage`). The binary sends them
//! as system mail through the EU MTA (`BillingMailer`); without a mailer a
//! dunning email is logged and skipped, and an invoice email waits for one.
//!
//! The billing owners are the workspace's billing email (Settings →
//! Business) and its organization admins.

use std::collections::BTreeSet;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, JoinType, QueryFilter, QuerySelect};
use serde::{Deserialize, Serialize};
use weldsuite_db::{PgPool, orm};
use weldsuite_ports::BoxFuture;
use weldsuite_schema::master::enums::MembershipStatus;
use weldsuite_schema::master::{user_workspaces, users};

use crate::{Language, Treatment};

/// Which email.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BillingMailKind {
    /// A charge failed: pay within the grace period.
    PaymentFailed,
    /// Halfway through the grace period, still unpaid.
    PaymentReminder,
    /// The grace period ran out: the workspace is on Free.
    PlanEnded,
    /// The plan renews soon and there is no payment method to charge: add
    /// one before the renewal (`ends_on`) to keep the plan.
    PaymentMethodNeeded,
}

impl BillingMailKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::PaymentFailed => "billing.payment-failed",
            Self::PaymentReminder => "billing.payment-reminder",
            Self::PlanEnded => "billing.plan-ended",
            Self::PaymentMethodNeeded => "billing.payment-method-needed",
        }
    }
}

/// One email to the billing owners.
#[derive(Debug, Clone)]
pub struct BillingMail {
    pub kind: BillingMailKind,
    pub workspace_id: String,
    pub workspace_name: String,
    pub recipients: Vec<String>,
    pub language: Language,
    pub plan_name: String,
    /// The open amount, formatted (`€ 123,45`).
    pub amount: Option<String>,
    pub pay_url: Option<String>,
    /// When the plan ends if unpaid (`14 november 2026`); for
    /// [`BillingMailKind::PaymentMethodNeeded`], the renewal.
    pub ends_on: Option<String>,
    /// The billing page.
    pub billing_url: String,
    /// No payment method on file: a failed charge and its reminder ask for
    /// one (paying the open amount saves it) instead of saying a payment was
    /// refused.
    pub no_method: bool,
    /// A paid plan is required (ADR BILL-020): the reminder and the notice
    /// before a renewal say the workspace is locked and deleted when the
    /// plan ends (`engine::end_subscription`), not moved to Free.
    /// Never set for private people, whose workspace does move to Free.
    pub paid_plan_required: bool,
}

/// The invoice of a paid charge, to the billing owners: sent once per
/// invoice, right after it is issued.
#[derive(Debug, Clone)]
pub struct InvoiceMail {
    pub workspace_id: String,
    pub workspace_name: String,
    pub recipients: Vec<String>,
    pub language: Language,
    /// The invoice number in the issuer's books (`INV-0001`).
    pub number: String,
    /// The invoice date, formatted (`19 november 2026`).
    pub date: String,
    /// What was paid, VAT included, formatted (`€ 90,75`).
    pub amount: String,
    pub treatment: Treatment,
    /// The VAT on it, formatted (`€ 15,75`).
    pub tax: String,
    /// Its rate without the sign, formatted (`21`, `25,5`).
    pub rate: String,
    /// The billing page, where the invoice opens.
    pub billing_url: String,
}

/// Which trial email (ADR BILL-020).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrialMailKind {
    /// The trial ends in `crate::trial::REMINDER_DAYS` days, and the card
    /// is charged then.
    Ending,
    /// The plan ended and a paid plan is required: the workspace is deleted
    /// on `date` unless someone chooses a plan.
    Deletion,
}

impl TrialMailKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ending => "billing.trial.ending",
            Self::Deletion => "billing.trial.deletion",
        }
    }
}

/// A trial email to the billing owners.
#[derive(Debug, Clone)]
pub struct TrialMail {
    pub kind: TrialMailKind,
    pub workspace_id: String,
    pub workspace_name: String,
    pub recipients: Vec<String>,
    pub language: Language,
    pub plan_name: String,
    /// [`TrialMailKind::Ending`]: the seats the first charge bills,
    /// formatted (`3`).
    pub seats: Option<String>,
    /// [`TrialMailKind::Ending`]: billed yearly; otherwise monthly.
    pub yearly: bool,
    /// [`TrialMailKind::Ending`]: the first charge, VAT included, formatted
    /// (`€ 90,75`).
    pub amount: Option<String>,
    /// [`TrialMailKind::Ending`]: when the trial ends and the card is
    /// charged; [`TrialMailKind::Deletion`]: when the workspace is deleted.
    /// Formatted (`24 december 2026`).
    pub date: String,
    /// [`TrialMailKind::Deletion`]: the plan ended during its trial.
    pub trial: bool,
    /// The billing page.
    pub billing_url: String,
}

/// Which email to a private person about their order (`crate::consumer`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConsumerMailKind {
    /// They ordered a plan, and its trial started.
    TrialStarted,
    /// They ordered and paid a plan.
    Subscribed,
    /// Their withdrawal was received.
    Withdrawn,
    /// They stopped a renewed yearly plan.
    Stopped,
    /// Their yearly plan renews in a month.
    Renewal,
    /// They ordered an extra on their plan, and it runs.
    ExtraOrdered,
    /// Their withdrawal from an extra was received; the plan goes on.
    ExtraWithdrawn,
}

impl ConsumerMailKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::TrialStarted => "billing.order.trial-started",
            Self::Subscribed => "billing.order.subscribed",
            Self::Withdrawn => "billing.order.withdrawn",
            Self::Stopped => "billing.order.stopped",
            Self::Renewal => "billing.order.renewal",
            Self::ExtraOrdered => "billing.order.extra-ordered",
            Self::ExtraWithdrawn => "billing.order.extra-withdrawn",
        }
    }
}

/// An email to a private person about their order. Kept as JSON on a charge
/// until someone takes it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsumerMail {
    pub kind: ConsumerMailKind,
    pub workspace_id: String,
    pub workspace_name: String,
    pub recipients: Vec<String>,
    pub language: Language,
    /// The plan, or the extra an email about one names.
    pub plan_name: String,
    /// Billed yearly; otherwise monthly.
    pub yearly: bool,
    /// The price of a period, VAT included; for a withdrawal or a stopped
    /// plan, what goes back (`None`: nothing was paid). Formatted.
    pub amount: Option<String>,
    /// An extra ordered: what was paid for the rest of the month, formatted.
    #[serde(default)]
    pub paid: Option<String>,
    /// When the plan was ordered, formatted.
    pub ordered_on: String,
    /// The first payment, the renewal, or the day the plan ended, formatted.
    pub date: String,
    /// The last day to withdraw from a new order, formatted.
    pub withdraw_until: Option<String>,
    /// The billing page.
    pub billing_url: String,
    /// Where a withdrawal can be emailed to.
    pub contact: String,
    /// The terms ordered under.
    pub terms_url: Option<String>,
    /// ISO: when it was written, which says when to give it up.
    pub written_at: String,
}

/// Which credit wallet email (ADR BILL-018).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WalletMailKind {
    /// Usage took the last credit: what costs credits stops.
    Empty,
    /// Usage took the last of the credits the plan includes this period.
    PlanUsed,
    /// An auto top-up couldn't be charged, so auto top-up is off.
    AutoTopUpFailed,
    /// The credits bought won't cover the monthly renewal of the
    /// workspace's phone numbers.
    NumbersRenewal,
}

impl WalletMailKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Empty => "billing.wallet.empty",
            Self::PlanUsed => "billing.wallet.plan-used",
            Self::AutoTopUpFailed => "billing.wallet.auto-top-up-failed",
            Self::NumbersRenewal => "billing.wallet.numbers-renewal",
        }
    }
}

/// A credit wallet email to the billing owners.
#[derive(Debug, Clone)]
pub struct WalletMail {
    pub kind: WalletMailKind,
    pub workspace_id: String,
    pub workspace_name: String,
    pub recipients: Vec<String>,
    pub language: Language,
    /// [`WalletMailKind::PlanUsed`]: when the plan's credits renew,
    /// [`WalletMailKind::NumbersRenewal`]: when the numbers do, formatted (`1 januari 2027`).
    pub renews_on: Option<String>,
    /// [`WalletMailKind::AutoTopUpFailed`]: the credits it tried to buy,
    /// [`WalletMailKind::NumbersRenewal`]: the credits the numbers need,
    /// formatted (`5.000`).
    pub credits: Option<String>,
    /// The billing page.
    pub billing_url: String,
}

/// A usage meter's warning to the billing owners (ADR BILL-017): it reached
/// 80% (`full` false) or 100% of what the plan includes this month.
#[derive(Debug, Clone)]
pub struct UsageMail {
    pub workspace_id: String,
    pub workspace_name: String,
    pub recipients: Vec<String>,
    pub language: Language,
    /// The meter's key (`emails`): the mailer names it in the language.
    pub meter: String,
    /// The allowance is used up; otherwise 80% of it is.
    pub full: bool,
    /// The plan stops at the allowance; otherwise use past it costs credits.
    pub stops: bool,
    /// Used this month, formatted (`800`).
    pub used: String,
    /// What the plan includes this month, formatted (`1.000`).
    pub allowance: String,
    /// When the allowance starts again, formatted (`1 januari 2027`).
    pub resets_on: String,
    /// The billing page, where the usage is listed.
    pub billing_url: String,
}

impl UsageMail {
    pub fn kind(&self) -> &'static str {
        if self.full {
            "billing.usage.full"
        } else {
            "billing.usage.near"
        }
    }
}

/// Sends billing emails (the binary's system mail).
pub trait BillingMailer: Send + Sync {
    fn send<'a>(&'a self, mail: &'a BillingMail) -> BoxFuture<'a, Result<(), String>>;

    /// Sends the invoice email to each recipient. `Err` only when none of
    /// them took it, so it can be tried again without anyone getting it
    /// twice; a recipient refused among others is the mailer's to log.
    fn send_invoice<'a>(&'a self, mail: &'a InvoiceMail) -> BoxFuture<'a, Result<(), String>>;

    /// Sends a credit wallet email to each recipient. `Err` only when none
    /// of them took it.
    fn send_wallet<'a>(&'a self, mail: &'a WalletMail) -> BoxFuture<'a, Result<(), String>>;

    /// Sends a usage meter's warning to each recipient. `Err` only when none
    /// of them took it.
    fn send_usage<'a>(&'a self, mail: &'a UsageMail) -> BoxFuture<'a, Result<(), String>>;

    /// Sends a trial email to each recipient. `Err` only when none of them
    /// took it.
    fn send_trial<'a>(&'a self, mail: &'a TrialMail) -> BoxFuture<'a, Result<(), String>>;

    /// Sends a private person's order email to each recipient. `Err` only
    /// when none of them took it.
    fn send_consumer<'a>(&'a self, mail: &'a ConsumerMail) -> BoxFuture<'a, Result<(), String>>;
}

/// The billing owners' addresses.
pub(crate) async fn recipients(
    master: &PgPool,
    workspace_id: &str,
    billing_email: Option<&str>,
) -> Result<Vec<String>, DbErr> {
    let admins: Vec<String> = user_workspaces::Entity::find()
        .select_only()
        .column(users::Column::Email)
        .join(
            JoinType::InnerJoin,
            user_workspaces::Entity::belongs_to(users::Entity)
                .from(user_workspaces::Column::UserId)
                .to(users::Column::Id)
                .into(),
        )
        .filter(user_workspaces::Column::WorkspaceId.eq(workspace_id))
        .filter(user_workspaces::Column::Status.eq(MembershipStatus::ACTIVE))
        .filter(user_workspaces::Column::Role.eq("org:admin"))
        .filter(users::Column::Email.is_not_null())
        .filter(users::Column::Email.ne(""))
        .into_tuple()
        .all(&orm(master))
        .await?;
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for email in billing_email.into_iter().map(str::to_owned).chain(admins) {
        let key = email.trim().to_ascii_lowercase();
        if key.contains('@') && seen.insert(key) {
            out.push(email.trim().to_owned());
        }
    }
    Ok(out)
}

/// `€ 1.234,56` (Dutch) or `€1,234.56` (English): the language's spacing and
/// separators (`rust/catalogs/i18n`, `format`).
pub(crate) fn money_text(cents: i64, currency: &str, language: Language) -> String {
    let symbol = if currency.eq_ignore_ascii_case("EUR") {
        "€"
    } else {
        currency
    };
    weldsuite_i18n::format::money(language.locale(), symbol, cents)
}

/// A VAT rate without the sign: `21`, `25,5` (Dutch) or `25.5` (English).
pub(crate) fn rate_text(rate_bps: u32, language: Language) -> String {
    let text = crate::vat::rate_text(rate_bps);
    let (_, decimal) = weldsuite_i18n::format::separators(language.locale());
    text.replace('.', decimal)
}

/// A number of credits: `5.000` (Dutch) or `5,000` (English).
pub(crate) fn credits_text(credits: i64, language: Language) -> String {
    count_text(credits, language)
}

/// A count: `1.000` (Dutch) or `1,000` (English).
pub(crate) fn count_text(count: i64, language: Language) -> String {
    weldsuite_i18n::format::integer(language.locale(), count)
}

/// `14 november 2026` / `14 November 2026`.
pub(crate) fn date_text(at: time::OffsetDateTime, language: Language) -> String {
    weldsuite_i18n::format::date_by(
        language.locale(),
        weldsuite_i18n::t(language.locale(), "billing.date"),
        at.year(),
        u8::from(at.month()),
        at.day(),
    )
}

/// Sends `mail` when a mailer is configured; a failure is logged.
pub(crate) async fn send(mailer: Option<&std::sync::Arc<dyn BillingMailer>>, mail: &BillingMail) {
    if mail.recipients.is_empty() {
        tracing::warn!(workspace = %mail.workspace_id, kind = mail.kind.as_str(), "billing: no billing owner to email");
        return;
    }
    let Some(mailer) = mailer else {
        tracing::warn!(workspace = %mail.workspace_id, kind = mail.kind.as_str(), "billing: no mailer, email skipped");
        return;
    };
    if let Err(error) = mailer.send(mail).await {
        tracing::error!(%error, workspace = %mail.workspace_id, kind = mail.kind.as_str(), "billing: email not sent");
    }
}

/// Sends a wallet email when a mailer is configured: `true` when someone
/// took it; a failure is logged.
pub(crate) async fn send_wallet(
    mailer: Option<&std::sync::Arc<dyn BillingMailer>>,
    mail: &WalletMail,
) -> bool {
    if mail.recipients.is_empty() {
        tracing::warn!(workspace = %mail.workspace_id, kind = mail.kind.as_str(), "billing: no billing owner to email");
        return false;
    }
    let Some(mailer) = mailer else {
        tracing::warn!(workspace = %mail.workspace_id, kind = mail.kind.as_str(), "billing: no mailer, email skipped");
        return false;
    };
    match mailer.send_wallet(mail).await {
        Ok(()) => true,
        Err(error) => {
            tracing::error!(%error, workspace = %mail.workspace_id, kind = mail.kind.as_str(), "billing: email not sent");
            false
        }
    }
}

/// Sends a usage warning when a mailer is configured: `true` when someone
/// took it; a failure is logged.
pub(crate) async fn send_usage(
    mailer: Option<&std::sync::Arc<dyn BillingMailer>>,
    mail: &UsageMail,
) -> bool {
    if mail.recipients.is_empty() {
        tracing::warn!(workspace = %mail.workspace_id, kind = mail.kind(), "billing: no billing owner to email");
        return false;
    }
    let Some(mailer) = mailer else {
        tracing::warn!(workspace = %mail.workspace_id, kind = mail.kind(), "billing: no mailer, email skipped");
        return false;
    };
    match mailer.send_usage(mail).await {
        Ok(()) => true,
        Err(error) => {
            tracing::error!(%error, workspace = %mail.workspace_id, kind = mail.kind(), "billing: email not sent");
            false
        }
    }
}

/// Sends a trial email when a mailer is configured: `true` when someone
/// took it; a failure is logged.
pub(crate) async fn send_trial(
    mailer: Option<&std::sync::Arc<dyn BillingMailer>>,
    mail: &TrialMail,
) -> bool {
    if mail.recipients.is_empty() {
        tracing::warn!(workspace = %mail.workspace_id, kind = mail.kind.as_str(), "billing: no billing owner to email");
        return false;
    }
    let Some(mailer) = mailer else {
        tracing::warn!(workspace = %mail.workspace_id, kind = mail.kind.as_str(), "billing: no mailer, email skipped");
        return false;
    };
    match mailer.send_trial(mail).await {
        Ok(()) => true,
        Err(error) => {
            tracing::error!(%error, workspace = %mail.workspace_id, kind = mail.kind.as_str(), "billing: email not sent");
            false
        }
    }
}

/// Sends a private person's order email when a mailer is configured: `true`
/// when someone took it; a failure is logged.
pub(crate) async fn send_consumer(
    mailer: Option<&std::sync::Arc<dyn BillingMailer>>,
    mail: &ConsumerMail,
) -> bool {
    if mail.recipients.is_empty() {
        tracing::warn!(workspace = %mail.workspace_id, kind = mail.kind.as_str(), "billing: no billing owner to email");
        return false;
    }
    let Some(mailer) = mailer else {
        tracing::warn!(workspace = %mail.workspace_id, kind = mail.kind.as_str(), "billing: no mailer, email waits");
        return false;
    };
    match mailer.send_consumer(mail).await {
        Ok(()) => true,
        Err(error) => {
            tracing::error!(%error, workspace = %mail.workspace_id, kind = mail.kind.as_str(), "billing: email not sent");
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;

    use super::*;

    #[test]
    fn amounts_and_dates_read_per_language() {
        assert_eq!(
            money_text(123_456, "EUR", Language::parse(Some("nl"))),
            "€ 1.234,56"
        );
        assert_eq!(money_text(123_456, "EUR", Language::EN), "€1,234.56");
        assert_eq!(money_text(5, "EUR", Language::EN), "€0.05");
        assert_eq!(rate_text(2100, Language::parse(Some("nl"))), "21");
        assert_eq!(rate_text(2550, Language::parse(Some("nl"))), "25,5");
        assert_eq!(rate_text(2550, Language::EN), "25.5");
        let at = datetime!(2026-11-28 10:00:00 UTC);
        assert_eq!(
            date_text(at, Language::parse(Some("nl"))),
            "28 november 2026"
        );
        assert_eq!(date_text(at, Language::EN), "28 November 2026");
        assert_eq!(credits_text(5_000, Language::parse(Some("nl"))), "5.000");
        assert_eq!(credits_text(1_000_000, Language::EN), "1,000,000");
    }
}
