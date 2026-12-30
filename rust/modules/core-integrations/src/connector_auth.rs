//! `/api/connectors` routes that make, change and remove a connection
//! (`routes/connectors/index.ts`, `settings.ts`): connect with credentials,
//! authorise through WooCommerce, Moneybird or Exact Online, the OAuth
//! callback and the administration picker, PATCH and DELETE of a connection. The
//! flows are `weldsuite_connect_domain::auth`; webhooks are registered and
//! removed through `weldsuite_connect_domain::webhooks`.

use axum::body::Bytes;
use axum::extract::{OriginalUri, Path, State};
use axum::response::{IntoResponse, Response};
use http::{HeaderMap, StatusCode};
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, JoinType, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::{
    CONNECTOR_CONNECTION_CONNECTED, CONNECTOR_CONNECTION_DISCONNECTED, CONNECTOR_CONNECTION_UPDATED,
};
use weldsuite_connect_domain::auth::{
    Accounting, AuthEnv, AuthError, TenantRef, complete_accounting_oauth, select_administration,
    start_accounting_oauth, start_woo_app_auth,
};
use weldsuite_connect_domain::bol::{DELIVERY_DAYS, is_cutoff};
use weldsuite_connect_domain::catalog::{get_connector, normalize_enabled_syncs};
use weldsuite_connect_domain::clients::decrypt_credentials;
use weldsuite_connect_domain::connections::{
    NewConnection, SettingsUpdate, encrypt_credentials, encrypt_webhook_secret, get_connection,
    mark_connection_disconnected, sanitize_connection, sanitize_with_entity,
    seed_default_field_mappings, update_connection_settings, upsert_connection,
};
use weldsuite_connect_domain::exact;
use weldsuite_connect_domain::moneybird_push::two_way;
use weldsuite_connect_domain::provider::test_connector_credentials;
use weldsuite_connect_domain::sync::Trigger;
use weldsuite_connect_domain::webhooks::{
    EnsureWebhooks, delete_webhook_mapping, ensure_connection_webhooks, generate_webhook_secret,
    put_webhook_mapping, register_connection_webhooks, unregister_connection_webhooks,
    webhook_base_url,
};
use weldsuite_db::orm;
use weldsuite_kit::validation::{Issues, Presence, Text};
use weldsuite_kit::{ApiError, Data};
use weldsuite_schema::master::workspaces;
use weldsuite_schema::tenant::{accounting_entity_settings as entity_settings, entities};

use crate::connector_sync::{Background, spawn_sync, sync_env};
use crate::{Caller, IntegrationsState, Overrides, validate};

/// The flows' env, from the request's overrides and the state.
pub(crate) fn auth_env(overrides: &Overrides, state: &IntegrationsState) -> AuthEnv {
    let env = |name: &str| overrides.env(state, name);
    AuthEnv {
        sync: sync_env(overrides, state),
        cache: overrides.kv(state),
        internal_api_secret: env("INTERNAL_API_SECRET"),
        app_api_public_url: env("APP_API_PUBLIC_URL"),
        public_app_url: env("PUBLIC_APP_URL"),
        environment: env("ENVIRONMENT"),
        moneybird_client_id: env("MONEYBIRD_CLIENT_ID"),
        moneybird_client_secret: env("MONEYBIRD_CLIENT_SECRET"),
        webhook_base_url: webhook_base_url(
            env("CONNECTOR_WEBHOOK_BASE_URL").as_deref(),
            env("ENVIRONMENT").as_deref(),
        ),
    }
}

/// ADR OPS-026: a store outside the EU (Shopify) is connected and
/// called only once the workspace has switched it on; `Err` is the 403.
/// Moneybird, Picqer, Odoo and `WooCommerce` pass.
#[allow(clippy::result_large_err)] // the refusal is answered as it is
async fn outside_eu(db: &weldsuite_db::PgPool, provider: &str) -> Result<(), Response> {
    weldsuite_outside_eu::require_integration(db, provider)
        .await
        .map_err(|error| error.to_api_error().into_response())
}

/// Repairs a Moneybird connection's webhooks in the background
/// ([`ensure_connection_webhooks`]): the KV mapping, and the registrations
/// when they are missing, stale or gone at Moneybird. Sync now, a change of
/// the enabled syncs and the scheduled catch-up call it, so a connection
/// whose registration failed (or that predates the fix) starts receiving
/// live updates without being reconnected.
pub(crate) fn spawn_ensure_webhooks(
    state: &IntegrationsState,
    overrides: &Overrides,
    db: weldsuite_db::PgPool,
    connection: Value,
    workspace_id: String,
) {
    // Moneybird is the provider whose registration needs the repair (its
    // check of the delivery URL failed before the mapping existed); the
    // stores keep registering on connect only.
    if connection["provider"] != "moneybird" {
        return;
    }
    let env = auth_env(overrides, state);
    state.events.tracker().spawn(async move {
        let credentials = decrypt_credentials(connection.get("credentials"), &env.sync.keyring);
        let args = EnsureWebhooks {
            db: &db,
            http: env.sync.http.as_ref(),
            keyring: &env.sync.keyring,
            cache: env.cache.as_ref(),
            base_url: &env.webhook_base_url,
            workspace_id: &workspace_id,
            force: false,
        };
        match ensure_connection_webhooks(&args, &connection, &credentials).await {
            Ok(Some(registered)) => {
                if let Some(warning) = registered.warning {
                    tracing::warn!(warning, "[connectors/webhooks] re-registration incomplete");
                }
            }
            Ok(None) => {}
            Err(error) => {
                tracing::error!(%error, "[connectors/webhooks] ensuring webhooks failed");
            }
        }
    });
}

