//! The French VAT return (form 3310-CA3): which line every ledger line goes
//! in. From the notice of the DGFiP to the form of 2026. The keys are the
//! lines: `bA1` is line A1. A line of section B has two amounts, `b08` without
//! VAT and `t08` its VAT.
//!
//! - Every amount is in whole euros, and none is negative.
//! - A credit note to a customer is in B5 (F8 when it had no VAT) and its VAT
//!   in 21; the VAT of one from a supplier is paid back in 15.
//! - A purchase on which the buyer owes the VAT is in A2, A3 or B2 and in the
//!   line of its rate, and deducted in 19 or 20. That goes for imports too
//!   (A4, I1 to I5).
//! - The VAT of a claim that is lost for good is in 21; when the customer
//!   pays after all it is paid back in 15.
//! - One-Stop Shop sales are taxed abroad: E3, without their VAT.
//! - The credit of the return before (22) is what that one left in line 27,
//!   which depends on what the user asked back: the user fills it in.

use weldsuite_books_domain::js;

use super::{Boxes, Correction, Form, Line, Source};

/// The lines of a rate: percent, amount without VAT and VAT.
type Rate = (f64, &'static str, &'static str);

const RATES: [Rate; 4] = [
    (20.0, "b08", "t08"),
    (10.0, "b9B", "t9B"),
    (5.5, "b09", "t09"),
    (2.1, "bT6", "tT6"),
];

const IMPORT_RATES: [Rate; 4] = [
    (20.0, "bI1", "tI1"),
    (10.0, "bI2", "tI2"),
    (5.5, "bI4", "tI4"),
    (2.1, "bI5", "tI5"),
];

pub(super) const FORM: Form = Form {
    country: "France",
    periods: &["monthly", "quarterly"],
    boxes: &[
        "bA1", "bA2", "bA3", "bA4", "bB2", "bB5", // taxed
        "bE1", "bE2", "bE3", "bF2", "bF8", // not taxed
        "b08", "t08", "b09", "t09", "b9B", "t9B", "bT6", "tT6", "b13", "t13", // per rate
        "bI1", "tI1", "bI2", "tI2", "bI4", "tI4", "bI5", "tI5", // imports per rate
        "b15", "b16", "b17", // due
        "b19", "b20", "b21", "b22", "b23", "b24", // deductible
        "b25", "b28", // balance
    ],
    manual: &[("m22", "b22")],
    derived: &[
        "t08", "t09", "t9B", "tT6", "tI1", "tI2", "tI4", "tI5", "b16", "b23", "b25", "b28",
    ],
    correction: Correction::NewReturn,
    fill,
    totals,
};

/// To the nearest euro; half a euro counts as one.
fn whole_euros(amount: f64) -> f64 {
    crate::nl::round2(amount).round()
}

fn fill(boxes: &mut Boxes, lines: &[Line]) {
    for line in lines {
        if line.purchase {
            add_purchase(boxes, line);
        } else {
            add_sale(boxes, line);
        }
    }
    for key in FORM.boxes {
        let whole = whole_euros(boxes.get(key));
        boxes.set(key, whole);
    }
}

fn is_credit(line: &Line) -> bool {
    line.base < 0.0 || line.tax < 0.0
}

/// Puts a taxed line in the lines of its rate; the form works out the VAT of
/// the fixed rates (`totals`).
fn add_to_rate(boxes: &mut Boxes, rates: &[Rate], line: &Line) {
    let found = rates
        .iter()
        .find(|(percent, _, _)| (line.rate - percent).abs() < 0.001);
    if let Some((_, base, _)) = found {
        boxes.add(base, line.base);
    } else {
        boxes.add("b13", line.base);
        boxes.add("t13", line.tax);
    }
}

