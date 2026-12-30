//! Mailboxes connected at Outlook (ADR MAIL-022): the sign-in with a
//! Microsoft account (`/api/mail-accounts/outlook/*`), and where Microsoft
//! Graph reports new mail (`/webhook/outlook-mail/*`). Reading and sending
//! are `weldsuite-mail-outlook`'s.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use http::{HeaderMap, StatusCode, header};
use sea_orm::ActiveValue::Set;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter};
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use weldsuite_catalogs::entity_events::{MAIL_ACCOUNT_CREATED, MAIL_ACCOUNT_UPDATED};
use weldsuite_catalogs::permission_keys::ACCOUNTS_CREATE;
use weldsuite_db::{orm, utc_now, utc_timestamp};
use weldsuite_kit::validation::{Format, Issues, Presence, Text};
use weldsuite_kit::{ApiError, Created, Data, generate_id};
use weldsuite_mail_domain::access::{AccountAccess, can_manage_account, is_admin_or_owner};
use weldsuite_mail_outlook::graph::Profile;
use weldsuite_mail_outlook::{GraphError, Outlook, SyncRequest, account, due, request_sync};
use weldsuite_msgraph::is_from_graph;
use weldsuite_outside_eu::ServiceId;
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_ports::DynCache;
use weldsuite_schema::tenant::enums::{MailAccountStatus, MailAuthType, MailProvider};
use weldsuite_schema::tenant::mail_accounts;

use crate::routes::mail_limits::MailLimits;
use crate::util::{MailError, MailResult, answer, bump_mailbox_directory, strings, validate};
use crate::{Caller, MailState};

/// How long a sign-in may take.
const SIGN_IN_TTL: Duration = Duration::from_mins(10);

pub(crate) fn routes<S, Q>(state: MailState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    let create = || gate.require([ACCOUNTS_CREATE]);
    Router::new()
        .route(
            "/mail-accounts/outlook/authorize",
            post(authorize).route_layer(create()),
        )
        .route(
            "/mail-accounts/outlook/callback",
            post(callback).route_layer(create()),
        )
        .with_state(state)
}

/// The notification address, outside the session layers.
pub(crate) fn webhook<S>(state: MailState) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route(
            "/webhook/outlook-mail/{workspace_id}/{account_id}",
            post(notified),
        )
        .with_state(state)
}

/// The install's Microsoft app, for a workspace that has Microsoft on.
async fn outlook<'a>(state: &'a MailState, caller: &Caller) -> MailResult<&'a Arc<Outlook>> {
    let Some(outlook) = &state.outlook else {
        return Err(MailError::bad_request(
            "Outlook mailboxes are not available on this installation.",
        ));
    };
    weldsuite_outside_eu::require(&caller.db, ServiceId::Microsoft)
        .await
        .map_err(|error| MailError::api(error.to_api_error()))?;
    Ok(outlook)
}

fn sign_ins(state: &MailState, caller: &Caller) -> MailResult<Arc<dyn DynCache>> {
    caller.bindings.cache(state).ok_or_else(|| {
        tracing::error!("[mail-outlook] no cache to keep a sign-in in");
        MailError::api(ApiError::internal())
    })
}

fn sign_in_key(state: &str) -> String {
    format!("outlook_mail_state:{state}")
}

fn cache_error(error: impl std::fmt::Display) -> MailError {
    MailError::from(DbErr::Custom(error.to_string()))
}

fn redirect_uri(issues: &mut Issues, body: &Map<String, Value>) -> String {
    let url = Text {
        format: Some(Format::Url),
        ..Text::default()
    };
    issues
        .text_with(body, "redirectUri", Presence::Required, url)
        .into_option()
        .unwrap_or_default()
}

/// `POST /mail-accounts/outlook/authorize`: where the caller signs in.
async fn authorize(
    State(state): State<MailState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let redirect = match validate(&headers, &body, redirect_uri) {
        Ok(redirect) => redirect,
        Err(error) => return error.respond(""),
    };
    let result = async {
        let outlook = outlook(&state, &caller).await?;
        let sign_in = uuid::Uuid::new_v4().to_string();
        let owner = json!({
            "workspaceId": caller.workspace_id,
            "userId": caller.user_id,
            "redirectUri": redirect,
        });
        sign_ins(&state, &caller)?
            .put_boxed(
                &sign_in_key(&sign_in),
                &owner.to_string(),
                Some(SIGN_IN_TTL),
            )
            .await
            .map_err(cache_error)?;
        let url = outlook.authorize_url(&redirect, &sign_in);
        Ok(Data(json!({ "authorizeUrl": url })).into_response())
    }
    .await;
    answer(result, "Failed to start the sign-in at Microsoft")
}

