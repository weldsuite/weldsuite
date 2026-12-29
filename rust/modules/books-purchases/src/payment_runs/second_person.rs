//! Asking the second person about a payment batch, and telling its maker the
//! answer: in-app notifications and pushes that open the bills to pay. Both
//! are best effort; the batch waits either way, on Today too.

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use weldsuite_books_domain::http::{BooksState, Caller};
use weldsuite_books_domain::js::{math_round, parse_float};
use weldsuite_books_domain::second_person;
use weldsuite_db::{PgPool, orm};
use weldsuite_i18n::Locale;
use weldsuite_notifications::{NewNotification, Notifier, create_and_deliver};
use weldsuite_schema::tenant::{workspace_members, workspace_settings};

use super::runs::{s, text};

/// Where the bills to pay are, and the batches that wait.
const PAGE: &str = "/weldbooks/today/pay";

async fn locale(db: &PgPool) -> Locale {
    let language: Option<String> = workspace_settings::Entity::find()
        .select_only()
        .column(workspace_settings::Column::Language)
        .into_tuple::<Option<String>>()
        .one(&orm(db))
        .await
        .ok()
        .flatten()
        .flatten();
    Locale::resolve([language.as_deref()])
}

async fn name_of(db: &PgPool, user_id: &str) -> Option<String> {
    workspace_members::Entity::find()
        .select_only()
        .column(workspace_members::Column::Name)
        .filter(workspace_members::Column::UserId.eq(user_id))
        .into_tuple::<Option<String>>()
        .one(&orm(db))
        .await
        .ok()
        .flatten()
        .flatten()
        .filter(|name| !name.is_empty())
}

/// The suppliers a batch pays, as one line.
fn payees(batch: &Value) -> String {
    let mut names: Vec<&str> = Vec::new();
    for item in batch
        .get("items")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let name = s(item, "name");
        if !name.is_empty() && !names.contains(&name) {
            names.push(name);
        }
    }
    names.join(", ")
}

async fn notify(caller: &Caller, state: &BooksState, batch: &Value, users: &[String], kind: &str) {
    let locale = locale(&caller.db).await;
    let person = name_of(&caller.db, &caller.user_id)
        .await
        .unwrap_or_else(|| weldsuite_i18n::t(locale, "books.secondPerson.someone").to_owned());
    #[allow(clippy::cast_possible_truncation)] // an amount in cents
    let cents = math_round(parse_float(text(batch, "totalAmount").unwrap_or("0")) * 100.0) as i64;
    let amount = weldsuite_i18n::format::money(locale, "€", cents);
    let payees = payees(batch);
    let args = [
        ("person", person.as_str()),
        ("amount", amount.as_str()),
        ("supplier", payees.as_str()),
    ];
    let notifier = Notifier {
        realtime: state.realtime.clone(),
        http: state.http.clone(),
        ..Notifier::default()
    };
    for user in users {
        let notice = NewNotification {
            workspace_id: caller.clerk_org_id.clone().unwrap_or_default(),
            user_id: user.clone(),
            title: weldsuite_i18n::tf(locale, &format!("books.secondPerson.{kind}.title"), &args),
            body: weldsuite_i18n::tf(locale, &format!("books.secondPerson.{kind}.body"), &args),
            category: "weldbooks".to_owned(),
            notification_type: format!("payment_batch_{kind}"),
            entity_type: "payment_batch".to_owned(),
            entity_id: s(batch, "id").to_owned(),
            action_url: PAGE.to_owned(),
            severity: "info".to_owned(),
            actor_type: Some("user".to_owned()),
            actor_id: Some(caller.user_id.clone()),
            exclude_email: true,
            ..NewNotification::default()
        };
        if let Err(error) = create_and_deliver(&caller.db, &notifier, &notice).await {
            tracing::warn!(%error, batch = %s(batch, "id"), "payment batch: the notification was not delivered");
        }
    }
}

/// Ask the second person about a batch that waits.
pub(crate) async fn ask(caller: &Caller, state: &BooksState, entity_id: &str, batch: &Value) {
    match second_person::asked(&caller.db, entity_id, &caller.user_id).await {
        Ok(people) => notify(caller, state, batch, &people, "ask").await,
        Err(error) => {
            tracing::warn!(%error, "payment batch: the second person could not be found");
        }
    }
}

/// Tell the maker the batch is approved.
pub(crate) async fn tell_maker(caller: &Caller, state: &BooksState, batch: &Value) {
    if let Some(maker) = text(batch, "createdBy") {
        notify(caller, state, batch, &[maker.to_owned()], "approved").await;
    }
}