/// `POST /connections/:id/live-updates` (Rust only, ADR INT-013): a
/// Moneybird connection's webhooks made again when they are missing, stale
/// or gone at Moneybird ("Turn on live updates"). Answers the connection as
/// it is after, and a warning when live updates are still off.
pub(crate) async fn repair_live_updates(
    State(state): State<IntegrationsState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let db = caller.db.clone();
    let row = match get_connection(&db, &id).await {
        Ok(Some(row)) if row["provider"] == "moneybird" => row,
        Ok(_) => return ApiError::not_found("Moneybird connection", Some(&id)).into_response(),
        Err(error) => return failed(&error),
    };
    if row["status"] == "paused" {
        return ApiError::bad_request("Connection is paused").into_response();
    }
    let env = auth_env(&caller.overrides, &state);
    let credentials = decrypt_credentials(row.get("credentials"), &env.sync.keyring);
    let args = EnsureWebhooks {
        db: &db,
        http: env.sync.http.as_ref(),
        keyring: &env.sync.keyring,
        cache: env.cache.as_ref(),
        base_url: &env.webhook_base_url,
        workspace_id: &caller.workspace_id,
        force: false,
    };
    let mut warning = match ensure_connection_webhooks(&args, &row, &credentials).await {
        Ok(Some(registered)) => registered.warning,
        Ok(None) => None,
        Err(error) => {
            tracing::error!(%error, "[app-api/connectors] live updates repair failed");
            Some("Moneybird did not accept the webhook. Try again later.".to_owned())
        }
    };
    let fresh = match get_connection(&db, &id).await {
        Ok(Some(fresh)) => fresh,
        Ok(None) => return ApiError::internal().into_response(),
        Err(error) => return failed(&error),
    };
    let live = fresh["webhook_registrations"]
        .as_array()
        .is_some_and(|list| !list.is_empty());
    if !live && warning.is_none() {
        warning = Some(
            "Live updates could not be turned on for this install. Sync now still imports your changes."
                .to_owned(),
        );
    }
    let sanitized = sanitize_with_entity(&fresh, &env.sync.keyring);
    caller.publish(&state, CONNECTOR_CONNECTION_UPDATED, &id, &sanitized);
    Data(json!({ "connection": sanitized, "warning": warning })).into_response()
}

fn failed(error: &dyn std::fmt::Display) -> Response {
    tracing::error!(%error, "[app-api/connectors] request failed");
    ApiError::internal()
        .with_message("Connector request failed")
        .into_response()
}

fn auth_failure(error: AuthError) -> Response {
    match error {
        AuthError::Refused(refused) => (
            StatusCode::from_u16(refused.status).unwrap_or(StatusCode::BAD_REQUEST),
            axum::Json(json!({ "error": { "code": "BAD_REQUEST", "message": refused.error } })),
        )
            .into_response(),
        AuthError::Database(error) => failed(&error),
        AuthError::Other(error) => failed(&error),
    }
}

// ── settings (`settings.ts`) ────────────────────────────────────────────────

fn iso_date(text: &str) -> bool {
    let b = text.as_bytes();
    b.len() == 10
        && b[..4].iter().all(u8::is_ascii_digit)
        && b[4] == b'-'
        && b[5..7].iter().all(u8::is_ascii_digit)
        && b[7] == b'-'
        && b[8..].iter().all(u8::is_ascii_digit)
}

fn moneybird_id(issues: &mut Issues, body: &Map<String, Value>, key: &str) -> Value {
    issues
        .text(body, key, Presence::Nullish, Some(1), Some(64))
        .into_option()
        .map_or(Value::Null, Value::String)
}

/// Unknown keys of a `.strict()` object, as Zod reports them.
fn strict_keys(issues: &mut Issues, body: &Map<String, Value>, known: &[&str]) {
    let extra: Vec<&String> = body
        .keys()
        .filter(|k| !known.contains(&k.as_str()))
        .collect();
    if extra.is_empty() {
        return;
    }
    let listed = extra
        .iter()
        .map(|k| format!("'{k}'"))
        .collect::<Vec<_>>()
        .join(", ");
    let path = issues.path_here();
    issues.push_raw(json!({
        "code": "unrecognized_keys",
        "keys": extra,
        "path": path,
        "message": format!("Unrecognized key(s) in object: {listed}"),
    }));
}

