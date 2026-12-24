//! Uploads in pieces, for files over the 100 MiB one request takes and for
//! connections that drop (ADR EVT-025):
//!
//! 1. `POST /generate-upload-url` with `resumable: true` starts one, and
//!    answers its token, the piece size and when it expires. The file's size
//!    is declared here, and the upload can't end up any other size.
//! 2. `PUT /api/storage/upload/:token/parts/:number` (from 1) takes a piece
//!    and passes it on to the store as it arrives. A piece sent again
//!    replaces itself.
//! 3. `GET /api/storage/upload/:token` tells which pieces arrived, to go on
//!    after a lost connection or a closed browser, within
//!    [`RESUMABLE_TTL`].
//! 4. `POST /confirm-upload` puts them together, `DELETE
//!    /api/storage/upload/:token` drops them. What is left behind, the daily
//!    [`sweep_unfinished_uploads`] deletes.
//!
//! What arrived is asked of the store, never kept here, so a piece can't be
//! counted that the store doesn't have. As with the single PUT, the token is
//! the credential of a piece; confirming needs the person who started it.

use std::sync::{Arc, OnceLock};
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use futures_util::StreamExt;
use http::header::CONTENT_LENGTH;
use http::{HeaderMap, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::json;
use weldsuite_core_domain::storage_quota;
use weldsuite_kit::ApiError;
use weldsuite_ports::{
    ByteStream, DynCache, DynFileStore, FileStores, MultipartStore, PartUpload, PortError,
    PutOptions, UploadedPart,
};

use super::upload::{
    PIECE_BYTES, PendingUpload, UPLOAD_TOKEN_PREFIX, UPLOAD_TOKEN_TTL, now_millis,
};
use super::{
    ExactBody, Visitor, check_declared_length, json_response, plain_error, read_pending,
    write_pending,
};
use crate::CoreFilesState;
use crate::files::resolve_stored_content;

/// How long an unfinished upload can be taken up again.
pub(crate) const RESUMABLE_TTL: Duration = Duration::from_hours(7 * 24);

/// The part of a pending upload that only one in pieces has.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Pieces {
    /// The store's id of the multipart upload.
    pub(crate) upload_id: String,
    /// Every piece but the last is this long.
    pub(crate) chunk_size: u64,
}

impl Pieces {
    /// How long piece `number` of a file of `file_size` bytes is; `None` when
    /// the file has no such piece.
    fn length(&self, file_size: u64, number: u16) -> Option<u64> {
        let before = u64::from(number.checked_sub(1)?) * self.chunk_size;
        (before < file_size).then(|| (file_size - before).min(self.chunk_size))
    }

    /// Whether `parts` are all pieces of the file, each of its full length.
    fn complete(&self, file_size: u64, parts: &[UploadedPart]) -> bool {
        let count = u64::try_from(parts.len()).unwrap_or(u64::MAX);
        count == file_size.div_ceil(self.chunk_size)
            && (1..).zip(parts).all(|(number, part)| {
                part.number == number && self.length(file_size, number) == Some(part.size)
            })
    }
}

/// When an upload in pieces started at `created_at` expires, in ms.
fn expires_at(created_at: u64) -> u64 {
    created_at.saturating_add(u64::try_from(RESUMABLE_TTL.as_millis()).unwrap_or(u64::MAX))
}

fn put_options(pending: &PendingUpload) -> PutOptions {
    // The type declared at the start, and only allowlisted types as
    // themselves, as for the single PUT.
    let (content_type, attachment) = resolve_stored_content(&pending.content_type);
    PutOptions {
        content_type: Some(content_type),
        content_disposition: attachment.then(|| "attachment".to_owned()),
        ..PutOptions::default()
    }
    .with_metadata("fileName", pending.file_name.clone())
}

