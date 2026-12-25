//! The plan billing emails of the EU edition (`packages/core/emails/src/templates/billing/`,
//! ADR BILL-014): a failed charge, the reminder halfway through the grace
//! period, the plan ending on Free and the notice before the renewal of a
//! plan without a payment method ([`dunning`]), the invoice of a
//! paid charge ([`invoice`]), the card trial's reminder before its first
//! charge and the notice that a workspace without a paid plan will be
//! deleted (ADR BILL-020, [`trial`]), and the credit wallet's alerts and failed
//! auto top-ups (ADR BILL-018, [`wallet`]), and the usage meters' 80% and 100%
//! warnings (ADR BILL-017, [`usage`]). Each function takes the template's props, picks
//! the variant its React component would render and fills it in.

use std::collections::BTreeMap;

use minijinja::Value;

use crate::{EmailBrand, EmailError, EmailLocale, RenderedEmail, render};

/// `BillingDunningKind`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum DunningKind {
    /// The charge failed: pay with the link before the plan ends.
    #[default]
    Failed,
    /// Halfway through the grace period, still unpaid.
    Reminder,
    /// The grace period ran out: the workspace is on Free.
    Ended,
    /// The plan renews on `ends_on` with no payment method to charge: add
    /// one before then. `url` is the billing page.
    Upcoming,
}

/// `BillingDunningEmailProps`. Sent to the workspace's billing owners.
#[derive(Debug, Clone, Default)]
pub struct Dunning {
    pub kind: DunningKind,
    pub workspace_name: String,
    pub plan_name: String,
    /// The open amount, formatted (`€ 123,45`).
    pub amount: String,
    /// When the plan ends if unpaid, formatted (`28 november 2026`).
    pub ends_on: String,
    /// The pay link, or the billing page once the plan ended (and before
    /// the renewal, [`DunningKind::Upcoming`]).
    pub url: String,
    /// No payment method on file: a failed charge and its reminder ask for
    /// one instead of saying a payment was refused. Ignored for the other
    /// kinds.
    pub no_method: bool,
    /// A paid plan is required (ADR BILL-020): the reminder and the notice
    /// before a renewal say the workspace is locked and deleted when the
    /// plan ends, not moved to Free. Ignored for the other kinds.
    pub paid_plan_required: bool,
}

/// Renders `billing.dunning`.
///
/// # Errors
///
/// [`EmailError`] when the exported template cannot be rendered.
pub fn dunning(
    locale: EmailLocale,
    brand: &EmailBrand,
    props: &Dunning,
) -> Result<RenderedEmail, EmailError> {
    let mut flags: Vec<&str> = match (props.kind, props.no_method) {
        (DunningKind::Failed, false) => vec![],
        (DunningKind::Failed, true) => vec!["nomethod"],
        (DunningKind::Reminder, false) => vec!["reminder"],
        (DunningKind::Reminder, true) => vec!["reminder", "nomethod"],
        (DunningKind::Ended, _) => vec!["ended"],
        (DunningKind::Upcoming, _) => vec!["upcoming"],
    };
    if props.paid_plan_required
        && matches!(props.kind, DunningKind::Reminder | DunningKind::Upcoming)
    {
        flags.push("paidplan");
    }
    let mut values = BTreeMap::new();
    for (key, value) in [
        ("workspace_name", props.workspace_name.as_str()),
        ("plan_name", props.plan_name.as_str()),
        ("amount", props.amount.as_str()),
        ("ends_on", props.ends_on.as_str()),
        ("url", props.url.as_str()),
    ] {
        values.insert(key.to_owned(), Value::from(value));
    }
    render("billing.dunning", locale, brand, &flags, values)
}

/// `BillingTrialKind`: a new workspace's card trial (ADR BILL-020).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum TrialKind {
    /// The trial ends on `date` and the card is charged `amount` then.
    #[default]
    Ending,
    /// The plan ended and a paid plan is required: the workspace is deleted
    /// on `date` unless a plan is chosen.
    Deletion,
}

