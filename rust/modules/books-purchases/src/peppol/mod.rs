//! `/api/peppol` (Rust only, edition feature `books-peppol`): a legal
//! entity's place on the Peppol network and the e-invoices it receives.
//!
//! - [`registration`]: joining, leaving and the entity's choices.
//! - [`receive`]: a received e-invoice becomes an inbox document and a draft
//!   bill.
//! - [`webhook`]: `/public/peppol-webhooks/:token`, the access point's calls.
//! - [`sweep`]: `weldsuite cron books-peppol`, what the calls missed.
//!
//! Sending is the invoice's (`books-sales`, `POST /api/invoices/:id/peppol`).

mod receive;
mod registration;
mod sweep;
#[cfg(test)]
mod tests;
mod webhook;

use std::sync::Arc;

use axum::Router;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, patch, post};
use http::header::{CONTENT_DISPOSITION, CONTENT_TYPE, HeaderValue};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use weldsuite_books_domain::entity_context::resolve_entity_id;
use weldsuite_books_domain::http::{BooksState, Caller, Refusal, Reply, ok, reply};
use weldsuite_books_domain::peppol::ParticipantId;
use weldsuite_books_domain::peppol::access_point::AccessPointError;
use weldsuite_books_domain::peppol::messages::{Connection, Message, message_json, stored};
use weldsuite_books_domain::peppol::receiver::{Contact, find};
use weldsuite_db::orm;
use weldsuite_notifications::{NewNotification, Notifier, create_and_deliver};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::peppol_messages;

pub use sweep::{Swept, release_deleted, sweep_workspace};
pub use webhook::public_router;

pub(crate) fn router<S, Q>(state: BooksState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    let need = |key: &str| gate.require([key.to_owned()]);
    Router::new()
        .route(
            "/",
            get(registration::read).route_layer(need("entities:read")),
        )
        .route(
            "/registration",
            post(registration::register).route_layer(need("entities:update")),
        )
        .route(
            "/registration",
            delete(registration::leave).route_layer(need("entities:update")),
        )
        .route(
            "/settings",
            patch(registration::update_settings).route_layer(need("entities:update")),
        )
        .route("/lookup", get(lookup).route_layer(need("invoices:read")))
        .route(
            "/messages",
            get(messages).route_layer(need("invoices:read")),
        )
        .route(
            "/messages/{id}/xml",
            get(xml).route_layer(need("invoices:read")),
        )
        .route(
            "/inbox/check",
            post(check_inbox).route_layer(need("invoices:create")),
        )
        .with_state(state)
}

/// The request's legal entity: every route here is about one.
async fn entity_of(caller: &Caller) -> Result<String, Refusal> {
    resolve_entity_id(caller)
        .await?
        .ok_or_else(|| Refusal::bad_request("No accounting entity resolved"))
}

fn away(error: &AccessPointError) -> Refusal {
    tracing::warn!(%error, "peppol: the access point can't be asked");
    Refusal::unavailable("The Peppol network can't be reached right now. Try again later.")
}

async fn connection(caller: &Caller, state: &BooksState) -> Result<Connection, Refusal> {
    let entity_id = entity_of(caller).await?;
    Connection::of_entity(caller, state, &entity_id)
        .await?
        .ok_or_else(|| {
            Refusal::bad_request(
                "This company is not registered on Peppol yet. Register it in the WeldBooks settings.",
            )
        })
}

/// `GET /lookup?contactId=` or `?id=`: whether a customer is on the network.
async fn lookup(caller: Caller, State(state): State<BooksState>) -> Response {
    let result: Reply = async {
        let q = caller.query();
        let ids = if let Some(id) = q.present("id") {
            vec![
                ParticipantId::parse(id)
                    .ok_or_else(|| Refusal::bad_request("id must be a Peppol id"))?,
            ]
        } else {
            let contact = q
                .present("contactId")
                .ok_or_else(|| Refusal::bad_request("contactId or id is required"))?;
            Contact::load(&caller.db, Some(contact)).await?.ids()
        };
        let connection = connection(&caller, &state).await?;
        let receiver = find(&connection, &ids)
            .await
            .map_err(|error| away(&error))?;
        Ok(ok(receiver.map_or(Value::Null, |r| r.to_json())))
    }
    .await;
    reply(result, "Failed to look up the Peppol ID")
}