/// Starts the upload with the store and files it under the token. Answers
/// the piece size and the expiry; a store that takes no pieces is an error.
pub(super) async fn begin(
    store: &dyn DynFileStore,
    cache: &Arc<dyn DynCache>,
    token: &str,
    pending: PendingUpload,
) -> Result<Option<(u64, u64)>, PortError> {
    let multipart = store
        .multipart_dyn(&pending.file_key)
        .ok_or_else(|| PortError::backend("the file store takes no uploads in parts"))?;
    let upload_id = multipart
        .create(&pending.file_key, &put_options(&pending))
        .await?;
    let expires = expires_at(pending.created_at);
    let pending = PendingUpload {
        multipart: Some(Pieces {
            upload_id,
            chunk_size: PIECE_BYTES,
        }),
        ..pending
    };
    write_pending(cache, token, &pending, RESUMABLE_TTL).await?;
    Ok(Some((PIECE_BYTES, expires)))
}

/// An upload in pieces a request names by its token.
struct Opened {
    cache: Arc<dyn DynCache>,
    store: Arc<dyn DynFileStore>,
    pending: PendingUpload,
    pieces: Pieces,
}

impl Opened {
    fn multipart(&self) -> Result<&dyn MultipartStore, Box<Response>> {
        self.store
            .multipart_dyn(&self.pending.file_key)
            .ok_or_else(|| Box::new(ApiError::internal().into_response()))
    }
}

fn unknown_token() -> Response {
    plain_error(StatusCode::BAD_REQUEST, "Invalid or expired upload token")
}

fn failed(error: &PortError, what: &str) -> Response {
    tracing::error!(%error, "storage: {what} failed");
    plain_error(StatusCode::INTERNAL_SERVER_ERROR, "Upload failed")
}

async fn open(
    state: &CoreFilesState,
    visitor: &Visitor,
    token: &str,
) -> Result<Opened, Box<Response>> {
    let Some(cache) = visitor.overrides.cache(state) else {
        tracing::error!("storage: no cache for upload tokens");
        return Err(Box::new(ApiError::internal().into_response()));
    };
    let pending = read_pending(&cache, token)
        .await?
        .ok_or_else(|| Box::new(unknown_token()))?;
    let pieces = pending
        .multipart
        .clone()
        .ok_or_else(|| Box::new(unknown_token()))?;
    let Some(store) = visitor.overrides.bucket(state, pending.bucket()) else {
        return Err(Box::new(plain_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Storage is not configured",
        )));
    };
    Ok(Opened {
        cache,
        store,
        pending,
        pieces,
    })
}

/// `PUT /api/storage/upload/:token/parts/:number`: one piece, of exactly its
/// length, streamed to the store. `204`, or: `400` for an unknown token or
/// another length, `409` once the upload was confirmed, `413` for too much.
pub(super) async fn put_piece(
    State(state): State<CoreFilesState>,
    visitor: Visitor,
    Path((token, number)): Path<(String, u16)>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let opened = match open(&state, &visitor, &token).await {
        Ok(opened) => opened,
        Err(response) => return *response,
    };
    let pending = &opened.pending;
    if pending.uploaded == Some(true) {
        return plain_error(StatusCode::CONFLICT, "Upload token already used");
    }
    let Some(length) = opened.pieces.length(pending.file_size, number) else {
        return plain_error(StatusCode::BAD_REQUEST, "The file has no such part");
    };
    let too_large = || {
        plain_error(
            StatusCode::PAYLOAD_TOO_LARGE,
            "Upload is larger than the declared file size",
        )
    };
    let mismatch = || {
        plain_error(
            StatusCode::BAD_REQUEST,
            "Upload size does not match the declared file size",
        )
    };
    let declared = headers.get(CONTENT_LENGTH).and_then(|v| v.to_str().ok());
    match check_declared_length(declared, length) {
        None => {}
        Some(ExactBody::TooLarge) => return too_large(),
        Some(_) => return mismatch(),
    }
    let multipart = match opened.multipart() {
        Ok(multipart) => multipart,
        Err(response) => return *response,
    };
    let (bytes, fault) = exactly(body, length);
    let part = PartUpload {
        key: &pending.file_key,
        upload_id: &opened.pieces.upload_id,
        number,
        length,
    };
    match multipart.put_part(part, bytes).await {
        Ok(true) => StatusCode::NO_CONTENT.into_response(),
        // Swept, dropped or already put together.
        Ok(false) => unknown_token(),
        // Whose fault it was decides what the client does: a 400 ends the
        // upload, a 500 has it send the piece again. A busy store refuses a
        // piece before all of it came, so how much came says nothing.
        Err(error) => match fault.get() {
            Some(BodyFault::TooLong) => too_large(),
            Some(BodyFault::BrokeOff) => {
                tracing::debug!(%error, length, "storage: a piece broke off");
                mismatch()
            }
            None => failed(&error, "storing a piece"),
        },
    }
}