/// `connectorSettingsSchema` at `settings`: the settings with their
/// defaults. `moneybirdPush` is how the two-way sync books what it sends
/// to Moneybird (ADR INT-013); `bol` the delivery promise of every offer.
pub(crate) fn read_settings(
    issues: &mut Issues,
    body: &Map<String, Value>,
) -> Option<Map<String, Value>> {
    issues
        .nested(body, "settings", Presence::Optional, |issues, settings| {
            let mut out = Map::new();
            match issues.pattern(
                settings,
                "importStartDate",
                Presence::Nullish,
                None,
                None,
                iso_date,
                "Use YYYY-MM-DD",
            ) {
                weldsuite_kit::validation::Field::Set(date) => {
                    out.insert("importStartDate".to_owned(), json!(date));
                }
                weldsuite_kit::validation::Field::Null => {
                    out.insert("importStartDate".to_owned(), Value::Null);
                }
                weldsuite_kit::validation::Field::Absent => {}
            }
            let push = issues.nested(
                settings,
                "moneybirdPush",
                Presence::Nullish,
                |issues, push| {
                    let mut out = Map::new();
                    // The ledgers for invoices and for bills sent to Moneybird.
                    for key in ["revenueLedgerAccountId", "expenseLedgerAccountId"] {
                        let id = moneybird_id(issues, push, key);
                        out.insert(key.to_owned(), id);
                    }
                    let overrides = issues
                        .nested(push, "taxRateOverrides", Presence::Optional, |issues, o| {
                            let mut out = Map::new();
                            for key in ["reverseCharge", "outsideEu", "exempt", "noTax"] {
                                let id = moneybird_id(issues, o, key);
                                out.insert(key.to_owned(), id);
                            }
                            out
                        })
                        .into_option()
                        .unwrap_or_else(|| {
                            ["reverseCharge", "outsideEu", "exempt", "noTax"]
                                .into_iter()
                                .map(|k| (k.to_owned(), Value::Null))
                                .collect()
                        });
                    out.insert("taxRateOverrides".to_owned(), Value::Object(overrides));
                    out
                },
            );
            match push {
                weldsuite_kit::validation::Field::Set(push) => {
                    out.insert("moneybirdPush".to_owned(), Value::Object(push));
                }
                weldsuite_kit::validation::Field::Null => {
                    out.insert("moneybirdPush".to_owned(), Value::Null);
                }
                weldsuite_kit::validation::Field::Absent => {}
            }
            let bol = issues.nested(settings, "bol", Presence::Optional, |issues, bol| {
                let mut out = Map::new();
                if let Some(delivery) = issues
                    .choice(bol, "delivery", Presence::Required, &DELIVERY_DAYS)
                    .into_option()
                {
                    out.insert("delivery".to_owned(), json!(delivery));
                }
                if let Some(cutoff) = issues
                    .pattern(
                        bol,
                        "cutoff",
                        Presence::Nullish,
                        None,
                        None,
                        is_cutoff,
                        "Use a whole hour from 12:00 to 23:00",
                    )
                    .into_option()
                {
                    out.insert("cutoff".to_owned(), json!(cutoff));
                }
                strict_keys(issues, bol, &["delivery", "cutoff"]);
                out
            });
            if let Some(bol) = bol.into_option() {
                out.insert("bol".to_owned(), Value::Object(bol));
            }
            strict_keys(
                issues,
                settings,
                &["importStartDate", "moneybirdPush", "bol"],
            );
            out
        })
        .into_option()
}

/// `settingsError(provider, settings)`.
fn settings_error(provider: &str, settings: Option<&Map<String, Value>>) -> Option<&'static str> {
    let settings = settings?;
    // Odoo reads it as the first day of sales history to import
    // (`weldsuite_connect_domain::odoo`).
    if settings.contains_key("importStartDate") && provider != "odoo" {
        return Some("importStartDate only applies to Odoo connections");
    }
    if settings.contains_key("moneybirdPush") && provider != "moneybird" {
        return Some("moneybirdPush only applies to Moneybird connections");
    }
    if settings.contains_key("bol") && provider != weldsuite_connect_domain::bol::PROVIDER {
        return Some("The delivery promise only applies to bol connections");
    }
    None
}

/// `mergeConnectorSettings(current, patch)`. A new `moneybirdPush` keeps the
/// current `financialAccountId`, which nobody can set any more: the Moneybird
/// financial account WeldSuite's former Stripe push wrote statements to, whose
/// lines the import skips
/// (`weldsuite_connect_domain::sync::skipped_financial_account_ids`). A
/// `null` `moneybirdPush` drops it.
fn merge_settings(current: &Value, patch: &Map<String, Value>) -> Value {
    let mut next = current.as_object().cloned().unwrap_or_default();
    for key in ["importStartDate", "moneybirdPush", "bol"] {
        if let Some(value) = patch.get(key) {
            next.insert(key.to_owned(), value.clone());
        }
    }
    let written = current["moneybirdPush"]["financialAccountId"]
        .as_str()
        .filter(|id| !id.is_empty());
    if let (Some(id), Some(Value::Object(push))) = (written, next.get_mut("moneybirdPush")) {
        push.insert("financialAccountId".to_owned(), json!(id));
    }
    Value::Object(next)
}

fn credentials_record(
    issues: &mut Issues,
    b: &Map<String, Value>,
    presence: Presence,
) -> Option<Map<String, Value>> {
    issues
        .nested(b, "credentials", presence, |issues, inner| {
            let mut out = Map::new();
            for name in inner.keys() {
                if let Some(value) = issues
                    .text_with(inner, name, Presence::Required, Text::length(Some(1), None))
                    .into_option()
                {
                    out.insert(name.clone(), json!(value));
                }
            }
            out
        })
        .into_option()
}

fn syncs_list(issues: &mut Issues, b: &Map<String, Value>) -> Option<Vec<String>> {
    issues
        .list(
            b,
            "enabledSyncs",
            Presence::Optional,
            None,
            None,
            |issues, item| issues.item_text(item, Text::length(Some(1), None)),
        )
        .into_option()
}

/// `accountingEntityExists(db, id)`: a live legal entity WeldBooks is
/// enabled for (it has an extension row).
async fn entity_exists(db: &weldsuite_db::PgPool, id: &str) -> Result<bool, DbErr> {
    let found: Option<String> = entities::Entity::find()
        .select_only()
        .column(entities::Column::Id)
        .join(
            JoinType::InnerJoin,
            entities::Entity::belongs_to(entity_settings::Entity)
                .from(entities::Column::Id)
                .to(entity_settings::Column::EntityId)
                .into(),
        )
        .filter(entities::Column::Id.eq(id))
        .filter(entities::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(found.is_some())
}

fn hostname_of(url: &str) -> String {
    url::Url::parse(url)
        .ok()
        .and_then(|u| {
            u.host_str().map(|h| {
                u.port()
                    .map_or_else(|| h.to_owned(), |p| format!("{h}:{p}"))
            })
        })
        .unwrap_or_else(|| url.to_owned())
}

fn text_of<'a>(map: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    map.get(key).and_then(Value::as_str)
}

