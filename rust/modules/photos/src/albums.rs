//! `/api/photos/albums`: albums, who sees them, and the photos in them.
//!
//! The owner names, shares and deletes an album. Whoever sees it may add
//! photos of their own when the owner allows it, and takes their own out
//! again. Deleting an album deletes no photo.

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::IntoResponse;
use http::HeaderMap;
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::{OnConflict, Query, SelectStatement};
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::{
    EventName, PHOTO_ALBUM_CREATED, PHOTO_ALBUM_DELETED, PHOTO_ALBUM_UPDATED,
};
use weldsuite_db::{OrmConn, atomically_with, orm, utc_now};
use weldsuite_kit::validation::{Field, Issues, Presence, Text};
use weldsuite_kit::{ApiError, Created, Data, NoContent, generate_id};
use weldsuite_schema::tenant::{
    photo_album_items as items, photo_album_shares as shares, photo_albums as albums, photos,
    workspace_members,
};

use crate::records::{albums_json, may_add, own_photos, visible_album};
use crate::{
    Caller, Outcome, PhotosState, Refusal, changed, not_found, read_id, read_ids, validate,
};
use weldsuite_record_access::photos::{PEOPLE, PRIVATE, WORKSPACE, album_visible};

const MAX_PEOPLE: usize = 200;

/// The fields of an album a request sets; `None` leaves one as it is.
#[derive(Default)]
struct AlbumInput {
    name: Option<String>,
    description: Field<String>,
    access: Option<String>,
    others_can_add: Option<bool>,
    people: Option<Vec<String>>,
    cover: Field<String>,
}

fn read_album(issues: &mut Issues, body: &Map<String, Value>, name: Presence) -> AlbumInput {
    AlbumInput {
        name: issues
            .text_with(body, "name", name, Text::trimmed(Some(1), Some(200)))
            .into_option(),
        description: issues.text_with(
            body,
            "description",
            Presence::Nullish,
            Text::trimmed(None, Some(2000)),
        ),
        access: issues
            .choice(
                body,
                "access",
                Presence::Optional,
                &[PRIVATE, PEOPLE, WORKSPACE],
            )
            .into_option(),
        others_can_add: issues
            .boolean(body, "othersCanAdd", Presence::Optional)
            .into_option(),
        people: issues
            .list(
                body,
                "people",
                Presence::Optional,
                None,
                Some(MAX_PEOPLE),
                read_id,
            )
            .into_option(),
        cover: issues.text(body, "coverPhotoId", Presence::Nullish, Some(1), Some(255)),
    }
}

async fn album_response(caller: &Caller, album: albums::Model) -> Result<Value, Refusal> {
    let mut rows = albums_json(caller, vec![album]).await?;
    rows.pop().ok_or_else(|| ApiError::internal().into())
}

fn announce(caller: &Caller, state: &PhotosState, event: EventName, id: &str) {
    caller.publish(state, event, id, &json!({ "id": id }));
}

/// An album of the caller's own. Someone else's is a 403 when they see it.
async fn own_album(caller: &Caller, id: &str) -> Result<albums::Model, Refusal> {
    match visible_album(&caller.db, &caller.user_id, id).await? {
        Some(album) if album.owner_id == caller.user_id => Ok(album),
        Some(_) => Err(ApiError::forbidden()
            .with_message("Only the owner of this album can change it")
            .into()),
        None => Err(not_found("Album", id)),
    }
}

/// Of `people`, the members of the workspace other than the owner.
async fn members(caller: &Caller, people: &[String]) -> Result<Vec<String>, DbErr> {
    workspace_members::Entity::find()
        .select_only()
        .column(workspace_members::Column::UserId)
        .distinct()
        .filter(workspace_members::Column::UserId.is_in(people))
        .filter(workspace_members::Column::UserId.ne(caller.user_id.as_str()))
        .into_tuple()
        .all(&orm(&caller.db))
        .await
}

/// Shares the album with exactly `people`.
async fn set_people<C: ConnectionTrait>(
    db: &C,
    album_id: &str,
    people: &[String],
) -> Result<(), DbErr> {
    shares::Entity::delete_many()
        .filter(shares::Column::AlbumId.eq(album_id))
        .exec(db)
        .await?;
    if people.is_empty() {
        return Ok(());
    }
    let rows = people.iter().map(|user_id| shares::ActiveModel {
        id: Set(generate_id("phs")),
        album_id: Set(album_id.to_owned()),
        user_id: Set(user_id.clone()),
        ..Default::default()
    });
    shares::Entity::insert_many(rows)
        .exec_without_returning(db)
        .await?;
    Ok(())
}

