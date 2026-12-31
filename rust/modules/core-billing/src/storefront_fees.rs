//! The monthly invoice of WeldSuite's storefront fees (ADR COM-015). The
//! application fees Mollie collected on a workspace's storefront payments
//! are billed once a month as a paid WeldBooks invoice, like a plan invoice
//! (ADR BILL-014). Fees taken from the wallet need no invoice of their own:
//! the top-up that bought the tokens had one.
//!
//! The fees come from master `commerce_platform_fees`
//! (`weldsuite_core_domain::storefront_fee`). A tenant is opened only for a
//! workspace with fees to bill, for its billing details. Mollie has paid the
//! fees already, so the charge row is written paid and never sent to Mollie.
//! The amounts Mollie collected include the VAT the invoice shows (none
//! under reverse charge). What refunds gave back, as tokens, comes off the
//! next invoice.

use time::{Date, Month, OffsetDateTime};
use weldsuite_core_domain::meters::period_of;
use weldsuite_core_domain::storefront_fee::{self as ledger, ToInvoice};
use weldsuite_db::OrmConn;

use crate::lines::{Charge, Line, LineKind};
use crate::notify::money_text;
use crate::period::iso;
use crate::renewals::{RenewalReport, details_for};
use crate::store::{ChargeMeta, ChargeRow, Purpose};
use crate::vat::{VatDecision, vat_of};
use crate::workspace::Workspace;
use crate::{BillingResult, BillingState, Language, buyer, settle};

/// The hour (UTC) the renewal job bills the fees: once a day, so a
/// workspace whose fees can't be billed yet (it has no billing details)
/// has its tenant opened once a day, not every hour.
pub(crate) const FEE_INVOICE_HOUR: u8 = 6;

/// Fees are collected in euros only (COM-015's first version).
const CURRENCY: &str = "EUR";

/// Bills every workspace's storefront fees of the months before `now`'s:
/// one invoice per workspace and month, issued at once.
pub(crate) async fn invoice_fees(
    state: &BillingState,
    now: OffsetDateTime,
    report: &mut RenewalReport,
) -> BillingResult<()> {
    let period = period_of(now);
    for workspace_id in ledger::workspaces_to_invoice(&state.master, &period).await? {
        match invoice_workspace(state, &workspace_id, &period, now).await {
            Ok(Some(row)) => {
                report.fee_invoices += 1;
                settle::issue_invoice(state, &row).await;
            }
            Ok(None) => {}
            Err(error) => {
                tracing::error!(?error, workspace = %workspace_id, "billing: storefront fees not invoiced");
                report.failed += 1;
            }
        }
    }
    Ok(())
}

/// Writes one workspace's fee charge, paid, and marks the fees it bills.
/// `None` when there is nothing to bill yet, or this month's invoice is
/// written already (what is left waits for next month's).
async fn invoice_workspace(
    state: &BillingState,
    workspace_id: &str,
    period: &str,
    now: OffsetDateTime,
) -> BillingResult<Option<ChargeRow>> {
    // A look first, so no lock is held over the tenant and VIES below.
    let found = {
        let mut tx = state.master.begin().await?;
        ledger::lock_to_invoice(&OrmConn::new(&mut tx), workspace_id, period).await?
    };
    if found.net() <= 0 {
        return Ok(None);
    }
    // This month's invoice is written already: what is left (a fee settled
    // after it) waits for next month's, without opening the tenant daily.
    let key = charge_key(workspace_id, period);
    if ChargeRow::key_taken(&state.master, workspace_id, &key).await? {
        return Ok(None);
    }
    let Some(workspace) = Workspace::load(&state.master, workspace_id).await? else {
        return Ok(None);
    };
    let Some(details) = details_for(state, &workspace).await? else {
        tracing::warn!(
            workspace = workspace_id,
            "billing: storefront fees wait for the workspace's billing details"
        );
        return Ok(None);
    };
    let vat = buyer::vat_for(state.http.as_ref(), &state.settings.seller, &details).await;
    let language = details.language();

    let mut tx = state.master.begin().await?;
    let found = ledger::lock_to_invoice(&OrmConn::new(&mut tx), workspace_id, period).await?;
    let Some(charge) = fee_charge(Billed::from(&found), vat, language) else {
        return Ok(None);
    };
    let meta = ChargeMeta {
        purpose: Purpose::StorefrontFees,
        charge,
        plan_id: None,
        seats: None,
        cycle: None,
        unit_amount: None,
        period_start: None,
        period_end: None,
        settles: None,
        user_id: None,
        language: Some(language.as_str().to_owned()),
        customer: Some(details),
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
    let row = ChargeRow::create_in(&OrmConn::new(&mut tx), workspace_id, &key, &meta).await?;
    if row.status != "processing" || row.provider_payment_id.is_some() {
        return Ok(None);
    }
    ChargeRow::mark_collected(&OrmConn::new(&mut tx), &row.id, now).await?;
    ledger::mark_invoiced(&OrmConn::new(&mut tx), &found, &row.id).await?;
    tx.commit().await?;
    Ok(ChargeRow::load(&state.master, &row.id).await?)
}

/// The idempotency key of a workspace's fee charge in `period`: one a month.
fn charge_key(workspace_id: &str, period: &str) -> String {
    format!("storefront-fees:{workspace_id}:{period}")
}

/// What a fee invoice bills: the totals of [`ToInvoice`].
#[derive(Debug, Clone, Copy)]
struct Billed<'a> {
    /// What Mollie collected, in cents.
    fees: i64,
    /// What refunds gave back since, in cents.
    returned: i64,
    first_period: Option<&'a str>,
    last_period: Option<&'a str>,
}