/// What was wrong with the bytes a client sent.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BodyFault {
    TooLong,
    /// The client went away or sent too little.
    BrokeOff,
}

/// `body` as a stream that fails unless it carries exactly `length` bytes, so
/// the store never takes a piece that is cut short or runs on; and what was
/// wrong with it, once it failed.
fn exactly(body: Body, length: u64) -> (ByteStream, Arc<OnceLock<BodyFault>>) {
    let fault = Arc::new(OnceLock::new());
    let noted = Arc::clone(&fault);
    let start = (body.into_data_stream(), 0_u64);
    let bytes = futures_util::stream::try_unfold(start, move |(mut chunks, got)| {
        let noted = Arc::clone(&noted);
        async move {
            let (fault, error) = match chunks.next().await {
                None if got == length => return Ok(None),
                None => (
                    BodyFault::BrokeOff,
                    PortError::backend("the piece is too short"),
                ),
                Some(Err(error)) => (BodyFault::BrokeOff, PortError::backend(error)),
                Some(Ok(chunk)) => {
                    let got = got + u64::try_from(chunk.len()).unwrap_or(u64::MAX);
                    if got <= length {
                        return Ok(Some((chunk, (chunks, got))));
                    }
                    (
                        BodyFault::TooLong,
                        PortError::backend("the piece is too long"),
                    )
                }
            };
            let _ = noted.set(fault);
            Err(error)
        }
    });
    (Box::pin(bytes), fault)
}

/// `GET /api/storage/upload/:token`: the pieces that arrived, so the client
/// sends only the others.
pub(super) async fn status(
    State(state): State<CoreFilesState>,
    visitor: Visitor,
    Path(token): Path<String>,
) -> Response {
    let opened = match open(&state, &visitor, &token).await {
        Ok(opened) => opened,
        Err(response) => return *response,
    };
    let Opened {
        pending, pieces, ..
    } = &opened;
    let multipart = match opened.multipart() {
        Ok(multipart) => multipart,
        Err(response) => return *response,
    };
    let parts = match multipart.parts(&pending.file_key, &pieces.upload_id).await {
        Ok(parts) => parts,
        Err(error) => return failed(&error, "listing an upload's pieces"),
    };
    let uploaded: Vec<u16> = match parts {
        Some(parts) => parts
            .iter()
            .filter(|part| pieces.length(pending.file_size, part.number) == Some(part.size))
            .map(|part| part.number)
            .collect(),
        // Put together already, when the answer to the confirm got lost.
        None => match is_stored(&*opened.store, pending).await {
            Ok(true) => (1..=u16::MAX)
                .take_while(|number| pieces.length(pending.file_size, *number).is_some())
                .collect(),
            Ok(false) => return unknown_token(),
            Err(error) => return failed(&error, "looking for an uploaded file"),
        },
    };
    json_response(
        StatusCode::OK,
        json!({
            "fileSize": pending.file_size,
            "chunkSize": pieces.chunk_size,
            "uploadedParts": uploaded,
            "expiresAt": expires_at(pending.created_at),
        }),
    )
}

async fn is_stored(store: &dyn DynFileStore, pending: &PendingUpload) -> Result<bool, PortError> {
    let head = store.head_boxed(&pending.file_key).await?;
    Ok(head.is_some_and(|head| head.size == pending.file_size))
}