/// `BillingTrialEmailProps`. Sent to the workspace's billing owners.
#[derive(Debug, Clone, Default)]
pub struct Trial {
    pub kind: TrialKind,
    pub workspace_name: String,
    pub plan_name: String,
    /// [`TrialKind::Ending`]: the seats the first charge bills, formatted.
    pub seats: String,
    /// [`TrialKind::Ending`]: billed yearly, else monthly.
    pub yearly: bool,
    /// [`TrialKind::Ending`]: the first charge, VAT included, formatted.
    pub amount: String,
    /// When the card is charged ([`TrialKind::Ending`]) or the workspace is
    /// deleted ([`TrialKind::Deletion`]), formatted.
    pub date: String,
    /// Settings › Billing.
    pub url: String,
    /// [`TrialKind::Deletion`]: the plan ended during its trial.
    pub trial: bool,
}

/// Renders `billing.trial`.
///
/// # Errors
///
/// [`EmailError`] when the exported template cannot be rendered.
pub fn trial(
    locale: EmailLocale,
    brand: &EmailBrand,
    props: &Trial,
) -> Result<RenderedEmail, EmailError> {
    let flags: &[&str] = match (props.kind, props.yearly, props.trial) {
        (TrialKind::Ending, false, _) => &[],
        (TrialKind::Ending, true, _) => &["yearly"],
        (TrialKind::Deletion, _, false) => &["deletion"],
        (TrialKind::Deletion, _, true) => &["deletion", "trial"],
    };
    let mut values = BTreeMap::new();
    for (key, value) in [
        ("workspace_name", props.workspace_name.as_str()),
        ("plan_name", props.plan_name.as_str()),
        ("seats", props.seats.as_str()),
        ("amount", props.amount.as_str()),
        ("date", props.date.as_str()),
        ("url", props.url.as_str()),
    ] {
        values.insert(key.to_owned(), Value::from(value));
    }
    render("billing.trial", locale, brand, flags, values)
}

/// `BillingOrderKind`: a private person's order of a plan.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum OrderKind {
    /// They ordered a plan and its trial runs.
    #[default]
    TrialStarted,
    /// They ordered and paid a plan.
    Subscribed,
    /// Their withdrawal was received.
    Withdrawn,
    /// They stopped a yearly plan after its first year.
    Stopped,
    /// Their yearly plan renews in a month.
    Renewal,
    /// They ordered an extra on their plan.
    ExtraOrdered,
    /// Their withdrawal from an extra was received.
    ExtraWithdrawn,
}

/// `BillingOrderEmailProps`. Sent to the workspace's billing owners.
#[derive(Debug, Clone, Default)]
pub struct Order {
    pub kind: OrderKind,
    pub workspace_name: String,
    /// The plan, or the extra.
    pub plan_name: String,
    /// Billed yearly, else monthly.
    pub yearly: bool,
    /// The price of a period, VAT included, or what goes back, formatted.
    pub amount: String,
    /// [`OrderKind::ExtraOrdered`]: what was paid for the rest of the month,
    /// formatted.
    pub paid: String,
    /// [`OrderKind::Withdrawn`], [`OrderKind::Stopped`],
    /// [`OrderKind::ExtraWithdrawn`]: `amount` goes back; otherwise nothing
    /// was paid.
    pub refund: bool,
    pub ordered_on: String,
    /// The first payment, the renewal, or the day the plan ended, formatted.
    pub date: String,
    /// The last day to withdraw from a new order, formatted.
    pub withdraw_until: String,
    /// Settings › Billing.
    pub url: String,
    /// Where a withdrawal can be emailed to.
    pub contact: String,
    /// The page of the terms, when there is one.
    pub terms_url: Option<String>,
}

/// Renders `billing.order`.
///
/// # Errors
///
/// [`EmailError`] when the exported template cannot be rendered.
pub fn order(
    locale: EmailLocale,
    brand: &EmailBrand,
    props: &Order,
) -> Result<RenderedEmail, EmailError> {
    let mut flags: Vec<&str> = match props.kind {
        OrderKind::TrialStarted => vec![],
        OrderKind::Subscribed => vec!["subscribed"],
        OrderKind::Withdrawn => vec!["withdrawn"],
        OrderKind::Stopped => vec!["stopped"],
        OrderKind::Renewal => vec!["renewal"],
        OrderKind::ExtraOrdered => vec!["extra_ordered"],
        OrderKind::ExtraWithdrawn => vec!["extra_withdrawn"],
    };
    let left = matches!(
        props.kind,
        OrderKind::Withdrawn | OrderKind::Stopped | OrderKind::ExtraWithdrawn
    );
    if props.yearly && !left {
        flags.push("yearly");
    }
    if props.refund && left {
        flags.push("refund");
    }
    if props.terms_url.is_some() && !left && props.kind != OrderKind::Renewal {
        flags.push("terms");
    }
    let mut values = BTreeMap::new();
    for (key, value) in [
        ("workspace_name", props.workspace_name.as_str()),
        ("plan_name", props.plan_name.as_str()),
        ("amount", props.amount.as_str()),
        ("paid", props.paid.as_str()),
        ("ordered_on", props.ordered_on.as_str()),
        ("date", props.date.as_str()),
        ("withdraw_until", props.withdraw_until.as_str()),
        ("url", props.url.as_str()),
        ("contact", props.contact.as_str()),
        ("terms_url", props.terms_url.as_deref().unwrap_or_default()),
    ] {
        values.insert(key.to_owned(), Value::from(value));
    }
    render("billing.order", locale, brand, &flags, values)
}

