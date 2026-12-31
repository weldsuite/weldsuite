//! `POST /webhook/hubspot`: the one address `HubSpot` tells about changes in
//! every account that connected. It signs what it sends with the app's
//! secret; the account (`portalId`) says whose connection it is. The records
//! it names are read back and written as a sync would, so an event is only a
//! hint: one that is lost comes in with the next sync.

use std::collections::{BTreeMap, BTreeSet};
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::State;
use axum::response::Response;
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use http::{HeaderMap, StatusCode};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use weldsuite_db::{PgPool, orm};
use weldsuite_events::{EventContext, EventSource};
use weldsuite_schema::tenant::integration_connections as connections;

use super::super::job::enabled_entity_types;
use super::super::webhooks::{
    answer, error, header, kv_json, outside_eu_skip, same, valid_access_token,
};
use super::super::{db_message, now_millis};
use super::{Import, Kind, lock, map, unlock};
use crate::{IntegrationsState, PublicCtx};

/// How old a signed request may be.
const MAX_AGE_MS: i64 = 5 * 60 * 1000;
/// `HubSpot` waits five seconds for an answer.
const LOCK_WAIT: Duration = Duration::from_secs(2);

/// What changed in one account.
#[derive(Debug, Default, PartialEq, Eq)]
struct Changes {
    records: BTreeMap<&'static str, BTreeSet<String>>,
    /// `(entity type, the record that was kept, the merged one)`.
    merged: Vec<(&'static str, String, String)>,
}

fn entity_type(event: &Value) -> Option<&'static str> {
    // `object.creation` names the object by its type id; the older
    // `contact.creation` in the event itself.
    let named = event["objectTypeId"].as_str().or_else(|| {
        event["subscriptionType"]
            .as_str()
            .and_then(|kind| kind.split('.').next())
    });
    match named? {
        "0-1" | "contact" => Some("contact"),
        "0-2" | "company" => Some("customer"),
        "0-3" | "deal" => Some("opportunity"),
        _ => None,
    }
}

/// The changes a delivery names, per account. A deletion is left out: a
/// record deleted at `HubSpot` stays in `WeldCRM`.
fn changes(body: &[u8]) -> Option<BTreeMap<String, Changes>> {
    let events: Vec<Value> = serde_json::from_slice(body).ok()?;
    let mut out: BTreeMap<String, Changes> = BTreeMap::new();
    for event in &events {
        let (Some(portal), Some(entity_type)) =
            (map::id_text(&event["portalId"]), entity_type(event))
        else {
            continue;
        };
        let what = event["subscriptionType"]
            .as_str()
            .and_then(|kind| kind.split('.').nth(1));
        if matches!(what, Some("deletion" | "privacyDeletion")) {
            continue;
        }
        let changes = out.entry(portal).or_default();
        let mut id = map::id_text(&event["objectId"]);
        if what == Some("merge") {
            let kept = map::id_text(&event["primaryObjectId"]);
            let merged = map::id_text(&event["newObjectId"]).or_else(|| kept.clone());
            if let (Some(kept), Some(merged)) = (kept, &merged) {
                changes.merged.push((entity_type, kept, merged.clone()));
            }
            id = merged.or(id);
        }
        if let Some(id) = id {
            changes.records.entry(entity_type).or_default().insert(id);
        }
    }
    Some(out)
}

/// `HubSpot`'s signature: version 3 (an HMAC over the method, address, body
/// and time) or version 1 (a hash of the secret and the body).
fn is_signed(headers: &HeaderMap, urls: &[String], body: &[u8], secret: &str, now: i64) -> bool {
    use hmac::{KeyInit, Mac};
    if let Some(signature) = header(headers, "x-hubspot-signature-v3") {
        let Some(time) = header(headers, "x-hubspot-request-timestamp") else {
            return false;
        };
        let fresh = time
            .parse::<i64>()
            .is_ok_and(|at| (now - at).abs() <= MAX_AGE_MS);
        return fresh
            && urls.iter().any(|url| {
                let mut mac =
                    hmac::Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("any key");
                mac.update(b"POST");
                mac.update(url.as_bytes());
                mac.update(body);
                mac.update(time.as_bytes());
                same(signature, &STANDARD.encode(mac.finalize().into_bytes()))
            });
    }
    header(headers, "x-hubspot-signature").is_some_and(|signature| {
        let mut hash = Sha256::new();
        hash.update(secret.as_bytes());
        hash.update(body);
        same(signature, &hex::encode(hash.finalize()))
    })
}