/// `connectRequestError(connector, credentials)`.
fn connect_request_error(connector: &Value, credentials: &Map<String, Value>) -> Option<String> {
    let trimmed = |k: &str| {
        text_of(credentials, k)
            .map(weldsuite_kit::validation::js_trim)
            .filter(|v| !v.is_empty())
    };
    let kind = connector["auth"]["kind"].as_str().unwrap_or_default();
    if kind == "oauth2" {
        return Some(format!(
            "Connect from the Connect button — {} authorises via OAuth",
            connector["label"].as_str().unwrap_or_default()
        ));
    }
    let set = |k: &str| text_of(credentials, k).is_some_and(|v| !v.is_empty());
    if kind == "app_auth" && (!set("consumerKey") || !set("consumerSecret")) {
        return Some(
            "Connect this store from the Connect button — WooCommerce creates the API keys after you approve access"
                .to_owned(),
        );
    }
    for field in connector["auth"]["fields"].as_array().into_iter().flatten() {
        let required = field["required"].as_bool().unwrap_or(true);
        let key = field["key"].as_str().unwrap_or_default();
        if required && trimmed(key).is_none() {
            return Some(format!(
                "{} is required",
                field["label"].as_str().unwrap_or_default()
            ));
        }
    }
    None
}

/// `POST /connect`.
#[allow(clippy::too_many_lines)]
pub(crate) async fn connect(
    State(state): State<IntegrationsState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let read = validate(&headers, &body, |issues, b| {
        let provider = issues
            .text(b, "provider", Presence::Required, Some(1), Some(100))
            .into_option();
        let display = issues
            .text(b, "displayName", Presence::Optional, Some(1), Some(255))
            .into_option();
        let credentials = credentials_record(issues, b, Presence::Required);
        let syncs = syncs_list(issues, b);
        let entity = issues
            .text(b, "entityId", Presence::Optional, Some(1), Some(30))
            .into_option();
        let settings = read_settings(issues, b);
        (
            provider.unwrap_or_default(),
            display,
            credentials.unwrap_or_default(),
            syncs,
            entity,
            settings,
        )
    });
    let (provider, display, mut credentials, syncs, entity, settings) = match read {
        Ok(read) => read,
        Err(refusal) => return refusal.respond("Connector request failed"),
    };
    let Some(connector) = get_connector(&provider) else {
        return ApiError::bad_request(format!("Unknown connector '{provider}'")).into_response();
    };
    if let Some(message) = connect_request_error(connector, &credentials)
        .or_else(|| settings_error(&provider, settings.as_ref()).map(str::to_owned))
    {
        return ApiError::bad_request(message).into_response();
    }
    let db = caller.db.clone();
    if let Err(refusal) = outside_eu(&db, &provider).await {
        return refusal;
    }
    if let Some(id) = entity.as_deref() {
        match entity_exists(&db, id).await {
            Ok(true) => {}
            Ok(false) => {
                return ApiError::bad_request("Accounting entity not found").into_response();
            }
            Err(error) => return failed(&error),
        }
    }
    if let Some(id) = &entity {
        credentials.insert("entityId".to_owned(), json!(id));
    }
    let env = auth_env(&caller.overrides, &state);
    let tested =
        match test_connector_credentials(&provider, &credentials, env.sync.http.as_ref()).await {
            Ok(tested) => tested,
            Err(message) => return ApiError::bad_request(message).into_response(),
        };
    let keyring = &env.sync.keyring;
    let encrypted = match encrypt_credentials(&credentials, keyring) {
        Ok(encrypted) => encrypted,
        Err(error) => return failed(&error),
    };
    let enabled = normalize_enabled_syncs(&provider, syncs.as_deref());
    let account_label = tested
        .account_name
        .clone()
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| hostname_of(&tested.store_url));
    let label = display
        .as_deref()
        .map(weldsuite_kit::validation::js_trim)
        .filter(|l| !l.is_empty())
        .map_or_else(
            || {
                format!(
                    "{} ({account_label})",
                    connector["label"].as_str().unwrap_or_default()
                )
            },
            str::to_owned,
        );
    let raw_secret = if provider == "shopify" {
        text_of(&credentials, "apiSecret").map(str::to_owned)
    } else {
        Some(generate_webhook_secret())
    };
    let sealed = match raw_secret.as_deref().filter(|s| !s.is_empty()) {
        Some(secret) => match encrypt_webhook_secret(secret, keyring) {
            Ok(sealed) => Some(sealed),
            Err(error) => return failed(&error),
        },
        None => None,
    };
    let row = match upsert_connection(
        &db,
        &NewConnection {
            provider: &provider,
            display_name: &label,
            user_id: &caller.user_id,
            credentials: &encrypted,
            enabled_syncs: &enabled,
            external_account_id: Some(&tested.store_url),
            webhook_secret: sealed.as_deref(),
        },
    )
    .await
    {
        Ok(row) => row,
        Err(error) => return failed(&error),
    };
    let id = row["id"].as_str().unwrap_or_default().to_owned();
    if let Some(settings) = &settings
        && let Err(error) = update_connection_settings(
            &db,
            &id,
            &SettingsUpdate {
                settings: Some(merge_settings(&row["settings"], settings)),
                ..SettingsUpdate::default()
            },
        )
        .await
    {
        return failed(&error);
    }
    if let Err(error) = seed_default_field_mappings(&db, &id, &provider).await {
        return failed(&error);
    }
    // The KV mapping first, so a provider that calls the delivery URL while
    // registering reaches WeldSuite.
    if !caller.workspace_id.is_empty()
        && !caller.clerk_org_id.is_empty()
        && let Some(cache) = env.cache.as_ref()
        && let Err(error) = put_webhook_mapping(cache, &id, &caller.workspace_id, &provider).await
    {
        tracing::error!(%error, "[app-api/connectors] webhook KV mapping failed");
    }
    let warning = match register_connection_webhooks(
        &db,
        env.sync.http.as_ref(),
        keyring,
        &env.webhook_base_url,
        &row,
        &credentials,
        raw_secret.as_deref().unwrap_or_default(),
    )
    .await
    {
        Ok(registered) => registered.warning,
        Err(error) => {
            tracing::error!(%error, "[app-api/connectors] webhook registration failed");
            Some("Connected. Webhook registration failed — use Sync now until the store can push updates.".to_owned())
        }
    };
    let fresh = match get_connection(&db, &id).await {
        Ok(fresh) => fresh.unwrap_or(row),
        Err(error) => return failed(&error),
    };
    caller.publish(
        &state,
        CONNECTOR_CONNECTION_CONNECTED,
        &id,
        &sanitize_connection(&fresh, None),
    );
    if !caller.clerk_org_id.is_empty() {
        spawn_sync(
            &state,
            Background {
                db: db.clone(),
                env: env.sync.clone(),
                connection: fresh.clone(),
                owner_id: caller.user_id.clone(),
                workspace_id: caller.clerk_org_id.clone(),
                trigger: Trigger::Initial,
                full: false,
                syncs: None,
            },
            "initial sync",
        );
    }
    let mut out = sanitize_connection(&fresh, None);
    out["warning"] = json!(warning);
    (StatusCode::CREATED, Data(out)).into_response()
}

