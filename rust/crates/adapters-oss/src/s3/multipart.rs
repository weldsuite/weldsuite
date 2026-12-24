//! Uploads in parts over the S3 API. A part's bytes are passed on to the
//! store as they arrive, so a part in flight takes up a few network buffers,
//! not its size.

use std::time::Duration;

use instant_xml::FromXml;
use jiff::Timestamp;
use reqwest::header::{CONTENT_LENGTH, HeaderMap};
use reqwest::{Method, StatusCode, Url};
use rusty_s3::S3Action;
use rusty_s3::actions::{
    CompleteMultipartUploadResponse, CreateMultipartUpload, ListParts, ListPartsResponse,
};
use weldsuite_ports::{
    BoxFuture, ByteStream, MultipartStore, PartUpload, PortError, PutOptions, UnfinishedUpload,
    UploadedPart,
};

use super::{S3FileStore, SIGNED_FOR, header_map, modified_ms, object_headers};

/// How long one part, or putting the parts together, may take: a part moves
/// at the pace of the person's own connection.
const PART_TIMEOUT: Duration = Duration::from_mins(10);

/// `ListMultipartUploads`, which rusty-s3 has no action for.
#[derive(Debug, FromXml)]
#[xml(
    rename = "ListMultipartUploadsResult",
    ns("http://s3.amazonaws.com/doc/2006-03-01/")
)]
struct ListUploads {
    #[xml(rename = "NextKeyMarker")]
    next_key: Option<String>,
    #[xml(rename = "NextUploadIdMarker")]
    next_upload_id: Option<String>,
    #[xml(rename = "IsTruncated")]
    is_truncated: bool,
    uploads: Vec<ListedUpload>,
}

#[derive(Debug, FromXml)]
#[xml(rename = "Upload", ns("http://s3.amazonaws.com/doc/2006-03-01/"))]
struct ListedUpload {
    #[xml(rename = "Key")]
    key: String,
    #[xml(rename = "UploadId")]
    upload_id: String,
    #[xml(rename = "Initiated")]
    initiated: Option<String>,
}

impl S3FileStore {
    /// `GET /?uploads` under `prefix`, after `marker` (a key and its upload).
    fn list_uploads_url(&self, prefix: &str, marker: Option<&(String, String)>) -> Url {
        // Signed in this order: by name.
        let mut query: Vec<(&str, &str)> = Vec::with_capacity(4);
        if let Some((key, _)) = marker {
            query.push(("key-marker", key));
        }
        query.push(("prefix", prefix));
        if let Some((_, upload_id)) = marker {
            query.push(("upload-id-marker", upload_id));
        }
        query.push(("uploads", ""));
        rusty_s3::signing::sign(
            &Timestamp::now(),
            rusty_s3::Method::Get,
            self.bucket.base_url().clone(),
            self.credentials.key(),
            self.credentials.secret(),
            self.credentials.token(),
            self.bucket.region(),
            SIGNED_FOR.as_secs(),
            query.into_iter(),
            std::iter::empty(),
        )
    }

    async fn create_upload(&self, key: &str, options: &PutOptions) -> Result<String, PortError> {
        Self::check(key)?;
        let signed = object_headers(options);
        let mut action = self
            .bucket
            .create_multipart_upload(Some(&self.credentials), key);
        for (name, value) in &signed {
            action.headers_mut().insert(name.clone(), value.clone());
        }
        let url = action.sign(SIGNED_FOR);
        let response = self
            .send(
                Method::POST,
                url,
                header_map(signed.into_iter())?,
                Some(Vec::new()),
            )
            .await?;
        if !response.status().is_success() {
            return Err(Self::refused(response, &format!("start upload {key}")).await);
        }
        let text = response.text().await.map_err(PortError::backend)?;
        CreateMultipartUpload::parse_response(&text)
            .map(|upload| upload.upload_id().to_owned())
            .map_err(|error| PortError::backend(format!("S3 start upload response: {error}")))
    }