pub(in crate::crm) async fn receive(
    State(state): State<IntegrationsState>,
    ctx: PublicCtx,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let Some(secret) = ctx
        .env(&state, "HUBSPOT_CLIENT_SECRET")
        .filter(|secret| !secret.trim().is_empty())
    else {
        return error(StatusCode::NOT_FOUND, "HubSpot is not configured");
    };
    // The address HubSpot called, as it signed it.
    let urls: Vec<String> = ctx
        .env(&state, "APP_API_PUBLIC_URL")
        .map(|url| url.trim_end_matches('/').to_owned())
        .into_iter()
        .chain(header(&headers, "host").map(|host| format!("https://{host}")))
        .map(|base| format!("{base}/webhook/hubspot"))
        .collect();
    if !is_signed(&headers, &urls, &body, secret.trim(), now_millis()) {
        return error(StatusCode::UNAUTHORIZED, "Invalid signature");
    }
    let Some(accounts) = changes(&body) else {
        return error(StatusCode::BAD_REQUEST, "Not a list of events");
    };
    for (portal, changes) in accounts {
        match account(&state, &ctx, &portal, &changes).await {
            Ok(true) => {}
            // A sync is writing: HubSpot sends it again.
            Ok(false) => return error(StatusCode::SERVICE_UNAVAILABLE, "Busy"),
            Err(message) => {
                tracing::error!("[HubSpot] a delivery for account {portal} failed: {message}");
                return error(StatusCode::INTERNAL_SERVER_ERROR, "Internal error");
            }
        }
    }
    answer(StatusCode::OK, json!({ "received": true }))
}

/// Writes an account's changes to every workspace that connected it: `false`
/// when one of them is being written to.
async fn account(
    state: &IntegrationsState,
    ctx: &PublicCtx,
    portal: &str,
    changes: &Changes,
) -> Result<bool, String> {
    let connected = kv_json(ctx, state, &format!("hubspot_portal:{portal}")).await?;
    let entries = match connected {
        Some(Value::Array(entries)) => entries,
        // Written before one account could have several.
        Some(entry) => vec![entry],
        None => Vec::new(),
    };
    for entry in &entries {
        let (Some(workspace), Some(id)) = (
            entry["workspaceId"].as_str(),
            entry["connectionId"].as_str(),
        ) else {
            continue;
        };
        if !connection(state, ctx, workspace, id, changes).await? {
            return Ok(false);
        }
    }
    Ok(true)
}

async fn connection(
    state: &IntegrationsState,
    ctx: &PublicCtx,
    workspace: &str,
    id: &str,
    changes: &Changes,
) -> Result<bool, String> {
    let db = ctx.tenant_db(state, workspace).await?;
    let row = connections::Entity::find_by_id(id.to_owned())
        .filter(connections::Column::Provider.eq("hubspot"))
        .filter(connections::Column::DeletedAt.is_null())
        .one(&orm(&db))
        .await
        .map_err(|e| db_message(&e))?;
    let Some(row) = row else {
        return Ok(true);
    };
    if outside_eu_skip(&db, "hubspot", id).await.is_some() {
        return Ok(true);
    }
    let cache = ctx.cache(state);
    if !lock(cache.as_deref(), id, LOCK_WAIT).await? {
        return Ok(false);
    }
    let written = write(state, ctx, workspace, &db, row, changes).await;
    unlock(cache.as_deref(), id).await;
    written.map(|()| true)
}

