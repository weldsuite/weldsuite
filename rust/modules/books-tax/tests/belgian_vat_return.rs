//! The Belgian VAT return over the routes: the boxes come from the invoices
//! and bills of the period, a correction the user fills in counts and stays
//! after a recalculation, nothing is sent or downloaded, and the return is
//! marked as filed by hand.

mod country_books;

use country_books::{Books, filled};
use serde_json::{Value, json};
use weldsuite_testkit::id_of;

#[tokio::test]
async fn the_boxes_follow_from_the_books_and_are_filed_by_hand() {
    let entity = json!({
        "jurisdictionCode": "BE",
        "locale": "fr-BE",
        "taxIdentifiers": { "vatNumber": "BE 0123.456.749" },
        "bankDetails": { "iban": "BE68539007547034" },
        "address": { "line1": "Rue 1", "city": "Namur", "postalCode": "5000", "country": "BE" },
    });
    let Some(books) = Books::new("TVA", entity).await else {
        return;
    };
    // The books are in French, on the Belgian chart.
    books.find("/gl-accounts", "name", "Fournisseurs").await;
    books.invoice("1000.00", "TVA 21 %").await;
    let credited = books.invoice("100.00", "TVA 6 %").await;
    let credit = books.at(&format!("/invoices/{credited}/credit-note"));
    let note = id_of(&books.admin.create(&credit, Value::Null).await);
    let dated = json!({ "issueDate": "2026-12-01" });
    let path = books.at(&format!("/invoices/{note}"));
    books.admin.patch(&path, dated).await;
    books
        .post(&format!("/invoices/{note}/finalize"), Value::Null)
        .await;
    // Goods, a machine and a service on one bill.
    books
        .bill(&[
            ("200.00", "604000", "TVA 21 %"),
            ("100.00", "230000", "TVA 21 %"),
            ("50.00", "612300", "TVA 21 %"),
        ])
        .await;
    // Goods from another EU country: the buyer owes and deducts the VAT.
    books
        .bill(&[("400.00", "604000", "Achat de biens de l’UE 21 %")])
        .await;

    // Belgium has no yearly return.
    books.calculate(400, "yearly", "2026-12-31").await;
    let first = books.calculate(201, "quarterly", "2026-12-31").await;
    assert_eq!(
        filled(&first),
        [
            "b01 100",
            "b03 1000",
            "b49 100",
            "b54 216",
            "b55 84",
            "b59 157.5",
            "b64 6",
            "b71 136.5",
            "b81 600",
            "b82 50",
            "b83 100",
            "b86 400"
        ]
    );

    let id = id_of(&first);
    let one = books.at(&format!("/vat-returns/{id}"));
    let adjusted = books
        .admin
        .patch(&one, json!({ "rubrieken": { "m62": 36.5 } }))
        .await;
    assert_eq!(adjusted["rubrieken"]["b71"], json!(100));
    let again = books.calculate(200, "quarterly", "2026-12-31").await;
    assert_eq!(again["rubrieken"]["b62"], json!(36.5));
    assert_eq!(again["rubrieken"]["r5g"], json!(100));

    for (method, path) in [("POST", "file"), ("GET", "xml")] {
        let path = books.at(&format!("/vat-returns/{id}/{path}"));
        books.admin.expect(400, method, &path, Value::Null).await;
    }
    let filed = books
        .post(&format!("/vat-returns/{id}/mark-filed"), json!({}))
        .await;
    assert_eq!(filed["status"], "filed");
    let check = books
        .post(&format!("/vat-returns/{id}/suppletie"), Value::Null)
        .await;
    assert_eq!(check["correctionRequired"], json!(false));
    assert_eq!(check["netDiff"], json!(0));
    let listed = books.admin.get(&books.at("/vat-returns")).await;
    assert_eq!(listed[0]["rubrieken"]["b71"], json!(100));
}
