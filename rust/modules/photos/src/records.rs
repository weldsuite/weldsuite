//! The queries: photos with their `files` row, and which albums a person sees.

use std::collections::HashMap;

use sea_orm::sea_query::{Expr, ExprTrait as _, Query, SelectStatement};
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, FromQueryResult, JoinType, QueryFilter,
    QuerySelect, Select,
};
use serde_json::{Value, json};
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_db::{PgPool, orm, utc_timestamp};
use weldsuite_events::iso_timestamp;
use weldsuite_schema::tenant::{
    files, photo_album_items as items, photo_album_shares as shares, photo_albums as albums, photos,
};

use crate::Caller;

/// A photo and what its `files` row says of it.
#[derive(Debug, Clone, FromQueryResult)]
pub(crate) struct Photo {
    pub(crate) file_id: String,
    pub(crate) owner_id: String,
    pub(crate) kind: String,
    pub(crate) taken_at: PrimitiveDateTime,
    width: Option<i32>,
    height: Option<i32>,
    duration_ms: Option<i32>,
    camera: Option<String>,
    latitude: Option<f64>,
    longitude: Option<f64>,
    description: Option<String>,
    is_favorite: bool,
    pub(crate) thumb_key: Option<String>,
    pub(crate) preview_key: Option<String>,
    created_at: OffsetDateTime,
    file_name: String,
    mime_type: String,
    file_size: i32,
    size_bytes: Option<i64>,
    pub(crate) file_key: Option<String>,
    storage_path: String,
    pub(crate) deleted_at: Option<PrimitiveDateTime>,
}

impl Photo {
    /// The object of the original.
    pub(crate) fn key(&self) -> &str {
        self.file_key
            .as_deref()
            .filter(|key| !key.is_empty())
            .unwrap_or(&self.storage_path)
    }

    /// Every object of the photo.
    pub(crate) fn keys(&self) -> Vec<String> {
        [
            Some(self.key()),
            self.thumb_key.as_deref(),
            self.preview_key.as_deref(),
        ]
        .into_iter()
        .flatten()
        .filter(|key| !key.is_empty())
        .map(str::to_owned)
        .collect()
    }

    /// The photo as `caller` sees it. Where it was taken, and whether it is a
    /// favourite, are its owner's to know.
    pub(crate) fn json(&self, caller: &Caller) -> Value {
        let mine = self.owner_id == caller.user_id;
        let url = |key: &Option<String>| key.as_deref().map(|key| caller.object_url(key));
        json!({
            "id": self.file_id,
            "ownerId": self.owner_id,
            "isMine": mine,
            "kind": self.kind,
            "name": self.file_name,
            "mimeType": self.mime_type,
            "fileSize": self.size_bytes.unwrap_or_else(|| self.file_size.into()),
            "takenAt": iso_timestamp(self.taken_at.assume_utc()),
            "width": self.width,
            "height": self.height,
            "durationMs": self.duration_ms,
            "camera": self.camera,
            "latitude": self.latitude.filter(|_| mine),
            "longitude": self.longitude.filter(|_| mine),
            "description": self.description,
            "isFavorite": mine && self.is_favorite,
            "url": caller.object_url(self.key()),
            "thumbUrl": url(&self.thumb_key),
            "previewUrl": url(&self.preview_key),
            "createdAt": iso_timestamp(self.created_at),
            "deletedAt": self.deleted_at.map(|at| iso_timestamp(at.assume_utc())),
        })
    }
}

/// `photos` joined to their `files` row, with nothing selected yet.
pub(crate) fn with_files() -> Select<photos::Entity> {
    photos::Entity::find().select_only().join(
        JoinType::InnerJoin,
        photos::Entity::belongs_to(files::Entity)
            .from(photos::Column::FileId)
            .to(files::Column::Id)
            .into(),
    )
}

/// The columns of a [`Photo`].
pub(crate) fn photo_rows() -> Select<photos::Entity> {
    use photos::Column as P;
    with_files()
        .columns([
            P::FileId,
            P::OwnerId,
            P::Kind,
            P::TakenAt,
            P::Width,
            P::Height,
            P::DurationMs,
            P::Camera,
            P::Latitude,
            P::Longitude,
            P::Description,
            P::IsFavorite,
            P::ThumbKey,
            P::PreviewKey,
            P::CreatedAt,
        ])
        .columns([
            files::Column::FileName,
            files::Column::MimeType,
            files::Column::FileSize,
            files::Column::SizeBytes,
            files::Column::FileKey,
            files::Column::StoragePath,
            files::Column::DeletedAt,
        ])
}

