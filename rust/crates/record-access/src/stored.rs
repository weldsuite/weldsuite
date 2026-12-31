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
//!   check that the reader is in the workspace;
//! - but an object with no file in a module's own area ([`module_area`]) is
//!   nobody's to open here: the module serves it from its own checked routes.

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

/// Whether `key` lies in an area a module keeps to itself: what it writes
/// there (a document's checkpoints and versions, a signed contract, a call
/// recording, a form upload, a payslip) is read by the module's own routes,
/// which check the record it belongs to.
#[must_use]
pub fn module_area(key: &str) -> bool {
    let mut parts = key.split('/');
    let root = parts.next().unwrap_or_default();
    if matches!(root, "reach" | "imports" | "port-orders") {
        return true;
    }
    if root != "workspaces" || parts.next().is_none() {
        return false;
    }
    match (parts.next(), parts.next()) {
        (
            Some(
                "docs" | "sheets" | "boards" | "presentations" | "weldsign" | "call-recordings"
                | "call-audio" | "stash" | "hr" | "connectors" | "meeting-recordings",
            ),
            Some(_),
        )
        | (Some("mail"), Some("uploads")) => true,
        // Form media is what a form shows its respondents.
        (Some("weldforms"), Some(part)) => part != "media",
        _ => false,
    }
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
        if found.is_empty() {
            return Ok(!module_area(key));
        }
        if found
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
    fn a_modules_own_area_opens_only_through_the_module() {
        for key in [
            "workspaces/ws_1/docs/doc_1/versions/docv_1.json.gz",
            "workspaces/ws_1/sheets/sht_1/workbook.json.gz",
            "workspaces/ws_1/boards/brd_1/thumbnail.svg",
            "workspaces/ws_1/presentations/pres_1/presentation.json.gz",
            "workspaces/ws_1/weldsign/env_1/final.pdf",
            "workspaces/ws_1/call-recordings/vcall_1.mp3",
            "workspaces/ws_1/call-audio/pn_1/greeting.wav",
            "workspaces/ws_1/weldforms/frm_1/res_1/fil_1-cv.pdf",
            "workspaces/ws_1/stash/parcels/par_1/label.pdf",
            "workspaces/ws_1/hr/payslips/2026/slip.pdf",
            "workspaces/ws_1/meeting-recordings/msn_1/rec_1.mp4",
            "workspaces/ws_1/mail/uploads/mupl_1/a.pdf",
            "reach/org_1/m.eml",
        ] {
            assert!(module_area(key), "{key}");
        }
        for key in [
            "workspaces/ws_1/weldforms/media/abc.png",
            "workspaces/ws_1/documents/content/general/1_a/i.png",
            "workspaces/ws_1/welddocs/general/1_a/i.png",
            "workspaces/ws_1/mail/attachments/msg_1/1_a.pdf",
            "workspaces/ws_1/tasks/task_1/x/a.pdf",
            "workspaces/ws_1/drive/general/1_a/a.pdf",
            "workspaces/ws_1/docs",
        ] {
            assert!(!module_area(key), "{key}");
        }
    }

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
