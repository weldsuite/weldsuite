//! The German advance VAT return (Umsatzsteuer-Voranmeldung, form USt 1 A,
//! filed in ELSTER): which box (*Kennzahl*) every ledger line goes in. From
//! the form of 2027 and the notes to it (USt 1 E).
//!
//! - A credit note takes its amount off the box of what it credits.
//! - Bases are in whole euros, without the cents. The form works out the VAT
//!   of the fixed rates (81, 86, 89 and 93) from them, so this does too; at
//!   another rate the user fills in the VAT as well (36, 98).
//! - A purchase on which the buyer owes the VAT is due (89 to 98, 47, 85) and
//!   deducted (61, 67).
//! - A claim that cannot be collected comes off its sales box, and is stated
//!   once more in 50.
//! - One-Stop Shop sales are taxed abroad: 45, without their VAT.
//! - WeldBooks does not know the import VAT paid to customs (62) and the
//!   special prepayment of a filer with a month's extension (39): the user
//!   fills them in.

use weldsuite_books_domain::js;

use super::{Boxes, Correction, Form, Line, Source};

/// The boxes with a base, in whole euros.
const BASES: [&str; 15] = [
    "b81", "b86", "b87", "b35", "b41", "b43", "b48", "b91", "b89", "b93", "b95", "b46", "b84",
    "b60", "b21",
];

pub(super) const FORM: Form = Form {
    country: "Germany",
    periods: &["monthly", "quarterly"],
    boxes: &[
        "b81", "b86", "b87", "b35", "b36", // taxable sales
        "b41", "b43", "b48", // exempt sales
        "b91", "b89", "b93", "b95", "b98", // acquisitions
        "b46", "b47", "b84", "b85", // the buyer owes the VAT
        "b60", "b21", "b45", // other sales
        "b66", "b61", "b62", "b67", // input VAT
        "b39", "b83", // balance
        "b50",
    ],
    manual: &[("m62", "b62"), ("m39", "b39")],
    derived: &["b83"],
    correction: Correction::NewReturn,
    fill,
    totals,
};

fn fill(boxes: &mut Boxes, lines: &[Line]) {
    for line in lines {
        if line.purchase {
            add_purchase(boxes, line);
        } else {
            add_sale(boxes, line);
        }
    }
    for key in BASES.into_iter().chain(["b45", "b50"]) {
        let whole = crate::nl::round2(boxes.get(key)).trunc();
        boxes.set(key, whole);
    }
}

/// Whether a rate is `percent`.
fn is_rate(line: &Line, percent: f64) -> bool {
    (line.rate - percent).abs() < 0.001
}

fn add_sale(boxes: &mut Boxes, line: &Line) {
    let base = match line.category.as_str() {
        "eu_b2b_service" => "b21",
        "reverse_charge" => "b60",
        "eu_b2b_goods" => "b41",
        "export_goods" => "b43",
        "outside_scope" | "eu_b2c_distance" | "oss" => "b45",
        "exempt" => "b48",
        _ if is_rate(line, 19.0) => "b81",
        _ if is_rate(line, 7.0) => "b86",
        _ if line.rate <= 0.0 => "b87",
        _ => "b35",
    };
    boxes.add(base, line.base);
    if base == "b35" {
        boxes.add("b36", line.tax);
    }
    if line.source == Source::WriteOff {
        boxes.add("b50", -line.base);
    }
}

fn add_purchase(boxes: &mut Boxes, line: &Line) {
    // The base, the VAT where the form does not work it out, and the
    // deduction.
    let (base, due, deducted) = match line.category.as_str() {
        "eu_b2b_goods" if is_rate(line, 19.0) => ("b89", None, "b61"),
        "eu_b2b_goods" if is_rate(line, 7.0) => ("b93", None, "b61"),
        "eu_b2b_goods" if line.rate <= 0.0 => ("b91", None, "b61"),
        "eu_b2b_goods" => ("b95", Some("b98"), "b61"),
        "eu_b2b_service" => ("b46", Some("b47"), "b67"),
        "reverse_charge" => ("b84", Some("b85"), "b67"),
        // Not in the German rates: import VAT is paid to customs, see 62.
        "import_goods" => return,
        _ => {
            boxes.add("b66", line.tax);
            return;
        }
    };
    boxes.add(base, line.base);
    if let Some(due) = due {
        boxes.add(due, line.tax);
    }
    boxes.add(deducted, line.tax);
}