pub(crate) fn live() -> Condition {
    Condition::all().add(files::Column::DeletedAt.is_null())
}

pub(crate) fn owned_by(user_id: &str) -> Condition {
    Condition::all().add(photos::Column::OwnerId.eq(user_id))
}

/// The albums `user_id` sees: their own, those open to the workspace, and
/// those shared with them.
pub(crate) fn album_visible(user_id: &str) -> Condition {
    let shared: SelectStatement = Query::select()
        .column(shares::Column::AlbumId)
        .from(shares::Entity)
        .and_where(shares::Column::UserId.eq(user_id))
        .to_owned();
    Condition::any()
        .add(albums::Column::OwnerId.eq(user_id))
        .add(albums::Column::Access.eq(WORKSPACE))
        .add(
            Condition::all()
                .add(albums::Column::Access.eq(PEOPLE))
                .add(albums::Column::Id.in_subquery(shared)),
        )
}

/// A live photo `user_id` sees: their own, or in an album they see.
fn photo_visible(user_id: &str) -> Condition {
    let visible_albums: SelectStatement = Query::select()
        .column(albums::Column::Id)
        .from(albums::Entity)
        .cond_where(album_visible(user_id))
        .to_owned();
    let in_albums: SelectStatement = Query::select()
        .column(items::Column::FileId)
        .from(items::Entity)
        .and_where(items::Column::AlbumId.in_subquery(visible_albums))
        .to_owned();
    live().add(
        Condition::any()
            .add(photos::Column::OwnerId.eq(user_id))
            .add(photos::Column::FileId.in_subquery(in_albums)),
    )
}

/// The photos in an album.
pub(crate) fn in_album(album_id: &str) -> Condition {
    let ids: SelectStatement = Query::select()
        .column(items::Column::FileId)
        .from(items::Entity)
        .and_where(items::Column::AlbumId.eq(album_id))
        .to_owned();
    live().add(photos::Column::FileId.in_subquery(ids))
}

/// A photo `user_id` may open; their own also from the trash.
pub(crate) async fn visible_photo(
    db: &PgPool,
    user_id: &str,
    id: &str,
) -> Result<Option<Photo>, DbErr> {
    photo_rows()
        .filter(photos::Column::FileId.eq(id))
        .filter(
            Condition::any()
                .add(photos::Column::OwnerId.eq(user_id))
                .add(photo_visible(user_id)),
        )
        .into_model()
        .one(&orm(db))
        .await
}

/// Of `ids`, the caller's own photos: `trashed` picks those in the trash,
/// else the live ones.
pub(crate) async fn own_photos(
    db: &PgPool,
    user_id: &str,
    ids: &[String],
    trashed: bool,
) -> Result<Vec<Photo>, DbErr> {
    let state = if trashed {
        files::Column::DeletedAt.is_not_null()
    } else {
        files::Column::DeletedAt.is_null()
    };
    photo_rows()
        .filter(owned_by(user_id))
        .filter(photos::Column::FileId.is_in(ids))
        .filter(state)
        .into_model()
        .all(&orm(db))
        .await
}

/// `photo_albums.access`.
pub(crate) const PRIVATE: &str = "private";
pub(crate) const PEOPLE: &str = "people";
pub(crate) const WORKSPACE: &str = "workspace";

/// An album the caller sees; `None` when there is none or they may not.
pub(crate) async fn visible_album(
    db: &PgPool,
    user_id: &str,
    id: &str,
) -> Result<Option<albums::Model>, DbErr> {
    albums::Entity::find_by_id(id)
        .filter(album_visible(user_id))
        .one(&orm(db))
        .await
}

/// How many live photos each album holds.
#[derive(Debug, FromQueryResult)]
struct AlbumCount {
    album_id: String,
    count: i64,
}

/// The picture on an album: a photo in it that has one.
#[derive(Debug, FromQueryResult)]
struct Cover {
    album_id: String,
    file_id: String,
    thumb_key: Option<String>,
    preview_key: Option<String>,
}