/// Takes out the photos of people who no longer see the album: they could not
/// take them out themselves any more.
async fn drop_strangers<C: ConnectionTrait>(db: &C, album: &albums::Model) -> Result<(), DbErr> {
    if album.access == WORKSPACE {
        return Ok(());
    }
    let mut stays = Condition::any().add(photos::Column::OwnerId.eq(album.owner_id.as_str()));
    if album.access == PEOPLE {
        let people: SelectStatement = Query::select()
            .column(shares::Column::UserId)
            .from(shares::Entity)
            .and_where(shares::Column::AlbumId.eq(album.id.as_str()))
            .to_owned();
        stays = stays.add(photos::Column::OwnerId.in_subquery(people));
    }
    let strangers: SelectStatement = Query::select()
        .column(photos::Column::FileId)
        .from(photos::Entity)
        .cond_where(stays.not())
        .to_owned();
    items::Entity::delete_many()
        .filter(items::Column::AlbumId.eq(album.id.as_str()))
        .filter(items::Column::FileId.in_subquery(strangers))
        .exec(db)
        .await?;
    Ok(())
}

// ── Routes ─────────────────────────────────────────────────────────────────

/// The albums the caller sees, the last changed first.
pub(crate) async fn list(caller: Caller) -> Outcome {
    let rows = albums::Entity::find()
        .filter(album_visible(&caller.user_id))
        .order_by_desc(albums::Column::UpdatedAt)
        .order_by_desc(albums::Column::Id)
        .all(&orm(&caller.db))
        .await?;
    Ok(Data(albums_json(&caller, rows).await?).into_response())
}

pub(crate) async fn detail(caller: Caller, Path(id): Path<String>) -> Outcome {
    match visible_album(&caller.db, &caller.user_id, &id).await? {
        Some(album) => Ok(Data(album_response(&caller, album).await?).into_response()),
        None => Err(not_found("Album", &id)),
    }
}

