//! The RSS and Atom feed trigger in the editor, under
//! `/api/workflow-triggers/feeds`: what a feed holds before the workflow goes
//! live (`POST /preview`), and how the last checks of a workflow's feeds went
//! (`GET /`). The checks themselves are `weldsuite cron workflow-polls`.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::HeaderMap;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use weldsuite_catalogs::permission_keys as perm;
use weldsuite_connect_domain::feeds::{FeedError, FeedItem, Fetched, feed_url, fetch};
use weldsuite_db::orm;
use weldsuite_kit::Data;
use weldsuite_kit::validation::Presence;
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::workflow_feeds::{Column, Entity, Model};

use crate::js::query_param;
use crate::{Caller, ConnectState, internal, validate};

/// The items a preview gives, whole: a test run of the workflow takes the
/// newest as its trigger data.
const PREVIEW_ITEMS: usize = 3;

pub(crate) fn routes<Q: PermissionQueries + 'static>(
    gate: &Arc<PermissionGate<Q>>,
) -> Router<ConnectState> {
    Router::new()
        .route(
            "/",
            get(list).route_layer(gate.require([perm::WORKFLOWS_READ])),
        )
        .route(
            "/preview",
            post(preview).route_layer(gate.require([perm::WORKFLOWS_UPDATE])),
        )
}

/// One feed's state, without what it remembers.
fn state_of(row: &Model) -> Value {
    let full = serde_json::to_value(row).unwrap_or(Value::Null);
    json!({
        "triggerId": row.trigger_id,
        "url": row.url,
        "lastCheckedAt": full["lastCheckedAt"],
        "lastSuccessAt": full["lastSuccessAt"],
        "lastError": row.last_error,
    })
}

/// `GET /?workflowId=`: the state of the workflow's feeds. A feed that was
/// never checked has none.
async fn list(caller: Caller, RawQuery(query): RawQuery) -> Response {
    let workflow_id = query_param(query.as_deref(), "workflowId").unwrap_or_default();
    let rows = Entity::find()
        .filter(Column::WorkflowId.eq(workflow_id))
        .all(&orm(&caller.db))
        .await;
    match rows {
        Ok(rows) => Data(rows.iter().map(state_of).collect::<Vec<_>>()).into_response(),
        Err(error) => internal(&error, "Failed to list workflow feeds"),
    }
}

/// `POST /preview { url }`: the feed's title and newest items, or why it
/// could not be read (`error`, the code a failed check is stored with). Both
/// are a 200: an address that is no feed is an answer, not a failure of ours.
async fn preview(
    State(state): State<ConnectState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let url = match validate(&headers, &body, |issues, b| {
        issues
            .text(b, "url", Presence::Required, Some(1), Some(2000))
            .into_option()
            .unwrap_or_default()
    }) {
        Ok(url) => url,
        Err(refusal) => return refusal.respond("Failed to preview the feed"),
    };
    let http = caller.overrides.feed_http(&state);
    let answer = match (feed_url(&url), http) {
        (None, _) => Err(FeedError::InvalidUrl),
        (_, None) => Err(FeedError::Unreachable),
        (Some(url), Some(http)) => fetch(&http, &url, None, None).await,
    };
    Data(preview_of(answer)).into_response()
}

fn preview_of(answer: Result<Fetched, FeedError>) -> Value {
    match answer {
        Ok(Fetched::Feed { feed, .. }) => {
            let items: Vec<Value> = feed
                .items
                .iter()
                .take(PREVIEW_ITEMS)
                .map(FeedItem::to_json)
                .collect();
            json!({
                "ok": true,
                "title": feed.title,
                "itemCount": feed.items.len(),
                "items": items,
            })
        }
        // Asked without validators, so a 304 is no answer to it.
        Ok(Fetched::NotModified) => json!({ "ok": false, "error": "http_status:304" }),
        Err(error) => json!({ "ok": false, "error": error.code() }),
    }
}

#[cfg(test)]
mod tests {
    use weldsuite_connect_domain::feeds::Feed;

    use super::*;

    #[test]
    fn a_preview_shows_the_first_items_or_the_reason() {
        let item = FeedItem {
            id: "1".to_owned(),
            title: "Notice".to_owned(),
            ..FeedItem::default()
        };
        let feed = Feed {
            title: "Status".to_owned(),
            items: vec![item; 5],
        };
        let shown = preview_of(Ok(Fetched::Feed {
            feed,
            etag: None,
            last_modified: None,
        }));
        assert_eq!(shown["itemCount"], 5);
        assert_eq!(shown["items"].as_array().map(Vec::len), Some(3));
        assert_eq!(shown["items"][0]["title"], "Notice");
        assert_eq!(
            preview_of(Err(FeedError::Status(404))),
            json!({ "ok": false, "error": "http_status:404" })
        );
    }
}
