//! The German advance VAT return over the routes: the boxes come from the
//! invoices and bills of the period, import VAT is filled in by the user, and
//! a mistake in a filed return makes a corrected return of the same period.

mod country_books;

use country_books::{Books, filled};
use serde_json::{Value, json};
use weldsuite_testkit::id_of;

#[tokio::test]
async fn a_filed_return_is_corrected_with_a_new_one() {
    // A company without a VAT ID: its tax number is enough on an invoice.
    let entity = json!({
        "jurisdictionCode": "DE",
        "taxIdentifiers": { "registrationNumber": "21/815/08150" },
        "address": { "line1": "Weg 1", "city": "Berlin", "postalCode": "10115", "country": "DE" },
    });
    let Some(books) = Books::new("USt", entity).await else {
        return;
    };
    books.invoice("1000.60", "USt 19 %").await;
    books.invoice("100.00", "USt 7 %").await;
    books
        .invoice("50.00", "Leistungen außerhalb der EU (nicht steuerbar)")
        .await;
    books
        .bill(&[("200.00", "3200", "USt 19 %"), ("10.00", "4930", "USt 7 %")])
        .await;
    books
        .bill(&[("400.00", "3200", "Innergemeinschaftlicher Erwerb 19 %")])
        .await;

    // The yearly return is another form.
    books.calculate(400, "yearly", "2026-12-31").await;
    let first = books.calculate(201, "quarterly", "2026-12-31").await;
    assert_eq!(
        filled(&first),
        [
            "b45 50",
            "b61 76",
            "b66 38.7",
            "b81 1000",
            "b83 158.3",
            "b86 100",
            "b89 400"
        ]
    );

    let id = id_of(&first);
    let one = books.at(&format!("/vat-returns/{id}"));
    let adjusted = books
        .admin
        .patch(&one, json!({ "rubrieken": { "m62": 58.3 } }))
        .await;
    assert_eq!(adjusted["rubrieken"]["b83"], json!(100));
    books
        .post(&format!("/vat-returns/{id}/mark-filed"), json!({}))
        .await;
    let check = books.at(&format!("/vat-returns/{id}/suppletie"));
    let same = books.admin.expect(200, "POST", &check, Value::Null).await;
    assert_eq!(same["data"]["correctionRequired"], json!(false));

    // Filing locked the period; an admin opens it again for a forgotten sale.
    let locks = books.at(&format!(
        "/accounting-entities/{}/lock-dates",
        books.company
    ));
    books
        .admin
        .patch(&locks, json!({ "taxLockDate": null }))
        .await;
    // Below the Dutch threshold, and still a return of its own.
    books.invoice("100.00", "USt 19 %").await;
    let corrected = books.admin.expect(201, "POST", &check, Value::Null).await;
    let corrected = &corrected["data"];
    assert_eq!(corrected["netDiff"], json!(19));
    assert_eq!(corrected["recalculated"]["b81"], json!(1100));
    assert_eq!(corrected["recalculated"]["b62"], json!(58.3));
    assert!(corrected.get("suppletieDeadline").is_none());
    let path = books.at(&format!("/vat-returns/{}", id_of(corrected)));
    let stored = books.admin.get(&path).await;
    assert_eq!(stored["correctionOfId"], json!(id));
    assert_eq!(stored["status"], "calculated");
    assert_eq!(stored["suppletieDeadline"], Value::Null);

    // An EU purchase is due and deducted: nothing more to pay, and still two
    // boxes the tax office has wrong.
    books
        .post(
            &format!("/vat-returns/{}/mark-filed", id_of(corrected)),
            json!({}),
        )
        .await;
    books
        .admin
        .patch(&locks, json!({ "taxLockDate": null }))
        .await;
    books
        .bill(&[("100.00", "3200", "Innergemeinschaftlicher Erwerb 19 %")])
        .await;
    let second = books.admin.expect(201, "POST", &check, Value::Null).await;
    assert_eq!(second["data"]["netDiff"], json!(0));
    assert_eq!(second["data"]["recalculated"]["b89"], json!(500));
}
