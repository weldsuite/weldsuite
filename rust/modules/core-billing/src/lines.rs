//! What a charge bills: its lines, the VAT on them and the total Mollie
//! takes. A charge becomes one WeldBooks invoice once it is paid, with the
//! same lines (ADR BILL-014).

use serde::{Deserialize, Serialize};
use weldsuite_i18n::Locale;

use crate::vat::{VatDecision, net_of, vat_of};

/// What a line is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LineKind {
    /// The plan for a whole period: seats × the seat price.
    Plan,
    /// The rest of the running period after more seats or a dearer plan.
    Proration,
    /// A monthly add-on (WeldReach inboxes).
    Addon,
    /// A credit package, priced before VAT.
    Credits,
    /// The storefront fees Mollie collected as application fees in the
    /// months of the line's period (ADR COM-015).
    StorefrontFees,
    /// A year of a WeldHost domain, its registration or a renewal (ADR
    /// HOST-009).
    Domain,
    /// What an iDEAL or Bancontact trial paid to start, taken off its first
    /// charge (`crate::trial::paid_at_start`): a negative line.
    TrialCredit,
}

/// One line, in cents, before VAT (see `gross` for a price including it).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Line {
    pub kind: LineKind,
    pub description: String,
    pub quantity: i64,
    /// Per unit, before VAT. For a proration line: per unit for the part of
    /// the period it covers.
    pub unit_amount: i64,
    /// `quantity × unit_amount`, before VAT (a proration line rounds the
    /// total, not the unit).
    pub amount: i64,
    /// The line's total including VAT, where the price is one that includes
    /// it. [`Charge::new`] takes the VAT out of it into `amount`, and the rest
    /// is the line's VAT, so the customer pays exactly this.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gross: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub period_start: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub period_end: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan_id: Option<String>,
    /// The add-on (`weldreach_inbox`), for an add-on line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub addon: Option<String>,
}

impl Line {
    /// A line priced including VAT: `amount` and `unit_amount` as given are
    /// what the customer pays, until [`Charge::new`] knows the VAT in them.
    #[must_use]
    pub fn including_vat(mut self) -> Self {
        self.gross = Some(self.amount);
        self
    }

    /// The VAT on the line at `rate_bps`.
    pub fn tax(&self, rate_bps: u32) -> i64 {
        self.gross.map_or_else(
            || vat_of(self.amount, rate_bps),
            |gross| gross - self.amount,
        )
    }

    fn take_out_vat(mut self, rate_bps: u32) -> Self {
        if let Some(gross) = self.gross {
            self.amount = net_of(gross, rate_bps);
            self.unit_amount = net_of(gross / self.quantity.max(1), rate_bps);
        }
        self
    }
}

/// A charge: its lines, the VAT decision and the totals.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Charge {
    pub currency: String,
    pub lines: Vec<Line>,
    pub vat: VatDecision,
    /// Before VAT.
    pub net: i64,
    pub tax: i64,
    /// What Mollie charges.
    pub gross: i64,
}

impl Charge {
    /// Totals the lines and adds the VAT, or takes it out of a line whose
    /// price includes it.
    pub fn new(currency: &str, lines: Vec<Line>, vat: VatDecision) -> Self {
        let lines: Vec<Line> = lines
            .into_iter()
            .map(|line| line.take_out_vat(vat.rate_bps))
            .collect();
        let net: i64 = lines.iter().map(|line| line.amount).sum();
        // Per line, rounded, then summed: how WeldBooks totals the invoice,
        // so the amount charged is the invoice total to the cent.
        let tax = lines.iter().map(|line| line.tax(vat.rate_bps)).sum();
        Self {
            currency: currency.to_owned(),
            lines,
            vat,
            net,
            tax,
            gross: net + tax,
        }
    }

    /// Nothing to charge.
    pub fn is_empty(&self) -> bool {
        self.gross <= 0
    }

    /// What the customer sees on Mollie's checkout and their statement.
    pub fn description(&self, brand: &str) -> String {
        match self.lines.as_slice() {
            [] => brand.to_owned(),
            [line] => format!("{brand}: {}", line.description),
            [line, rest @ ..] => format!("{brand}: {} (+{} more)", line.description, rest.len()),
        }
    }
}

