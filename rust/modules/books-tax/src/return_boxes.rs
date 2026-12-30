//! The boxes of a stored VAT return, whichever country it is of: the Dutch
//! rubrieken, or the form of a country whose customers copy the boxes by
//! hand ([`crate::country_returns`]).

use serde_json::{Map, Value};
use weldsuite_books_domain::js::math_round;

use crate::country_returns::{Boxes, form_of};
use crate::nl::{self, Rubrieken, recompute_totals};

/// The Dutch boxes a user fills in, which calculating again keeps: the KOR
/// reduction and the estimates.
const DUTCH_MANUAL: [&str; 3] = ["r5d", "r5e", "r5f"];

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum ReturnBoxes {
    Dutch(Rubrieken),
    Country(Boxes),
}

impl ReturnBoxes {
    /// The stored boxes of a return of an entity in `country`, `None` when
    /// the return has none.
    pub(crate) fn read(country: Option<&str>, stored: Option<&Value>) -> Option<Self> {
        match form_of(country) {
            Some(form) => Boxes::read(form, stored).map(Self::Country),
            None => nl::normalize(stored).map(Self::Dutch),
        }
    }

    /// Freshly calculated boxes with what the user had filled in on the
    /// return before.
    pub(crate) fn keeping_manual_of(self, before: Option<Self>) -> Self {
        match (self, before) {
            (Self::Dutch(mut next), Some(Self::Dutch(kept))) => {
                for key in DUTCH_MANUAL {
                    next.set(key, kept.get(key));
                }
                Self::Dutch(recompute_totals(&next))
            }
            (Self::Country(next), Some(Self::Country(kept))) => {
                Self::Country(next.keeping_corrections_of(&kept))
            }
            (next, _) => next,
        }
    }

    /// The boxes with the amounts a user changed; what is no box is left out.
    pub(crate) fn adjusted(self, input: &Map<String, Value>) -> Self {
        match self {
            Self::Dutch(mut boxes) => {
                for key in nl::RUBRIEKEN {
                    if let Some(value) = input.get(key).and_then(Value::as_f64)
                        && value.is_finite()
                    {
                        boxes.set(key, math_round(value * 100.0) / 100.0);
                    }
                }
                Self::Dutch(recompute_totals(&boxes))
            }
            Self::Country(boxes) => Self::Country(boxes.adjusted(input)),
        }
    }

    /// What there is to pay; negative comes back.
    pub(crate) fn balance(&self) -> f64 {
        match self {
            Self::Dutch(boxes) => boxes.get("r5g"),
            Self::Country(boxes) => boxes.get("r5g"),
        }
    }

    pub(crate) fn to_value(&self) -> Value {
        match self {
            Self::Dutch(boxes) => boxes.to_value(),
            Self::Country(boxes) => boxes.to_value(),
        }
    }

    /// A return as its row holds it, with the boxes in the current layout.
    pub(crate) fn normalized(country: Option<&str>, mut row: Value) -> Value {
        let boxes = Self::read(country, row.get("rubrieken"));
        if let Value::Object(map) = &mut row {
            map.insert(
                "rubrieken".into(),
                boxes.map_or(Value::Null, |boxes| boxes.to_value()),
            );
        }
        row
    }
}