/// What a refused step of the sign-in says to the person.
fn sign_in_error(error: &GraphError) -> MailError {
    match error {
        GraphError::NotFound => MailError::bad_request(
            "This Microsoft account has no mailbox. Sign in with the account you read your mail with.",
        ),
        error => {
            tracing::warn!(%error, "[mail-outlook] a sign-in failed");
            MailError::bad_request("Microsoft did not accept the sign-in. Try again.")
        }
    }
}

/// `POST /mail-accounts/outlook/callback`: the sign-in came back. The
/// mailbox opens in `WeldMail`, for the caller alone until they share it, or
/// goes on where it was when it is there already.
async fn callback(
    State(state): State<MailState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = validate(&headers, &body, |issues, body| {
        let mut required = |key: &str| {
            issues
                .text(body, key, Presence::Required, Some(1), None)
                .into_option()
                .unwrap_or_default()
        };
        (required("code"), required("state"))
    });
    let (code, sign_in) = match input {
        Ok(input) => input,
        Err(error) => return error.respond(""),
    };
    let result = async {
        let outlook = outlook(&state, &caller).await?;
        let redirect = finish_sign_in(&state, &caller, &sign_in).await?;
        let tokens = outlook
            .exchange_code(&code, &redirect)
            .await
            .map_err(|error| sign_in_error(&error))?;
        let profile = outlook
            .profile(&tokens)
            .await
            .map_err(|error| sign_in_error(&error))?;
        let existing = existing_mailbox(&caller, &profile.email).await?;
        let created = existing.is_none();
        let id = match existing {
            Some(id) => id,
            None => insert(&state, &caller, &profile).await?,
        };
        outlook
            .attach(&caller.db, &id, &tokens, &profile)
            .await
            .map_err(cache_error)?;
        started(&state, &caller, outlook, &id).await;
        bump_mailbox_directory(&caller, &state).await;
        let event = if created {
            MAIL_ACCOUNT_CREATED
        } else {
            MAIL_ACCOUNT_UPDATED
        };
        caller.publish(
            &state,
            event,
            &id,
            &json!({ "id": id, "email": profile.email, "provider": "outlook", "status": "active" }),
        );
        let account = json!({ "id": id, "email": profile.email });
        Ok(if created {
            Created(account).into_response()
        } else {
            Data(account).into_response()
        })
    }
    .await;
    answer(result, "Failed to connect the Outlook mailbox")
}

/// The redirect address of a sign-in this caller started; each is good once.
async fn finish_sign_in(state: &MailState, caller: &Caller, sign_in: &str) -> MailResult<String> {
    let cache = sign_ins(state, caller)?;
    let key = sign_in_key(sign_in);
    let owner: Option<Value> = cache
        .get_boxed(&key)
        .await
        .map_err(cache_error)?
        .and_then(|raw| serde_json::from_str(&raw).ok());
    let redirect = owner
        .filter(|owner| {
            owner["workspaceId"] == caller.workspace_id.as_str()
                && owner["userId"] == caller.user_id.as_str()
        })
        .and_then(|owner| owner["redirectUri"].as_str().map(str::to_owned))
        .ok_or_else(|| MailError::bad_request("This sign-in expired. Start again."))?;
    cache.delete_boxed(&key).await.map_err(cache_error)?;
    Ok(redirect)
}

/// The mailbox to connect again: one of this address that was connected at
/// Outlook before and that the caller manages. Any other mailbox with the
/// address keeps it.
async fn existing_mailbox(caller: &Caller, email: &str) -> MailResult<Option<String>> {
    let row = mail_accounts::Entity::find()
        .filter(mail_accounts::Column::Email.eq(email))
        .filter(mail_accounts::Column::DeletedAt.is_null())
        .one(&orm(&caller.db))
        .await?;
    let Some(row) = row else {
        return Ok(None);
    };
    let access = AccountAccess {
        is_shared: row.is_shared.unwrap_or(false),
        assigned_user_ids: row
            .assigned_user_ids
            .as_ref()
            .map(strings)
            .unwrap_or_default(),
    };
    let admin = is_admin_or_owner(&caller.db, &caller.user_id).await?;
    if row.provider == MailProvider::Outlook && can_manage_account(&access, &caller.user_id, admin)
    {
        return Ok(Some(row.id));
    }
    Err(MailError::conflict(format!(
        "There is already a mailbox {email} in this workspace."
    )))
}

