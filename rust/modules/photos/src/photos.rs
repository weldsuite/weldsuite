//! `/api/photos`: the timeline, adding a photo, its details, favourites and
//! the trash.

use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::IntoResponse;
use http::HeaderMap;
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::extension::postgres::PgExpr;
use sea_orm::sea_query::{Expr, SimpleExpr};
use sea_orm::{ColumnTrait, Condition, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Map, Value, json};
use time::{Duration, OffsetDateTime, PrimitiveDateTime};
use weldsuite_catalogs::entity_events::{
    EventName, PHOTO_CREATED, PHOTO_DELETED, PHOTO_PURGED, PHOTO_RESTORED, PHOTO_UPDATED,
};
use weldsuite_core_domain::drive_trash::mark_drive_trash_due;
use weldsuite_core_domain::files::{PHOTO_ENTITY_TYPE, capped_file_size, large_file_size};
use weldsuite_db::{OrmConn, atomically_with, orm, utc_now};
use weldsuite_events::iso_timestamp;
use weldsuite_kit::like::escape_like;
use weldsuite_kit::validation::{Field, Issues, Number, Presence, Text};
use weldsuite_kit::{ApiError, Created, Data, generate_id};
use weldsuite_schema::tenant::{files, photos};

use crate::records::{
    Photo, in_album, live, own_photos, owned_by, photo_rows, visible_album, visible_photo,
    wall_clock, with_files,
};
use crate::{
    Caller, Outcome, PhotosState, Refusal, changed, ids_of, not_found, read_ids, validate,
    validate_query,
};

const PAGE: i64 = 100;
const MAX_PAGE: f64 = 200.0;
const MAX_DESCRIPTION: usize = 5000;

// ── The timeline ───────────────────────────────────────────────────────────

/// What part of the library a list shows.
struct Shown {
    view: Option<String>,
    album: Option<String>,
    kind: Option<String>,
    search: Option<String>,
}

fn read_shown(issues: &mut Issues, q: &Map<String, Value>) -> Shown {
    let view = issues
        .choice(
            q,
            "view",
            Presence::Optional,
            &["library", "favorites", "trash"],
        )
        .into_option();
    let album = issues
        .text(q, "albumId", Presence::Optional, Some(1), Some(30))
        .into_option();
    let kind = issues
        .choice(q, "kind", Presence::Optional, &["photo", "video"])
        .into_option();
    let search = issues
        .text(q, "q", Presence::Optional, None, Some(200))
        .into_option()
        .map(|text| text.trim().to_owned())
        .filter(|text| !text.is_empty());
    Shown {
        view,
        album,
        kind,
        search,
    }
}

/// The photos of `shown`, as a condition; 404 for an album the caller does
/// not see.
async fn shown_condition(caller: &Caller, shown: &Shown) -> Result<Condition, Refusal> {
    let mut condition = match (&shown.album, shown.view.as_deref()) {
        (Some(album), _) => {
            if visible_album(&caller.db, &caller.user_id, album)
                .await?
                .is_none()
            {
                return Err(not_found("Album", album));
            }
            in_album(album)
        }
        (None, Some("trash")) => {
            owned_by(&caller.user_id).add(files::Column::DeletedAt.is_not_null())
        }
        (None, Some("favorites")) => owned_by(&caller.user_id)
            .add(live())
            .add(photos::Column::IsFavorite.eq(true)),
        (None, _) => owned_by(&caller.user_id).add(live()),
    };
    if let Some(kind) = &shown.kind {
        condition = condition.add(photos::Column::Kind.eq(kind));
    }
    if let Some(search) = &shown.search {
        let pattern = format!("%{}%", escape_like(search));
        let like = |column: SimpleExpr| column.ilike(pattern.as_str());
        condition = condition.add(
            Condition::any()
                .add(like(files::Column::FileName.into_expr()))
                .add(like(photos::Column::Description.into_expr()))
                .add(like(photos::Column::Camera.into_expr())),
        );
    }
    Ok(condition)
}

/// `<takenAt>|<id>`: the last photo of a page. An unreadable one is the first
/// page.
fn read_cursor(cursor: &str) -> Option<(PrimitiveDateTime, &str)> {
    let (at, id) = cursor.split_once('|')?;
    Some((wall_clock(at)?, id))
}

/// The first moment after the month `YYYY-MM`.
fn end_of_month(month: &str) -> Option<PrimitiveDateTime> {
    let (year, number) = month.split_once('-')?;
    let year: i32 = year.parse().ok()?;
    let number: u8 = number.parse().ok()?;
    let (year, number) = if number == 12 {
        (year + 1, 1)
    } else {
        (year, number + 1)
    };
    let first =
        time::Date::from_calendar_date(year, time::Month::try_from(number).ok()?, 1).ok()?;
    Some(first.midnight())
}