fn add_sale(boxes: &mut Boxes, line: &Line) {
    let untaxed = match line.category.as_str() {
        "export_goods" => Some("bE1"),
        "eu_b2b_goods" => Some("bF2"),
        "eu_b2c_distance" | "oss" => Some("bE3"),
        "eu_b2b_service" | "reverse_charge" | "outside_scope" => Some("bE2"),
        _ if line.rate <= 0.0 => Some("bE2"),
        _ => None,
    };
    // The VAT of another country goes into the One-Stop Shop return.
    let tax = if untaxed.is_some() { 0.0 } else { line.tax };
    match (line.source, untaxed) {
        (Source::WriteOff, _) => boxes.add("b21", -tax),
        (Source::WriteOffRecovery, _) => boxes.add("b15", tax),
        (Source::Document, Some(_)) if is_credit(line) => boxes.add("bF8", -line.base),
        (Source::Document, Some(key)) => boxes.add(key, line.base),
        (Source::Document, None) if is_credit(line) => {
            boxes.add("bB5", -line.base);
            boxes.add("b21", -tax);
        }
        (Source::Document, None) => {
            boxes.add("bA1", line.base);
            add_to_rate(boxes, &RATES, line);
        }
    }
}

fn add_purchase(boxes: &mut Boxes, line: &Line) {
    // Where the base goes when the buyer owes the VAT.
    let owed = match line.category.as_str() {
        "reverse_charge" => Some("bA2"),
        "eu_b2b_service" => Some("bA3"),
        "import_goods" => Some("bA4"),
        "eu_b2b_goods" => Some("bB2"),
        _ => None,
    };
    if is_credit(line) {
        boxes.add("b15", -line.tax);
        if owed.is_some() {
            // What was due comes back, and its deduction is paid back.
            boxes.add("bB5", -line.base);
            boxes.add("b21", -line.tax);
        }
        return;
    }
    if let Some(key) = owed {
        let import = key == "bA4";
        boxes.add(key, line.base);
        add_to_rate(boxes, if import { &IMPORT_RATES } else { &RATES }, line);
        if key == "bB2" {
            boxes.add("b17", line.tax);
        }
        if import {
            boxes.add("b24", line.tax);
        }
    }
    boxes.add("b19", line.tax * line.kinds.investments);
    boxes.add("b20", line.tax * (1.0 - line.kinds.investments));
}

