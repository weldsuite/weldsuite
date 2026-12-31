//! The French VAT return over the routes: the lines come from the invoices
//! and bills of the period, the credit of the return before is filled in by
//! the user, and a filed return is corrected with a new one.

mod country_books;

use country_books::{Books, filled};
use serde_json::{Value, json};
use weldsuite_testkit::id_of;

#[tokio::test]
async fn the_ca3_of_a_quarter() {
    let entity = json!({
        "jurisdictionCode": "FR",
        "taxIdentifiers": { "vatNumber": "FR44732829320", "registrationNumber": "732829320" },
        "address": { "line1": "Rue 1", "city": "Paris", "postalCode": "75001", "country": "FR" },
    });
    let Some(books) = Books::new("CA3", entity).await else {
        return;
    };
    books.invoice("1000.60", "TVA 20 %").await;
    books.invoice("100.00", "TVA 5,5 %").await;
    books
        .invoice("50.00", "Services hors UE (non soumis à la TVA)")
        .await;
    // A computer is a fixed asset, paper is not.
    books
        .bill(&[
            ("500.00", "218300", "TVA 20 %"),
            ("20.00", "606400", "TVA 20 %"),
        ])
        .await;
    books
        .bill(&[("400.00", "607000", "Importation 20 %")])
        .await;

    // The simplified yearly return ended on 1 January 2027.
    books.calculate(400, "yearly", "2026-12-31").await;
    let first = books.calculate(201, "quarterly", "2026-12-31").await;
    assert_eq!(
        filled(&first),
        [
            "b08 1001", "b09 100", "b16 286", "b19 100", "b20 84", "b23 184", "b24 80", "b28 102",
            "bA1 1101", "bA4 400", "bE2 50", "bI1 400"
        ]
    );
    assert_eq!(first["rubrieken"]["t08"], json!(200));

    let id = id_of(&first);
    let one = books.at(&format!("/vat-returns/{id}"));
    let adjusted = books
        .admin
        .patch(&one, json!({ "rubrieken": { "m22": 150 } }))
        .await;
    assert_eq!(adjusted["rubrieken"]["b25"], json!(48));
    books
        .post(&format!("/vat-returns/{id}/mark-filed"), json!({}))
        .await;

    let locks = books.at(&format!(
        "/accounting-entities/{}/lock-dates",
        books.company
    ));
    books
        .admin
        .patch(&locks, json!({ "taxLockDate": null }))
        .await;
    books.invoice("100.00", "TVA 20 %").await;
    let check = books.at(&format!("/vat-returns/{id}/suppletie"));
    let corrected = books.admin.expect(201, "POST", &check, Value::Null).await;
    assert_eq!(corrected["data"]["netDiff"], json!(20));
    assert_eq!(corrected["data"]["recalculated"]["b25"], json!(28));
}
