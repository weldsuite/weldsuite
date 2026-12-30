//! `/public/peppol-webhooks/:token`: the access point's call about a
//! company's document. No session: the token in the path finds the
//! registration in the master database, the call is signed with that
//! registration's secret, and it only names a document: what happened is
//! read from the access point, after the answer. Unknown tokens 404, a wrong
//! signature 401.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use http::{HeaderMap, StatusCode};
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde_json::json;
use time::OffsetDateTime;
use weldsuite_books_domain::http::{BooksState, Caller};
use weldsuite_books_domain::peppol::access_point::{Notice, verify_notice};
use weldsuite_books_domain::peppol::messages::{Connection, attempt, hasten, sync_due};
use weldsuite_db::{Tenant, Workspaces, decrypt_field, orm};
use weldsuite_schema::master::peppol_participant_index as index;
use weldsuite_schema::tenant::peppol_registrations as registrations;

const MAX_BODY_BYTES: usize = 64 * 1024;

#[derive(Clone)]
struct PublicState {
    books: BooksState,
    workspaces: Option<Arc<Workspaces>>,
}

/// The webhook route at its full path.
pub fn public_router<S>(state: &BooksState, workspaces: Option<Arc<Workspaces>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    let routes = Router::new()
        .route("/{token}", post(deliver))
        .layer(axum::extract::DefaultBodyLimit::max(MAX_BODY_BYTES))
        .with_state(PublicState {
            books: state.clone(),
            workspaces,
        });
    Router::new().nest("/public/peppol-webhooks", routes)
}

fn answer(status: StatusCode, code: &str, message: &str) -> Response {
    (
        status,
        axum::Json(json!({ "error": { "code": code, "message": message } })),
    )
        .into_response()
}

fn not_found() -> Response {
    answer(StatusCode::NOT_FOUND, "NOT_FOUND", "Not found")
}

/// A problem of ours: the access point calls again.
fn later() -> Response {
    answer(
        StatusCode::SERVICE_UNAVAILABLE,
        "SERVICE_UNAVAILABLE",
        "Try again later",
    )
}

/// Who works in a workspace when nobody asked.
pub(super) fn system(state: &BooksState, tenant: &Tenant, entity_id: &str) -> Caller {
    Caller::in_process(
        tenant.db.clone(),
        &tenant.workspace_id,
        tenant
            .clerk_org_id
            .as_deref()
            .unwrap_or(tenant.workspace_id.as_str()),
        "system",
        entity_id,
        state.http.clone(),
    )
}

async fn deliver(
    State(state): State<PublicState>,
    Path(token): Path<String>,
    injected: Option<axum::Extension<Tenant>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let Some(master) = &state.books.master else {
        return not_found();
    };
    let place = match index::Entity::find_by_id(token).one(&orm(master)).await {
        Ok(Some(place)) => place,
        Ok(None) => return not_found(),
        Err(error) => {
            tracing::error!(%error, "peppol: the registration of a call can't be read");
            return later();
        }
    };
    let tenant = match (injected, &state.workspaces) {
        (Some(axum::Extension(tenant)), _) => tenant,
        (None, Some(workspaces)) => match workspaces.tenant(&place.workspace_id).await {
            Ok(tenant) => tenant,
            Err(error) => {
                tracing::error!(%error, "peppol: the workspace of a call can't be opened");
                return later();
            }
        },
        (None, None) => return not_found(),
    };
    let registration = registrations::Entity::find_by_id(place.registration_id)
        .filter(registrations::Column::DeletedAt.is_null())
        .one(&orm(&tenant.db))
        .await;
    let registration = match registration {
        Ok(Some(registration)) => registration,
        Ok(None) => return not_found(),
        Err(error) => {
            tracing::error!(%error, "peppol: the registration of a call can't be read");
            return later();
        }
    };
    let keyring = &state.books.keyring;
    let secret = registration
        .webhook_secret_encrypted
        .as_deref()
        .and_then(|sealed| decrypt_field(sealed, keyring).ok());
    let signature = headers
        .get("x-signature")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    let Some(notice) = secret.and_then(|secret| verify_notice(&body, signature, &secret)) else {
        return answer(StatusCode::UNAUTHORIZED, "UNAUTHORIZED", "Unauthorized");
    };
    let books = state.books.clone();
    state.books.events.tracker().spawn(async move {
        let caller = system(&books, &tenant, &registration.entity_id);
        if let Err(error) = handle(&caller, &books, &registration.entity_id, &notice).await {
            tracing::warn!(
                error,
                document = notice.document,
                "peppol: a call was not worked off"
            );
            // The sweep asks for what the inbox holds.
            let _ = registrations::Entity::update_many()
                .col_expr(
                    registrations::Column::ReceivedCheckedAt,
                    Expr::value(None::<OffsetDateTime>),
                )
                .filter(registrations::Column::Id.eq(registration.id.as_str()))
                .exec(&orm(&caller.db))
                .await;
        }
        sync_due(&caller, &books).await;
    });
    axum::Json(json!({ "data": { "received": true } })).into_response()
}

async fn handle(
    caller: &Caller,
    state: &BooksState,
    entity_id: &str,
    notice: &Notice,
) -> Result<(), String> {
    let Some(connection) = Connection::of_entity(caller, state, entity_id)
        .await
        .map_err(|error| error.to_string())?
    else {
        return Err("the company has no working registration".to_owned());
    };
    match notice.event.as_str() {
        "document.received" => {
            super::receive::receive(caller, state, &connection, &notice.document)
                .await
                .map(|_| ())
                .map_err(|error| error.to_string())
        }
        "document.sent" | "document.sent.failed" => {
            let id = hasten(&caller.db, &notice.document)
                .await
                .map_err(|error| error.to_string())?;
            if let Some(id) = id
                && let Some(message) = attempt(caller, state, &connection, &id)
                    .await
                    .map_err(|error| error.to_string())?
            {
                super::tell_failure(caller, state, &message).await;
            }
            Ok(())
        }
        _ => Ok(()),
    }
}
