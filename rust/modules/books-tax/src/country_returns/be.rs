//! The Belgian periodic VAT return (form 625, filed on Intervat or
//! `MyMinfin`): which grid (*rooster*, *grille*) every ledger line goes in.
//! From the notice of the FPS Finance to the return.
//!
//! - Turnover (00 to 47) excludes credit notes: those are grid 48 (EU
//!   customers) or 49, and their VAT is grid 64.
//! - Purchases (81 to 88) are less the credit notes received, which are
//!   stated again in 84 or 85; their VAT is grid 63.
//! - A purchase on which the buyer owes the VAT is in 81 to 83 and in 86, 87
//!   or 88, its VAT due in 55, 56 or 57 and deducted in 59.
//! - One-Stop Shop sales are turnover in 47 as well, without their VAT.

use super::{Boxes, Correction, Form, Line, Source};

/// Grids that hold no negative amounts.
const NOT_NEGATIVE: [&str; 6] = ["b81", "b82", "b83", "b86", "b87", "b88"];

pub(super) const FORM: Form = Form {
    country: "Belgium",
    periods: &["monthly", "quarterly"],
    boxes: &[
        "b00", "b01", "b02", "b03", "b44", "b45", "b46", "b47", "b48", "b49", // sales
        "b81", "b82", "b83", "b84", "b85", "b86", "b87", "b88", // purchases
        "b54", "b55", "b56", "b57", "b61", "b63", // due
        "b59", "b62", "b64", // deductible
        "b71", "b72", // balance
    ],
    manual: &[("m61", "b61"), ("m62", "b62")],
    derived: &["b71", "b72"],
    correction: Correction::NextReturn,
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
    for key in NOT_NEGATIVE {
        let amount = boxes.get(key).max(0.0);
        boxes.set(key, amount);
    }
}

fn is_credit(line: &Line) -> bool {
    line.base < 0.0 || line.tax < 0.0
}

/// The turnover grid of a sale.
fn sale_grid(line: &Line) -> &'static str {
    match line.category.as_str() {
        "eu_b2b_service" => "b44",
        "reverse_charge" => "b45",
        "eu_b2b_goods" => "b46",
        "export_goods" | "outside_scope" | "eu_b2c_distance" | "oss" => "b47",
        _ if line.rate <= 0.0 => "b00",
        _ if line.rate <= 6.0 => "b01",
        _ if line.rate <= 12.0 => "b02",
        _ => "b03",
    }
}

fn add_sale(boxes: &mut Boxes, line: &Line) {
    let grid = sale_grid(line);
    // The VAT of another country goes into the One-Stop Shop return.
    let tax = if grid == "b47" { 0.0 } else { line.tax };
    match line.source {
        Source::WriteOffRecovery => boxes.add("b61", tax),
        Source::WriteOff => {
            boxes.add("b49", -line.base);
            boxes.add("b62", -tax);
        }
        Source::Document if is_credit(line) => {
            let credit = if matches!(grid, "b44" | "b46") {
                "b48"
            } else {
                "b49"
            };
            boxes.add(credit, -line.base);
            boxes.add("b64", -tax);
        }
        Source::Document => {
            boxes.add(grid, line.base);
            boxes.add("b54", tax);
        }
    }
}

fn add_purchase(boxes: &mut Boxes, line: &Line) {
    boxes.add("b81", line.base * line.kinds.goods);
    boxes.add("b82", line.base * line.kinds.services);
    boxes.add("b83", line.base * line.kinds.investments);
    // The base and the VAT of a purchase the buyer owes the VAT on.
    let owed = match line.category.as_str() {
        "eu_b2b_goods" => Some(("b86", "b55")),
        "eu_b2b_service" => Some(("b88", "b55")),
        "reverse_charge" => Some(("b87", "b56")),
        "import_goods" => Some(("b87", "b57")),
        _ => None,
    };
    if let Some((base, _)) = owed {
        boxes.add(base, line.base);
    }
    if is_credit(line) {
        let european = matches!(owed, Some(("b86" | "b88", _)));
        boxes.add(if european { "b84" } else { "b85" }, -line.base);
        if owed.is_some() {
            // What was due comes back, and so does its deduction.
            boxes.add("b62", -line.tax);
            boxes.add("b61", -line.tax);
        } else {
            boxes.add("b63", -line.tax);
        }
        return;
    }
    if let Some((_, due)) = owed {
        boxes.add(due, line.tax);
    }
    boxes.add("b59", line.tax);
}

