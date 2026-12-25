//! Files a module keeps for one of its records (`files.entity_type` set, a
//! "record file"), read through Drive's own routes (ADR EVT-021): `/api/files`,
//! `/api/drive` and `/v1/{files,drive}`.
//!
//! Drive's sharing rules (`weldsuite_core_domain::drive_access`) leave such a
//! file to its module. A module's own routes check the record before they
//! hand a file out; Drive's routes have no record to check, so they ask here:
//!
//! - a workspace OWNER or ADMIN opens every record file, as every Drive item,
//!   except someone else's photo in `WeldPhotos`;
//! - the uploader opens their own upload;
//! - anyone else opens it when they may see the record, by the record type's
//!   rule ([`crate::visible_records`]: the type's read permission, then the
//!   record's own check). [`file_record`] maps a file's `entity_type` to the
//!   record it belongs to;
//! - an `entity_type` with no mapping opens to nobody else;
//! - a caller with no person behind it (a workspace API key) has no one to
//!   check the record for, so it opens no record file.

use std::collections::{HashMap, HashSet};

use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{files, project_documents, project_whiteboards};

use crate::{Can, RecordType, in_ids, visible_records};

/// `files.entity_type` of a photo in `WeldPhotos`: its owner's alone here, for
/// admins too. `WeldPhotos` itself shows it to those it is shared with.
const PHOTO: &str = "photo";

/// The record a record file belongs to, by its `entity_type`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileRecord {
    /// `entity_id` is the id of a record of this type.
    Record(RecordType),
    /// `entity_id` is a `project_documents` row; the project decides.
    ProjectDocument,
    /// `entity_id` is a `project_whiteboards` row; the project decides.
    ProjectWhiteboard,
}

/// What a file's `entity_type` says it belongs to; `None` for a type with no
/// rule (its files open to their uploader and workspace admins only).
pub fn file_record(entity_type: &str) -> Option<FileRecord> {
    use RecordType as R;
    let record = match entity_type {
        "company" | "customer" | "crm_customer" => R::Company,
        "person" | "contact" | "crm_contact" => R::Person,
        "opportunity" => R::Opportunity,
        "lead" => R::Lead,
        "task" | "project_task" => R::Task,
        "project" => R::Project,
        "project_document" => return Some(FileRecord::ProjectDocument),
        "project_whiteboard" => return Some(FileRecord::ProjectWhiteboard),
        "sheet" => R::Sheet,
        "doc" => R::Doc,
        "board" => R::Board,
        "presentation" => R::Presentation,
        "domain" => R::Domain,
        "ticket" | "helpdesk_ticket" => R::Ticket,
        "helpdesk_conversation" | "desk_conversation" => R::Conversation,
        "invoice" => R::Invoice,
        "bill" => R::Bill,
        "accounting_document" => R::AccountingDocument,
        "vat_return" => R::VatReturn,
        "product" => R::Product,
        "employee" => R::Employee,
        _ => return None,
    };
    Some(FileRecord::Record(record))
}

/// A record file: a non-empty `entity_type` (`isModuleFile`).
pub fn is_record_file(entity_type: Option<&str>) -> bool {
    entity_type.is_some_and(|entity| !entity.is_empty())
}

/// Who reads through Drive.
pub struct FileReader<'a> {
    /// The person asking; `None` for a workspace API key.
    pub user_id: Option<&'a str>,
    /// Workspace OWNER / ADMIN.
    pub is_admin: bool,
    /// Their workspace permissions.
    pub can: &'a Can<'a>,
}

/// Which record files a reader may open through Drive, for the records it
/// was loaded for. Files that are not record files are left to Drive's
/// rules: [`Self::allows`] passes them.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ReadableRecordFiles {
    /// An admin: every record file but the photos of others ([`PHOTO`]).
    every: bool,
    /// Their own uploads.
    user_id: Option<String>,
    /// By file `entity_type`, the `entity_id`s whose record they may see.
    records: HashMap<String, HashSet<String>>,
}

