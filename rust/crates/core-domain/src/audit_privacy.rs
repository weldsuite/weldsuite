//! What the audit log may say about Drive items in a workspace of private
//! people (the Personal, Duo and Family plans, [`is_personal_workspace`]).
//!
//! An entry carries the name of what it is about, in its description, its
//! changes and its data. There a file is its maker's alone until shared
//! ([`crate::drive_access`]), so its name is too: an entry about a file, a
//! folder, or a document, sheet, deck or board kept in one, that the reader
//! cannot open stays in the log without its name and contents
//! ([`hide_names`]). Who acted, when and on what kind of item remain.
//!
//! An entry is readable when the reader did it themself, or may open the item
//! now, in the trash too. Everything else is hidden: an item that is gone for
//! good, one this module cannot trace to its file, and a file a module keeps
//! for its record, whose own rule is not known here.
//!
//! In a business workspace nothing is hidden and nothing extra is read.

use std::collections::{HashMap, HashSet};

use sea_orm::sea_query::{Expr, Func, Query, SimpleExpr};
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use weldsuite_db::{PgPool, is_personal_workspace, orm};
use weldsuite_schema::tenant::{
    audit_logs, docs, files, presentations, sheets, whiteboards as boards,
};

use crate::drive_access::{
    DriveAccessIndex, DriveFileRef, DriveGeneralAccess, file_role, folder_role, is_module_file,
    load_drive_access_for_user,
};

/// The entity types that are about a Drive item: these, and `<type>_…`
/// (`file_link`, `doc_version`, `presentation_show`), but not an app's
/// settings.
const DRIVE_ENTITIES: [&str; 6] = ["file", "folder", "doc", "sheet", "presentation", "board"];

/// Is an entry, or an event, of this entity type about a Drive item?
pub fn is_drive_entity(entity_type: &str) -> bool {
    !entity_type.ends_with("_settings")
        && DRIVE_ENTITIES.iter().any(|entity| {
            entity_type
                .strip_prefix(entity)
                .is_some_and(|rest| rest.is_empty() || rest.starts_with('_'))
        })
}

/// [`is_drive_entity`] as a condition on `audit_logs`; wider at most (`_` is
/// any character to `LIKE`), as [`hidden`] decides on each row.
fn drive_entities() -> Condition {
    DRIVE_ENTITIES.iter().fold(Condition::any(), |any, entity| {
        any.add(audit_logs::Column::EntityType.eq(*entity))
            .add(audit_logs::Column::EntityType.like(format!("{entity}_%")))
    })
}

/// `column in (select jsonb_array_elements_text($1))`: one bind for any
/// number of ids.
fn in_ids<C: ColumnTrait>(column: C, ids: impl IntoIterator<Item = String>) -> SimpleExpr {
    let list = Value::Array(ids.into_iter().map(Value::String).collect());
    column.in_subquery(
        Query::select()
            .expr(Func::cust("jsonb_array_elements_text").arg(Expr::val(list)))
            .to_owned(),
    )
}

/// What decides on an entry: id, entity type, entity id, performed by, data.
type Entry = (String, String, String, Option<String>, Option<Value>);

async fn entries(db: &PgPool, which: Condition) -> Result<Vec<Entry>, DbErr> {
    use audit_logs::Column;
    audit_logs::Entity::find()
        .select_only()
        .columns([
            Column::Id,
            Column::EntityType,
            Column::EntityId,
            Column::PerformedBy,
            Column::Data,
        ])
        .filter(which)
        .into_tuple()
        .all(&orm(db))
        .await
}

/// Where an entry's Drive item is found.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
enum Item {
    Folder(String),
    File(String),
    /// A document, sheet, deck or board: its file is looked up.
    Doc(String),
    Sheet(String),
    Presentation(String),
    Board(String),
}

/// The Drive item an entry is about; `None` when it does not say.
fn item((_, entity_type, entity_id, _, data): &Entry) -> Option<Item> {
    match entity_type.as_str() {
        "folder" => return Some(Item::Folder(entity_id.clone())),
        "file" => return Some(Item::File(entity_id.clone())),
        _ => {}
    }
    let field = |key: &str| {
        let id = data.as_ref()?.get(key)?.as_str()?;
        (!id.is_empty()).then(|| id.to_owned())
    };
    field("fileId")
        .map(Item::File)
        .or_else(|| match entity_type.as_str() {
            "doc" => Some(Item::Doc(entity_id.clone())),
            "sheet" => Some(Item::Sheet(entity_id.clone())),
            "presentation" => Some(Item::Presentation(entity_id.clone())),
            "board" => Some(Item::Board(entity_id.clone())),
            _ => field("docId")
                .map(Item::Doc)
                .or_else(|| field("sheetId").map(Item::Sheet))
                .or_else(|| field("presentationId").map(Item::Presentation))
                .or_else(|| field("boardId").map(Item::Board)),
        })
}