/// `POST /authorize`.
pub(crate) async fn authorize(
    State(state): State<IntegrationsState>,
    caller: Caller,
    OriginalUri(uri): OriginalUri,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let read = validate(&headers, &body, |issues, b| {
        let provider = b
            .get("provider")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        if provider != "woocommerce" && Accounting::of(&provider).is_none() {
            issues.invalid_discriminator("provider", &["woocommerce", "moneybird", "exact"]);
            return None;
        }
        let store = (provider == "woocommerce")
            .then(|| {
                issues
                    .text(b, "storeUrl", Presence::Required, Some(1), Some(500))
                    .into_option()
            })
            .flatten();
        let display = issues
            .text(b, "displayName", Presence::Optional, Some(1), Some(255))
            .into_option();
        let syncs = syncs_list(issues, b);
        let return_url = issues
            .text_with(
                b,
                "returnUrl",
                Presence::Required,
                Text {
                    format: Some(weldsuite_kit::validation::Format::Url),
                    ..Text::length(None, None)
                },
            )
            .into_option();
        let entity = (provider != "woocommerce")
            .then(|| {
                issues
                    .text(b, "entityId", Presence::Optional, Some(1), Some(30))
                    .into_option()
            })
            .flatten();
        Some((
            provider,
            store,
            display,
            syncs,
            return_url.unwrap_or_default(),
            entity,
        ))
    });
    let (provider, store, display, syncs, return_url, entity) = match read {
        Ok(Some(read)) => read,
        Ok(None) => return ApiError::internal().into_response(),
        Err(refusal) => return refusal.respond("Connector request failed"),
    };
    if caller.clerk_org_id.is_empty() {
        return ApiError::org_required().into_response();
    }
    if let Err(refusal) = outside_eu(&caller.db, &provider).await {
        return refusal;
    }
    let env = auth_env(&caller.overrides, &state);
    let enabled = normalize_enabled_syncs(&provider, syncs.as_deref());
    if provider != "woocommerce"
        && let Some(id) = entity.as_deref()
    {
        match entity_exists(&caller.db, id).await {
            Ok(true) => {}
            Ok(false) => {
                return ApiError::bad_request("Accounting entity not found").into_response();
            }
            Err(error) => return failed(&error),
        }
    }
    let result = if let Some(accounting) = Accounting::of(&provider) {
        start_accounting_oauth(
            accounting,
            &env,
            &caller.clerk_org_id,
            &caller.user_id,
            &enabled,
            display.as_deref(),
            &return_url,
            entity.as_deref(),
        )
        .await
    } else {
        // The callback path's owner comes from api-modules (connect, this
        // module); the request's own origin is where it is served
        // (`originForPathFrom`).
        let origin = request_origin(&headers, &uri);
        start_woo_app_auth(
            &caller.db,
            &env,
            &caller.clerk_org_id,
            &caller.user_id,
            store.as_deref().unwrap_or_default(),
            &enabled,
            display.as_deref(),
            &return_url,
            origin.as_deref(),
        )
        .await
    };
    match result {
        Ok(value) => Data(value).into_response(),
        Err(AuthError::Refused(refused)) => ApiError::bad_request(refused.error).into_response(),
        Err(other) => auth_failure(other),
    }
}

