//! The Drive file behind a sheet, a document or a board (ADR FLOW-005): the
//! record is open to whoever has a Drive role on its file, and a project's
//! file (`entity_type = 'project'`) also to whoever may open the project.

use std::collections::HashSet;

use sea_orm::{
    ColumnTrait, DbErr, EntityTrait, JoinType, QueryFilter, QuerySelect, RelationDef, Select,
};
use weldsuite_core_domain::drive_access::{
    DriveFileRef, DriveGeneralAccess, file_role, load_drive_access_for_user,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{docs, files, presentations, sheets, whiteboards};

use crate::{Can, RecordType, flow, in_ids, unique_ids};

/// A sheet, document or board and its live Drive file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackingFile {
    /// The sheet's, document's or board's id.
    pub id: String,
    /// The Drive file's name.
    pub name: String,
    pub file: DriveFileRef,
    /// The project the file belongs to (`entity_type = 'project'`).
    pub project_id: Option<String>,
}

type FileRow = (
    String,
    String,
    String,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
);

fn backing_file(row: FileRow) -> BackingFile {
    let (id, name, file_id, uploaded_by_id, folder_id, general_access, entity_type, entity_id) =
        row;
    let project_id = if entity_type.as_deref() == Some("project") {
        entity_id
    } else {
        None
    };
    BackingFile {
        id,
        name,
        file: DriveFileRef {
            id: file_id,
            uploaded_by_id,
            folder_id,
            general_access: DriveGeneralAccess::parse(general_access.as_deref().unwrap_or("")),
            entity_type,
        },
        project_id,
    }
}

/// `select x.id, f.file_name, f.id, f.uploaded_by_id, f.folder_id,
/// f.general_access, f.entity_type, f.entity_id from <x> inner join files f
/// on f.id = x.file_id where f.deleted_at is null`: a [`FileRow`] per record.
fn with_live_file<E: EntityTrait>(id: E::Column, file_id: E::Column) -> Select<E> {
    let file: RelationDef = E::belongs_to(files::Entity)
        .from(file_id)
        .to(files::Column::Id)
        .into();
    E::find()
        .select_only()
        .column(id)
        .columns([
            files::Column::FileName,
            files::Column::Id,
            files::Column::UploadedById,
            files::Column::FolderId,
            files::Column::GeneralAccess,
            files::Column::EntityType,
            files::Column::EntityId,
        ])
        .join(JoinType::InnerJoin, file)
        .filter(files::Column::DeletedAt.is_null())
}

/// The sheets, documents (with a checkpoint) or boards among `ids`, each with
/// its live Drive file; nothing for another kind.
///
/// # Errors
///
/// The database's.
pub async fn backing_files(
    db: &PgPool,
    kind: RecordType,
    ids: &[String],
) -> Result<Vec<BackingFile>, DbErr> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let db = orm(db);
    let rows: Vec<FileRow> = match kind {
        RecordType::Board => {
            with_live_file::<whiteboards::Entity>(
                whiteboards::Column::Id,
                whiteboards::Column::FileId,
            )
            .filter(in_ids(whiteboards::Column::Id, ids))
            .into_tuple()
            .all(&db)
            .await?
        }
        RecordType::Sheet => {
            with_live_file::<sheets::Entity>(sheets::Column::Id, sheets::Column::FileId)
                .filter(in_ids(sheets::Column::Id, ids))
                .into_tuple()
                .all(&db)
                .await?
        }
        RecordType::Doc => {
            with_live_file::<docs::Entity>(docs::Column::Id, docs::Column::FileId)
                .filter(in_ids(docs::Column::Id, ids))
                .filter(docs::Column::SnapshotKey.is_not_null())
                .into_tuple()
                .all(&db)
                .await?
        }
        RecordType::Presentation => {
            with_live_file::<presentations::Entity>(
                presentations::Column::Id,
                presentations::Column::FileId,
            )
            .filter(in_ids(presentations::Column::Id, ids))
            .filter(presentations::Column::SnapshotKey.is_not_null())
            .into_tuple()
            .all(&db)
            .await?
        }
        _ => Vec::new(),
    };
    Ok(rows.into_iter().map(backing_file).collect())
}

/// Sheets, documents and boards: a Drive role on the file, and for a
/// project's file the project's own rule.
pub(crate) async fn visible(
    kind: RecordType,
    db: &PgPool,
    user_id: &str,
    can: &Can<'_>,
    entity_ids: &[String],
) -> Result<HashSet<String>, DbErr> {
    let records = backing_files(db, kind, entity_ids).await?;
    let mut visible = HashSet::new();
    if records.is_empty() {
        return Ok(visible);
    }
    let index = load_drive_access_for_user(db, Some(user_id)).await?;
    let mut in_projects = Vec::new();
    for record in records {
        if file_role(&index, &record.file).is_none() {
            continue;
        }
        if let Some(project) = record.project_id.clone().filter(|p| !p.is_empty()) {
            in_projects.push((record.id, project));
        } else {
            visible.insert(record.id);
        }
    }
    if !in_projects.is_empty() {
        let project_ids = unique_ids(
            &in_projects
                .iter()
                .map(|(_, p)| p.clone())
                .collect::<Vec<_>>(),
        );
        let projects = flow::visible_projects(db, user_id, can, &project_ids).await?;
        for (id, project) in in_projects {
            if projects.contains(&project) {
                visible.insert(id);
            }
        }
    }
    Ok(visible)
}
