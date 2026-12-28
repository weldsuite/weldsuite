//! `POST /api/folders/{id}/duplicate`: a copy of a folder with what is in it,
//! next to the original. Files are copied in the store; a document of
//! WeldSheets, WeldDocs, WeldBoard or WeldSlides (or a page from before
//! WeldDocs) lives in its own module, so those are answered with the folder
//! their copy belongs in, for the caller to make through that module. Only what the caller can see is copied, and the
//! copies are theirs.
//!
//! Entity events: `folder:created` and `file:created` for each copy.

use std::collections::HashMap;
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::Response;
use futures_util::StreamExt;
use http::HeaderMap;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use weldsuite_catalogs::entity_events::{FILE_CREATED, FOLDER_CREATED};
use weldsuite_core_domain::drive_access::{
    DriveAccessIndex, DriveFileRef, DriveFolderRef, DriveGeneralAccess, effective_folder_access,
    file_role, folder_role, is_module_file, stricter,
};
use weldsuite_core_domain::files::{self as files_db, NewFile};
use weldsuite_core_domain::folders::{self as folders_db, NewFolder};
use weldsuite_core_domain::storage_quota::{self, NewUpload};
use weldsuite_db::orm;
use weldsuite_kit::ApiError;
use weldsuite_kit::validation::{Issues, Presence};
use weldsuite_ports::{PortError, PutOptions, open_stored, put_streamed};
use weldsuite_schema::tenant::{files, folders};

use crate::files::check_destination;
use crate::folders::open_folder;
use crate::names::drive_name;
use crate::storage::{UploadRequest, build_upload_key};
use crate::{Caller, CoreFilesState, Fail, answer, created, now, text, validate};

/// The most folders and files one request copies.
const MAX_ITEMS: usize = 1000;
/// The most bytes one request copies.
const MAX_BYTES: u64 = 5 * 1024 * 1024 * 1024;
/// How many files are copied at a time.
const AT_A_TIME: usize = 6;

const TOO_LARGE: &str = "This folder is too large to duplicate at once";

/// The document modules' files, by what their `metadata` names them with.
const DOCUMENTS: [(&str, &str); 4] = [
    ("weldsheetId", "sheet"),
    ("weldDocId", "doc"),
    ("weldBoardId", "board"),
    ("weldPresentationId", "presentation"),
];

/// The document a Drive file stands for: its kind and id.
fn document_of(row: &Value) -> Option<(&'static str, &str)> {
    // A document from before WeldDocs: its text is not the stored file.
    if row["metadata"]["welddoc"] == Value::Bool(true) {
        return Some(("page", text(row, "id")?));
    }
    DOCUMENTS
        .iter()
        .find_map(|(key, kind)| Some((*kind, row["metadata"][*key].as_str()?)))
}

/// The folders under `root_id` the caller can see, itself first and every
/// folder after the one it is in.
fn visible_folders(access: &DriveAccessIndex, root_id: &str, folders: &[Value]) -> Vec<String> {
    let refs: Vec<DriveFolderRef> = folders.iter().map(DriveFolderRef::from_row).collect();
    let mut ids = vec![root_id.to_owned()];
    let mut next = 0;
    while let Some(parent) = ids.get(next).cloned() {
        next += 1;
        for child in &refs {
            if child.parent_id.as_deref() == Some(parent.as_str())
                && !ids.contains(&child.id)
                && folder_role(access, child).is_some()
            {
                ids.push(child.id.clone());
            }
        }
    }
    ids
}

/// The general access stored on a file's row.
fn own_access(row: &Value) -> DriveGeneralAccess {
    DriveGeneralAccess::parse(text(row, "generalAccess").unwrap_or_default())
}

/// What of a file's `metadata` its copy keeps: its description.
fn copied_metadata(row: &Value) -> Option<Value> {
    files_db::file_description(row).map(|description| json!({ "description": description }))
}