/// `originForPathFrom(new URL(c.req.url).origin, WOOCOMMERCE_AUTH_CALLBACK_PATH)`:
/// the request's own origin, which serves the callback too.
fn request_origin(headers: &HeaderMap, uri: &http::Uri) -> Option<String> {
    if let (Some(scheme), Some(authority)) = (uri.scheme_str(), uri.authority()) {
        return Some(format!("{scheme}://{authority}"));
    }
    let host = headers.get(http::header::HOST)?.to_str().ok()?;
    let proto = headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("http");
    Some(format!("{proto}://{host}"))
}

/// The tenant an OAuth state names: the caller's own when it is the same
/// workspace, else opened by the Clerk org id.
async fn tenant_for(
    state: &IntegrationsState,
    caller: &Caller,
    clerk_org_id: String,
) -> Result<TenantRef, String> {
    if clerk_org_id == caller.clerk_org_id || clerk_org_id == caller.workspace_id {
        return Ok(TenantRef {
            db: caller.db.clone(),
            workspace_id: caller.workspace_id.clone(),
        });
    }
    let Some(tenants) = &state.tenants else {
        return Err("no tenant databases".to_owned());
    };
    let db = tenants(clerk_org_id.clone()).await?;
    let workspace_id = match caller.overrides.master(state) {
        Some(master) => workspaces::Entity::find()
            .select_only()
            .column(workspaces::Column::Id)
            .filter(
                Condition::any()
                    .add(workspaces::Column::ClerkOrgId.eq(&clerk_org_id))
                    .add(workspaces::Column::Id.eq(&clerk_org_id)),
            )
            .into_tuple::<String>()
            .one(&orm(&master))
            .await
            .map_err(|e| e.to_string())?
            .unwrap_or(clerk_org_id),
        None => clerk_org_id,
    };
    Ok(TenantRef { db, workspace_id })
}

/// `POST /oauth/callback`.
pub(crate) async fn oauth_callback(
    State(state): State<IntegrationsState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let read = validate(&headers, &body, |issues, b| {
        let provider = issues
            .choice(b, "provider", Presence::Required, &Accounting::PROVIDERS)
            .into_option();
        let code = issues
            .text(b, "code", Presence::Required, Some(1), None)
            .into_option();
        let state = issues
            .text(b, "state", Presence::Required, Some(1), None)
            .into_option();
        (
            provider.unwrap_or_default(),
            code.unwrap_or_default(),
            state.unwrap_or_default(),
        )
    });
    let (provider, code, oauth_state) = match read {
        Ok(read) => read,
        Err(refusal) => return refusal.respond("Connector request failed"),
    };
    if let Err(refusal) = outside_eu(&caller.db, &provider).await {
        return refusal;
    }
    let env = auth_env(&caller.overrides, &state);
    let resolve = |org: String| tenant_for(&state, &caller, org);
    let Some(accounting) = Accounting::of(&provider) else {
        return ApiError::internal().into_response();
    };
    match complete_accounting_oauth(accounting, &env, &code, &oauth_state, resolve).await {
        Ok(value) => Data(value).into_response(),
        Err(error) => auth_failure(error),
    }
}

/// `POST /connections/:id/select-account`.
pub(crate) async fn select_account(
    State(state): State<IntegrationsState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let read = validate(&headers, &body, |issues, b| {
        issues
            .text(
                b,
                "administrationId",
                Presence::Required,
                Some(1),
                Some(100),
            )
            .into_option()
    });
    let administration = match read {
        Ok(read) => read.unwrap_or_default(),
        Err(refusal) => return refusal.respond("Connector request failed"),
    };
    if caller.clerk_org_id.is_empty() {
        return ApiError::org_required().into_response();
    }
    let env = auth_env(&caller.overrides, &state);
    match select_administration(
        &caller.db,
        &env,
        &id,
        &administration,
        &caller.clerk_org_id,
        &caller.workspace_id,
        &caller.user_id,
    )
    .await
    {
        Ok(value) => Data(value).into_response(),
        Err(AuthError::Refused(refused)) if refused.status == 404 => {
            ApiError::not_found("Connection", Some(&id)).into_response()
        }
        Err(AuthError::Refused(refused)) => ApiError::bad_request(refused.error).into_response(),
        Err(other) => auth_failure(other),
    }
}