/// The `(id, file id)` of the `E` rows among `ids`.
async fn file_ids<E: EntityTrait>(
    db: &PgPool,
    id: E::Column,
    file_id: E::Column,
    ids: Vec<String>,
) -> Result<HashMap<String, String>, DbErr> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<(String, Option<String>)> = E::find()
        .select_only()
        .columns([id, file_id])
        .filter(in_ids(id, ids))
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(id, file_id)| Some((id, file_id?)))
        .collect())
}

/// The files among `ids` the caller may open, in the trash too.
async fn open_files(
    db: &PgPool,
    index: &DriveAccessIndex,
    ids: HashSet<String>,
) -> Result<HashSet<String>, DbErr> {
    type FileRow = (
        String,
        Option<String>,
        Option<String>,
        String,
        Option<String>,
    );
    use files::Column;
    if ids.is_empty() {
        return Ok(HashSet::new());
    }
    let rows: Vec<FileRow> = files::Entity::find()
        .select_only()
        .columns([
            Column::Id,
            Column::UploadedById,
            Column::FolderId,
            Column::GeneralAccess,
            Column::EntityType,
        ])
        .filter(in_ids(Column::Id, ids))
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows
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
        .filter(|file| {
            let mine =
                index.caller.user_id.is_some() && file.uploaded_by_id == index.caller.user_id;
            mine || (!is_module_file(file.entity_type.as_deref())
                && file_role(index, file).is_some())
        })
        .map(|file| file.id)
        .collect())
}

