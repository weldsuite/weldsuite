//! A stored file as a response: streamed, so a file of any size takes up a
//! few network buffers of memory, and in parts, so a broken-off download
//! resumes and a player seeks.

use axum::body::Body;
use axum::response::Response;
use http::header::{ACCEPT_RANGES, CONTENT_LENGTH, CONTENT_RANGE, ETAG, IF_RANGE, RANGE};
use http::{HeaderMap, HeaderValue, StatusCode};
use weldsuite_ports::OpenedObject;

/// The request's `Range` and `If-Range`, for [`weldsuite_ports::open_requested`]
/// and [`weldsuite_ports::open_stored`].
pub fn requested_range(headers: &HeaderMap) -> (Option<&str>, Option<&str>) {
    let text = |name| headers.get(name).and_then(|value| value.to_str().ok());
    (text(RANGE), text(IF_RANGE))
}

/// `object` with its length, its `ETag`, and `206` with a `Content-Range`
/// when it is a part. What kind of file it is, and how it may be shown or
/// cached, is the caller's to add.
pub fn object_response(object: OpenedObject) -> Response {
    let mut headers = HeaderMap::new();
    headers.insert(ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    headers.insert(CONTENT_LENGTH, HeaderValue::from(object.length()));
    if let Some(etag) = &object.info.etag
        && let Ok(etag) = HeaderValue::from_str(&format!("\"{etag}\""))
    {
        headers.insert(ETAG, etag);
    }
    let mut status = StatusCode::OK;
    if let Some(range) = object.content_range()
        && let Ok(range) = HeaderValue::from_str(&range)
    {
        headers.insert(CONTENT_RANGE, range);
        status = StatusCode::PARTIAL_CONTENT;
    }
    let mut response = Response::new(Body::from_stream(object.bytes));
    *response.status_mut() = status;
    *response.headers_mut() = headers;
    response
}

#[cfg(test)]
mod tests {
    use http_body_util::BodyExt;
    use weldsuite_ports::{FileStore, MemoryFileStore, PutOptions, open_requested};

    use super::*;

    #[tokio::test]
    async fn whole_files_and_parts() {
        let store = MemoryFileStore::default();
        store
            .put(
                "workspaces/o/a",
                b"0123456789".to_vec(),
                &PutOptions::default(),
            )
            .await
            .expect("put");
        store
            .put("workspaces/o/none", Vec::new(), &PutOptions::default())
            .await
            .expect("put");
        let read = |key: &'static str, range: Option<&'static str>| {
            let store = &store;
            async move {
                let object = open_requested(store, key, range, None)
                    .await
                    .expect("open")
                    .expect("stored");
                let response = object_response(object);
                let header = |name| {
                    response
                        .headers()
                        .get(name)
                        .and_then(|value| value.to_str().ok())
                        .map(str::to_owned)
                };
                let seen = (
                    response.status().as_u16(),
                    header(CONTENT_LENGTH),
                    header(CONTENT_RANGE),
                );
                assert!(header(ETAG).is_some_and(|tag| tag.starts_with('"')));
                let body = response.into_body().collect().await.expect("body");
                (seen, body.to_bytes().to_vec())
            }
        };
        let text = |value: &str| Some(value.to_owned());
        assert_eq!(
            read("workspaces/o/a", None).await,
            ((200, text("10"), None), b"0123456789".to_vec())
        );
        assert_eq!(
            read("workspaces/o/a", Some("bytes=2-5")).await,
            ((206, text("4"), text("bytes 2-5/10")), b"2345".to_vec())
        );
        assert_eq!(
            read("workspaces/o/a", Some("bytes=20-")).await,
            ((200, text("10"), None), b"0123456789".to_vec())
        );
        assert_eq!(
            read("workspaces/o/none", Some("bytes=0-")).await,
            ((200, text("0"), None), Vec::new())
        );
    }
}