/// XX and YY of the form, and the balance: grid 71 to pay, or 72 to get back.
fn totals(boxes: &mut Boxes) -> (f64, f64) {
    let sum = |keys: &[&str]| keys.iter().map(|key| boxes.get(key)).sum::<f64>();
    let due = sum(&["b54", "b55", "b56", "b57", "b61", "b63"]);
    let deductible = sum(&["b59", "b62", "b64"]);
    let balance = crate::nl::round2(due - deductible);
    boxes.set("b71", balance.max(0.0));
    boxes.set("b72", (-balance).max(0.0));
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
    fn sales_go_to_the_grid_of_their_rate_or_treatment() {
        let boxes = calculated(&[
            line("standard", false, 21.0, 1000.0),
            line("reduced", false, 12.0, 100.0),
            line("reduced", false, 6.0, 200.0),
            line("zero", false, 0.0, 10.0),
            line("exempt", false, 0.0, 5.0),
            line("eu_b2b_service", false, 0.0, 300.0),
            line("reverse_charge", false, 0.0, 400.0),
            line("eu_b2b_goods", false, 0.0, 500.0),
            line("export_goods", false, 0.0, 600.0),
            // Sold to a French consumer: French VAT, declared in the OSS return.
            line("oss", false, 20.0, 50.0),
        ]);
        assert_eq!(
            filled(&boxes),
            [
                "b00 15", "b01 200", "b02 100", "b03 1000", "b44 300", "b45 400", "b46 500",
                "b47 650", "b54 234", "b71 234"
            ]
        );
        assert_eq!((boxes.get("r5a"), boxes.get("r5g")), (234.0, 234.0));
    }

    #[test]
    fn credit_notes_have_their_own_grids() {
        let boxes = calculated(&[
            line("standard", false, 21.0, 1000.0),
            line("standard", false, 21.0, -100.0),
            line("eu_b2b_goods", false, 0.0, -40.0),
            line("oss", false, 20.0, -10.0),
            line("standard", true, 21.0, 200.0),
            line("standard", true, 21.0, -50.0),
        ]);
        assert_eq!(
            filled(&boxes),
            [
                "b03 1000",
                "b48 40",
                "b49 110",
                "b82 150",
                "b85 50",
                "b54 210",
                "b63 10.5",
                "b59 42",
                "b64 21",
                "b71 157.5"
            ]
        );
    }

    #[test]
    fn a_purchase_with_vat_owed_by_the_buyer_is_due_and_deducted() {
        let stock = Kinds {
            goods: 0.75,
            services: 0.0,
            investments: 0.25,
        };
        let boxes = calculated(&[
            Line {
                kinds: stock,
                ..line("eu_b2b_goods", true, 21.0, 1000.0)
            },
            line("eu_b2b_service", true, 21.0, 100.0),
            line("reverse_charge", true, 21.0, 200.0),
            line("import_goods", true, 21.0, 300.0),
        ]);
        assert_eq!(
            filled(&boxes),
            [
                "b81 750", "b82 600", "b83 250", "b86 1000", "b87 500", "b88 100", "b55 231",
                "b56 42", "b57 63", "b59 336"
            ]
        );
        assert_eq!(boxes.get("r5g"), 0.0);
    }

    #[test]
    fn a_credit_note_on_such_a_purchase_takes_both_sides_back() {
        let boxes = calculated(&[line("eu_b2b_service", true, 21.0, -100.0)]);
        assert_eq!(filled(&boxes), ["b84 100", "b61 21", "b62 21"]);
        assert_eq!(boxes.get("r5g"), 0.0);
    }

    #[test]
    fn an_invoice_that_is_never_paid_gives_its_vat_back() {
        let lost = Line {
            source: Source::WriteOff,
            ..line("standard", false, 21.0, -100.0)
        };
        let boxes = calculated(&[lost]);
        assert_eq!(filled(&boxes), ["b49 100", "b62 21", "b72 21"]);
        assert_eq!(boxes.get("r5g"), -21.0);
        let paid = Line {
            source: Source::WriteOffRecovery,
            ..line("standard", false, 21.0, 100.0)
        };
        assert_eq!(filled(&calculated(&[paid])), ["b61 21", "b71 21"]);
    }

    #[test]
    fn corrections_count_in_their_grid_and_survive_a_recalculation() {
        let first = calculated(&[line("standard", false, 21.0, 100.0)]);
        let input = json!({ "m61": 10, "b00": 7.005, "b71": 999, "unknown": 1 });
        let edited = first.adjusted(input.as_object().expect("an object"));
        assert_eq!(
            filled(&edited),
            ["b00 7.01", "b03 100", "b54 21", "b61 10", "b71 31"]
        );
        let input = json!({ "m61": 4 });
        let edited = edited.adjusted(input.as_object().expect("an object"));
        assert_eq!((edited.get("b61"), edited.get("r5a")), (4.0, 25.0));

        let stored = Boxes::read(&FORM, Some(&edited.to_value()));
        assert_eq!(stored.as_ref(), Some(&edited));
        let again = calculated(&[line("standard", false, 21.0, 200.0)]).keeping_manual_of(&edited);
        assert_eq!(filled(&again), ["b03 200", "b54 42", "b61 4", "b71 46"]);
    }
}
