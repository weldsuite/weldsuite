use super::*;
use weldsuite_books_domain::time_billing::RateSource;

fn customer(name: &str) -> Customer {
    Customer {
        id: name.to_lowercase(),
        name: name.to_owned(),
    }
}

fn found(names: &[&str], words: &str) -> Vec<String> {
    let customers = names.iter().map(|name| customer(name)).collect();
    customers_named(customers, words)
        .into_iter()
        .map(|c| c.name)
        .collect()
}

#[test]
fn the_customer_is_found_by_its_name() {
    let names = ["Bakker Bouw", "Studio Noord", "Van der Berg BV"];
    assert_eq!(
        found(&names, "invoice Bakker for last week"),
        ["Bakker Bouw"]
    );
    assert_eq!(found(&names, "bakkers uren factureren"), ["Bakker Bouw"]);
    assert_eq!(found(&names, "invoice de Berg"), ["Van der Berg BV"]);
    // "van" and "der" name nobody.
    assert_eq!(found(&names, "een factuur van der week"), [] as [&str; 0]);
}

#[test]
fn two_customers_of_one_name_are_a_choice_until_one_is_named_better() {
    let names = ["Bakker Bouw", "Bakker Jansen"];
    assert_eq!(found(&names, "invoice Bakker"), names);
    assert_eq!(found(&names, "invoice bakker jansen"), ["Bakker Jansen"]);
}

fn entry(id: &str, project: &str, date: &str) -> Priced {
    Priced {
        id: id.into(),
        project_id: project.into(),
        project_name: project.to_uppercase(),
        contact_id: None,
        contact_name: None,
        task_id: None,
        task_title: None,
        user_id: "u".into(),
        user_name: "Tom".into(),
        date: day(&json!(date)).unwrap_or(Date::MIN),
        description: None,
        activity: None,
        minutes: 60.0,
        rate: 85.0,
        rate_source: RateSource::Project,
        currency: "EUR".into(),
        invoice_id: None,
        billable: true,
        status: "draft".into(),
    }
}

fn known() -> Known {
    let entries = vec![
        entry("a", "kitchen", "2027-01-04"),
        entry("b", "kitchen", "2026-12-20"),
        entry("c", "garden", "2027-01-05"),
    ];
    let earlier = vec![("2026-0131".to_owned(), Vec::new())];
    Known::new(entries, Vec::new(), earlier)
}

#[test]
fn only_the_hours_of_the_period_and_project_are_billed() {
    let object = json!({
        "useHours": true, "from": "2027-01-04", "to": "2027-01-10", "projects": [1],
        "costs": [1, 9], "daysToPay": "30", "discountPercent": "110",
    });
    let plan = Plan::of(&object, &known());
    assert_eq!(plan.entry_ids, ["a"]);
    // There is no cost 1, and no discount of 110%.
    assert_eq!(plan.cost_indexes.len(), 0);
    assert_eq!(plan.discount, None);
    assert_eq!(plan.days_to_pay, Some(30));
}

#[test]
fn a_price_nobody_said_stays_open_and_an_unknown_invoice_is_no_reason() {
    let object = json!({ "newLines": [
        { "description": "Chair", "quantity": "2", "unitPrice": "150", "earlier": "2026-0131" },
        { "description": "Lamp", "quantity": "", "unitPrice": "", "earlier": "2020-1" },
        { "description": " ", "quantity": "1", "unitPrice": "1", "earlier": "" },
    ] });
    let plan = Plan::of(&object, &known());
    assert_eq!(plan.lines.len(), 2);
    assert_eq!(plan.lines[0].earlier.as_deref(), Some("2026-0131"));
    assert_eq!(plan.lines[1].quantity, "1");
    assert_eq!(plan.lines[1].unit_price, None);
    assert_eq!(plan.lines[1].earlier, None);
}

#[test]
fn changes_touch_only_what_the_person_names() {
    let line = |id: &str, price: &str| LineInput {
        id: Some(id.into()),
        description: id.into(),
        quantity: "3".into(),
        unit_price: price.into(),
        discount_percent: "0".into(),
        ..LineInput::default()
    };
    let object = json!({
        "changes": [
            { "line": 1, "remove": false, "description": "", "quantity": "4", "unitPrice": "", "discountPercent": "" },
            { "line": 2, "remove": true, "description": "", "quantity": "", "unitPrice": "", "discountPercent": "" },
            { "line": 9, "remove": true, "description": "", "quantity": "", "unitPrice": "", "discountPercent": "" },
        ],
        "newLines": [{ "description": "Lamp", "quantity": "1", "unitPrice": "40", "earlier": "" }],
        "discountPercent": "10",
    });
    let plan = Plan::of(&object, &known());
    let lines = plan.apply(vec![line("one", "85"), line("two", "20")], Some("tax_1"));
    assert_eq!(lines.len(), 2);
    assert_eq!(lines[0].id.as_deref(), Some("one"));
    assert_eq!(
        (lines[0].quantity.as_str(), lines[0].unit_price.as_str()),
        ("4", "85")
    );
    assert_eq!(lines[1].tax_rate_id.as_deref(), Some("tax_1"));
    assert!(lines.iter().all(|line| line.discount_percent == "10"));
}

#[test]
fn of_too_many_hours_the_newest_are_known() {
    let old = std::iter::repeat_n(entry("old", "kitchen", "2026-06-01"), MAX_LISTED);
    let entries = old.chain([entry("new", "garden", "2027-01-05")]).collect();
    let known = Known::new(entries, Vec::new(), Vec::new());
    assert_eq!(known.entries.len(), MAX_LISTED);
    assert_eq!(known.entries.last().map(|e| e.id.as_str()), Some("new"));
}
