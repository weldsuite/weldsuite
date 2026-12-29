use serde_json::{Value, json};
use weldsuite_books_domain::http::validate_value;

use super::read_input;

fn accepted(body: &Value) -> bool {
    validate_value(body, read_input).is_ok()
}

#[test]
fn an_installment_has_one_value_and_one_moment() {
    assert!(accepted(
        &json!({ "name": "Start", "amount": "2500.00", "dueOn": "2027-01-31" })
    ));
    assert!(accepted(
        &json!({ "name": "Launch", "percentage": 40, "milestoneId": "ms_1", "amount": null, "dueOn": null })
    ));
    for wrong in [
        json!({ "name": " ", "amount": "1", "dueOn": "2027-01-31" }),
        json!({ "amount": "1", "dueOn": "2027-01-31" }),
        json!({ "name": "x", "dueOn": "2027-01-31" }),
        json!({ "name": "x", "amount": "1", "percentage": "1", "dueOn": "2027-01-31" }),
        json!({ "name": "x", "amount": "0", "dueOn": "2027-01-31" }),
        json!({ "name": "x", "amount": "-5", "dueOn": "2027-01-31" }),
        json!({ "name": "x", "percentage": "100.01", "dueOn": "2027-01-31" }),
        json!({ "name": "x", "amount": "1" }),
        json!({ "name": "x", "amount": "1", "dueOn": "31-01-2027" }),
        json!({ "name": "x", "amount": "1", "dueOn": "2027-01-31", "milestoneId": "ms_1" }),
    ] {
        assert!(!accepted(&wrong), "{wrong}");
    }
}