pub(crate) async fn list(caller: Caller, RawQuery(query): RawQuery) -> Outcome {
    let (shown, cursor, until, limit) = validate_query(query.as_deref(), |issues, q| {
        let shown = read_shown(issues, q);
        let cursor = issues
            .text(q, "cursor", Presence::Optional, None, Some(400))
            .into_option();
        let until = issues
            .text(q, "month", Presence::Optional, None, Some(7))
            .into_option();
        let limit = issues
            .whole_number(
                q,
                "limit",
                Presence::Optional,
                Number {
                    coerce: true,
                    min: Some(1.0),
                    max: Some(MAX_PAGE),
                    ..Number::default()
                },
            )
            .into_option()
            .unwrap_or(PAGE);
        (shown, cursor, until, limit)
    })?;
    let mut condition = shown_condition(&caller, &shown).await?;
    if let Some((at, id)) = cursor.as_deref().and_then(read_cursor) {
        condition = condition.add(
            Condition::any().add(photos::Column::TakenAt.lt(at)).add(
                Condition::all()
                    .add(photos::Column::TakenAt.eq(at))
                    .add(photos::Column::FileId.lt(id)),
            ),
        );
    } else if let Some(end) = until.as_deref().and_then(end_of_month) {
        condition = condition.add(photos::Column::TakenAt.lt(end));
    }
    let size = usize::try_from(limit).unwrap_or(1);
    let mut rows: Vec<Photo> = photo_rows()
        .filter(condition)
        .order_by_desc(photos::Column::TakenAt)
        .order_by_desc(photos::Column::FileId)
        .limit(u64::try_from(limit).unwrap_or(1) + 1)
        .into_model()
        .all(&orm(&caller.db))
        .await?;
    let more = rows.len() > size;
    rows.truncate(size);
    let next = rows.last().filter(|_| more).map(|last| {
        format!(
            "{}|{}",
            iso_timestamp(last.taken_at.assume_utc()),
            last.file_id
        )
    });
    let data: Vec<Value> = rows.iter().map(|photo| photo.json(&caller)).collect();
    Ok(axum::Json(json!({
        "data": data,
        "pagination": { "hasMore": more, "cursor": next },
    }))
    .into_response())
}

/// How many photos each month holds, newest first: what the timeline's date
/// bar jumps by.
pub(crate) async fn months(caller: Caller, RawQuery(query): RawQuery) -> Outcome {
    let shown = validate_query(query.as_deref(), read_shown)?;
    let condition = shown_condition(&caller, &shown).await?;
    let month = || Expr::cust("to_char(\"photos\".\"taken_at\", 'YYYY-MM')");
    let rows: Vec<(String, i64)> = with_files()
        .column_as(month(), "month")
        .column_as(photos::Column::FileId.count(), "count")
        .filter(condition)
        .group_by(month())
        .order_by_desc(month())
        .into_tuple()
        .all(&orm(&caller.db))
        .await?;
    let months: Vec<Value> = rows
        .into_iter()
        .map(|(month, count)| json!({ "month": month, "count": count }))
        .collect();
    Ok(Data(months).into_response())
}

// ── Adding ─────────────────────────────────────────────────────────────────