pub(crate) async fn duplicate(
    State(state): State<CoreFilesState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let name = validate(&headers, &body, |issues: &mut Issues, body| {
                drive_name(issues, body, "name", Presence::Required)
                    .into_option()
                    .unwrap_or_default()
            })?;
            if caller.user_id.is_none() {
                return Err(ApiError::unauthorized().into());
            }
            let opened = open_folder(&caller, &id, false).await?;
            let parent_id = text(&opened.row, "parentId").map(str::to_owned);
            check_destination(&opened.access, parent_id.as_deref())?;

            // Read before anything is made, so the copy never holds itself.
            let (tree, tree_files) = folders_db::live_folder_tree(&caller.db, &id).await?;
            let folder_ids = visible_folders(&opened.access, &id, &tree);
            let mut left_out = 0_usize;
            let mut file_ids = Vec::new();
            for file in tree_files.iter().map(DriveFileRef::from_row) {
                if !file
                    .folder_id
                    .as_ref()
                    .is_some_and(|f| folder_ids.contains(f))
                {
                    continue;
                }
                // A record's file is its module's; one the caller can't see goes unnamed.
                if is_module_file(file.entity_type.as_deref()) {
                    left_out += 1;
                } else if file_role(&opened.access, &file).is_some() {
                    file_ids.push(file.id);
                }
            }
            let rows = file_rows(&caller, &file_ids).await?;
            let bytes = rows
                .iter()
                .filter_map(|row| row["fileSize"].as_u64())
                .fold(0, u64::saturating_add);
            if folder_ids.len() + rows.len() > MAX_ITEMS || bytes > MAX_BYTES {
                return Err(ApiError::bad_request(TOO_LARGE).into());
            }

            // The copy is open to no more people than the original. A document's
            // copy is made by its module, which has no say in that, so one that
            // is closed further closes the whole copy.
            let access = rows
                .iter()
                .filter(|row| document_of(row).is_some())
                .map(own_access)
                .fold(
                    effective_folder_access(&opened.access, &DriveFolderRef::from_row(&opened.row)),
                    stricter,
                );
            let root = NewFolder {
                name,
                parent_id,
                general_access: Some(access),
                ..NewFolder::default()
            };
            let (root, copies) = copy_folders(&caller, &state, &folder_ids, root).await?;
            let target = |row: &Value| {
                text(row, "folderId")
                    .and_then(|folder| copies.get(folder))
                    .cloned()
            };
            let documents: Vec<Value> = rows
                .iter()
                .filter_map(|row| {
                    let (kind, source_id) = document_of(row)?;
                    Some(json!({
                        "kind": kind, "id": source_id, "name": row["fileName"],
                        "folderId": target(row),
                    }))
                })
                .collect();
            let mut copying = Vec::new();
            for row in rows.iter().filter(|row| document_of(row).is_none()) {
                copying.push(copied(&caller, &state, row, target(row)));
            }
            let results: Vec<bool> = futures_util::stream::iter(copying)
                .buffer_unordered(AT_A_TIME)
                .collect()
                .await;
            let copies_made = results.iter().filter(|ok| **ok).count();
            created(json!({
                "folder": root,
                "filesCopied": copies_made,
                "filesFailed": results.len() - copies_made + left_out,
                "documents": documents,
            }))
        }
        .await,
        "Failed to duplicate folder",
    )
}

/// The whole rows of the files, as `/api/files` answers them.
async fn file_rows(caller: &Caller, ids: &[String]) -> Result<Vec<Value>, DbErr> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    files::Entity::find()
        .filter(files::Column::Id.is_in(ids))
        .all(&orm(&caller.db))
        .await?
        .into_iter()
        .map(|row| {
            serde_json::to_value(row)
                .map(files_db::with_exact_size)
                .map_err(|error| DbErr::Json(error.to_string()))
        })
        .collect()
}

/// Makes the folders again, the first one with the name, place and access of
/// `first`. The first one's row, and which folder each is copied to.
async fn copy_folders(
    caller: &Caller,
    state: &CoreFilesState,
    folder_ids: &[String],
    first: NewFolder,
) -> Result<(Value, HashMap<String, String>), Fail> {
    let sources: HashMap<String, folders::Model> = folders::Entity::find()
        .filter(folders::Column::Id.is_in(folder_ids))
        .all(&orm(&caller.db))
        .await?
        .into_iter()
        .map(|folder| (folder.id.clone(), folder))
        .collect();
    let mut copies = HashMap::new();
    let mut root = Value::Null;
    let mut first = Some(first);
    for id in folder_ids {
        let Some(source) = sources.get(id) else {
            continue;
        };
        let is_root = first.is_some();
        let placed = first.take().unwrap_or_else(|| NewFolder {
            name: source.name.clone(),
            parent_id: source
                .parent_id
                .as_ref()
                .and_then(|parent| copies.get(parent))
                .cloned(),
            general_access: Some(DriveGeneralAccess::parse(&source.general_access)),
            ..NewFolder::default()
        });
        let folder = NewFolder {
            color: source.color.clone(),
            icon: source.icon.clone(),
            created_by_id: caller.user_id.clone(),
            ..placed
        };
        let row = folders_db::create_folder(&caller.db, &folder, &now()).await?;
        let copy_id = text(&row, "id").unwrap_or_default().to_owned();
        caller.publish(
            state,
            FOLDER_CREATED,
            &copy_id,
            &json!({ "id": row["id"], "name": row["name"], "parentId": row["parentId"] }),
        );
        copies.insert(id.clone(), copy_id);
        if is_root {
            root = row;
        }
    }
    Ok((root, copies))
}

