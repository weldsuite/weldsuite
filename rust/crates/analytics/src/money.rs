//! Money totals per currency, in integer minor units (cents for EUR), never a
//! float (EVT-014, EVT-023). A workspace that sells in several currencies
//! gets one total per currency; nothing is converted.

use std::collections::BTreeMap;

use sea_orm::prelude::BigDecimal;
use sea_orm::sea_query::prelude::bigdecimal::{RoundingMode, ToPrimitive};
use serde::ser::{Serialize, SerializeSeq, Serializer};
use serde_json::json;

/// ISO 4217 currencies without minor units.
const ZERO_DECIMALS: [&str; 16] = [
    "BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG", "RWF", "UGX", "UYI", "VND",
    "VUV", "XAF", "XOF",
];

/// ISO 4217 currencies with three decimals.
const THREE_DECIMALS: [&str; 7] = ["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"];

/// How many decimals a currency's minor unit has: 0 (JPY), 3 (KWD), else 2.
pub fn minor_unit_digits(currency: &str) -> u32 {
    let code = currency.trim().to_ascii_uppercase();
    if ZERO_DECIMALS.contains(&code.as_str()) {
        0
    } else if THREE_DECIMALS.contains(&code.as_str()) {
        3
    } else {
        2
    }
}

/// An amount as the database holds it (`numeric`) in the currency's minor
/// units, rounded half away from zero; `None` when it doesn't fit in an i64.
pub fn minor_units(amount: &BigDecimal, currency: &str) -> Option<i64> {
    let digits = i64::from(minor_unit_digits(currency));
    let (units, _) = amount
        .with_scale_round(digits, RoundingMode::HalfUp)
        .as_bigint_and_exponent();
    units.to_i64()
}

/// An amount written as decimal text (`"1234.5"`, `"-0.005"`) in minor units,
/// rounded half away from zero; `None` for text that isn't a plain decimal
/// or doesn't fit.
pub fn minor_units_of_text(amount: &str, currency: &str) -> Option<i64> {
    let text = amount.trim();
    let (negative, digits) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text.strip_prefix('+').unwrap_or(text)),
    };
    let (whole, fraction) = digits.split_once('.').unwrap_or((digits, ""));
    if (whole.is_empty() && fraction.is_empty())
        || !whole.bytes().all(|b| b.is_ascii_digit())
        || !fraction.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let places = usize::try_from(minor_unit_digits(currency)).ok()?;
    let mut units: i64 = 0;
    for digit in whole.bytes() {
        units = units
            .checked_mul(10)?
            .checked_add(i64::from(digit - b'0'))?;
    }
    let mut kept = fraction.bytes().chain(std::iter::repeat(b'0'));
    for _ in 0..places {
        let digit = kept.next().unwrap_or(b'0');
        units = units
            .checked_mul(10)?
            .checked_add(i64::from(digit - b'0'))?;
    }
    if fraction
        .as_bytes()
        .get(places)
        .is_some_and(|digit| *digit >= b'5')
    {
        units = units.checked_add(1)?;
    }
    Some(if negative { -units } else { units })
}

/// Totals per currency (upper-case ISO code), in minor units.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MoneyTotals(BTreeMap<String, i64>);

impl MoneyTotals {
    pub fn new() -> Self {
        Self::default()
    }

    /// One currency's total.
    pub fn single(currency: &str, minor: i64) -> Self {
        let mut totals = Self::new();
        totals.add(currency, minor);
        totals
    }

    /// Adds `minor` units to a currency's total (saturating). A blank
    /// currency is left out: an amount without one can't be summed honestly.
    pub fn add(&mut self, currency: &str, minor: i64) {
        let code = currency.trim().to_ascii_uppercase();
        if code.is_empty() {
            return;
        }
        let total = self.0.entry(code).or_insert(0);
        *total = total.saturating_add(minor);
    }

    /// Adds a database amount; `false` when it couldn't be read (too large).
    pub fn add_amount(&mut self, currency: &str, amount: &BigDecimal) -> bool {
        match minor_units(amount, currency) {
            Some(minor) => {
                self.add(currency, minor);
                true
            }
            None => false,
        }
    }