/// Albums with their number of photos, their cover and, for their owner, the
/// people they are shared with.
pub(crate) async fn albums_json(
    caller: &Caller,
    rows: Vec<albums::Model>,
) -> Result<Vec<Value>, DbErr> {
    let db = orm(&caller.db);
    let ids: Vec<&str> = rows.iter().map(|album| album.id.as_str()).collect();
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let live_items = || {
        items::Entity::find()
            .select_only()
            .join(JoinType::InnerJoin, item_photo())
            .join(JoinType::InnerJoin, item_file())
            .filter(items::Column::AlbumId.is_in(ids.iter().copied()))
            .filter(files::Column::DeletedAt.is_null())
    };
    let counts: HashMap<String, i64> = live_items()
        .column(items::Column::AlbumId)
        .column_as(items::Column::FileId.count(), "count")
        .group_by(items::Column::AlbumId)
        .into_model::<AlbumCount>()
        .all(&db)
        .await?
        .into_iter()
        .map(|row| (row.album_id, row.count))
        .collect();
    // One row an album: the chosen cover when it is still in the album, else
    // the newest photo with a picture.
    let covers: HashMap<String, Cover> = live_items()
        .join(JoinType::InnerJoin, item_album())
        .distinct_on([(items::Entity, items::Column::AlbumId)])
        .column(items::Column::AlbumId)
        .column(items::Column::FileId)
        .columns([photos::Column::ThumbKey, photos::Column::PreviewKey])
        .filter(photos::Column::ThumbKey.is_not_null())
        .order_by_covers()
        .into_model::<Cover>()
        .all(&db)
        .await?
        .into_iter()
        .map(|cover| (cover.album_id.clone(), cover))
        .collect();
    let own: Vec<&str> = rows
        .iter()
        .filter(|album| album.owner_id == caller.user_id)
        .map(|album| album.id.as_str())
        .collect();
    let mut people: HashMap<String, Vec<String>> = HashMap::new();
    let shared: Vec<(String, String)> = shares::Entity::find()
        .select_only()
        .columns([shares::Column::AlbumId, shares::Column::UserId])
        .filter(shares::Column::AlbumId.is_in(own))
        .into_tuple()
        .all(&db)
        .await?;
    for (album, user) in shared {
        people.entry(album).or_default().push(user);
    }
    Ok(rows
        .into_iter()
        .map(|album| {
            let mine = album.owner_id == caller.user_id;
            let cover = covers.get(&album.id);
            let url = |key: Option<&String>| key.map(|key| caller.object_url(key));
            json!({
                "id": album.id,
                "ownerId": album.owner_id,
                "isMine": mine,
                "name": album.name,
                "description": album.description,
                "access": album.access,
                "othersCanAdd": album.others_can_add,
                "canAdd": may_add(&album, &caller.user_id),
                "people": mine.then(|| people.remove(&album.id).unwrap_or_default()),
                "photoCount": counts.get(&album.id).copied().unwrap_or(0),
                "coverPhotoId": cover.map(|cover| &cover.file_id),
                "coverUrl": url(cover.and_then(|cover| cover.thumb_key.as_ref())),
                "coverPreviewUrl": url(cover.and_then(|cover| cover.preview_key.as_ref())),
                "createdAt": iso_timestamp(album.created_at),
                "updatedAt": iso_timestamp(album.updated_at),
            })
        })
        .collect())
}

/// May `user_id`, who sees the album, put photos in it?
pub(crate) fn may_add(album: &albums::Model, user_id: &str) -> bool {
    album.owner_id == user_id || album.others_can_add
}

fn item_photo() -> sea_orm::RelationDef {
    items::Entity::belongs_to(photos::Entity)
        .from(items::Column::FileId)
        .to(photos::Column::FileId)
        .into()
}

fn item_file() -> sea_orm::RelationDef {
    items::Entity::belongs_to(files::Entity)
        .from(items::Column::FileId)
        .to(files::Column::Id)
        .into()
}

fn item_album() -> sea_orm::RelationDef {
    items::Entity::belongs_to(albums::Entity)
        .from(items::Column::AlbumId)
        .to(albums::Column::Id)
        .into()
}

/// The order that puts an album's cover first.
trait OrderByCovers {
    fn order_by_covers(self) -> Self;
}

impl OrderByCovers for Select<items::Entity> {
    fn order_by_covers(self) -> Self {
        use sea_orm::QueryOrder as _;
        let chosen = Expr::col((items::Entity, items::Column::FileId))
            .eq(Expr::col((albums::Entity, albums::Column::CoverFileId)));
        self.order_by_asc(items::Column::AlbumId)
            // `null` (no chosen cover) sorts with `false`.
            .order_by_desc(Expr::expr(chosen).if_null(false))
            .order_by_desc(photos::Column::TakenAt)
            .order_by_desc(items::Column::FileId)
    }
}

/// An ISO moment as the `taken_at` column holds it.
pub(crate) fn wall_clock(iso: &str) -> Option<PrimitiveDateTime> {
    OffsetDateTime::parse(iso, &time::format_description::well_known::Rfc3339)
        .ok()
        .map(utc_timestamp)
}