/// `BillingWalletKind`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum WalletKind {
    /// Usage took the last credit.
    #[default]
    Empty,
    /// Usage took the last of the credits the plan includes this period.
    PlanUsed,
    /// An automatic top-up couldn't be charged, so auto top-up is off.
    AutoTopUpFailed,
    /// The credits bought won't cover the renewal of the phone numbers.
    NumbersRenewal,
}

/// `BillingWalletEmailProps`. Sent to the workspace's billing owners.
#[derive(Debug, Clone, Default)]
pub struct Wallet {
    pub kind: WalletKind,
    pub workspace_name: String,
    /// [`WalletKind::PlanUsed`]: when the plan's credits renew,
    /// [`WalletKind::NumbersRenewal`]: when the numbers do, formatted.
    pub renews_on: String,
    /// [`WalletKind::AutoTopUpFailed`]: the credits it tried to buy,
    /// [`WalletKind::NumbersRenewal`]: the credits the numbers need, formatted.
    pub credits: String,
    /// The billing page.
    pub url: String,
}

/// `billing.wallet`.
pub fn wallet(
    locale: EmailLocale,
    brand: &EmailBrand,
    props: &Wallet,
) -> Result<RenderedEmail, EmailError> {
    let flags: &[&str] = match props.kind {
        WalletKind::Empty => &[],
        WalletKind::PlanUsed => &["planused"],
        WalletKind::AutoTopUpFailed => &["topupfailed"],
        WalletKind::NumbersRenewal => &["numbersrenewal"],
    };
    let mut values = BTreeMap::new();
    for (key, value) in [
        ("workspace_name", props.workspace_name.as_str()),
        ("renews_on", props.renews_on.as_str()),
        ("credits", props.credits.as_str()),
        ("url", props.url.as_str()),
    ] {
        values.insert(key.to_owned(), Value::from(value));
    }
    render("billing.wallet", locale, brand, flags, values)
}

/// `BillingUsageEmailProps`: a usage meter at 80% or 100% of what the plan
/// includes this month (ADR BILL-017). Sent to the workspace's billing owners.
#[derive(Debug, Clone, Default)]
pub struct Usage {
    /// The allowance is used up; otherwise 80% of it is.
    pub full: bool,
    /// The plan stops at the allowance; otherwise use past it costs credits.
    pub stops: bool,
    pub workspace_name: String,
    /// The meter's name, mid-sentence: [`usage_meter_name`].
    pub meter: String,
    /// Used this month, formatted.
    pub used: String,
    /// What the plan includes this month, formatted.
    pub allowance: String,
    /// When the allowance starts again, formatted.
    pub resets_on: String,
    /// The billing page, where the usage is listed.
    pub url: String,
}

/// `billing.usage`.
pub fn usage(
    locale: EmailLocale,
    brand: &EmailBrand,
    props: &Usage,
) -> Result<RenderedEmail, EmailError> {
    let flags: Vec<&str> = [("full", props.full), ("stops", props.stops)]
        .into_iter()
        .filter_map(|(flag, on)| on.then_some(flag))
        .collect();
    let mut values = BTreeMap::new();
    for (key, value) in [
        ("workspace_name", props.workspace_name.as_str()),
        ("meter", props.meter.as_str()),
        ("used", props.used.as_str()),
        ("allowance", props.allowance.as_str()),
        ("resets_on", props.resets_on.as_str()),
        ("url", props.url.as_str()),
    ] {
        values.insert(key.to_owned(), Value::from(value));
    }
    render("billing.usage", locale, brand, &flags, values)
}