/// `GET /messages?direction=&documentId=&billId=`: the entity's last hundred.
async fn messages(caller: Caller) -> Response {
    let result: Reply = async {
        let q = caller.query();
        let entity_id = entity_of(&caller).await?;
        let mut listed =
            peppol_messages::Entity::find().filter(peppol_messages::Column::EntityId.eq(entity_id));
        for (key, column) in [
            ("direction", peppol_messages::Column::Direction),
            ("documentId", peppol_messages::Column::DocumentId),
            ("billId", peppol_messages::Column::BillId),
        ] {
            if let Some(value) = q.present(key) {
                listed = listed.filter(column.eq(value));
            }
        }
        let rows = listed
            .order_by_desc(peppol_messages::Column::CreatedAt)
            .order_by_desc(peppol_messages::Column::Id)
            .limit(100)
            .all(&orm(&caller.db))
            .await?;
        Ok(ok(Value::Array(rows.iter().map(message_json).collect())))
    }
    .await;
    reply(result, "Failed to fetch the e-invoices")
}

/// `GET /messages/:id/xml`: the e-invoice as it was sent or received.
async fn xml(caller: Caller, State(state): State<BooksState>, Path(id): Path<String>) -> Response {
    let result: Reply = async {
        let entity_id = entity_of(&caller).await?;
        let message = peppol_messages::Entity::find_by_id(id.clone())
            .filter(peppol_messages::Column::EntityId.eq(entity_id))
            .one(&orm(&caller.db))
            .await?
            .ok_or_else(|| Refusal::not_found("E-invoice", &id))?;
        let key = message
            .file_key
            .ok_or_else(|| Refusal::not_found("E-invoice", &id))?;
        let bytes = stored(&caller, &state, &key)
            .await
            .map_err(|error| Refusal::Internal(format!("{error:?}")))?
            .ok_or_else(|| Refusal::not_found("E-invoice", &id))?;
        let mut response = bytes.into_response();
        let headers = response.headers_mut();
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/xml"));
        headers.insert(
            "x-content-type-options",
            HeaderValue::from_static("nosniff"),
        );
        if let Ok(value) = HeaderValue::from_str(&format!("attachment; filename=\"{id}.xml\"")) {
            headers.insert(CONTENT_DISPOSITION, value);
        }
        Ok(response)
    }
    .await;
    reply(result, "Failed to fetch the e-invoice")
}

/// `POST /inbox/check`: fetch now what the access point holds.
async fn check_inbox(caller: Caller, State(state): State<BooksState>) -> Response {
    let result: Reply = async {
        let connection = connection(&caller, &state).await?;
        let received = receive::poll(&caller, &state, &connection)
            .await
            .map_err(|error| match error {
                receive::ReceiveError::AccessPoint(error) => away(&error),
                receive::ReceiveError::Database(error) => Refusal::Database(error),
                receive::ReceiveError::Other(message) => Refusal::Internal(message),
            })?;
        Ok(ok(json!({ "received": received })))
    }
    .await;
    reply(result, "Failed to check for e-invoices")
}

/// The workspace's language: nothing keeps one per member.
async fn locale(db: &weldsuite_db::PgPool) -> weldsuite_i18n::Locale {
    use weldsuite_schema::tenant::workspace_settings;
    let language: Option<String> = workspace_settings::Entity::find()
        .select_only()
        .column(workspace_settings::Column::Language)
        .into_tuple::<Option<String>>()
        .one(&orm(db))
        .await
        .ok()
        .flatten()
        .flatten();
    weldsuite_i18n::Locale::resolve([language.as_deref()])
}

/// Tells who sent an e-invoice that it failed after all: they saw it leave.
/// Best effort; the invoice says so too.
async fn tell_failure(caller: &Caller, state: &BooksState, message: &Message) {
    let (Some(user), "failed") = (&message.created_by, message.status.as_str()) else {
        return;
    };
    let locale = locale(&caller.db).await;
    let reason = message.error.as_deref().unwrap_or_default();
    let reason =
        weldsuite_i18n::lookup(locale, &format!("books.peppol.reason.{reason}")).unwrap_or(reason);
    let args = [
        (
            "number",
            message.document_number.as_deref().unwrap_or_default(),
        ),
        ("reason", reason),
    ];
    let invoice = message.invoice_id.clone().unwrap_or_default();
    let notice = NewNotification {
        workspace_id: caller.clerk_org_id.clone().unwrap_or_default(),
        user_id: user.clone(),
        title: weldsuite_i18n::tf(locale, "books.peppol.failed.title", &args),
        body: weldsuite_i18n::tf(locale, "books.peppol.failed.body", &args),
        category: "weldbooks".to_owned(),
        notification_type: "peppol_message_failed".to_owned(),
        entity_type: "invoice".to_owned(),
        action_url: format!("/weldbooks/invoices/{invoice}"),
        entity_id: invoice,
        severity: "warning".to_owned(),
        exclude_email: true,
        ..NewNotification::default()
    };
    let notifier = Notifier {
        realtime: state.realtime.clone(),
        http: state.http.clone(),
        ..Notifier::default()
    };
    if let Err(error) = create_and_deliver(&caller.db, &notifier, &notice).await {
        tracing::warn!(%error, message = message.id, "peppol: the notification was not delivered");
    }
}
