//! What the unit tests of the forms share.

use super::{Boxes, Kinds, Line, Source};

/// A line of a document, for services, with the VAT of its rate.
pub(super) fn line(category: &str, purchase: bool, rate: f64, base: f64) -> Line {
    Line {
        category: category.to_owned(),
        purchase,
        rate,
        base,
        tax: crate::nl::round2(base * rate / 100.0),
        source: Source::Document,
        kinds: Kinds::SERVICES,
    }
}

/// The boxes that are not 0, as `key amount`, in the order of the form.
pub(super) fn filled(boxes: &Boxes) -> Vec<String> {
    boxes
        .form
        .boxes
        .iter()
        .filter(|key| boxes.get(key) != 0.0)
        .map(|key| format!("{key} {}", boxes.get(key)))
        .collect()
}