    async fn send_part(&self, part: PartUpload<'_>, bytes: ByteStream) -> Result<bool, PortError> {
        Self::check(part.key)?;
        let url = self
            .bucket
            .upload_part(
                Some(&self.credentials),
                part.key,
                part.number,
                part.upload_id,
            )
            .sign(SIGNED_FOR);
        let response = self
            .client
            .put(url)
            .timeout(PART_TIMEOUT)
            .header(CONTENT_LENGTH, part.length)
            .body(reqwest::Body::wrap_stream(bytes))
            .send()
            .await
            .map_err(PortError::backend)?;
        match response.status() {
            status if status.is_success() => Ok(true),
            StatusCode::NOT_FOUND => Ok(false),
            _ => {
                let what = format!("part {} of {}", part.number, part.key);
                Err(Self::refused(response, &what).await)
            }
        }
    }

    async fn list_parts(
        &self,
        key: &str,
        upload_id: &str,
    ) -> Result<Option<Vec<UploadedPart>>, PortError> {
        Self::check(key)?;
        let mut parts = Vec::new();
        let mut after: Option<u16> = None;
        loop {
            let mut action = self
                .bucket
                .list_parts(Some(&self.credentials), key, upload_id);
            if let Some(after) = after {
                action.set_part_number_marker(after);
            }
            let url = action.sign(SIGNED_FOR);
            let response = self.send(Method::GET, url, HeaderMap::new(), None).await?;
            if response.status() == StatusCode::NOT_FOUND {
                return Ok(None);
            }
            if !response.status().is_success() {
                return Err(Self::refused(response, &format!("list parts of {key}")).await);
            }
            let text = response.text().await.map_err(PortError::backend)?;
            let page: ListPartsResponse = ListParts::parse_response(&text)
                .map_err(|error| PortError::backend(format!("S3 list parts response: {error}")))?;
            parts.extend(page.parts.into_iter().map(|part| UploadedPart {
                number: part.number,
                size: part.size,
                etag: part.etag,
            }));
            match page.next_part_number_marker {
                Some(next) => after = Some(next),
                None => break,
            }
        }
        parts.sort_by_key(|part| part.number);
        Ok(Some(parts))
    }

    async fn complete_upload(
        &self,
        key: &str,
        upload_id: &str,
        parts: &[UploadedPart],
    ) -> Result<bool, PortError> {
        Self::check(key)?;
        let action = self.bucket.complete_multipart_upload(
            Some(&self.credentials),
            key,
            upload_id,
            parts.iter().map(|part| part.etag.as_str()),
        );
        let url = action.sign(SIGNED_FOR);
        let body = action.body();
        let response = self
            .client
            .post(url)
            .timeout(PART_TIMEOUT)
            .header(CONTENT_LENGTH, body.len())
            .body(body)
            .send()
            .await
            .map_err(PortError::backend)?;
        if response.status() == StatusCode::NOT_FOUND {
            return Ok(false);
        }
        if !response.status().is_success() {
            return Err(Self::refused(response, &format!("complete upload {key}")).await);
        }
        // S3 may answer 200 before it knows, and put the failure in the body.
        let text = response.text().await.map_err(PortError::backend)?;
        CompleteMultipartUploadResponse::parse(&text)
            .map(|_| true)
            .map_err(|_| {
                let detail: String = text.chars().take(300).collect();
                PortError::backend(format!("S3 complete upload {key}: {detail}"))
            })
    }

    async fn abort_upload(&self, key: &str, upload_id: &str) -> Result<(), PortError> {
        Self::check(key)?;
        let url = self
            .bucket
            .abort_multipart_upload(Some(&self.credentials), key, upload_id)
            .sign(SIGNED_FOR);
        let response = self
            .send(Method::DELETE, url, HeaderMap::new(), None)
            .await?;
        if response.status().is_success() || response.status() == StatusCode::NOT_FOUND {
            Ok(())
        } else {
            Err(Self::refused(response, &format!("abort upload {key}")).await)
        }
    }

