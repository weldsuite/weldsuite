//! Who may open a stored object by its key, for the routes a client gives a
//! key or a link: the file links (`GET /api/storage/private/<key>`), and the
//! routes that make a file of an object already stored.
//!
//! A link outlives the sharing it was copied under, so the object's photo or
//! `WeldDrive` file is looked up each time:
//!
//! - a photo of `WeldPhotos`, and its small pictures, by [`crate::photos`];
//! - a `WeldDrive` file by Drive's sharing rules;
//! - a file a module keeps for a record, and an object with no file (an image
//!   in a document, an upload not yet saved), is left to the caller's own
//!   check that the reader is in the workspace.

use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, JoinType, PaginatorTrait, QueryFilter, QuerySelect,
};
use weldsuite_core_domain::drive_access::{
    DriveAccessIndex, DriveFileRef, DriveGeneralAccess, file_role, is_module_file,
    load_drive_access_for_user,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{files, photos};

use crate::photos::photo_visible;

/// What a key under `workspaces/<workspace>/photos/` is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PhotoObject<'a> {
    /// A small picture, whose key names its photo:
    /// `photos/pictures/<photo id>/…`.
    Picture(&'a str),
    Original,
}

fn photo_object(key: &str) -> Option<PhotoObject<'_>> {
    let mut parts = key.split('/');
    if parts.next() != Some("workspaces") {
        return None;
    }
    parts.next()?;
    if parts.next() != Some("photos") {
        return None;
    }
    Some(match (parts.next(), parts.next()) {
        (Some("pictures"), Some(id)) => PhotoObject::Picture(id),
        _ => PhotoObject::Original,
    })
}

/// Opens stored objects for one reader. Drive's rules are read once, when the
/// first file needs them.
pub struct StoredObjects<'a> {
    db: &'a PgPool,
    user_id: Option<&'a str>,
    drive: Option<DriveAccessIndex>,
}

impl<'a> StoredObjects<'a> {
    /// For `user_id`; `None` for a reader with no person behind them, who
    /// opens no photo and only what is open to the whole workspace in Drive.
    pub fn new(db: &'a PgPool, user_id: Option<&'a str>) -> Self {
        Self {
            db,
            user_id: user_id.filter(|id| !id.is_empty()),
            drive: None,
        }
    }

    /// May the reader open the object at `key`, a key of this workspace?
    ///
    /// # Errors
    ///
    /// The database's.
    pub async fn may_open(&mut self, key: &str) -> Result<bool, DbErr> {
        match photo_object(key) {
            Some(object) => self.may_open_photo(key, object).await,
            None => self.may_open_file(key).await,
        }
    }

    /// An object no photo has is nobody's to open.
    async fn may_open_photo(&self, key: &str, object: PhotoObject<'_>) -> Result<bool, DbErr> {
        let Some(user_id) = self.user_id else {
            return Ok(false);
        };
        let this = match object {
            PhotoObject::Picture(id) => photos::Column::FileId.eq(id),
            PhotoObject::Original => files::Column::StoragePath.eq(key),
        };
        let found = photos::Entity::find()
            .join(
                JoinType::InnerJoin,
                photos::Entity::belongs_to(files::Entity)
                    .from(photos::Column::FileId)
                    .to(files::Column::Id)
                    .into(),
            )
            .filter(this)
            .filter(photo_visible(user_id))
            .count(&orm(self.db))
            .await?;
        Ok(found > 0)
    }

    async fn may_open_file(&mut self, key: &str) -> Result<bool, DbErr> {
        type Row = (
            String,
            Option<String>,
            Option<String>,
            String,
            Option<String>,
        );
        let rows: Vec<Row> = files::Entity::find()
            .select_only()
            .columns([
                files::Column::Id,
                files::Column::UploadedById,
                files::Column::FolderId,
                files::Column::GeneralAccess,
                files::Column::EntityType,
            ])
            .filter(
                Condition::any()
                    .add(files::Column::StoragePath.eq(key))
                    .add(files::Column::FileKey.eq(key)),
            )
            .into_tuple()
            .all(&orm(self.db))
            .await?;
        let found: Vec<DriveFileRef> = rows
            .into_iter()
            .map(
                |(id, uploaded_by_id, folder_id, general_access, entity_type)| DriveFileRef {
                    id,
                    uploaded_by_id,
                    folder_id,
                    general_access: DriveGeneralAccess::parse(&general_access),
                    entity_type,
                },
            )
            .collect();
        if found.is_empty()
            || found
                .iter()
                .any(|file| is_module_file(file.entity_type.as_deref()))
        {
            return Ok(true);
        }
        let index = match self.drive.take() {
            Some(index) => index,
            None => load_drive_access_for_user(self.db, self.user_id).await?,
        };
        let open = found.iter().any(|file| file_role(&index, file).is_some());
        self.drive = Some(index);
        Ok(open)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn photo_keys() {
        for (key, object) in [
            (
                "workspaces/org_1/photos/pictures/file_1/thumb-a.webp",
                Some(PhotoObject::Picture("file_1")),
            ),
            (
                "workspaces/org_1/photos/general/1_a/beach.jpg",
                Some(PhotoObject::Original),
            ),
            ("workspaces/org_1/photos/x", Some(PhotoObject::Original)),
            ("workspaces/org_1/drive/photos/pictures/x", None),
            ("photos/org_1/photos/x", None),
        ] {
            assert_eq!(photo_object(key), object, "{key}");
        }
    }
}
