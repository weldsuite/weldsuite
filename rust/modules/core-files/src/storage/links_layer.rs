//! Signed links for clients that load a file without a credential.
//!
//! A chat file or an inline mail image is stored with its row as a plain
//! link, which opens for a signed-in member only (`KeyAccess::Members`). The
//! platform's browser session carries the files cookie. The native apps and
//! the public API's callers load an image with a bare GET, so their JSON
//! answers get each such link signed on the way out. Rows are not changed.

use std::sync::Arc;

use axum::body::{Body, Bytes, to_bytes};
use axum::extract::{Request, State};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use http::header::{CONTENT_LENGTH, CONTENT_TYPE};
use http::{HeaderMap, StatusCode};
use weldsuite_db::Tenant;
use weldsuite_kit::ApiError;
use weldsuite_permissions::APP_CONTEXT_HEADER;
use weldsuite_ports::{KeyAccess, key_access, map_file_links};

use super::signing::{now_seconds, sign_private_object_url_until};
use crate::{request_origin, workspace_of_key};

/// Links are signed to the end of the next such period, so for 12 to 24
/// hours, and a link stays the same (and its image cached) within one.
const PERIOD_SECONDS: i64 = 12 * 60 * 60;

/// What [`sign_file_links`] signs with, and for whom.
#[derive(Clone)]
pub struct FileLinkSigner {
    /// `STORAGE_SIGNING_KEY`; without it nothing is signed.
    pub signing_key: Option<Arc<str>>,
    /// `R2_PUBLIC_URL`: what stored links start with.
    pub public_files_url: Option<Arc<str>>,
    /// Only for the native apps (`X-Weld-App`): a browser has its cookie,
    /// and a link copied there should ask for a sign-in.
    pub native_apps_only: bool,
}

impl std::fmt::Debug for FileLinkSigner {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FileLinkSigner")
            .field("signing_key", &self.signing_key.is_some())
            .field("native_apps_only", &self.native_apps_only)
            .finish_non_exhaustive()
    }
}

/// `text` with the links to files of the workspace `ids` signed.
fn sign_links(
    signer: &FileLinkSigner,
    secret: &str,
    origin: &str,
    ids: &[&str],
    now: i64,
    text: &str,
) -> Option<String> {
    let expires_at = (now / PERIOD_SECONDS + 2) * PERIOD_SECONDS;
    map_file_links(text, signer.public_files_url.as_deref(), |link| {
        (key_access(&link.key) == KeyAccess::Members
            && workspace_of_key(&link.key).is_some_and(|id| ids.contains(&id)))
        .then(|| sign_private_object_url_until(secret, origin, &link.key, expires_at))
    })
}

fn is_json(headers: &HeaderMap) -> bool {
    headers
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.starts_with("application/json"))
}

/// Middleware, inside the tenant layer:
/// `axum::middleware::from_fn_with_state(signer, sign_file_links)`.
pub async fn sign_file_links(
    State(signer): State<FileLinkSigner>,
    request: Request,
    next: Next,
) -> Response {
    let secret = signer.signing_key.clone().filter(|key| !key.is_empty());
    let tenant = request.extensions().get::<Tenant>();
    let ids = tenant.map(|tenant| (tenant.workspace_id.clone(), tenant.clerk_org_id.clone()));
    let wanted = !signer.native_apps_only || request.headers().contains_key(APP_CONTEXT_HEADER);
    let (true, Some(secret), Some((workspace_id, org_id))) = (wanted, secret, ids) else {
        return next.run(request).await;
    };
    let origin = request_origin(request.headers());
    let response = next.run(request).await;
    if response.status() == StatusCode::NO_CONTENT || !is_json(response.headers()) {
        return response;
    }
    let (mut parts, body) = response.into_parts();
    let bytes = match to_bytes(body, usize::MAX).await {
        Ok(bytes) => bytes,
        Err(error) => {
            tracing::error!(%error, "storage: reading an answer to sign its links failed");
            return ApiError::internal().into_response();
        }
    };
    let ids: Vec<&str> = std::iter::once(workspace_id.as_str())
        .chain(org_id.as_deref())
        .collect();
    let rewritten = std::str::from_utf8(&bytes)
        .ok()
        .and_then(|text| sign_links(&signer, &secret, &origin, &ids, now_seconds(), text));
    let bytes = match rewritten {
        Some(text) => {
            parts.headers.remove(CONTENT_LENGTH);
            Bytes::from(text)
        }
        None => bytes,
    };
    Response::from_parts(parts, Body::from(bytes))
}

#[cfg(test)]
mod tests {
    use super::super::signing::verify_private_object_signature;
    use super::*;

    fn signer() -> FileLinkSigner {
        FileLinkSigner {
            signing_key: Some(Arc::from("key")),
            public_files_url: Some(Arc::from("https://app.example/api/storage/public")),
            native_apps_only: true,
        }
    }

    #[test]
    fn only_the_workspaces_own_member_files_are_signed() {
        const NOW: i64 = 1_793_271_652;
        let ids = ["ws_1", "org_1"];
        let sign = |now: i64, text: &str| {
            sign_links(&signer(), "key", "https://app.example", &ids, now, text)
        };
        let key = "workspaces/org_1/chat/ch_1/files/x/a.png";
        let stored = format!(r#"{{"url":"https://app.example/api/storage/public/{key}"}}"#);
        let signed = sign(NOW, &stored).expect("signed");
        let value: serde_json::Value = serde_json::from_str(&signed).expect("still JSON");
        let url = value["url"].as_str().expect("a url");
        let query = url
            .strip_prefix(&format!(
                "https://app.example/api/storage/private/{key}?exp="
            ))
            .expect("the private route");
        let (exp, sig) = query.split_once("&sig=").expect("a signature");
        let valid_for = exp.parse::<i64>().expect("a time") - NOW;
        assert!((12 * 3600..=24 * 3600).contains(&valid_for), "{valid_for}");
        for now in [NOW, NOW + 12 * 3600] {
            assert!(verify_private_object_signature(
                "key",
                key,
                Some(exp),
                Some(sig),
                now
            ));
        }
        // Signing it again changes nothing within the period.
        assert_eq!(sign(NOW, &signed).as_deref(), Some(signed.as_str()));
        for other in [
            "workspaces/org_2/chat/ch_1/files/x/a.png",
            "workspaces/org_1/hr/payslips/2026/p.pdf",
            "workspaces/org_1/avatars/a.png",
        ] {
            let text = format!("https://app.example/api/storage/public/{other}");
            assert_eq!(sign(NOW, &text), None, "{other}");
        }
    }
}
