//! `WeldDrive` in a workspace of private people (the Personal, Duo and Family
//! plans) next to a business one, against the real tenant schema (built from
//! the journaled migrations by `scripts/rust-test-db.ts`): the same database
//! is opened as each, since only the pool says which plan it is.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use serde_json::Value;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use weldsuite_core_domain::drive_access::{
    DriveFileRef, DriveRole, file_role, file_visible, load_drive_access_for_user, visible_files,
};
use weldsuite_core_domain::drive_sharing::{DriveItem, NewShare, upsert_share};
use weldsuite_core_domain::files::{Change, FileUpdate, MovedFile, NewFile, UpdatedFile};
use weldsuite_core_domain::folders::{FolderUpdate, NewFolder};
use weldsuite_core_domain::{files, folders};
use weldsuite_db::{PERSONAL_APPLICATION_NAME, PgPool, is_personal_workspace};

const NOW: &str = "2026-12-24T10:00:00.000Z";

/// The seeded tenant as (business, personal), its rows and people under
/// `prefix`: an owner, and the members Kim and Sam.
async fn workspaces(prefix: &str) -> Option<(PgPool, PgPool)> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return None;
    };
    let options: PgConnectOptions = url.parse().expect("url");
    let pool = |options| {
        PgPoolOptions::new()
            .max_connections(2)
            .connect_lazy_with(options)
    };
    let personal = pool(options.clone().application_name(PERSONAL_APPLICATION_NAME));
    let business = pool(options);
    assert!(is_personal_workspace(&personal) && !is_personal_workspace(&business));
    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
        "delete from drive_shares where shared_by like '{prefix}%';
         delete from files where uploaded_by_id like '{prefix}%';
         delete from folders where created_by_id like '{prefix}%';
         delete from workspace_members where id like '{prefix}%';
         insert into workspace_members (id, user_id, email, name, role, status) values
             ('{prefix}owner', '{prefix}owner', 'o@example.com', 'O', 'OWNER', 'ACTIVE'),
             ('{prefix}kim', '{prefix}kim', 'k@example.com', 'K', 'MEMBER', 'ACTIVE'),
             ('{prefix}sam', '{prefix}sam', 's@example.com', 'S', 'MEMBER', 'ACTIVE');"
    )))
    .execute(&business)
    .await
    .expect("seed");
    Some((business, personal))
}

async fn new_file(db: &PgPool, user: &str, name: &str, folder: Option<&str>) -> Value {
    let file = NewFile {
        file_name: name.to_owned(),
        mime_type: "text/plain".to_owned(),
        file_size: 1,
        storage_path: format!("workspaces/org_pd/{name}"),
        folder_id: folder.map(str::to_owned),
        uploaded_by_id: user.to_owned(),
        ..NewFile::default()
    };
    files::create_file(db, &file, NOW).await.expect("file")
}

async fn new_folder(db: &PgPool, user: &str, name: &str, parent: Option<&str>) -> Value {
    let folder = NewFolder {
        name: name.to_owned(),
        parent_id: parent.map(str::to_owned),
        created_by_id: Some(user.to_owned()),
        ..NewFolder::default()
    };
    folders::create_folder(db, &folder, NOW)
        .await
        .expect("folder")
}

fn id(row: &Value) -> &str {
    row["id"].as_str().expect("id")
}

/// The role `user` has on the file, which the lists must agree with.
async fn role(db: &PgPool, user: &str, file: &Value) -> Option<DriveRole> {
    let index = load_drive_access_for_user(db, Some(user))
        .await
        .expect("index");
    let file = DriveFileRef::from_row(file);
    let role = file_role(&index, &file);
    assert_eq!(role.is_some(), file_visible(&index, &file), "{user}");
    role
}

#[tokio::test]
async fn a_new_file_is_private_until_shared() {
    let p = "u_pdnew_";
    let Some((_, db)) = workspaces(p).await else {
        return;
    };
    let (owner, kim, sam) = (format!("{p}owner"), format!("{p}kim"), format!("{p}sam"));
    let file = new_file(&db, &kim, "diary.txt", None).await;
    assert_eq!(file["generalAccess"], "restricted");
    assert_eq!(role(&db, &kim, &file).await, Some(DriveRole::Owner));
    assert_eq!(role(&db, &sam, &file).await, None);
    // Whoever runs the family is a member like the others.
    assert_eq!(role(&db, &owner, &file).await, None);
    let index = load_drive_access_for_user(&db, Some(&owner))
        .await
        .expect("index");
    assert!(!index.caller.is_admin);
    assert!(visible_files(&index).is_some(), "the lists are filtered");

    upsert_share(
        &db,
        DriveItem::File(id(&file)),
        NewShare {
            user_id: &sam,
            role: "viewer",
            shared_by: &kim,
            now: NOW,
        },
    )
    .await
    .expect("share");
    assert_eq!(role(&db, &sam, &file).await, Some(DriveRole::Viewer));
    assert_eq!(role(&db, &owner, &file).await, None);

    // Also after its maker left.
    sqlx::query("update workspace_members set deleted_at = now() where user_id = $1")
        .bind(&kim)
        .execute(&db)
        .await
        .expect("leave");
    assert_eq!(role(&db, &owner, &file).await, None);
}