impl ReadableRecordFiles {
    /// For the records `(entity_type, entity_id)` of the files about to be
    /// shown.
    ///
    /// # Errors
    ///
    /// The database's.
    pub async fn load<'r>(
        db: &PgPool,
        reader: &FileReader<'_>,
        records: impl IntoIterator<Item = (&'r str, &'r str)>,
    ) -> Result<Self, DbErr> {
        if reader.is_admin {
            return Ok(Self {
                every: true,
                user_id: reader.user_id.map(str::to_owned),
                ..Self::default()
            });
        }
        let Some(user_id) = reader.user_id.filter(|id| !id.is_empty()) else {
            return Ok(Self::default());
        };
        let mut wanted: HashMap<&str, Vec<String>> = HashMap::new();
        for (entity_type, entity_id) in records {
            if is_record_file(Some(entity_type)) && !entity_id.is_empty() {
                wanted
                    .entry(entity_type)
                    .or_default()
                    .push(entity_id.to_owned());
            }
        }
        let mut readable = HashMap::new();
        for (entity_type, ids) in wanted {
            let Some(record) = file_record(entity_type) else {
                continue;
            };
            let visible = visible_ids(db, user_id, reader.can, record, &ids).await?;
            if !visible.is_empty() {
                readable.insert(entity_type.to_owned(), visible);
            }
        }
        Ok(Self {
            every: false,
            user_id: Some(user_id.to_owned()),
            records: readable,
        })
    }

    /// For every live record file in the workspace (the public API's lists,
    /// which page in the database): the records are read first, once each.
    ///
    /// # Errors
    ///
    /// The database's.
    pub async fn load_all(db: &PgPool, reader: &FileReader<'_>) -> Result<Self, DbErr> {
        if reader.is_admin || reader.user_id.is_none() {
            return Self::load(db, reader, []).await;
        }
        let mut find = files::Entity::find()
            .select_only()
            .columns([files::Column::EntityType, files::Column::EntityId])
            .distinct()
            .filter(files::Column::DeletedAt.is_null())
            .filter(files::Column::EntityType.is_not_null())
            .filter(files::Column::EntityType.ne(""))
            .filter(files::Column::EntityId.is_not_null());
        if let Some(user_id) = reader.user_id {
            // Their own uploads open anyway.
            find = find.filter(
                Condition::any()
                    .add(files::Column::UploadedById.is_null())
                    .add(files::Column::UploadedById.ne(user_id)),
            );
        }
        let pairs: Vec<(String, String)> = find.into_tuple().all(&orm(db)).await?;
        Self::load(
            db,
            reader,
            pairs.iter().map(|(t, id)| (t.as_str(), id.as_str())),
        )
        .await
    }

    /// May the reader open this one file through Drive? For the routes that
    /// open a Drive file by id outside its module (a WeldSign source, a
    /// WeldSheets import). A file that is not a record file passes.
    ///
    /// # Errors
    ///
    /// The database's.
    pub async fn may_open(
        db: &PgPool,
        reader: &FileReader<'_>,
        entity_type: Option<&str>,
        entity_id: Option<&str>,
        uploaded_by_id: Option<&str>,
    ) -> Result<bool, DbErr> {
        let Some(entity_type) = entity_type.filter(|t| !t.is_empty()) else {
            return Ok(true);
        };
        let record = entity_id.map(|id| (entity_type, id));
        let readable = Self::load(db, reader, record).await?;
        Ok(readable.allows(Some(entity_type), entity_id, uploaded_by_id))
    }

    /// May the reader attach a new file to this record (`POST /api/files`,
    /// `POST /v1/files` with an `entityType`)? Only to a record of a type
    /// with a rule ([`file_record`]) that they may see.
    ///
    /// # Errors
    ///
    /// The database's.
    pub async fn may_attach(
        db: &PgPool,
        reader: &FileReader<'_>,
        entity_type: &str,
        entity_id: Option<&str>,
    ) -> Result<bool, DbErr> {
        let Some(entity_id) = entity_id.filter(|id| !id.is_empty()) else {
            return Ok(false);
        };
        let Some(record) = file_record(entity_type) else {
            return Ok(false);
        };
        // The record's own rule, for admins too: attaching is not reading
        // Drive, and the record must exist.
        let Some(user_id) = reader.user_id.filter(|id| !id.is_empty()) else {
            return Ok(false);
        };
        let visible = visible_ids(db, user_id, reader.can, record, &[entity_id.to_owned()]).await?;
        Ok(visible.contains(entity_id))
    }

    /// May the reader open a file with these columns through Drive? A file
    /// that is not a record file passes (Drive's rules decide it).
    pub fn allows(
        &self,
        entity_type: Option<&str>,
        entity_id: Option<&str>,
        uploaded_by_id: Option<&str>,
    ) -> bool {
        let Some(entity_type) = entity_type.filter(|t| !t.is_empty()) else {
            return true;
        };
        if self.user_id.is_some() && uploaded_by_id == self.user_id.as_deref() {
            return true;
        }
        if self.every {
            return entity_type != PHOTO;
        }
        entity_id.is_some_and(|id| {
            self.records
                .get(entity_type)
                .is_some_and(|ids| ids.contains(id))
        })
    }

    /// [`Self::allows`] on a `files` row as Drizzle returns it (camelCase).
    pub fn allows_row(&self, row: &Value) -> bool {
        let text = |key: &str| row[key].as_str();
        self.allows(text("entityType"), text("entityId"), text("uploadedById"))
    }

    /// `rows` without the record files the reader may not open.
    pub fn retain(&self, rows: Vec<Value>) -> Vec<Value> {
        rows.into_iter()
            .filter(|row| self.allows_row(row))
            .collect()
    }

    /// [`Self::allows`] as a condition on `files`, for the lists that page in
    /// the database: a file that is not a record file, or a record file the
    /// reader may open.
    pub fn condition(&self) -> Condition {
        if self.every {
            return Condition::any()
                .add(files::Column::EntityType.is_null())
                .add(files::Column::EntityType.ne(PHOTO))
                .add_option(
                    self.user_id
                        .as_deref()
                        .map(|user_id| files::Column::UploadedById.eq(user_id)),
                );
        }
        let mut any = Condition::any()
            .add(files::Column::EntityType.is_null())
            .add(files::Column::EntityType.eq(""));
        if let Some(user_id) = &self.user_id {
            any = any.add(files::Column::UploadedById.eq(user_id.as_str()));
        }
        let mut types: Vec<_> = self.records.iter().collect();
        types.sort_by(|a, b| a.0.cmp(b.0));
        // One JSON array per type: the statement binds a parameter per type,
        // not per record, so it never runs into Postgres's limit.
        for (entity_type, ids) in types {
            let mut ids: Vec<String> = ids.iter().cloned().collect();
            ids.sort_unstable();
            any = any.add(
                Condition::all()
                    .add(files::Column::EntityType.eq(entity_type.as_str()))
                    .add(in_ids(files::Column::EntityId, &ids)),
            );
        }
        any
    }
}