impl<'a> From<&'a ToInvoice> for Billed<'a> {
    fn from(found: &'a ToInvoice) -> Self {
        Self {
            fees: found.fees,
            returned: found.returned,
            first_period: found.first_period.as_deref(),
            last_period: found.last_period.as_deref(),
        }
    }
}

/// The invoice's one line: what Mollie collected less what refunds gave
/// back, VAT included. `None` when that comes to nothing.
fn fee_charge(found: Billed<'_>, vat: VatDecision, language: Language) -> Option<Charge> {
    let gross = found.fees - found.returned;
    if gross <= 0 {
        return None;
    }
    let net = net_within(gross, vat.rate_bps);
    let locale = language.locale();
    let description = if found.returned > 0 {
        weldsuite_i18n::tf(
            locale,
            "billing.storefrontFees.lineLessReturned",
            &[("returned", &money_text(found.returned, CURRENCY, language))],
        )
    } else {
        weldsuite_i18n::t(locale, "billing.storefrontFees.line").to_owned()
    };
    let start = found.first_period.and_then(month_start);
    let end = found.last_period.and_then(month_start).and_then(next_month);
    let charge = Charge::new(
        CURRENCY,
        vec![Line {
            kind: LineKind::StorefrontFees,
            description,
            quantity: 1,
            unit_amount: net,
            amount: net,
            gross: None,
            period_start: start.map(iso),
            period_end: end.map(iso),
            plan_id: None,
            addon: None,
        }],
        vat,
    );
    (!charge.is_empty()).then_some(charge)
}

/// The part before VAT of `gross` cents that include VAT at `rate_bps`: the
/// most whose total with the VAT [`Charge::new`] adds is no more than
/// `gross`, so the invoice never bills more than Mollie collected (at most
/// a cent less, where rounding allows no exact split).
fn net_within(gross: i64, rate_bps: u32) -> i64 {
    if gross <= 0 {
        return 0;
    }
    let total = |net: i64| net + vat_of(net, rate_bps);
    let base = 10_000 + i64::from(rate_bps);
    let mut net = (gross * 10_000 + base / 2) / base;
    while net > 0 && total(net) > gross {
        net -= 1;
    }
    while total(net + 1) <= gross {
        net += 1;
    }
    net
}

/// `2026-11` → 1 November 2026, 00:00 UTC.
fn month_start(period: &str) -> Option<OffsetDateTime> {
    let (year, month) = period.split_once('-')?;
    let month = Month::try_from(month.parse::<u8>().ok()?).ok()?;
    let date = Date::from_calendar_date(year.parse().ok()?, month, 1).ok()?;
    Some(date.midnight().assume_utc())
}

/// The first of the month after `at`'s.
fn next_month(at: OffsetDateTime) -> Option<OffsetDateTime> {
    let month = at.month().next();
    let year = if month == Month::January {
        at.year() + 1
    } else {
        at.year()
    };
    let date = Date::from_calendar_date(year, month, 1).ok()?;
    Some(date.midnight().assume_utc())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vat::{Seller, Treatment, VatCheck, decide};

    #[test]
    fn the_collected_fees_include_the_vat() {
        assert_eq!(net_within(121, 2100), 100);
        assert_eq!(net_within(1_000, 0), 1_000);
        assert_eq!(net_within(0, 2100), 0);
        // Never more than collected, and at most a cent less.
        for gross in 1..5_000 {
            for rate in [0, 900, 1900, 2100, 2550] {
                let net = net_within(gross, rate);
                let total = net + vat_of(net, rate);
                assert!(total <= gross && total >= gross - 1, "{gross} at {rate}");
            }
        }
    }

    #[test]
    fn a_fee_invoice_nets_what_refunds_gave_back() {
        let found = Billed {
            fees: 1_331,
            returned: 121,
            first_period: Some("2026-10"),
            last_period: Some("2026-11"),
        };
        let charge = fee_charge(
            found,
            decide(&Seller::new("NL", true), "NL", VatCheck::None),
            Language::EN,
        )
        .expect("a charge");
        assert_eq!((charge.net, charge.tax, charge.gross), (1_000, 210, 1_210));
        let line = &charge.lines[0];
        assert_eq!(line.kind, LineKind::StorefrontFees);
        assert_eq!(
            line.period_start.as_deref(),
            Some("2026-10-01T00:00:00.000Z")
        );
        assert_eq!(line.period_end.as_deref(), Some("2026-12-01T00:00:00.000Z"));
        // A Belgian business with a VAT number: reverse charge, no VAT in it.
        let reverse = fee_charge(
            found,
            decide(&Seller::new("NL", true), "BE", VatCheck::Valid),
            Language::EN,
        )
        .expect("a charge");
        assert_eq!(reverse.vat.treatment, Treatment::ReverseCharge);
        assert_eq!(reverse.gross, 1_210);
        // Give-backs that outweigh the fees wait for more fees.
        let nothing = Billed {
            fees: 100,
            returned: 100,
            first_period: Some("2026-11"),
            last_period: Some("2026-11"),
        };
        assert!(
            fee_charge(
                nothing,
                decide(&Seller::new("NL", true), "NL", VatCheck::None),
                Language::EN
            )
            .is_none()
        );
    }

    #[test]
    fn months_run_from_the_first_to_the_first() {
        let december = month_start("2026-12").expect("a month");
        assert_eq!(iso(december), "2026-12-01T00:00:00.000Z");
        assert_eq!(
            next_month(december).map(iso).as_deref(),
            Some("2027-01-01T00:00:00.000Z")
        );
        assert!(month_start("2026-13").is_none());
        assert!(month_start("december").is_none());
    }
}
