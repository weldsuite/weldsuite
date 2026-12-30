//! The VAT returns of the countries whose customers copy the boxes into the
//! tax office's own site (adapter feature `vatReport`): Belgium, Germany
//! and France. Nothing is sent and there is no file; a return is marked as
//! filed by hand.
//!
//! They live in `vat_returns` like the Dutch BTW-aangifte. `rubrieken` holds
//! the boxes of the country's form under its own keys, and the three totals
//! every country has under the Dutch keys, so what only reads the totals
//! (the list, the forecast, To process) works for all of them: `r5a` VAT
//! due, `r5b` VAT deductible, `r5g` the balance, negative for a refund.

mod be;
mod de;
mod fr;
mod lines;
#[cfg(test)]
mod testing;

use serde_json::{Map, Value};
use weldsuite_books_domain::js::{self, number_value};

use crate::nl::round2;

pub(crate) use lines::load;

/// The totals every country's return has.
pub(crate) const TOTALS: [&str; 3] = ["r5a", "r5b", "r5g"];

/// The VAT return of a country.
#[derive(Debug)]
pub(crate) struct Form {
    /// The country, in the messages to the user.
    pub country: &'static str,
    /// The periods it is filed for (`periodType`).
    pub periods: &'static [&'static str],
    /// The boxes, in the order of the form.
    boxes: &'static [&'static str],
    /// Amounts only the user knows (a correction of an earlier period, the
    /// import VAT paid to customs), each with the box it counts in.
    /// Calculating again keeps them.
    manual: &'static [(&'static str, &'static str)],
    /// Boxes that follow from the others.
    derived: &'static [&'static str],
    /// How a return that was filed is corrected.
    pub correction: Correction,
    fill: fn(&mut Boxes, &[Line]),
    /// Works out the derived boxes; VAT due and VAT deductible.
    totals: fn(&mut Boxes) -> (f64, f64),
}

/// What a taxpayer does about a mistake in a return that was filed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Correction {
    /// The difference goes in the next return (Belgium).
    NextReturn,
    /// The period is filed once more, with all its amounts (Germany, France).
    NewReturn,
}

/// The return of a country, `None` for one whose customers do not copy it
/// by hand.
pub(crate) fn form_of(country: Option<&str>) -> Option<&'static Form> {
    match country? {
        "BE" => Some(&be::FORM),
        "DE" => Some(&de::FORM),
        "FR" => Some(&fr::FORM),
        _ => None,
    }
}

/// What a tax-ledger line comes from, where the form treats it apart.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Source {
    Document,
    /// VAT back on an invoice the customer never paid.
    WriteOff,
    /// The customer paid after all.
    WriteOffRecovery,
}

/// How a purchase is spread over goods, services and investments; the three
/// add up to 1.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Kinds {
    pub goods: f64,
    pub services: f64,
    pub investments: f64,
}

impl Kinds {
    pub(crate) const SERVICES: Self = Self {
        goods: 0.0,
        services: 1.0,
        investments: 0.0,
    };
}

/// A line of the tax ledger as the forms read it, in the entity's currency.
#[derive(Debug, Clone)]
pub(crate) struct Line {
    pub category: String,
    pub purchase: bool,
    /// Percent.
    pub rate: f64,
    /// Negative on a credit note.
    pub base: f64,
    pub tax: f64,
    pub source: Source,
    pub kinds: Kinds,
}

/// The amounts of a return, box by box.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Boxes {
    form: &'static Form,
    amounts: Map<String, Value>,
}

impl PartialEq for Form {
    fn eq(&self, other: &Self) -> bool {
        self.country == other.country
    }
}

impl Boxes {
    fn empty(form: &'static Form) -> Self {
        let keys = form
            .boxes
            .iter()
            .copied()
            .chain(form.manual.iter().map(|(key, _)| *key))
            .chain(TOTALS);
        Self {
            form,
            amounts: keys
                .map(|key| (key.to_owned(), number_value(0.0)))
                .collect(),
        }
    }

    /// The return of the period's ledger lines.
    pub(crate) fn calculate(form: &'static Form, lines: &[Line]) -> Self {
        let mut boxes = Self::empty(form);
        (form.fill)(&mut boxes, lines);
        for key in form.boxes {
            let amount = round2(boxes.get(key));
            boxes.set(key, amount);
        }
        boxes.with_totals()
    }

    /// Stored boxes; what the stored return does not have is 0.
    pub(crate) fn read(form: &'static Form, stored: Option<&Value>) -> Option<Self> {
        let stored = stored?.as_object()?;
        let mut boxes = Self::empty(form);
        for (key, amount) in &mut boxes.amounts {
            let value = js::js_number_value(stored.get(key));
            if value.is_finite() {
                *amount = number_value(value);
            }
        }
        Some(boxes)
    }

    pub(crate) fn get(&self, key: &str) -> f64 {
        self.amounts.get(key).and_then(Value::as_f64).unwrap_or(0.0)
    }

    fn set(&mut self, key: &str, amount: f64) {
        debug_assert!(self.amounts.contains_key(key), "unknown box {key}");
        self.amounts.insert(key.to_owned(), number_value(amount));
    }

    fn add(&mut self, key: &str, amount: f64) {
        let sum = self.get(key) + amount;
        self.set(key, sum);
    }

    /// The boxes with what the user filled in. A manual amount moves the box it
    /// counts in along; derived boxes are worked out again.
    pub(crate) fn adjusted(&self, input: &Map<String, Value>) -> Self {
        let mut next = self.clone();
        let given = |key: &str| input.get(key).and_then(Value::as_f64).map(round2);
        for key in self.form.boxes {
            if let Some(amount) = given(key).filter(|_| !self.form.derived.contains(key)) {
                next.set(key, amount);
            }
        }
        for (key, counted_in) in self.form.manual {
            if let Some(amount) = given(key) {
                next.add(counted_in, amount - self.get(key));
                next.set(key, amount);
            }
        }
        next.with_totals()
    }

    /// Freshly calculated boxes with the manual amounts `before` had.
    pub(crate) fn keeping_manual_of(&self, before: &Self) -> Self {
        let manual = self
            .form
            .manual
            .iter()
            .map(|(key, _)| ((*key).to_owned(), number_value(before.get(key))))
            .collect();
        self.adjusted(&manual)
    }

    fn with_totals(mut self) -> Self {
        let (due, deductible) = (self.form.totals)(&mut self);
        self.set("r5a", round2(due));
        self.set("r5b", round2(deductible));
        self.set("r5g", round2(due - deductible));
        self
    }

    pub(crate) fn to_value(&self) -> Value {
        Value::Object(self.amounts.clone())
    }
}