#[tokio::test]
async fn a_business_workspace_stays_open() {
    let p = "u_pdbiz_";
    let Some((db, _)) = workspaces(p).await else {
        return;
    };
    let (owner, kim, sam) = (format!("{p}owner"), format!("{p}kim"), format!("{p}sam"));
    let folder = new_folder(&db, &kim, "Reports", None).await;
    assert_eq!(folder["generalAccess"], "workspace_edit");
    let file = new_file(&db, &kim, "report.txt", None).await;
    assert_eq!(file["generalAccess"], "workspace_edit");
    assert_eq!(role(&db, &sam, &file).await, Some(DriveRole::Editor));

    let restrict = FileUpdate {
        general_access: Change::Set("restricted".to_owned()),
        ..FileUpdate::default()
    };
    let UpdatedFile::Updated { row, .. } = files::update_file(&db, id(&file), &restrict, NOW)
        .await
        .expect("update")
    else {
        panic!("not updated");
    };
    assert_eq!(role(&db, &sam, &row).await, None);
    assert_eq!(role(&db, &owner, &row).await, Some(DriveRole::Editor));

    // Taken out of a restricted folder, a file opens as it always did.
    let restrict = FolderUpdate {
        general_access: Change::Set("restricted".to_owned()),
        ..FolderUpdate::default()
    };
    folders::update_folder(&db, id(&folder), &restrict, NOW)
        .await
        .expect("update");
    let inside = new_file(&db, &kim, "inside.txt", Some(id(&folder))).await;
    let MovedFile::Moved(out) = files::move_file(&db, id(&inside), None, NOW)
        .await
        .expect("move")
    else {
        panic!("not moved");
    };
    assert_eq!(out["generalAccess"], "workspace_edit");
}

#[tokio::test]
async fn files_follow_their_folder_and_stay_private_when_taken_out() {
    let p = "u_pdfld_";
    let Some((_, db)) = workspaces(p).await else {
        return;
    };
    let (owner, kim, sam) = (format!("{p}owner"), format!("{p}kim"), format!("{p}sam"));
    let folder = new_folder(&db, &kim, "Holiday", None).await;
    assert_eq!(folder["generalAccess"], "restricted");
    let sub = new_folder(&db, &kim, "Beach", Some(id(&folder))).await;
    let photo = new_file(&db, &kim, "photo.jpg", Some(id(&folder))).await;
    let second = new_file(&db, &kim, "second.jpg", Some(id(&folder))).await;
    assert_eq!(role(&db, &sam, &photo).await, None);
    assert_eq!(role(&db, &owner, &photo).await, None);

    // Moved to My Drive by either route, and a subfolder with it: private still.
    let MovedFile::Moved(out) = files::move_file(&db, id(&photo), None, NOW)
        .await
        .expect("move")
    else {
        panic!("not moved");
    };
    assert_eq!(role(&db, &sam, &out).await, None);
    let to_my_drive = FileUpdate {
        folder_id: Change::Set(None),
        ..FileUpdate::default()
    };
    let UpdatedFile::Updated { row, .. } = files::update_file(&db, id(&second), &to_my_drive, NOW)
        .await
        .expect("update")
    else {
        panic!("not updated");
    };
    assert_eq!(role(&db, &sam, &row).await, None);
    let in_sub = new_file(&db, &kim, "third.jpg", Some(id(&sub))).await;
    let out_of = FolderUpdate {
        parent_id: Change::Set(None),
        ..FolderUpdate::default()
    };
    folders::update_folder(&db, id(&sub), &out_of, NOW)
        .await
        .expect("update")
        .expect("folder");
    assert_eq!(role(&db, &sam, &in_sub).await, None);

    // Opening the folder to the family opens what is in it.
    let fourth = new_file(&db, &kim, "fourth.jpg", Some(id(&folder))).await;
    let open = FolderUpdate {
        general_access: Change::Set("workspace_view".to_owned()),
        ..FolderUpdate::default()
    };
    folders::update_folder(&db, id(&folder), &open, NOW)
        .await
        .expect("update");
    assert_eq!(role(&db, &sam, &fourth).await, Some(DriveRole::Viewer));

    // A folder that can't be found hides its files.
    let mut orphan = fourth.clone();
    orphan["folderId"] = Value::from("fld_pd_missing");
    assert_eq!(role(&db, &sam, &orphan).await, None);
}