    /// Adds every total of `other`.
    pub fn merge(&mut self, other: &Self) {
        for (currency, minor) in &other.0 {
            self.add(currency, *minor);
        }
    }

    /// A currency's total, 0 when there is none.
    pub fn get(&self, currency: &str) -> i64 {
        self.0
            .get(&currency.trim().to_ascii_uppercase())
            .copied()
            .unwrap_or(0)
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn len(&self) -> usize {
        self.0.len()
    }

    /// The totals, the largest first (then by currency code), as they are
    /// answered.
    pub fn sorted(&self) -> Vec<(&str, i64)> {
        let mut totals: Vec<(&str, i64)> = self
            .0
            .iter()
            .map(|(currency, minor)| (currency.as_str(), *minor))
            .collect();
        totals.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(b.0)));
        totals
    }

    /// The currency the KPI shows large: the one with the largest total.
    pub fn primary(&self) -> Option<(&str, i64)> {
        self.sorted().into_iter().next()
    }
}

impl Serialize for MoneyTotals {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let sorted = self.sorted();
        let mut seq = serializer.serialize_seq(Some(sorted.len()))?;
        for (currency, minor) in sorted {
            seq.serialize_element(&json!({ "currency": currency, "minor": minor }))?;
        }
        seq.end()
    }
}

#[cfg(test)]
mod tests {
    use std::str::FromStr;

    use super::*;

    fn decimal(text: &str) -> BigDecimal {
        BigDecimal::from_str(text).expect("a decimal")
    }

    #[test]
    fn minor_units_follow_the_currency() {
        assert_eq!(minor_unit_digits("eur"), 2);
        assert_eq!(minor_unit_digits("JPY"), 0);
        assert_eq!(minor_unit_digits("KWD"), 3);
        assert_eq!(minor_units(&decimal("1234.56"), "EUR"), Some(123_456));
        assert_eq!(minor_units(&decimal("1234.565"), "EUR"), Some(123_457));
        assert_eq!(minor_units(&decimal("-0.005"), "EUR"), Some(-1));
        assert_eq!(minor_units(&decimal("1500"), "JPY"), Some(1500));
        assert_eq!(minor_units(&decimal("1.2345"), "KWD"), Some(1235));
        assert_eq!(minor_units(&decimal("1e30"), "EUR"), None);
    }

    #[test]
    fn decimal_text_is_read_exactly() {
        assert_eq!(minor_units_of_text("1234.5", "EUR"), Some(123_450));
        assert_eq!(minor_units_of_text("0.105", "EUR"), Some(11));
        assert_eq!(minor_units_of_text("-12", "EUR"), Some(-1200));
        assert_eq!(minor_units_of_text("+.5", "EUR"), Some(50));
        assert_eq!(minor_units_of_text("1500.4", "JPY"), Some(1500));
        assert_eq!(minor_units_of_text("1e3", "EUR"), None);
        assert_eq!(minor_units_of_text("", "EUR"), None);
        assert_eq!(minor_units_of_text(".", "EUR"), None);
        assert_eq!(minor_units_of_text("99999999999999999999", "EUR"), None);
    }

    #[test]
    fn totals_stay_per_currency() {
        let mut totals = MoneyTotals::new();
        totals.add("eur", 1000);
        totals.add("USD", 5000);
        totals.add("EUR", 250);
        totals.add(" ", 99);
        assert_eq!(totals.get("EUR"), 1250);
        assert_eq!(totals.len(), 2);
        assert_eq!(totals.primary(), Some(("USD", 5000)));
        let mut more = MoneyTotals::single("GBP", 1);
        more.merge(&totals);
        assert_eq!(more.len(), 3);
        assert_eq!(
            serde_json::to_value(&more).expect("json"),
            json!([
                { "currency": "USD", "minor": 5000 },
                { "currency": "EUR", "minor": 1250 },
                { "currency": "GBP", "minor": 1 },
            ])
        );
        let mut big = MoneyTotals::single("EUR", i64::MAX);
        big.add("EUR", 1);
        assert_eq!(big.get("EUR"), i64::MAX);
        assert!(big.add_amount("EUR", &decimal("1.00")));
        assert!(!big.add_amount("EUR", &decimal("1e40")));
    }
}