/// `PATCH /connections/:id`.
#[allow(clippy::too_many_lines)]
pub(crate) async fn patch_connection(
    State(state): State<IntegrationsState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    const DIRECTIONS: [&str; 3] = ["inbound", "outbound", "bidirectional"];
    let read = validate(&headers, &body, |issues, b| {
        let display = issues
            .text(b, "displayName", Presence::Optional, Some(1), Some(255))
            .into_option();
        let syncs = syncs_list(issues, b);
        let direction = issues
            .choice(b, "direction", Presence::Optional, &DIRECTIONS)
            .into_option();
        let per_object =
            issues.nested(b, "objectSyncDirections", Presence::Nullish, |issues, o| {
                let mut out = Map::new();
                for key in o.keys() {
                    if let Some(d) = issues
                        .choice(o, key, Presence::Required, &DIRECTIONS)
                        .into_option()
                    {
                        out.insert(key.clone(), json!(d));
                    }
                }
                out
            });
        let credentials = credentials_record(issues, b, Presence::Optional);
        let entity = issues.text(b, "entityId", Presence::Nullish, Some(1), Some(30));
        let settings = read_settings(issues, b);
        (
            display,
            syncs,
            direction,
            per_object,
            credentials,
            entity,
            settings,
        )
    });
    let (display, syncs, direction, per_object, body_credentials, entity, settings) = match read {
        Ok(read) => read,
        Err(refusal) => return refusal.respond("Connector request failed"),
    };
    let db = caller.db.clone();
    let row = match get_connection(&db, &id).await {
        Ok(Some(row)) => row,
        Ok(None) => return ApiError::not_found("Connection", Some(&id)).into_response(),
        Err(error) => return failed(&error),
    };
    let provider = row["provider"].as_str().unwrap_or_default().to_owned();
    let env = auth_env(&caller.overrides, &state);
    let keyring = env.sync.keyring.clone();
    if let weldsuite_kit::validation::Field::Set(entity_id) = &entity {
        match entity_exists(&db, entity_id).await {
            Ok(true) => {}
            Ok(false) => {
                return ApiError::bad_request("Accounting entity not found").into_response();
            }
            Err(error) => return failed(&error),
        }
    }
    if let Some(message) = settings_error(&provider, settings.as_ref()) {
        return ApiError::bad_request(message).into_response();
    }
    let existing = decrypt_credentials(row.get("credentials"), &keyring);
    // `buildCredentialPatch(provider, existing, body, keyring)`.
    let mut encrypted: Option<Map<String, Value>> = None;
    let mut external: Option<String> = None;
    let apply_entity = |merged: &mut Map<String, Value>| match &entity {
        weldsuite_kit::validation::Field::Set(e) => {
            merged.insert("entityId".to_owned(), json!(e));
        }
        weldsuite_kit::validation::Field::Null => {
            merged.remove("entityId");
        }
        weldsuite_kit::validation::Field::Absent => {}
    };
    if provider == exact::PROVIDER {
        if body_credentials.is_some() {
            return ApiError::bad_request(
                "Connect Exact Online again from the Connect button to change its credentials",
            )
            .into_response();
        }
        // In place: writing back what was read above could undo a renewal of
        // the tokens, and end the connection.
        if !matches!(entity, weldsuite_kit::validation::Field::Absent)
            && let Err(error) =
                exact::auth::change_credentials(&db, &keyring, &id, |stored| apply_entity(stored))
                    .await
        {
            return failed(&error.message);
        }
    } else if let Some(patch) = &body_credentials {
        // New credentials are checked with the store: not one outside the
        // EU the workspace has switched off (ADR OPS-026).
        if let Err(refusal) = outside_eu(&db, &provider).await {
            return refusal;
        }
        let mut merged = existing.clone();
        for (k, v) in patch {
            merged.insert(k.clone(), v.clone());
        }
        apply_entity(&mut merged);
        match test_connector_credentials(&provider, &merged, env.sync.http.as_ref()).await {
            Ok(tested) => external = Some(tested.store_url),
            Err(message) => return ApiError::bad_request(message).into_response(),
        }
        match encrypt_credentials(&merged, &keyring) {
            Ok(sealed) => encrypted = Some(sealed),
            Err(error) => return failed(&error),
        }
    } else if !matches!(entity, weldsuite_kit::validation::Field::Absent) {
        let mut merged = existing.clone();
        if let weldsuite_kit::validation::Field::Set(e) = &entity {
            merged.insert("entityId".to_owned(), json!(e));
        } else {
            merged.remove("entityId");
        }
        match encrypt_credentials(&merged, &keyring) {
            Ok(sealed) => encrypted = Some(sealed),
            Err(error) => return failed(&error),
        }
    }
    let update = SettingsUpdate {
        enabled_syncs: syncs.map(|s| normalize_enabled_syncs(&provider, Some(&s))),
        direction,
        object_sync_directions: match per_object {
            weldsuite_kit::validation::Field::Set(o) => Some(Value::Object(o)),
            weldsuite_kit::validation::Field::Null => Some(Value::Null),
            weldsuite_kit::validation::Field::Absent => None,
        },
        credentials: encrypted,
        display_name: display,
        external_account_id: external.map(Some),
        settings: settings
            .as_ref()
            .map(|s| merge_settings(&row["settings"], s)),
        ..SettingsUpdate::default()
    };
    if let Err(error) = update_connection_settings(&db, &id, &update).await {
        return failed(&error);
    }
    let updated = match get_connection(&db, &id).await {
        Ok(Some(updated)) => updated,
        Ok(None) => return ApiError::internal().into_response(),
        Err(error) => return failed(&error),
    };
    // Two-way (ADR INT-013): an object switched to outbound is stamped now,
    // so only what WeldBooks makes from here on is created in Moneybird.
    let updated = if updated["provider"] == "moneybird" {
        match two_way::stamp_since(&db, &updated).await {
            Ok(stamped) => stamped,
            Err(error) => return failed(&error),
        }
    } else {
        updated
    };
    if !caller.clerk_org_id.is_empty() && settings.is_some() {
        after_settings_change(&state, &caller, &db, &updated);
    }
    let directions_changed = row["direction"] != updated["direction"]
        || row["object_sync_directions"] != updated["object_sync_directions"]
        || row["enabled_syncs"] != updated["enabled_syncs"];
    if settings.is_none() && directions_changed && !two_way::outbound_objects(&updated).is_empty() {
        // Baselines for what is synced already, and anything due.
        crate::connector_push::spawn_push(
            &state,
            db.clone(),
            crate::connector_sync::sync_env_for(&caller.overrides, &state, &caller.workspace_id),
            updated.clone(),
            false,
        );
    }
    if row["enabled_syncs"] != updated["enabled_syncs"] {
        // The provider topics follow the enabled syncs.
        spawn_ensure_webhooks(
            &state,
            &caller.overrides,
            db.clone(),
            updated.clone(),
            caller.workspace_id.clone(),
        );
    }
    let sanitized = sanitize_with_entity(&updated, &keyring);
    caller.publish(&state, CONNECTOR_CONNECTION_UPDATED, &id, &sanitized);
    Data(sanitized).into_response()
}