pub(crate) async fn create(
    State(state): State<PhotosState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Outcome {
    let input = validate(&headers, &body, |issues, fields| {
        Some(read_album(issues, fields, Presence::Required))
    })?;
    let now = utc_now().assume_utc();
    let album = albums::Model {
        id: generate_id("pal"),
        owner_id: caller.user_id.clone(),
        name: input.name.unwrap_or_default(),
        description: input
            .description
            .into_option()
            .filter(|text| !text.is_empty()),
        access: input.access.unwrap_or_else(|| PRIVATE.to_owned()),
        others_can_add: input.others_can_add.unwrap_or(false),
        cover_file_id: None,
        created_at: now,
        updated_at: now,
    };
    let people = members(&caller, &input.people.unwrap_or_default()).await?;
    let row = album.clone();
    atomically_with(&caller.db, |conn| {
        Box::pin(async move {
            let db = OrmConn::new(conn);
            let id = row.id.clone();
            albums::Entity::insert(albums::ActiveModel::from(row))
                .exec_without_returning(&db)
                .await?;
            set_people(&db, &id, &people).await?;
            Ok::<_, Refusal>(())
        })
    })
    .await?;
    announce(&caller, &state, PHOTO_ALBUM_CREATED, &album.id);
    Ok(Created(album_response(&caller, album).await?).into_response())
}

pub(crate) async fn update(
    State(state): State<PhotosState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Outcome {
    let input = validate(&headers, &body, |issues, fields| {
        Some(read_album(issues, fields, Presence::Optional))
    })?;
    let mut album = own_album(&caller, &id).await?;
    if let Some(name) = input.name {
        album.name = name;
    }
    match input.description {
        Field::Absent => {}
        Field::Null => album.description = None,
        Field::Set(text) => album.description = Some(text).filter(|text| !text.is_empty()),
    }
    if let Some(access) = input.access {
        album.access = access;
    }
    if let Some(others) = input.others_can_add {
        album.others_can_add = others;
    }
    match input.cover {
        Field::Absent => {}
        Field::Null => album.cover_file_id = None,
        Field::Set(photo) => {
            let inside = items::Entity::find()
                .filter(items::Column::AlbumId.eq(id.as_str()))
                .filter(items::Column::FileId.eq(photo.as_str()))
                .one(&orm(&caller.db))
                .await?;
            if inside.is_none() {
                return Err(not_found("Photo", &photo));
            }
            album.cover_file_id = Some(photo);
        }
    }
    album.updated_at = utc_now().assume_utc();
    let people = match input.people {
        Some(people) => Some(members(&caller, &people).await?),
        None => None,
    };
    let row = album.clone();
    atomically_with(&caller.db, |conn| {
        Box::pin(async move {
            let db = OrmConn::new(conn);
            if let Some(people) = people {
                set_people(&db, &row.id, &people).await?;
            }
            drop_strangers(&db, &row).await?;
            let all = sea_orm::IntoActiveModel::into_active_model(row);
            albums::Entity::update(sea_orm::ActiveModelTrait::reset_all(all))
                .exec(&db)
                .await?;
            Ok::<_, Refusal>(())
        })
    })
    .await?;
    announce(&caller, &state, PHOTO_ALBUM_UPDATED, &id);
    Ok(Data(album_response(&caller, album).await?).into_response())
}

/// The album goes; the photos in it stay where they are.
pub(crate) async fn remove(
    State(state): State<PhotosState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Outcome {
    own_album(&caller, &id).await?;
    albums::Entity::delete_by_id(id.as_str())
        .exec(&orm(&caller.db))
        .await?;
    announce(&caller, &state, PHOTO_ALBUM_DELETED, &id);
    Ok(NoContent.into_response())
}

async fn touch(caller: &Caller, id: &str) -> Result<(), DbErr> {
    albums::Entity::update_many()
        .col_expr(
            albums::Column::UpdatedAt,
            sea_orm::sea_query::Expr::value(utc_now().assume_utc()),
        )
        .filter(albums::Column::Id.eq(id))
        .exec(&orm(&caller.db))
        .await?;
    Ok(())
}

/// Puts photos of the caller's own in an album. Someone else's photo is left
/// out: only its owner shares it.
pub(crate) async fn add_photos(
    State(state): State<PhotosState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Outcome {
    let wanted = read_ids(&headers, &body)?;
    let Some(album) = visible_album(&caller.db, &caller.user_id, &id).await? else {
        return Err(not_found("Album", &id));
    };
    if !may_add(&album, &caller.user_id) {
        return Err(ApiError::forbidden()
            .with_message("The owner of this album doesn't let others add photos")
            .into());
    }
    let own: Vec<String> = own_photos(&caller.db, &caller.user_id, &wanted, false)
        .await?
        .into_iter()
        .map(|photo| photo.file_id)
        .collect();
    if own.is_empty() {
        return Ok(changed(&own));
    }
    let rows = own.iter().map(|file_id| items::ActiveModel {
        id: Set(generate_id("phi")),
        album_id: Set(id.clone()),
        file_id: Set(file_id.clone()),
        added_by: Set(caller.user_id.clone()),
        ..Default::default()
    });
    items::Entity::insert_many(rows)
        .on_conflict(
            OnConflict::columns([items::Column::AlbumId, items::Column::FileId])
                .do_nothing()
                .to_owned(),
        )
        .exec_without_returning(&orm(&caller.db))
        .await?;
    touch(&caller, &id).await?;
    announce(&caller, &state, PHOTO_ALBUM_UPDATED, &id);
    Ok(changed(&own))
}

/// Takes photos out of an album: any of them for its owner, their own for
/// anyone else.
pub(crate) async fn remove_photos(
    State(state): State<PhotosState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Outcome {
    let mut wanted = read_ids(&headers, &body)?;
    let Some(album) = visible_album(&caller.db, &caller.user_id, &id).await? else {
        return Err(not_found("Album", &id));
    };
    if album.owner_id != caller.user_id {
        wanted = own_photos(&caller.db, &caller.user_id, &wanted, false)
            .await?
            .into_iter()
            .map(|photo| photo.file_id)
            .collect();
    }
    items::Entity::delete_many()
        .filter(items::Column::AlbumId.eq(id.as_str()))
        .filter(items::Column::FileId.is_in(wanted.iter()))
        .exec(&orm(&caller.db))
        .await?;
    touch(&caller, &id).await?;
    announce(&caller, &state, PHOTO_ALBUM_UPDATED, &id);
    Ok(changed(&wanted))
}