    async fn list_uploads(&self, prefix: &str) -> Result<Vec<UnfinishedUpload>, PortError> {
        if !prefix.is_empty() {
            Self::check(prefix.trim_end_matches('/'))?;
        }
        let mut found = Vec::new();
        let mut marker: Option<(String, String)> = None;
        loop {
            let url = self.list_uploads_url(prefix, marker.as_ref());
            let response = self.send(Method::GET, url, HeaderMap::new(), None).await?;
            if !response.status().is_success() {
                return Err(Self::refused(response, &format!("list uploads {prefix}")).await);
            }
            let text = response.text().await.map_err(PortError::backend)?;
            let page: ListUploads = instant_xml::from_str(&text).map_err(|error| {
                PortError::backend(format!("S3 list uploads response: {error}"))
            })?;
            found.extend(page.uploads.into_iter().map(|upload| UnfinishedUpload {
                initiated_ms: upload.initiated.as_deref().and_then(modified_ms),
                key: upload.key,
                upload_id: upload.upload_id,
            }));
            let next = page
                .next_key
                .filter(|key| page.is_truncated && !key.is_empty())
                .map(|key| (key, page.next_upload_id.unwrap_or_default()));
            // A store that repeats its marker would list forever.
            if next.is_none() || next == marker {
                break;
            }
            marker = next;
        }
        Ok(found)
    }
}

impl MultipartStore for S3FileStore {
    fn create<'a>(
        &'a self,
        key: &'a str,
        options: &'a PutOptions,
    ) -> BoxFuture<'a, Result<String, PortError>> {
        Box::pin(self.create_upload(key, options))
    }

    fn put_part<'a>(
        &'a self,
        part: PartUpload<'a>,
        bytes: ByteStream,
    ) -> BoxFuture<'a, Result<bool, PortError>> {
        Box::pin(self.send_part(part, bytes))
    }

    fn parts<'a>(
        &'a self,
        key: &'a str,
        upload_id: &'a str,
    ) -> BoxFuture<'a, Result<Option<Vec<UploadedPart>>, PortError>> {
        Box::pin(self.list_parts(key, upload_id))
    }

    fn complete<'a>(
        &'a self,
        key: &'a str,
        upload_id: &'a str,
        parts: &'a [UploadedPart],
    ) -> BoxFuture<'a, Result<bool, PortError>> {
        Box::pin(self.complete_upload(key, upload_id, parts))
    }

    fn abort<'a>(
        &'a self,
        key: &'a str,
        upload_id: &'a str,
    ) -> BoxFuture<'a, Result<(), PortError>> {
        Box::pin(self.abort_upload(key, upload_id))
    }

    fn unfinished<'a>(
        &'a self,
        prefix: &'a str,
    ) -> BoxFuture<'a, Result<Vec<UnfinishedUpload>, PortError>> {
        Box::pin(self.list_uploads(prefix))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn listings_of_unfinished_uploads() {
        let page: ListUploads = instant_xml::from_str(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<ListMultipartUploadsResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Bucket>weldsuite-private</Bucket><KeyMarker></KeyMarker><UploadIdMarker></UploadIdMarker>
  <NextKeyMarker>workspaces/o/b.mp4</NextKeyMarker><NextUploadIdMarker>u2</NextUploadIdMarker>
  <Prefix>workspaces/</Prefix><MaxUploads>2</MaxUploads><IsTruncated>true</IsTruncated>
  <Upload><Key>workspaces/o/a.mp4</Key><UploadId>u1</UploadId>
    <Initiator><ID>x</ID><DisplayName>x</DisplayName></Initiator>
    <Owner><ID>x</ID></Owner><StorageClass>STANDARD</StorageClass>
    <Initiated>2026-11-18T03:00:00.000Z</Initiated></Upload>
  <Upload><Key>workspaces/o/b.mp4</Key><UploadId>u2</UploadId></Upload>
</ListMultipartUploadsResult>"#,
        )
        .expect("a page");
        assert!(page.is_truncated);
        assert_eq!(page.next_key.as_deref(), Some("workspaces/o/b.mp4"));
        assert_eq!(page.next_upload_id.as_deref(), Some("u2"));
        let ids: Vec<&str> = page.uploads.iter().map(|u| u.upload_id.as_str()).collect();
        assert_eq!(ids, ["u1", "u2"]);
        assert_eq!(
            page.uploads[0].initiated.as_deref().and_then(modified_ms),
            Some(1_794_970_800_000)
        );
        let none: ListUploads = instant_xml::from_str(
            r#"<ListMultipartUploadsResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Bucket>b</Bucket><IsTruncated>false</IsTruncated></ListMultipartUploadsResult>"#,
        )
        .expect("an empty page");
        assert!(none.uploads.is_empty());
    }
}