/// The balance: box 83, negative for a refund.
fn totals(boxes: &mut Boxes) -> (f64, f64) {
    let sum = |keys: &[&str]| keys.iter().map(|key| boxes.get(key)).sum::<f64>();
    let worked_out = |key: &str, percent: f64| js::round_cents(boxes.get(key) * percent / 100.0);
    let due = worked_out("b81", 19.0)
        + worked_out("b86", 7.0)
        + worked_out("b89", 19.0)
        + worked_out("b93", 7.0)
        + sum(&["b36", "b98", "b47", "b85"]);
    let deductible = sum(&["b66", "b61", "b62", "b67", "b39"]);
    boxes.set("b83", crate::nl::round2(due - deductible));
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
    fn sales_go_to_the_box_of_their_rate_or_treatment() {
        let boxes = calculated(&[
            line("standard", false, 19.0, 1000.0),
            line("reduced", false, 7.0, 200.0),
            line("zero", false, 0.0, 10.0),
            line("standard", false, 16.0, 50.0),
            line("eu_b2b_goods", false, 0.0, 500.0),
            line("export_goods", false, 0.0, 600.0),
            line("exempt", false, 0.0, 5.0),
            line("reverse_charge", false, 0.0, 400.0),
            line("eu_b2b_service", false, 0.0, 300.0),
            line("outside_scope", false, 0.0, 70.0),
            // Sold to a French consumer: French VAT, declared in the OSS return.
            line("oss", false, 20.0, 30.0),
        ]);
        assert_eq!(
            filled(&boxes),
            [
                "b81 1000", "b86 200", "b87 10", "b35 50", "b36 8", "b41 500", "b43 600", "b48 5",
                "b60 400", "b21 300", "b45 100", "b83 212"
            ]
        );
        assert_eq!((boxes.get("r5a"), boxes.get("r5g")), (212.0, 212.0));
    }

    #[test]
    fn the_vat_is_worked_out_from_whole_euros_as_the_form_does() {
        let boxes = calculated(&[
            line("standard", false, 19.0, 100.6),
            line("standard", false, 19.0, 0.39),
            line("standard", true, 19.0, 10.55),
        ]);
        assert_eq!(filled(&boxes), ["b81 100", "b66 2", "b83 17"]);
    }

    #[test]
    fn credit_notes_come_off_their_box() {
        let boxes = calculated(&[
            line("standard", false, 19.0, 100.0),
            line("standard", false, 19.0, -300.0),
            line("standard", true, 19.0, 200.0),
            line("standard", true, 19.0, -100.0),
        ]);
        assert_eq!(filled(&boxes), ["b81 -200", "b66 19", "b83 -57"]);
    }

    #[test]
    fn a_purchase_with_vat_owed_by_the_buyer_is_due_and_deducted() {
        let boxes = calculated(&[
            line("eu_b2b_goods", true, 19.0, 1000.0),
            line("eu_b2b_goods", true, 7.0, 100.0),
            line("eu_b2b_service", true, 19.0, 200.0),
            line("reverse_charge", true, 19.0, 300.0),
        ]);
        assert_eq!(
            filled(&boxes),
            [
                "b89 1000", "b93 100", "b46 200", "b47 38", "b84 300", "b85 57", "b61 197",
                "b67 95"
            ]
        );
        assert_eq!(boxes.get("r5g"), 0.0);
    }

    #[test]
    fn an_invoice_that_is_never_paid_is_stated_twice() {
        let lost = Line {
            source: Source::WriteOff,
            ..line("standard", false, 19.0, -100.0)
        };
        let boxes = calculated(&[lost]);
        assert_eq!(filled(&boxes), ["b81 -100", "b83 -19", "b50 100"]);
        let paid = Line {
            source: Source::WriteOffRecovery,
            ..line("standard", false, 19.0, 100.0)
        };
        assert_eq!(filled(&calculated(&[paid])), ["b81 100", "b83 19"]);
    }

    #[test]
    fn import_vat_and_the_special_prepayment_are_filled_in() {
        let boxes = calculated(&[line("standard", false, 19.0, 1000.0)]);
        let input = json!({ "m62": 40.5, "m39": 9.5, "b83": 1 });
        let edited = boxes.adjusted(input.as_object().expect("an object"));
        assert_eq!(
            filled(&edited),
            ["b81 1000", "b62 40.5", "b39 9.5", "b83 140"]
        );
        let again = calculated(&[line("standard", false, 19.0, 2000.0)]).keeping_manual_of(&edited);
        assert_eq!(again.get("b83"), 330.0);
    }
}