/// SHA-256 in hex, as the client makes it.
fn is_fingerprint(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Which of these files the caller already has, so choosing a whole folder
/// again uploads only what is new. One in the trash counts: it says so, and
/// the person decides.
pub(crate) async fn known(caller: Caller, headers: HeaderMap, body: Bytes) -> Outcome {
    let fingerprints = validate(&headers, &body, |issues, fields| {
        issues
            .list(
                fields,
                "fingerprints",
                Presence::Required,
                Some(1),
                Some(500),
                |issues, item| issues.item_text(item, Text::length(Some(64), Some(64))),
            )
            .into_option()
    })?;
    let rows: Vec<(String, Option<String>, Option<PrimitiveDateTime>)> = with_files()
        .columns([photos::Column::FileId, photos::Column::Fingerprint])
        .column(files::Column::DeletedAt)
        .filter(owned_by(&caller.user_id))
        .filter(photos::Column::Fingerprint.is_in(fingerprints))
        .into_tuple()
        .all(&orm(&caller.db))
        .await?;
    let known: Vec<Value> = rows
        .into_iter()
        .map(|(id, fingerprint, deleted_at)| {
            json!({ "id": id, "fingerprint": fingerprint, "inTrash": deleted_at.is_some() })
        })
        .collect();
    Ok(Data(known).into_response())
}

struct NewPhoto {
    file_key: String,
    name: String,
    mime_type: String,
    taken_at: PrimitiveDateTime,
    width: Option<i32>,
    height: Option<i32>,
    duration_ms: Option<i32>,
    camera: Option<String>,
    place: Option<(f64, f64)>,
    fingerprint: Option<String>,
}

/// A date as the wall clock of the camera, reported on `key` when it is none.
fn read_taken_at(
    issues: &mut Issues,
    body: &Map<String, Value>,
    presence: Presence,
) -> Option<PrimitiveDateTime> {
    let text = issues
        .text(body, "takenAt", presence, None, Some(40))
        .into_option()?;
    let at = wall_clock(&text).filter(|at| (1800..=2200).contains(&at.year()));
    if at.is_none() {
        issues.custom("takenAt", "Invalid date");
    }
    at
}

fn read_new_photo(issues: &mut Issues, body: &Map<String, Value>) -> Option<NewPhoto> {
    let file_key = issues
        .text(body, "fileKey", Presence::Required, Some(1), Some(1000))
        .into_option();
    let name = issues
        .text_with(
            body,
            "name",
            Presence::Required,
            Text::trimmed(Some(1), Some(255)),
        )
        .into_option();
    let mime_type = issues
        .text(body, "mimeType", Presence::Required, Some(1), Some(255))
        .into_option()
        .map(|mime| mime.to_ascii_lowercase());
    if mime_type
        .as_deref()
        .is_some_and(|mime| !mime.starts_with("image/") && !mime.starts_with("video/"))
    {
        issues.custom("mimeType", "Only photos and videos can be added");
    }
    let taken_at = read_taken_at(issues, body, Presence::Required);
    let mut size = |key: &str, max: f64| {
        issues
            .whole_number(
                body,
                key,
                Presence::Nullish,
                Number {
                    min: Some(0.0),
                    max: Some(max),
                    ..Number::default()
                },
            )
            .into_option()
            .and_then(|value| i32::try_from(value).ok())
            .filter(|value| *value > 0)
    };
    let width = size("width", 200_000.0);
    let height = size("height", 200_000.0);
    let duration_ms = size("durationMs", f64::from(i32::MAX));
    let camera = issues
        .text_with(
            body,
            "camera",
            Presence::Nullish,
            Text::trimmed(None, Some(200)),
        )
        .into_option()
        .filter(|camera| !camera.is_empty());
    let mut degrees = |key: &str, max: f64| {
        issues
            .number(
                body,
                key,
                Presence::Nullish,
                Number {
                    min: Some(-max),
                    max: Some(max),
                    ..Number::default()
                },
            )
            .into_option()
    };
    let place = degrees("latitude", 90.0).zip(degrees("longitude", 180.0));
    let fingerprint = issues
        .text(body, "fingerprint", Presence::Nullish, None, Some(64))
        .into_option()
        .filter(|text| is_fingerprint(text));
    Some(NewPhoto {
        file_key: file_key?,
        name: name?,
        mime_type: mime_type?,
        taken_at: taken_at?,
        width,
        height,
        duration_ms,
        camera,
        place,
        fingerprint,
    })
}

pub(crate) async fn create(
    State(state): State<PhotosState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Outcome {
    let new = validate(&headers, &body, read_new_photo)?;
    // The key comes from the client, and purging the photo deletes what it
    // names: it must be an upload to WeldPhotos that no file has yet.
    let not_an_upload = || ApiError::bad_request("fileKey is not a photo that was uploaded");
    let prefix = caller.key_prefix();
    if !weldsuite_ports::is_safe_key(&new.file_key)
        || !new.file_key.starts_with(&prefix)
        || new.file_key[prefix.len()..].starts_with(crate::pictures::PICTURES)
    {
        return Err(not_an_upload().into());
    }
    let Some(stores) = &state.files else {
        return Err(ApiError::unavailable("Private storage is not configured").into());
    };
    let Some(object) = stores.private.head_boxed(&new.file_key).await? else {
        return Err(not_an_upload().into());
    };
    let id = generate_id("file");
    let kind = if new.mime_type.starts_with("video/") {
        "video"
    } else {
        "photo"
    };
    let now = utc_now();
    let size = i64::try_from(object.size).unwrap_or(i64::MAX);
    let file = files::ActiveModel {
        id: Set(id.clone()),
        created_at: Set(now),
        updated_at: Set(now),
        file_name: Set(new.name.clone()),
        original_name: Set(Some(new.name)),
        mime_type: Set(new.mime_type),
        file_size: Set(capped_file_size(size)),
        size_bytes: Set(large_file_size(size)),
        file_type: Set(if kind == "video" { "video" } else { "image" }.to_owned()),
        storage_path: Set(new.file_key.clone()),
        file_key: Set(Some(new.file_key.clone())),
        bucket: Set(Some("private".to_owned())),
        uploaded_by_id: Set(Some(caller.user_id.clone())),
        general_access: Set("restricted".to_owned()),
        entity_type: Set(Some(PHOTO_ENTITY_TYPE.to_owned())),
        entity_id: Set(Some(id.clone())),
        ..Default::default()
    };
    let photo = photos::ActiveModel {
        file_id: Set(id.clone()),
        owner_id: Set(caller.user_id.clone()),
        kind: Set(kind.to_owned()),
        taken_at: Set(new.taken_at),
        width: Set(new.width),
        height: Set(new.height),
        duration_ms: Set(new.duration_ms),
        camera: Set(new.camera),
        latitude: Set(new.place.map(|(latitude, _)| latitude)),
        longitude: Set(new.place.map(|(_, longitude)| longitude)),
        fingerprint: Set(new.fingerprint),
        ..Default::default()
    };
    let key = new.file_key;
    let added = atomically_with(&caller.db, |conn| {
        Box::pin(async move {
            let db = OrmConn::new(conn);
            let taken: Option<String> = files::Entity::find()
                .select_only()
                .column(files::Column::Id)
                .filter(files::Column::FileKey.eq(key.as_str()))
                .into_tuple()
                .one(&db)
                .await?;
            if taken.is_some() {
                return Ok::<_, Refusal>(false);
            }
            files::Entity::insert(file)
                .exec_without_returning(&db)
                .await?;
            photos::Entity::insert(photo)
                .exec_without_returning(&db)
                .await?;
            Ok(true)
        })
    })
    .await?;
    if !added {
        return Err(not_an_upload().into());
    }
    let Some(photo) = visible_photo(&caller.db, &caller.user_id, &id).await? else {
        return Err(ApiError::internal().into());
    };
    announce(&caller, &state, PHOTO_CREATED, std::slice::from_ref(&photo));
    Ok(Created(photo.json(&caller)).into_response())
}

/// One event a photo, without its name.
fn announce(caller: &Caller, state: &PhotosState, event: EventName, photos: &[Photo]) {
    for photo in photos {
        let data = json!({ "id": photo.file_id, "kind": photo.kind });
        caller.publish(state, event, &photo.file_id, &data);
    }
}

fn ids(photos: &[Photo]) -> Vec<String> {
    photos.iter().map(|photo| photo.file_id.clone()).collect()
}

// ── One photo ──────────────────────────────────────────────────────────────

pub(crate) async fn detail(caller: Caller, Path(id): Path<String>) -> Outcome {
    match visible_photo(&caller.db, &caller.user_id, &id).await? {
        Some(photo) => Ok(Data(photo.json(&caller)).into_response()),
        None => Err(not_found("Photo", &id)),
    }
}

/// Its owner changes its description and date.
pub(crate) async fn update(
    State(state): State<PhotosState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Outcome {
    let (description, taken_at) = validate(&headers, &body, |issues, fields| {
        let description = issues.text_with(
            fields,
            "description",
            Presence::Nullish,
            Text::trimmed(None, Some(MAX_DESCRIPTION)),
        );
        let taken_at = read_taken_at(issues, fields, Presence::Optional);
        Some((description, taken_at))
    })?;
    let own = own_photos(
        &caller.db,
        &caller.user_id,
        std::slice::from_ref(&id),
        false,
    )
    .await?;
    if own.is_empty() {
        return Err(not_found("Photo", &id));
    }
    let mut update = photos::Entity::update_many().col_expr(
        photos::Column::UpdatedAt,
        Expr::value(utc_now().assume_utc()),
    );
    let text = match description {
        Field::Absent => None,
        Field::Null => Some(None),
        Field::Set(text) => Some(Some(text).filter(|text| !text.is_empty())),
    };
    if let Some(text) = text {
        update = update.col_expr(photos::Column::Description, Expr::value(text));
    }
    if let Some(at) = taken_at {
        update = update.col_expr(photos::Column::TakenAt, Expr::value(at));
    }
    update
        .filter(photos::Column::FileId.eq(id.as_str()))
        .exec(&orm(&caller.db))
        .await?;
    announce(&caller, &state, PHOTO_UPDATED, &own);
    detail(caller, Path(id)).await
}

// ── Several at once ────────────────────────────────────────────────────────

/// `{ ids, favorite }`: the caller's own photos; others' are left out.
pub(crate) async fn favorite(
    State(state): State<PhotosState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Outcome {
    let (wanted, favorite) = validate(&headers, &body, |issues, fields| {
        let ids = ids_of(issues, fields);
        let favorite = issues
            .boolean(fields, "favorite", Presence::Required)
            .into_option();
        ids.zip(favorite)
    })?;
    let own = own_photos(&caller.db, &caller.user_id, &wanted, false).await?;
    let own_ids = ids(&own);
    photos::Entity::update_many()
        .col_expr(photos::Column::IsFavorite, Expr::value(favorite))
        .col_expr(
            photos::Column::UpdatedAt,
            Expr::value(utc_now().assume_utc()),
        )
        .filter(photos::Column::FileId.is_in(own_ids.iter()))
        .exec(&orm(&caller.db))
        .await?;
    announce(&caller, &state, PHOTO_UPDATED, &own);
    Ok(changed(&own_ids))
}

/// Puts the caller's own photos of `ids` in the trash, or takes them out. In
/// the trash they show in no album; restored, they are back in theirs.
async fn set_trashed(
    caller: &Caller,
    wanted: &[String],
    deleted_at: Option<PrimitiveDateTime>,
) -> Result<Vec<Photo>, Refusal> {
    let own = own_photos(&caller.db, &caller.user_id, wanted, deleted_at.is_none()).await?;
    files::Entity::update_many()
        .col_expr(files::Column::DeletedAt, Expr::value(deleted_at))
        .col_expr(files::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(files::Column::Id.is_in(ids(&own)))
        .exec(&orm(&caller.db))
        .await?;
    Ok(own)
}

/// To the trash; the sweep of WeldDrive's trash clears it after 30 days.
pub(crate) async fn trash(
    State(state): State<PhotosState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Outcome {
    let wanted = read_ids(&headers, &body)?;
    let own = set_trashed(&caller, &wanted, Some(utc_now())).await?;
    if !own.is_empty() {
        mark_drive_trash_due(
            state.master.as_ref(),
            &caller.workspace_id,
            OffsetDateTime::now_utc() + Duration::seconds(1),
        )
        .await;
    }
    announce(&caller, &state, PHOTO_DELETED, &own);
    Ok(changed(&ids(&own)))
}

pub(crate) async fn restore(
    State(state): State<PhotosState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Outcome {
    let wanted = read_ids(&headers, &body)?;
    let own = set_trashed(&caller, &wanted, None).await?;
    announce(&caller, &state, PHOTO_RESTORED, &own);
    Ok(changed(&ids(&own)))
}

/// Deletes photos that are in the trash for good: their objects, then their
/// rows, so what fails in between is found again by the sweep.
pub(crate) async fn purge(
    State(state): State<PhotosState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Outcome {
    let wanted = read_ids(&headers, &body)?;
    let own = own_photos(&caller.db, &caller.user_id, &wanted, true).await?;
    let keys: Vec<String> = own.iter().flat_map(Photo::keys).collect();
    if let Some(stores) = &state.files
        && !keys.is_empty()
    {
        stores.private.delete_many_boxed(&keys).await?;
    }
    let purged = ids(&own);
    // `photos` and the albums' rows go with it.
    files::Entity::delete_many()
        .filter(files::Column::Id.is_in(purged.iter()))
        .exec(&orm(&caller.db))
        .await?;
    announce(&caller, &state, PHOTO_PURGED, &own);
    Ok(changed(&purged))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cursors_and_months() {
        let (at, id) = read_cursor("2026-12-24T23:50:00.000Z|file_1").expect("a cursor");
        assert_eq!((at.hour(), id), (23, "file_1"));
        assert!(read_cursor("nonsense").is_none());
        assert!(read_cursor("yesterday|file_1").is_none());
        let end = |month| end_of_month(month).map(|at| iso_timestamp(at.assume_utc()));
        assert_eq!(end("2026-12").as_deref(), Some("2027-01-01T00:00:00.000Z"));
        assert_eq!(end("2024-02").as_deref(), Some("2024-03-01T00:00:00.000Z"));
        assert_eq!(end("2024-13"), None);
        assert_eq!(end("soon"), None);
    }

    #[test]
    fn fingerprints_are_sha256() {
        assert!(is_fingerprint(&"a1".repeat(32)));
        assert!(!is_fingerprint(&"g1".repeat(32)));
        assert!(!is_fingerprint("a1"));
    }
}