/// `afterSettingsChange(...)`: a Moneybird connection that sends anything
/// to Moneybird (ADR INT-013) is sent to with its new settings.
fn after_settings_change(
    state: &IntegrationsState,
    caller: &Caller,
    db: &weldsuite_db::PgPool,
    after: &Value,
) {
    if after["provider"] == "moneybird" && !two_way::outbound_objects(after).is_empty() {
        crate::connector_push::spawn_push(
            state,
            db.clone(),
            crate::connector_sync::sync_env_for(&caller.overrides, state, &caller.workspace_id),
            after.clone(),
            false,
        );
    }
}

/// `DELETE /connections/:id`.
pub(crate) async fn delete_connection(
    State(state): State<IntegrationsState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let db = caller.db.clone();
    let row = match get_connection(&db, &id).await {
        Ok(Some(row)) => row,
        Ok(None) => return ApiError::not_found("Connection", Some(&id)).into_response(),
        Err(error) => return failed(&error),
    };
    let env = auth_env(&caller.overrides, &state);
    let credentials = decrypt_credentials(row.get("credentials"), &env.sync.keyring);
    // A store outside the EU the workspace has switched off is not called,
    // not even to remove webhooks or revoke access (ADR OPS-026); the
    // connection is still disconnected here.
    let reachable = outside_eu(&db, row["provider"].as_str().unwrap_or_default())
        .await
        .is_ok();
    if reachable {
        unregister_connection_webhooks(env.sync.http.as_ref(), &row, &credentials).await;
    }
    let Some(cache) = env.cache.clone() else {
        // `env.WORKSPACE_CACHE.delete(...)` without the binding throws.
        return ApiError::internal().into_response();
    };
    if let Err(error) = delete_webhook_mapping(&cache, &id).await {
        return failed(&error);
    }
    if let Err(error) = mark_connection_disconnected(&db, &id).await {
        return failed(&error);
    }
    caller.publish(
        &state,
        CONNECTOR_CONNECTION_DISCONNECTED,
        &id,
        &json!({ "id": id, "provider": row["provider"] }),
    );
    Data(json!({ "id": id, "disconnected": true })).into_response()
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use weldsuite_kit::validation::Issues;

    use super::{merge_settings, read_settings, settings_error};

    fn settings(body: &Value) -> Option<Value> {
        let mut issues = Issues::default();
        let read = read_settings(&mut issues, body.as_object()?);
        issues.finish().ok()?;
        read.map(Value::Object)
    }

    #[test]
    fn a_bol_delivery_promise_is_one_bol_accepts() {
        let of = |bol: Value| settings(&json!({ "settings": { "bol": bol } }));
        let next_day = json!({ "delivery": "0-1", "cutoff": "21:00" });
        assert_eq!(of(next_day.clone()), Some(json!({ "bol": next_day })));
        assert_eq!(
            of(json!({ "delivery": "3-5" })),
            Some(json!({ "bol": { "delivery": "3-5" } }))
        );
        assert_eq!(of(json!({ "delivery": "2-9" })), None);
        assert_eq!(of(json!({ "delivery": "0-1", "cutoff": "09:00" })), None);
        assert_eq!(of(json!({ "delivery": "1-2", "other": 1 })), None);
        let bol = json!({ "bol": { "delivery": "1-2" } });
        assert!(settings_error("shopify", bol.as_object()).is_some());
        assert!(settings_error("bol", bol.as_object()).is_none());
        // Each save replaces the promise: no cutoff stays behind.
        assert_eq!(
            merge_settings(
                &json!({ "bol": { "delivery": "0-1", "cutoff": "21:00" } }),
                bol.as_object().expect("object")
            ),
            bol
        );
    }

    fn patch(value: Value) -> serde_json::Map<String, Value> {
        match value {
            Value::Object(map) => map,
            _ => serde_json::Map::new(),
        }
    }

    #[test]
    fn saving_the_push_settings_keeps_the_former_push_account() {
        let current = json!({
            "importStartDate": null,
            "moneybirdPush": { "enabled": true, "financialAccountId": "fa_1", "revenueLedgerAccountId": "1" },
        });
        let next = merge_settings(
            &current,
            &patch(json!({ "moneybirdPush": { "revenueLedgerAccountId": "2" } })),
        );
        assert_eq!(
            next["moneybirdPush"],
            json!({ "revenueLedgerAccountId": "2", "financialAccountId": "fa_1" })
        );
        // Another setting leaves the push settings as they were.
        let next = merge_settings(&current, &patch(json!({ "importStartDate": "2026-01-01" })));
        assert_eq!(next["moneybirdPush"], current["moneybirdPush"]);
        // Clearing them drops it.
        let next = merge_settings(&current, &patch(json!({ "moneybirdPush": null })));
        assert_eq!(next["moneybirdPush"], Value::Null);
    }

    #[test]
    fn nothing_is_carried_without_a_former_push_account() {
        for current in [
            json!({}),
            json!({ "moneybirdPush": null }),
            json!({ "moneybirdPush": { "financialAccountId": "" } }),
        ] {
            let next = merge_settings(
                &current,
                &patch(json!({ "moneybirdPush": { "revenueLedgerAccountId": "2" } })),
            );
            assert_eq!(
                next["moneybirdPush"],
                json!({ "revenueLedgerAccountId": "2" }),
                "{current}"
            );
        }
    }
}