/// The VAT per rate, lines 16 and 23, and the balance: 28 to pay, or the
/// credit 25.
fn totals(boxes: &mut Boxes) -> (f64, f64) {
    let mut due = boxes.get("t13") + boxes.get("b15");
    for (percent, base, tax) in RATES.into_iter().chain(IMPORT_RATES) {
        let vat = whole_euros(js::round_cents(boxes.get(base) * percent / 100.0));
        boxes.set(tax, vat);
        due += vat;
    }
    let deductible: f64 = ["b19", "b20", "b21", "b22"]
        .iter()
        .map(|key| boxes.get(key))
        .sum();
    boxes.set("b16", due);
    boxes.set("b23", deductible);
    boxes.set("b25", (deductible - due).max(0.0));
    boxes.set("b28", (due - deductible).max(0.0));
    (due, deductible)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::super::Kinds;
    use super::*;

    fn line(category: &str, purchase: bool, rate: f64, base: f64) -> Line {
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

    /// The boxes that are not 0, as `key amount`.
    fn filled(boxes: &Boxes) -> Vec<String> {
        FORM.boxes
            .iter()
            .filter(|key| boxes.get(key) != 0.0)
            .map(|key| format!("{key} {}", boxes.get(key)))
            .collect()
    }

    fn calculated(lines: &[Line]) -> Boxes {
        Boxes::calculate(&FORM, lines)
    }

    #[test]
    fn sales_go_to_their_line_and_the_line_of_their_rate() {
        let boxes = calculated(&[
            line("standard", false, 20.0, 1000.0),
            line("reduced", false, 10.0, 200.0),
            line("reduced", false, 5.5, 100.0),
            line("reduced", false, 2.1, 300.0),
            line("standard", false, 8.5, 100.0),
            line("exempt", false, 0.0, 5.0),
            line("reverse_charge", false, 0.0, 400.0),
            line("eu_b2b_service", false, 0.0, 300.0),
            line("outside_scope", false, 0.0, 70.0),
            line("eu_b2b_goods", false, 0.0, 500.0),
            line("export_goods", false, 0.0, 600.0),
            // Sold to a German consumer: German VAT, declared in the OSS return.
            line("oss", false, 19.0, 50.0),
        ]);
        assert_eq!(
            filled(&boxes),
            [
                "bA1 1700", "bE1 600", "bE2 775", "bE3 50", "bF2 500", "b08 1000", "t08 200",
                "b09 100", "t09 6", "b9B 200", "t9B 20", "bT6 300", "tT6 6", "b13 100", "t13 9",
                "b16 241", "b28 241"
            ]
        );
        assert_eq!((boxes.get("r5a"), boxes.get("r5g")), (241.0, 241.0));
    }

    #[test]
    fn amounts_are_rounded_to_the_nearest_euro() {
        let boxes = calculated(&[
            line("standard", false, 20.0, 1000.3),
            line("standard", false, 20.0, 0.2),
            line("standard", true, 20.0, 12.45),
        ]);
        assert_eq!(
            filled(&boxes),
            [
                "bA1 1001", "b08 1001", "t08 200", "b16 200", "b20 2", "b23 2", "b28 198"
            ]
        );
    }

    #[test]
    fn credit_notes_have_their_own_lines() {
        let boxes = calculated(&[
            line("standard", false, 20.0, 1000.0),
            line("standard", false, 20.0, -100.0),
            line("eu_b2b_goods", false, 0.0, -40.0),
            line("oss", false, 19.0, -10.0),
            line("standard", true, 20.0, 200.0),
            line("standard", true, 20.0, -50.0),
        ]);
        assert_eq!(
            filled(&boxes),
            [
                "bA1 1000", "bB5 100", "bF8 50", "b08 1000", "t08 200", "b15 10", "b16 210",
                "b20 40", "b21 20", "b23 60", "b28 150"
            ]
        );
    }

    #[test]
    fn a_purchase_with_vat_owed_by_the_buyer_is_due_and_deducted() {
        let machine = Kinds {
            goods: 0.0,
            services: 0.25,
            investments: 0.75,
        };
        let boxes = calculated(&[
            Line {
                kinds: machine,
                ..line("eu_b2b_goods", true, 20.0, 1000.0)
            },
            line("eu_b2b_service", true, 20.0, 100.0),
            line("reverse_charge", true, 20.0, 200.0),
            line("import_goods", true, 20.0, 300.0),
            line("import_goods", true, 5.5, 200.0),
        ]);
        assert_eq!(
            filled(&boxes),
            [
                "bA2 200", "bA3 100", "bA4 500", "bB2 1000", "b08 1300", "t08 260", "bI1 300",
                "tI1 60", "bI4 200", "tI4 11", "b16 331", "b17 200", "b19 150", "b20 181",
                "b23 331", "b24 71"
            ]
        );
        assert_eq!(boxes.get("r5g"), 0.0);
    }

    #[test]
    fn a_credit_note_on_such_a_purchase_takes_both_sides_back() {
        let boxes = calculated(&[line("eu_b2b_service", true, 20.0, -100.0)]);
        assert_eq!(
            filled(&boxes),
            ["bB5 100", "b15 20", "b16 20", "b21 20", "b23 20"]
        );
    }

    #[test]
    fn an_invoice_that_is_never_paid_gives_its_vat_back() {
        let lost = Line {
            source: Source::WriteOff,
            ..line("standard", false, 20.0, -100.0)
        };
        let boxes = calculated(&[lost]);
        assert_eq!(filled(&boxes), ["b21 20", "b23 20", "b25 20"]);
        assert_eq!(boxes.get("r5g"), -20.0);
        let paid = Line {
            source: Source::WriteOffRecovery,
            ..line("standard", false, 20.0, 100.0)
        };
        assert_eq!(filled(&calculated(&[paid])), ["b15 20", "b16 20", "b28 20"]);
    }

    #[test]
    fn the_credit_of_the_return_before_is_filled_in() {
        let boxes = calculated(&[line("standard", false, 20.0, 1000.0)]);
        let input = json!({ "m22": 250, "b28": 1 });
        let edited = boxes.adjusted(input.as_object().expect("an object"));
        assert_eq!(
            filled(&edited),
            [
                "bA1 1000", "b08 1000", "t08 200", "b16 200", "b22 250", "b23 250", "b25 50"
            ]
        );
        let again = calculated(&[line("standard", false, 20.0, 2000.0)]).keeping_manual_of(&edited);
        assert_eq!(again.get("b28"), 150.0);
    }
}