/// A meter's name in `locale`, mid-sentence (`emails`, `workflowuitvoeringen`):
/// `billingUsage.meters.<meter>`, English when the language lacks it, else the
/// key itself.
#[must_use]
pub fn usage_meter_name(locale: EmailLocale, meter: &str) -> String {
    let name = |locale: EmailLocale| {
        crate::strings(locale)
            .get("billingUsage")
            .and_then(|usage| usage.get("meters"))
            .and_then(|meters| meters.get(meter))
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned)
    };
    name(locale)
        .or_else(|| name(EmailLocale::EN))
        .unwrap_or_else(|| meter.replace('_', " "))
}

/// `BillingInvoiceVat`: how the VAT on the invoice was applied.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum InvoiceVat {
    /// VAT at a rate: the seller's (domestic) or the customer country's (OSS).
    #[default]
    Charged,
    /// An EU business elsewhere: reverse-charged, the customer accounts for it.
    Reverse,
    /// A customer outside the EU: no EU VAT.
    Outside,
}

/// `BillingInvoiceEmailProps`. Sent to the workspace's billing owners once
/// the invoice of a paid charge is issued.
#[derive(Debug, Clone, Default)]
pub struct Invoice {
    pub workspace_name: String,
    /// The invoice number (`INV-0001`).
    pub number: String,
    /// The invoice date, formatted (`19 november 2026`).
    pub date: String,
    /// What was paid, VAT included, formatted (`€ 90,75`).
    pub amount: String,
    pub vat: InvoiceVat,
    /// The VAT on it, formatted (`€ 15,75`); shown when charged.
    pub vat_amount: String,
    /// Its rate without the sign (`21`, `25,5`); shown when charged.
    pub vat_rate: String,
    /// Settings › Billing, where the invoice opens.
    pub url: String,
}