/// The ids among `entries` whose names `reader` may not see.
async fn hidden(
    db: &PgPool,
    reader: Option<&str>,
    entries: Vec<Entry>,
) -> Result<HashSet<String>, DbErr> {
    let reader = reader.filter(|id| !id.is_empty());
    let entries: Vec<(String, Option<Item>)> = entries
        .into_iter()
        .filter(|(_, entity_type, _, performed_by, _)| {
            is_drive_entity(entity_type) && (reader.is_none() || performed_by.as_deref() != reader)
        })
        .map(|entry| {
            let item = item(&entry);
            (entry.0, item)
        })
        .collect();
    if entries.is_empty() {
        return Ok(HashSet::new());
    }
    let index = load_drive_access_for_user(db, reader).await?;

    let (mut doc_ids, mut sheet_ids, mut deck_ids, mut board_ids) =
        (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    for (_, item) in &entries {
        match item {
            Some(Item::Doc(id)) => doc_ids.push(id.clone()),
            Some(Item::Sheet(id)) => sheet_ids.push(id.clone()),
            Some(Item::Presentation(id)) => deck_ids.push(id.clone()),
            Some(Item::Board(id)) => board_ids.push(id.clone()),
            Some(Item::Folder(_) | Item::File(_)) | None => {}
        }
    }
    let docs =
        file_ids::<docs::Entity>(db, docs::Column::Id, docs::Column::FileId, doc_ids).await?;
    let sheets =
        file_ids::<sheets::Entity>(db, sheets::Column::Id, sheets::Column::FileId, sheet_ids)
            .await?;
    let decks = file_ids::<presentations::Entity>(
        db,
        presentations::Column::Id,
        presentations::Column::FileId,
        deck_ids,
    )
    .await?;
    let boards =
        file_ids::<boards::Entity>(db, boards::Column::Id, boards::Column::FileId, board_ids)
            .await?;
    let file_of = |item: &Item| match item {
        Item::Folder(_) => None,
        Item::File(id) => Some(id.clone()),
        Item::Doc(id) => docs.get(id).cloned(),
        Item::Sheet(id) => sheets.get(id).cloned(),
        Item::Presentation(id) => decks.get(id).cloned(),
        Item::Board(id) => boards.get(id).cloned(),
    };
    let about = entries
        .iter()
        .filter_map(|(_, item)| file_of(item.as_ref()?))
        .collect();
    let open = open_files(db, &index, about).await?;

    let readable = |item: &Item| match item {
        Item::Folder(id) => index
            .folders
            .get(id)
            .is_some_and(|folder| folder_role(&index, folder).is_some()),
        item => file_of(item).is_some_and(|id| open.contains(&id)),
    };
    Ok(entries
        .iter()
        .filter(|(_, item)| !item.as_ref().is_some_and(readable))
        .map(|(id, _)| id.clone())
        .collect())
}

/// The entries among the `audit_logs` ids `ids` whose names `reader` may not
/// see: a person, or `None` for whoever reads without one (a workspace API
/// key, an audit log stream). Always empty in a business workspace.
///
/// # Errors
///
/// The database's.
pub async fn hidden_entries(
    db: &PgPool,
    reader: Option<&str>,
    ids: impl IntoIterator<Item = String>,
) -> Result<HashSet<String>, DbErr> {
    if !is_personal_workspace(db) {
        return Ok(HashSet::new());
    }
    let ids: Vec<String> = ids.into_iter().collect();
    if ids.is_empty() {
        return Ok(HashSet::new());
    }
    let entries = entries(
        db,
        Condition::all().add(in_ids(audit_logs::Column::Id, ids)),
    )
    .await?;
    hidden(db, reader, entries).await
}

/// `names`, a condition that reads the entries' names, for what `reader` may
/// see of them: a search must not find a hidden name either. Unchanged in a
/// business workspace.
///
/// # Errors
///
/// The database's.
pub async fn names_match(
    db: &PgPool,
    reader: Option<&str>,
    names: Condition,
) -> Result<Condition, DbErr> {
    if !is_personal_workspace(db) {
        return Ok(names);
    }
    let found = entries(
        db,
        Condition::all().add(names.clone()).add(drive_entities()),
    )
    .await?;
    let ids: Vec<String> = found.iter().map(|entry| entry.0.clone()).collect();
    let hidden = hidden(db, reader, found).await?;
    // By what may be seen, so an entry written meanwhile is not found.
    let seen = ids.into_iter().filter(|id| !hidden.contains(id));
    Ok(Condition::all().add(names).add(
        Condition::any()
            .add(drive_entities().not())
            .add(in_ids(audit_logs::Column::Id, seen)),
    ))
}

/// The description of an entry whose name is hidden: `File was moved by Kim`.
pub fn nameless_description(entity_type: &str, action: &str, performed_by: Option<&str>) -> String {
    let words = |text: &str| text.replace(['_', '-'], " ");
    let mut subject = words(entity_type);
    if let Some(first) = subject.get_mut(..1) {
        first.make_ascii_uppercase();
    }
    let action = words(action);
    match performed_by.filter(|name| !name.is_empty()) {
        Some(name) => format!("{subject} was {action} by {name}"),
        None => format!("{subject} was {action}"),
    }
}

/// `row` without the name and contents of the item it is about.
pub fn hide_names(row: &mut audit_logs::Model) {
    row.description = nameless_description(
        &row.entity_type,
        &row.action,
        row.performed_by_name.as_deref(),
    );
    row.changes = None;
    row.data = None;
    // Where the entry came from; the rest can repeat the name
    // (`translationParams.entityName`).
    if let Some(Value::Object(metadata)) = &mut row.metadata {
        metadata.retain(|key, _| matches!(key.as_str(), "source" | "workspaceId" | "eventId"));
    } else {
        row.metadata = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drive_items_and_what_belongs_to_them() {
        for entity in [
            "file",
            "folder",
            "file_link",
            "doc",
            "doc_version",
            "sheet_data_source",
            "presentation_show",
            "board_version",
        ] {
            assert!(is_drive_entity(entity), "{entity}");
        }
        for entity in [
            "drive_settings",
            "presentation_settings",
            "document",
            "filed",
            "mail_folder",
            "project_file",
            "",
        ] {
            assert!(!is_drive_entity(entity), "{entity}");
        }
    }

    #[test]
    fn a_hidden_entry_still_says_what_happened() {
        assert_eq!(
            nameless_description("file", "moved", Some("Kim")),
            "File was moved by Kim"
        );
        assert_eq!(
            nameless_description("doc_version", "created", None),
            "Doc version was created"
        );
    }
}