/// `Business, 3 seats, monthly`; `Family, monthly` for a flat price
/// (`seats` is `None`).
pub fn plan_description(
    plan_name: &str,
    seats: Option<i64>,
    cycle: &str,
    locale: Locale,
) -> String {
    let cycle = weldsuite_i18n::t(
        locale,
        if cycle == "yearly" {
            "billing.plan.cycle.yearly"
        } else {
            "billing.plan.cycle.monthly"
        },
    );
    let Some(seats) = seats else {
        return weldsuite_i18n::tf(
            locale,
            "billing.plan.flatDescription",
            &[("plan", plan_name), ("cycle", cycle)],
        );
    };
    let seats = weldsuite_i18n::plural(locale, "billing.plan.seats", seats, &[]);
    weldsuite_i18n::tf(
        locale,
        "billing.plan.description",
        &[("plan", plan_name), ("seats", &seats), ("cycle", cycle)],
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vat::{Seller, Treatment, VatCheck, decide};

    fn line(amount: i64) -> Line {
        Line {
            kind: LineKind::Plan,
            description: "Business, 3 seats, monthly".to_owned(),
            quantity: 3,
            unit_amount: amount / 3,
            amount,
            gross: None,
            period_start: None,
            period_end: None,
            plan_id: Some("plan_business".to_owned()),
            addon: None,
        }
    }

    #[test]
    fn totals_add_vat_per_line() {
        let charge = Charge::new(
            "EUR",
            vec![line(7500), line(3333)],
            decide(&Seller::new("NL", true), "NL", VatCheck::None),
        );
        assert_eq!(charge.net, 10_833);
        assert_eq!(charge.tax, 2275);
        assert_eq!(charge.gross, 13_108);
        assert_eq!(
            charge.description("WeldSuite"),
            "WeldSuite: Business, 3 seats, monthly (+1 more)"
        );
        let reverse = Charge::new(
            "EUR",
            vec![line(7500)],
            decide(&Seller::new("NL", true), "BE", VatCheck::Valid),
        );
        assert_eq!(reverse.vat.treatment, Treatment::ReverseCharge);
        assert_eq!(reverse.gross, 7500);
        assert!(
            Charge::new(
                "EUR",
                Vec::new(),
                decide(&Seller::new("NL", true), "NL", VatCheck::None)
            )
            .is_empty()
        );
    }

    #[test]
    fn line_json_round_trips() {
        let charge = Charge::new(
            "EUR",
            vec![line(7500)],
            decide(&Seller::new("NL", true), "DE", VatCheck::None),
        );
        let json = serde_json::to_value(&charge).expect("json");
        assert_eq!(json["vat"]["treatment"], "oss");
        assert_eq!(json["lines"][0]["kind"], "plan");
        assert_eq!(json["lines"][0]["planId"], "plan_business");
        let back: Charge = serde_json::from_value(json).expect("back");
        assert_eq!(back, charge);
        assert_eq!(
            plan_description(
                "Business",
                Some(1),
                "yearly",
                Locale::parse("nl").expect("nl")
            ),
            "Business, 1 gebruiker, jaarlijks"
        );
        assert_eq!(
            plan_description("Family", None, "monthly", Locale::EN),
            "Family, monthly"
        );
    }

    fn family(gross: i64) -> Line {
        Line {
            quantity: 1,
            unit_amount: gross,
            ..line(gross)
        }
        .including_vat()
    }

    #[test]
    fn a_price_including_vat_is_what_the_customer_pays() {
        let charge = |buyer: &str, check| {
            Charge::new(
                "EUR",
                vec![family(2400)],
                decide(&Seller::new("NL", true), buyer, check),
            )
        };
        let dutch = charge("NL", VatCheck::None);
        assert_eq!((dutch.net, dutch.tax, dutch.gross), (1983, 417, 2400));
        assert_eq!(dutch.lines[0].unit_amount, 1983);
        assert_eq!(dutch.lines[0].amount, 1983);
        // The same price at another rate, and without VAT in it.
        let german = charge("DE", VatCheck::None);
        assert_eq!((german.net, german.tax, german.gross), (2017, 383, 2400));
        let reverse = charge("BE", VatCheck::Valid);
        assert_eq!((reverse.net, reverse.tax, reverse.gross), (2400, 0, 2400));
        // Every price in every rate adds up to the cent.
        for gross in 1..3000 {
            for country in ["NL", "DE", "FI", "HU", "LU"] {
                let vat = decide(&Seller::new("NL", true), country, VatCheck::None);
                assert_eq!(Charge::new("EUR", vec![family(gross)], vat).gross, gross);
            }
        }
        // Totalling it again changes nothing.
        let again = Charge::new("EUR", dutch.lines.clone(), dutch.vat.clone());
        assert_eq!(again, dutch);
    }

    #[test]
    fn lines_before_vat_on_the_same_charge_keep_theirs_on_top() {
        // A phone number of €3.00 before VAT beside a €24.00 plan.
        let charge = Charge::new(
            "EUR",
            vec![family(2400), line(300)],
            decide(&Seller::new("NL", true), "NL", VatCheck::None),
        );
        assert_eq!(charge.gross, 2400 + 363);
        assert_eq!(charge.net, 1983 + 300);
        assert_eq!(charge.tax, 417 + 63);
        let json = serde_json::to_value(&charge).expect("json");
        assert_eq!(json["lines"][0]["gross"], 2400);
        // A line before VAT is stored as it always was.
        assert!(json["lines"][1].get("gross").is_none());
    }
}