/// Renders `billing.invoice`.
///
/// # Errors
///
/// [`EmailError`] when the exported template cannot be rendered.
pub fn invoice(
    locale: EmailLocale,
    brand: &EmailBrand,
    props: &Invoice,
) -> Result<RenderedEmail, EmailError> {
    let flags: &[&str] = match props.vat {
        InvoiceVat::Charged => &[],
        InvoiceVat::Reverse => &["reverse"],
        InvoiceVat::Outside => &["outside"],
    };
    let mut values = BTreeMap::new();
    for (key, value) in [
        ("workspace_name", props.workspace_name.as_str()),
        ("number", props.number.as_str()),
        ("date", props.date.as_str()),
        ("amount", props.amount.as_str()),
        ("vat_amount", props.vat_amount.as_str()),
        ("vat_rate", props.vat_rate.as_str()),
        ("url", props.url.as_str()),
    ] {
        values.insert(key.to_owned(), Value::from(value));
    }
    render("billing.invoice", locale, brand, flags, values)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn props(kind: DunningKind) -> Dunning {
        Dunning {
            kind,
            workspace_name: "Acme <Studio>".to_owned(),
            plan_name: "Business".to_owned(),
            amount: "€ 90,75".to_owned(),
            ends_on: "28 november 2026".to_owned(),
            url: "https://app.weldsuite.eu/public/billing/pay/t".to_owned(),
            no_method: false,
            paid_plan_required: false,
        }
    }

    fn without_method(kind: DunningKind) -> Dunning {
        Dunning {
            no_method: true,
            ..props(kind)
        }
    }

    #[test]
    fn every_variant_renders_in_both_languages() {
        let brand = EmailBrand::weldsuite("WeldSuite");
        for (kind, no_method) in [
            (DunningKind::Failed, false),
            (DunningKind::Failed, true),
            (DunningKind::Reminder, false),
            (DunningKind::Reminder, true),
            (DunningKind::Ended, false),
            (DunningKind::Upcoming, false),
        ] {
            for locale in [EmailLocale::EN, EmailLocale::from_tag("nl")] {
                let props = Dunning {
                    no_method,
                    ..props(kind)
                };
                let email = dunning(locale, &brand, &props).expect("renders");
                assert!(email.subject.contains("Acme <Studio>"), "{}", email.subject);
                assert!(email.html.contains("Acme &lt;Studio&gt;"), "escaped");
                assert!(
                    email
                        .html
                        .contains("https://app.weldsuite.eu/public/billing/pay/t")
                );
                assert!(!email.html.contains("⟦"), "no sentinel left");
            }
        }
        let ended = dunning(
            EmailLocale::from_tag("nl"),
            &brand,
            &props(DunningKind::Ended),
        )
        .expect("renders");
        assert!(
            ended.subject.contains("gratis abonnement"),
            "{}",
            ended.subject
        );
    }

    #[test]
    fn a_plan_without_a_payment_method_is_asked_for_one() {
        let brand = EmailBrand::weldsuite("WeldSuite");
        // Before the renewal: add one before the date, nothing is open yet.
        let upcoming =
            dunning(EmailLocale::EN, &brand, &props(DunningKind::Upcoming)).expect("renders");
        assert!(
            upcoming.subject.contains("Add a payment method")
                && upcoming.subject.contains("28 november 2026"),
            "{}",
            upcoming.subject
        );
        assert!(
            upcoming
                .text
                .contains("Add a payment method before 28 november 2026 to keep Business"),
            "{}",
            upcoming.text
        );
        assert!(!upcoming.text.contains("€ 90,75"), "nothing is open yet");
        let nl = dunning(
            EmailLocale::from_tag("nl"),
            &brand,
            &props(DunningKind::Upcoming),
        )
        .expect("renders");
        assert!(nl.subject.contains("betaalmethode"), "{}", nl.subject);

        // The refused renewal: no payment method, not a refused payment.
        let refused =
            dunning(EmailLocale::EN, &brand, &props(DunningKind::Failed)).expect("renders");
        assert!(
            refused.text.contains("didn’t go through"),
            "{}",
            refused.text
        );
        let missing = dunning(
            EmailLocale::EN,
            &brand,
            &without_method(DunningKind::Failed),
        )
        .expect("renders");
        assert!(
            !missing.text.contains("didn’t go through"),
            "{}",
            missing.text
        );
        assert!(
            missing.text.contains("no payment method on file"),
            "{}",
            missing.text
        );
        assert!(missing.text.contains("€ 90,75"), "{}", missing.text);
        let reminder = dunning(
            EmailLocale::from_tag("nl"),
            &brand,
            &without_method(DunningKind::Reminder),
        )
        .expect("renders");
        assert!(reminder.text.contains("betaalmethode"), "{}", reminder.text);
        // The flag means nothing once the plan ended.
        assert_eq!(
            dunning(EmailLocale::EN, &brand, &without_method(DunningKind::Ended))
                .expect("renders")
                .subject,
            dunning(EmailLocale::EN, &brand, &props(DunningKind::Ended))
                .expect("renders")
                .subject
        );
    }

    #[test]
    fn where_a_paid_plan_is_required_nothing_promises_free() {
        let brand = EmailBrand::weldsuite("WeldSuite");
        let required = |kind, no_method| Dunning {
            no_method,
            paid_plan_required: true,
            ..props(kind)
        };
        for (kind, no_method) in [
            (DunningKind::Reminder, false),
            (DunningKind::Reminder, true),
            (DunningKind::Upcoming, false),
        ] {
            for locale in ["en", "nl", "es", "fr"] {
                let email = dunning(
                    EmailLocale::from_tag(locale),
                    &brand,
                    &required(kind, no_method),
                )
                .expect("renders");
                assert!(email.text.contains("30"), "{locale}: {}", email.text);
                for free in ["Free plan", "gratis abonnement", "Gratuit"] {
                    assert!(!email.text.contains(free), "{locale}: {}", email.text);
                }
            }
        }
        let reminder = dunning(
            EmailLocale::EN,
            &brand,
            &required(DunningKind::Reminder, false),
        )
        .expect("renders");
        assert!(
            reminder
                .text
                .contains("the plan ends and the workspace is locked"),
            "{}",
            reminder.text
        );
        // Only the reminder and the notice before a renewal change.
        for kind in [DunningKind::Failed, DunningKind::Ended] {
            assert_eq!(
                dunning(EmailLocale::EN, &brand, &required(kind, false))
                    .expect("renders")
                    .text,
                dunning(EmailLocale::EN, &brand, &props(kind))
                    .expect("renders")
                    .text
            );
        }
    }

    #[test]
    fn the_invoice_renders_every_vat_line_in_both_languages() {
        let brand = EmailBrand::weldsuite("WeldSuite");
        let props = |vat| Invoice {
            workspace_name: "Acme <Studio>".to_owned(),
            number: "INV-0042".to_owned(),
            date: "19 november 2026".to_owned(),
            amount: "€ 90,75".to_owned(),
            vat,
            vat_amount: "€ 15,75".to_owned(),
            vat_rate: "21".to_owned(),
            url: "https://app.weldsuite.eu/settings/billing".to_owned(),
        };
        for vat in [
            InvoiceVat::Charged,
            InvoiceVat::Reverse,
            InvoiceVat::Outside,
        ] {
            for locale in [EmailLocale::EN, EmailLocale::from_tag("nl")] {
                let email = invoice(locale, &brand, &props(vat)).expect("renders");
                assert!(email.subject.contains("INV-0042"), "{}", email.subject);
                assert!(email.html.contains("Acme &lt;Studio&gt;"), "escaped");
                assert!(
                    email
                        .html
                        .contains("https://app.weldsuite.eu/settings/billing")
                );
                assert!(email.text.contains("€ 90,75"), "{}", email.text);
                assert!(!email.html.contains("⟦"), "no sentinel left");
                assert_eq!(
                    email.text.contains("€ 15,75 (21%)"),
                    vat == InvoiceVat::Charged,
                    "{}",
                    email.text
                );
            }
        }
        let reverse = invoice(
            EmailLocale::from_tag("nl"),
            &brand,
            &props(InvoiceVat::Reverse),
        )
        .expect("renders");
        assert!(reverse.text.contains("Verlegd"), "{}", reverse.text);
        assert!(reverse.text.contains("artikel 196"), "{}", reverse.text);
        let outside =
            invoice(EmailLocale::EN, &brand, &props(InvoiceVat::Outside)).expect("renders");
        assert!(outside.text.contains("outside the EU"), "{}", outside.text);
    }

    #[test]
    fn the_usage_warning_renders_every_variant() {
        let brand = EmailBrand::weldsuite("WeldSuite");
        let props = |full, stops, locale| Usage {
            full,
            stops,
            workspace_name: "Acme <Studio>".to_owned(),
            meter: usage_meter_name(locale, "workflow_runs"),
            used: "800".to_owned(),
            allowance: "1.000".to_owned(),
            resets_on: "1 januari 2027".to_owned(),
            url: "https://app.weldsuite.eu/settings/billing".to_owned(),
        };
        for locale in ["en", "nl", "es", "fr"].map(EmailLocale::from_tag) {
            for (full, stops) in [(false, false), (false, true), (true, false), (true, true)] {
                let email = usage(locale, &brand, &props(full, stops, locale)).expect("renders");
                assert!(email.subject.contains("Acme <Studio>"), "{}", email.subject);
                assert!(email.html.contains("Acme &lt;Studio&gt;"), "escaped");
                assert!(email.text.contains("1.000"), "{}", email.text);
                assert!(email.text.contains("1 januari 2027"), "{}", email.text);
                assert!(!email.html.contains("⟦"), "no sentinel left");
            }
        }
        let near = usage(
            EmailLocale::EN,
            &brand,
            &props(false, false, EmailLocale::EN),
        )
        .expect("renders");
        assert!(
            near.subject.contains("80% of its workflow runs"),
            "{}",
            near.subject
        );
        assert!(near.text.contains("costs credits"), "{}", near.text);
        let stopped =
            usage(EmailLocale::EN, &brand, &props(true, true, EmailLocale::EN)).expect("renders");
        assert!(
            stopped.text.contains("Upgrade the plan"),
            "{}",
            stopped.text
        );
        let nl = usage(
            EmailLocale::from_tag("nl"),
            &brand,
            &props(true, false, EmailLocale::from_tag("nl")),
        )
        .expect("renders");
        assert!(
            nl.subject.contains("workflowuitvoeringen"),
            "{}",
            nl.subject
        );
    }

    #[test]
    fn a_meter_without_a_name_falls_back_to_its_key() {
        assert_eq!(
            usage_meter_name(EmailLocale::EN, "sign_requests"),
            "signature requests"
        );
        assert_eq!(
            usage_meter_name(EmailLocale::from_tag("fr"), "emails"),
            "e-mails"
        );
        assert_eq!(usage_meter_name(EmailLocale::EN, "new_meter"), "new meter");
    }
}