/// `DELETE /api/storage/upload/:token`: drops an upload and its pieces. An
/// unknown token has nothing left to drop: `204` as well.
pub(super) async fn cancel(
    State(state): State<CoreFilesState>,
    visitor: Visitor,
    Path(token): Path<String>,
) -> Response {
    let opened = match open(&state, &visitor, &token).await {
        Ok(opened) => opened,
        Err(response) if response.status() == StatusCode::BAD_REQUEST => {
            return StatusCode::NO_CONTENT.into_response();
        }
        Err(response) => return *response,
    };
    let multipart = match opened.multipart() {
        Ok(multipart) => multipart,
        Err(response) => return *response,
    };
    // A confirmed upload is a file now: only its token goes.
    if opened.pending.uploaded != Some(true)
        && let Err(error) = multipart
            .abort(&opened.pending.file_key, &opened.pieces.upload_id)
            .await
    {
        return failed(&error, "dropping an upload");
    }
    if opened.pending.uploaded != Some(true)
        && let Some(reservation) = &opened.pending.reservation
    {
        storage_quota::release(Some(&opened.cache), reservation).await;
    }
    let forgotten = opened
        .cache
        .delete_boxed(&format!("{UPLOAD_TOKEN_PREFIX}{token}"))
        .await;
    match forgotten {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(error) => failed(&error, "deleting an upload token"),
    }
}

/// How far an upload in pieces is, when it is confirmed.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Finish {
    /// The object is there, whole.
    Stored,
    /// Pieces are missing.
    Incomplete,
    /// The store has neither the pieces nor the object.
    Gone,
}

/// Puts the pieces together, once they are all there. Confirming again, after
/// an answer that never arrived, finds the object and says the same.
pub(super) async fn finish(
    store: &dyn DynFileStore,
    cache: &Arc<dyn DynCache>,
    token: &str,
    pending: &PendingUpload,
    pieces: &Pieces,
) -> Result<Finish, PortError> {
    let Some(multipart) = store.multipart_dyn(&pending.file_key) else {
        return Ok(Finish::Gone);
    };
    let completed = match multipart
        .parts(&pending.file_key, &pieces.upload_id)
        .await?
    {
        Some(parts) if !pieces.complete(pending.file_size, &parts) => {
            return Ok(Finish::Incomplete);
        }
        Some(parts) => {
            multipart
                .complete(&pending.file_key, &pieces.upload_id, &parts)
                .await?
        }
        None => false,
    };
    if !completed && !is_stored(store, pending).await? {
        return Ok(Finish::Gone);
    }
    let done = PendingUpload {
        uploaded: Some(true),
        uploaded_at: Some(now_millis()),
        ..pending.clone()
    };
    write_pending(cache, token, &done, UPLOAD_TOKEN_TTL).await?;
    Ok(Finish::Stored)
}

/// What one run of [`sweep_unfinished_uploads`] did.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct UploadSweep {
    /// Uploads deleted with their pieces.
    pub dropped: usize,
    /// Uploads that can still be taken up again.
    pub kept: usize,
    /// Uploads the store failed to delete: tomorrow's run tries again.
    pub failed: usize,
}

/// Deletes the pieces of uploads no one can take up any more: the store keeps
/// them, unseen and billed, until told otherwise. Asks only the object store,
/// never a database (`weldsuite cron storage-upload-sweep`).
pub async fn sweep_unfinished_uploads(files: &FileStores) -> Result<UploadSweep, PortError> {
    // An hour past the token's life, so none is cut off while it finishes.
    let keep = RESUMABLE_TTL + Duration::from_hours(1);
    let keep = u64::try_from(keep.as_millis()).unwrap_or(u64::MAX);
    let oldest = i64::try_from(now_millis().saturating_sub(keep)).unwrap_or(i64::MAX);
    let mut sweep = UploadSweep::default();
    for store in [Some(&files.private), files.public.as_ref()]
        .into_iter()
        .flatten()
    {
        let Some(multipart) = store.multipart_dyn("workspaces/") else {
            continue;
        };
        let unfinished = multipart.unfinished("workspaces/").await?;
        let mut dropping = futures_util::stream::iter(unfinished)
            .map(|upload| async move {
                // One without a date stays: it can't be told from a new one.
                if upload.initiated_ms.is_none_or(|at| at >= oldest) {
                    return None;
                }
                let dropped = multipart.abort(&upload.key, &upload.upload_id).await;
                if let Err(error) = &dropped {
                    tracing::error!(%error, "storage: deleting an unfinished upload failed");
                }
                Some(dropped.is_ok())
            })
            .buffer_unordered(8);
        while let Some(result) = dropping.next().await {
            match result {
                None => sweep.kept += 1,
                Some(true) => sweep.dropped += 1,
                Some(false) => sweep.failed += 1,
            }
        }
    }
    Ok(sweep)
}

#[cfg(test)]
mod tests;
