//! Who sees a photo in `WeldPhotos`: its owner, and whoever sees an album it
//! is in. Workspace admins have no way in of their own.

use sea_orm::sea_query::{Query, SelectStatement};
use sea_orm::{ColumnTrait, Condition};
use weldsuite_schema::tenant::{
    files, photo_album_items as items, photo_album_shares as shares, photo_albums as albums, photos,
};

/// `photo_albums.access`: the owner's alone, shared with people, or open to
/// the workspace.
pub const PRIVATE: &str = "private";
pub const PEOPLE: &str = "people";
pub const WORKSPACE: &str = "workspace";

/// On `photo_albums`: the albums `user_id` sees: their own, those open to the
/// workspace, and those shared with them.
pub fn album_visible(user_id: &str) -> Condition {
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

/// On `photos` joined to `files`: a photo `user_id` may open. Their own, also
/// from the trash, or a live one in an album they see.
pub fn photo_visible(user_id: &str) -> Condition {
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
    Condition::any()
        .add(photos::Column::OwnerId.eq(user_id))
        .add(
            Condition::all()
                .add(files::Column::DeletedAt.is_null())
                .add(photos::Column::FileId.in_subquery(in_albums)),
        )
}