async fn insert(state: &MailState, caller: &Caller, profile: &Profile) -> MailResult<String> {
    let email = &profile.email;
    if super::mail_groups::group_holds(caller, email).await? {
        return Err(MailError::conflict(format!(
            "The address {email} belongs to an email group. Delete or change the group first."
        )));
    }
    if let Some(limits) = MailLimits::load(state, caller).await? {
        limits.room_for_address(caller).await?;
        let access = AccountAccess {
            is_shared: false,
            assigned_user_ids: vec![caller.user_id.clone()],
        };
        limits.room_for_access(caller, None, &access).await?;
    }
    let id = generate_id("mail");
    let at = utc_timestamp(OffsetDateTime::now_utc());
    let name = profile.name.clone().unwrap_or_else(|| email.clone());
    mail_accounts::Entity::insert(mail_accounts::ActiveModel {
        id: Set(id.clone()),
        name: Set(name.chars().take(255).collect()),
        email: Set(email.clone()),
        display_name: Set(profile
            .name
            .as_ref()
            .map(|name| name.chars().take(255).collect())),
        provider: Set(MailProvider::Outlook),
        auth_type: Set(MailAuthType::Oauth2),
        sync_enabled: Set(true),
        daily_send_limit: Set(Some(500)),
        is_default: Set(Some(false)),
        is_shared: Set(Some(false)),
        assigned_user_ids: Set(Some(json!([caller.user_id]))),
        status: Set(MailAccountStatus::Active),
        created_at: Set(at),
        updated_at: Set(at),
        ..Default::default()
    })
    .exec_without_returning(&orm(&caller.db))
    .await?;
    weldsuite_mail_domain::labels::seed_system_labels(&orm(&caller.db), &id, utc_now()).await?;
    Ok(id)
}

/// The first read, and the catch-ups from then on.
async fn started(state: &MailState, caller: &Caller, outlook: &Outlook, id: &str) {
    if let Some(master) = caller.bindings.master(state) {
        due::schedule(&master, &caller.workspace_id, outlook.is_notified()).await;
    }
    read(state, &caller.workspace_id, id).await;
}

/// Asks for a read of the mailbox; the catch-up comes by when that fails.
pub(crate) async fn read(state: &MailState, workspace_id: &str, account_id: &str) {
    let Some(bus) = state.events.bus() else {
        tracing::warn!("[mail-outlook] no event bus; a mailbox waits for the catch-up");
        return;
    };
    let subject = state
        .env
        .get("NATS_MAIL_INBOUND_SUBJECT")
        .map_or("mail.inbound", String::as_str);
    let request = SyncRequest {
        workspace_id: workspace_id.to_owned(),
        account_id: account_id.to_owned(),
    };
    if let Err(error) = request_sync(bus.as_ref(), subject, request).await {
        tracing::warn!(%error, account_id, "[mail-outlook] could not ask for a read");
    }
}

/// The connected mailbox `id`, which its provider's address belongs to.
pub(crate) async fn connected(caller: &Caller, id: &str) -> MailResult<Option<account::Mailbox>> {
    Ok(account::load(&caller.db, id).await?)
}

/// Ends the connection of a mailbox that is deleted.
pub(crate) async fn disconnect(
    state: &MailState,
    caller: &Caller,
    mailbox: &account::Mailbox,
) -> MailResult<()> {
    if let Some(outlook) = &state.outlook {
        outlook.detach(&caller.db, mailbox).await?;
    }
    Ok(())
}

/// `POST /webhook/outlook-mail/:workspaceId/:accountId`: Graph checks the
/// address by having it repeat a token, and later says that there is new
/// mail. What is new comes from Graph itself, with the mailbox's sign-in.
async fn notified(
    State(state): State<MailState>,
    Path((workspace_id, account_id)): Path<(String, String)>,
    Query(query): Query<HashMap<String, String>>,
    body: Bytes,
) -> Response {
    if let Some(token) = query.get("validationToken") {
        // Plain text, never sniffed as a page: the token is the caller's.
        return (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, "text/plain; charset=utf-8"),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            ],
            token.clone(),
        )
            .into_response();
    }
    let Some(tenants) = &state.workspace_tenants else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok((db, suspended)) = tenants(workspace_id.clone()).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mailbox = match account::load(&db, &account_id).await {
        Ok(Some(mailbox)) => mailbox,
        Ok(None) => return StatusCode::NOT_FOUND.into_response(),
        Err(error) => {
            tracing::error!(%error, account_id, "[mail-outlook] a notification failed");
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        }
    };
    if !is_from_graph(&body, mailbox.connection.client_state.as_deref()) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    if !suspended {
        read(&state, &workspace_id, &account_id).await;
    }
    StatusCode::ACCEPTED.into_response()
}