/// Of `ids` (the `entity_id`s of one file `entity_type`), those whose record
/// the user may see.
async fn visible_ids(
    db: &PgPool,
    user_id: &str,
    can: &Can<'_>,
    record: FileRecord,
    ids: &[String],
) -> Result<HashSet<String>, DbErr> {
    let parent = match record {
        FileRecord::Record(kind) => return visible_records(kind, db, user_id, can, ids).await,
        FileRecord::ProjectDocument => {
            project_documents::Entity::find()
                .select_only()
                .columns([
                    project_documents::Column::Id,
                    project_documents::Column::ProjectId,
                ])
                .filter(in_ids(project_documents::Column::Id, ids))
                .filter(project_documents::Column::DeletedAt.is_null())
                .into_tuple::<(String, String)>()
                .all(&orm(db))
                .await?
        }
        FileRecord::ProjectWhiteboard => {
            project_whiteboards::Entity::find()
                .select_only()
                .columns([
                    project_whiteboards::Column::Id,
                    project_whiteboards::Column::ProjectId,
                ])
                .filter(in_ids(project_whiteboards::Column::Id, ids))
                .filter(project_whiteboards::Column::DeletedAt.is_null())
                .into_tuple::<(String, String)>()
                .all(&orm(db))
                .await?
        }
    };
    let projects: Vec<String> = parent.iter().map(|(_, p)| p.clone()).collect();
    let open = visible_records(RecordType::Project, db, user_id, can, &projects).await?;
    Ok(parent
        .into_iter()
        .filter(|(_, project)| open.contains(project))
        .map(|(id, _)| id)
        .collect())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn readable(user: Option<&str>, records: &[(&str, &[&str])]) -> ReadableRecordFiles {
        ReadableRecordFiles {
            every: false,
            user_id: user.map(str::to_owned),
            records: records
                .iter()
                .map(|(t, ids)| {
                    (
                        (*t).to_owned(),
                        ids.iter().map(|id| (*id).to_owned()).collect(),
                    )
                })
                .collect(),
        }
    }

    #[test]
    fn record_files_open_by_their_record() {
        let bob = readable(Some("user_bob"), &[("company", &["cmp_1"])]);
        // Not a record file: Drive's rules decide.
        assert!(bob.allows(None, None, Some("user_ann")));
        assert!(bob.allows(Some(""), Some("x"), Some("user_ann")));
        // A record they may see, and one they may not.
        assert!(bob.allows(Some("company"), Some("cmp_1"), Some("user_ann")));
        assert!(!bob.allows(Some("company"), Some("cmp_2"), Some("user_ann")));
        // The same id under another type is another record.
        assert!(!bob.allows(Some("person"), Some("cmp_1"), Some("user_ann")));
        // Their own upload, whatever the record.
        assert!(bob.allows(Some("project"), Some("prj_9"), Some("user_bob")));
        // A record file without a record id.
        assert!(!bob.allows(Some("company"), None, Some("user_ann")));
        assert!(bob.allows_row(&json!({
            "entityType": "company", "entityId": "cmp_1", "uploadedById": "user_ann"
        })));
        let rows = vec![
            json!({ "id": "fil_drive", "entityType": null }),
            json!({ "id": "fil_1", "entityType": "company", "entityId": "cmp_1" }),
            json!({ "id": "fil_2", "entityType": "company", "entityId": "cmp_2" }),
        ];
        let kept: Vec<_> = bob
            .retain(rows)
            .into_iter()
            .map(|r| r["id"].clone())
            .collect();
        assert_eq!(kept, [json!("fil_drive"), json!("fil_1")]);
    }

    #[test]
    fn admins_open_everything_and_keys_nothing() {
        let admin = ReadableRecordFiles {
            every: true,
            ..ReadableRecordFiles::default()
        };
        assert!(admin.allows(Some("employee"), Some("emp_1"), None));
        // But a photo is its owner's.
        assert!(!admin.allows(Some(PHOTO), Some("file_1"), Some("user_ann")));
        let bob = ReadableRecordFiles {
            user_id: Some("user_bob".to_owned()),
            ..admin.clone()
        };
        assert!(!bob.allows(Some(PHOTO), Some("file_1"), Some("user_ann")));
        assert!(bob.allows(Some(PHOTO), Some("file_2"), Some("user_bob")));
        let key = ReadableRecordFiles::default();
        assert!(!key.allows(Some("company"), Some("cmp_1"), None));
        assert!(!key.allows(Some("company"), Some("cmp_1"), Some("")));
        assert!(key.allows(None, None, None));
    }

    #[test]
    fn entity_types_map_to_records() {
        assert_eq!(
            file_record("project_task"),
            Some(FileRecord::Record(RecordType::Task))
        );
        assert_eq!(
            file_record("project_document"),
            Some(FileRecord::ProjectDocument)
        );
        assert_eq!(
            file_record("helpdesk_conversation"),
            Some(FileRecord::Record(RecordType::Conversation))
        );
        assert_eq!(file_record("workspace-logo"), None);
        assert_eq!(file_record("not_a_type"), None);
    }
}
