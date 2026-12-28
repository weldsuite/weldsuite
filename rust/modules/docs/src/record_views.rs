//! `POST /api/docs/records`: what the record chips in a document show, each
//! under its record's own access rule ([`weldsuite_record_access`]).

use axum::body::Bytes;
use axum::response::{IntoResponse, Response};
use http::header::CACHE_CONTROL;
use http::{HeaderMap, HeaderValue};
use serde_json::json;
use weldsuite_kit::Data;
use weldsuite_record_access::{Can, read_refs, record_views};

use crate::{Caller, answer, validate};

pub(crate) async fn resolve(caller: Caller, headers: HeaderMap, body: Bytes) -> Response {
    answer(
        async {
            let refs = validate(&headers, &body, read_refs)?;
            let user_id = caller.user_id.as_str();
            let can = Can::Context(&caller.permissions);
            let views = record_views(&caller.db, user_id, &can, &refs).await?;
            let mut response = Data(json!({ "views": views })).into_response();
            response
                .headers_mut()
                .insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
            Ok(response)
        }
        .await,
    )
}
