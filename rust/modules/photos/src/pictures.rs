//! `POST /api/photos/{id}/picture/{size}`: the small pictures of a photo, made
//! by the client. `thumb` is for the timeline, `preview` fills the viewer.

use axum::body::Bytes;
use axum::extract::{Path, State};
use sea_orm::sea_query::{Expr, ExprTrait as _};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde_json::json;
use weldsuite_catalogs::entity_events::PHOTO_UPDATED;
use weldsuite_db::{orm, utc_now};
use weldsuite_kit::id::{BASE36_LOWER, random_string};
use weldsuite_kit::{ApiError, Data};
use weldsuite_ports::PutOptions;
use weldsuite_schema::tenant::photos;

use crate::records::own_photos;
use crate::{Caller, Outcome, PhotosState, Refusal, not_found};

/// The largest picture taken. A preview of 2048 pixels is well under 1 MB.
pub(crate) const MAX_PICTURE_BYTES: usize = 3 * 1024 * 1024;

const PICTURE_TYPE: &str = "Send a WebP or JPEG picture of at most 3 MB";

/// The type of a picture by its first bytes; what the client says is not
/// read. Only what every browser draws and none runs.
fn picture_type(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    if bytes.len() > MAX_PICTURE_BYTES {
        return None;
    }
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        return Some(("image/jpeg", "jpg"));
    }
    (bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"))
        .then_some(("image/webp", "webp"))
}

pub(crate) async fn store(
    State(state): State<PhotosState>,
    caller: Caller,
    Path((id, size)): Path<(String, String)>,
    body: Bytes,
) -> Outcome {
    let column = match size.as_str() {
        "thumb" => photos::Column::ThumbKey,
        "preview" => photos::Column::PreviewKey,
        _ => return Err(not_found("Picture", &size)),
    };
    let Some((content_type, extension)) = picture_type(&body) else {
        return Err(ApiError::bad_request(PICTURE_TYPE).into());
    };
    let Some(photo) = own_photos(
        &caller.db,
        &caller.user_id,
        std::slice::from_ref(&id),
        false,
    )
    .await?
    .pop() else {
        return Err(not_found("Photo", &id));
    };
    let Some(stores) = &state.files else {
        return Err(ApiError::unavailable("Private storage is not configured").into());
    };
    let bytes = i32::try_from(body.len()).unwrap_or(i32::MAX);
    let key = format!(
        "{}{PICTURES}{id}/{size}-{}.{extension}",
        caller.key_prefix(),
        random_string(24, BASE36_LOWER)
    );
    let options = PutOptions {
        content_type: Some(content_type.to_owned()),
        ..PutOptions::default()
    };
    stores
        .private
        .put_boxed(&key, body.to_vec(), &options)
        .await?;
    let replaced = match column {
        photos::Column::ThumbKey => photo.thumb_key,
        _ => photo.preview_key,
    };
    // Pictures are sent once; one sent again leaves the sum a little high.
    let saved = photos::Entity::update_many()
        .col_expr(column, Expr::value(key.as_str()))
        .col_expr(
            photos::Column::PreviewBytes,
            Expr::col(photos::Column::PreviewBytes).add(bytes),
        )
        .col_expr(
            photos::Column::UpdatedAt,
            Expr::value(utc_now().assume_utc()),
        )
        .filter(photos::Column::FileId.eq(id.as_str()))
        .exec(&orm(&caller.db))
        .await;
    let unused = match &saved {
        Ok(_) => replaced,
        // Nothing points at the new object.
        Err(_) => Some(key.clone()),
    };
    if let Some(old_key) = unused
        && let Err(error) = stores.private.delete_boxed(&old_key).await
    {
        tracing::warn!(%error, "photos: deleting a replaced picture failed");
    }
    saved.map_err(Refusal::from)?;
    caller.publish(
        &state,
        PHOTO_UPDATED,
        &id,
        &json!({ "id": id, "kind": photo.kind }),
    );
    Ok(axum::response::IntoResponse::into_response(Data(
        json!({ "url": caller.object_url(&key) }),
    )))
}

/// Where the pictures are, under the workspace's photos.
pub(crate) const PICTURES: &str = "pictures/";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_is_known_by_its_bytes() {
        assert_eq!(
            picture_type(&[0xff, 0xd8, 0xff, 0xe0]),
            Some(("image/jpeg", "jpg"))
        );
        assert_eq!(
            picture_type(b"RIFF\0\0\0\0WEBPVP8 "),
            Some(("image/webp", "webp"))
        );
        assert_eq!(picture_type(b"RIFF\0\0\0\0WAVE"), None);
        assert_eq!(picture_type(b"<svg onload=alert(1)>"), None);
        assert_eq!(picture_type(b""), None);
        let mut large = vec![0u8; MAX_PICTURE_BYTES + 1];
        large[..3].copy_from_slice(&[0xff, 0xd8, 0xff]);
        assert_eq!(picture_type(&large), None);
    }
}