async fn write(
    state: &IntegrationsState,
    ctx: &PublicCtx,
    workspace: &str,
    db: &PgPool,
    row: connections::Model,
    changes: &Changes,
) -> Result<(), String> {
    let id = row.id.as_str();
    let tokens = row.oauth_tokens.unwrap_or(Value::Null);
    let token = valid_access_token(ctx, state, db, id, "hubspot", &tokens).await?;
    let http = ctx.http(state);
    let context = EventContext::new(workspace, "system", EventSource::System);
    let import = Import {
        db,
        http: http.as_ref(),
        token: &token,
        connection_id: id,
        connected_by: row.connected_by.as_deref().unwrap_or("system"),
        context: &context,
        events: Some(&state.events),
    };
    for (entity_type, kept, merged) in &changes.merged {
        if let Some(kind) = Kind::of(entity_type) {
            import.merged(kind, kept, merged).await?;
        }
    }
    // Companies first: contacts and deals are linked to them.
    let settings = row.sync_settings.unwrap_or(Value::Null);
    for entity_type in enabled_entity_types(&settings, super::ENTITY_TYPES) {
        let (Some(kind), Some(ids)) = (
            Kind::of(&entity_type),
            changes.records.get(entity_type.as_str()),
        ) else {
            continue;
        };
        let ids: Vec<String> = ids.iter().cloned().collect();
        let records = import.by_ids(kind, &ids).await?;
        import.write(kind, &records).await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use weldsuite_kit::portal::tokens::random_token;

    use super::*;

    #[test]
    fn signatures_cover_the_address_the_body_and_the_time() {
        use hmac::{KeyInit, Mac};
        let (secret, other) = (random_token(16), random_token(16));
        let url = "https://app.weldsuite.test/webhook/hubspot".to_owned();
        let mut mac = hmac::Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("key");
        mac.update(format!("POST{url}[]1000").as_bytes());
        let signature = STANDARD.encode(mac.finalize().into_bytes());
        let mut headers = HeaderMap::new();
        headers.insert("x-hubspot-signature-v3", signature.parse().expect("header"));
        headers.insert(
            "x-hubspot-request-timestamp",
            "1000".parse().expect("header"),
        );
        let urls = ["https://other.test/webhook/hubspot".to_owned(), url];
        assert!(is_signed(&headers, &urls, b"[]", &secret, 2000));
        assert!(!is_signed(&headers, &urls, b"[1]", &secret, 2000));
        assert!(!is_signed(&headers, &urls, b"[]", &other, 2000));
        assert!(!is_signed(&headers, &urls[..1], b"[]", &secret, 2000));
        assert!(!is_signed(
            &headers,
            &urls,
            b"[]",
            &secret,
            1001 + MAX_AGE_MS
        ));

        let mut headers = HeaderMap::new();
        assert!(!is_signed(&headers, &urls, b"[]", &secret, 2000));
        let sum = hex::encode(Sha256::digest(format!("{secret}[]")));
        headers.insert("x-hubspot-signature", sum.parse().expect("header"));
        assert!(is_signed(&headers, &urls, b"[]", &secret, 2000));
    }

    #[test]
    fn deliveries_name_records_per_account() {
        let read = changes(
            br#"[
            {"portalId":1,"objectId":7,"objectTypeId":"0-3","subscriptionType":"object.creation"},
            {"portalId":1,"objectId":7,"objectTypeId":"0-3","subscriptionType":"object.propertyChange"},
            {"portalId":1,"objectId":8,"subscriptionType":"contact.creation"},
            {"portalId":1,"objectId":9,"objectTypeId":"0-1","subscriptionType":"object.deletion"},
            {"portalId":2,"primaryObjectId":4,"mergedObjectIds":[5],"newObjectId":6,
             "objectTypeId":"0-2","subscriptionType":"object.merge"},
            {"portalId":2,"objectId":3,"objectTypeId":"0-5","subscriptionType":"object.creation"}]"#,
        )
        .expect("events");
        let ids = |ids: &[&str]| {
            ids.iter()
                .map(|id| (*id).to_owned())
                .collect::<BTreeSet<_>>()
        };
        assert_eq!(
            read["1"].records,
            BTreeMap::from([("contact", ids(&["8"])), ("opportunity", ids(&["7"]))])
        );
        assert_eq!(
            read["2"].records,
            BTreeMap::from([("customer", ids(&["6"]))])
        );
        assert_eq!(
            read["2"].merged,
            [("customer", "4".to_owned(), "6".to_owned())]
        );
        assert_eq!(changes(b"{}"), None);
    }
}