/// The row of a file's copy, whose object is `key`.
fn copied_row(row: &Value, key: &str, length: u64, folder: String, user_id: String) -> NewFile {
    NewFile {
        file_name: text(row, "fileName").unwrap_or_default().to_owned(),
        original_name: text(row, "originalName").map(str::to_owned),
        mime_type: text(row, "mimeType").unwrap_or_default().to_owned(),
        file_size: i64::try_from(length).unwrap_or(i64::MAX),
        file_type: text(row, "fileType").map(str::to_owned),
        storage_path: key.to_owned(),
        file_key: Some(key.to_owned()),
        bucket: Some("private".to_owned()),
        folder_id: Some(folder),
        metadata: copied_metadata(row),
        uploaded_by_id: user_id,
        general_access: Some(own_access(row)),
        ..NewFile::default()
    }
}

/// Copies one stored file into `folder`; whether that went well.
async fn copied(
    caller: &Caller,
    state: &CoreFilesState,
    row: &Value,
    folder: Option<String>,
) -> bool {
    let done = copy_file(caller, state, row, folder).await;
    if let Err(reason) = &done {
        tracing::warn!(file_id = %row["id"], reason, "[drive] a file was not copied with its folder");
    }
    done.is_ok()
}

/// Copies one stored file into `folder`: its object under a new key, then its
/// row. The error is for the log; the answer only counts.
async fn copy_file(
    caller: &Caller,
    state: &CoreFilesState,
    row: &Value,
    folder: Option<String>,
) -> Result<(), String> {
    let folder = folder.ok_or("its folder was not copied")?;
    let stores = caller.files(state).ok_or("storage is not configured")?;
    let source = files_db::storage_key(row)
        .filter(|key| caller.owns_key(key))
        .ok_or("it has no object of this workspace")?;
    let object = open_stored(
        stores.private.as_ref(),
        stores.public.as_deref(),
        source,
        None,
        None,
    )
    .await
    .map_err(|error| error.to_string())?
    .ok_or("its object is gone")?;

    let org = caller.clerk_org_id.as_deref().ok_or("no organization")?;
    let user_id = caller.user_id.clone().unwrap_or_default();
    let file_name = text(row, "fileName").unwrap_or_default().to_owned();
    let mime_type = text(row, "mimeType").unwrap_or_default().to_owned();
    let length = object.length();
    let (key, _) = build_upload_key(
        org,
        &UploadRequest {
            file_name: file_name.clone(),
            content_type: mime_type.clone(),
            file_size: length,
            folder: Some("drive".to_owned()),
            entity_type: None,
            entity_id: None,
            is_public: false,
            resumable: false,
        },
    );
    let upload = NewUpload {
        key: &key,
        file_name: &file_name,
        content_type: &mime_type,
        user_id: &user_id,
        bytes: length,
        valid_for: Duration::from_mins(30),
    };
    let reservation = caller
        .reserve_storage(state, upload)
        .await
        .map_err(|_| "the storage is full")?;
    let options = PutOptions {
        content_type: object.info.content_type.clone(),
        content_disposition: object.info.content_disposition.clone(),
        ..PutOptions::default()
    };
    let put: Result<(), PortError> = put_streamed(
        stores.private.as_ref(),
        &key,
        length,
        object.bytes,
        &options,
    )
    .await;
    if let Err(error) = put {
        if let Some(reservation) = &reservation {
            storage_quota::release(caller.cache(state).as_ref(), reservation).await;
        }
        return Err(error.to_string());
    }
    if let Some(reservation) = &reservation {
        storage_quota::settle(&caller.db, reservation).await;
    }
    let copy = copied_row(row, &key, length, folder, user_id);
    let made = match files_db::create_file(&caller.db, &copy, &now()).await {
        Ok(made) => made,
        Err(error) => {
            // No row names the object: it would stay stored for nothing.
            if let Err(left) = stores.private.delete_boxed(&key).await {
                tracing::warn!(error = %left, key, "[drive] a copy without a row stays stored");
            }
            return Err(error.to_string());
        }
    };
    caller.publish(
        state,
        FILE_CREATED,
        text(&made, "id").unwrap_or_default(),
        &json!({
            "id": made["id"], "name": made["fileName"], "folderId": made["folderId"],
            "fileType": made["fileType"], "fileSize": made["fileSize"],
            "mimeType": made["mimeType"],
        }),
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_module_document_is_known_by_its_metadata() {
        let row = |metadata: Value| json!({ "id": "fil_1", "metadata": metadata });
        assert_eq!(
            document_of(&row(json!({ "weldsheetId": "sht_1" }))),
            Some(("sheet", "sht_1"))
        );
        assert_eq!(
            document_of(&row(json!({ "weldPresentationId": "prs_1" }))),
            Some(("presentation", "prs_1"))
        );
        assert_eq!(
            document_of(&row(json!({ "welddoc": true }))),
            Some(("page", "fil_1"))
        );
        assert_eq!(document_of(&row(Value::Null)), None);
    }

    #[test]
    fn a_copy_keeps_the_description_only() {
        let row = json!({ "metadata": { "description": "Notes", "publicToken": "x" } });
        assert_eq!(
            copied_metadata(&row),
            Some(json!({ "description": "Notes" }))
        );
        assert_eq!(copied_metadata(&json!({ "metadata": null })), None);
    }
}
