//! Presentation records and versions: a drive `files` row paired with a
//! `presentations` row. Only decks with a checkpoint key are listed or opened.

use std::collections::HashMap;

use sea_orm::sea_query::{Expr, Func};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, DbErr, EntityTrait, FromQueryResult, JoinType,
    PaginatorTrait, QueryFilter, QueryOrder, QuerySelect, RelationDef, Select,
};
use serde_json::{Value, json};
use time::PrimitiveDateTime;
use weldsuite_core_domain::drive_access::{
    DriveFileRef, DriveGeneralAccess, DriveRole, VisibleFiles,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_events::iso_timestamp;
use weldsuite_schema::tenant::{
    brand_kits, files, presentation_publications, presentation_versions, presentations,
    workspace_members,
};

/// The mime type of a WeldSlides file (`WELDSLIDES_MIME_TYPE`).
pub(crate) const WELDSLIDES_MIME_TYPE: &str = "application/vnd.weldsuite.presentation+json";

/// A deck with what drive access needs to know about its file.
#[derive(Debug, Clone)]
pub(crate) struct DeckRecord {
    pub(crate) id: String,
    pub(crate) file_id: String,
    pub(crate) name: String,
    pub(crate) folder_id: Option<String>,
    pub(crate) created_at: String,
    pub(crate) updated_at: String,
    pub(crate) created_by_id: Option<String>,
    pub(crate) updated_by_id: Option<String>,
    pub(crate) revision: i32,
    pub(crate) snapshot_key: Option<String>,
    pub(crate) thumbnail_key: Option<String>,
    pub(crate) is_template: bool,
    pub(crate) template_category: Option<String>,
    pub(crate) file: DriveFileRef,
}

/// A `timestamp` as the text the API prints (`toISOString()`).
fn iso(at: PrimitiveDateTime) -> String {
    iso_timestamp(at.assume_utc())
}

/// A row count as the `count(*)::bigint` it was.
fn count_of(count: u64) -> i64 {
    i64::try_from(count).unwrap_or(i64::MAX)
}

/// A `limit` / `offset` as SeaQuery takes it (the routes never send a
/// negative one).
fn rows_of(n: i64) -> u64 {
    u64::try_from(n).unwrap_or(0)
}

/// The columns of a [`DeckRecord`], on `presentations` joined with `files`.
#[derive(Debug, FromQueryResult)]
struct DeckRow {
    id: String,
    file_id: String,
    name: String,
    folder_id: Option<String>,
    created_at: PrimitiveDateTime,
    updated_at: PrimitiveDateTime,
    created_by_id: Option<String>,
    updated_by_id: Option<String>,
    revision: i32,
    snapshot_key: Option<String>,
    thumbnail_key: Option<String>,
    is_template: bool,
    template_category: Option<String>,
    general_access: String,
    entity_type: Option<String>,
}

impl DeckRecord {
    fn from_row(row: DeckRow) -> Self {
        Self {
            file: DriveFileRef {
                id: row.file_id.clone(),
                uploaded_by_id: row.created_by_id.clone(),
                folder_id: row.folder_id.clone(),
                general_access: DriveGeneralAccess::parse(&row.general_access),
                entity_type: row.entity_type,
            },
            id: row.id,
            file_id: row.file_id,
            name: row.name,
            folder_id: row.folder_id,
            created_at: iso(row.created_at),
            updated_at: iso(row.updated_at),
            created_by_id: row.created_by_id,
            updated_by_id: row.updated_by_id,
            revision: row.revision,
            snapshot_key: row.snapshot_key,
            thumbnail_key: row.thumbnail_key,
            is_template: row.is_template,
            template_category: row.template_category,
        }
    }

    /// `PresentationSummary`; `publication` is who it is published to.
    pub(crate) fn summary(
        &self,
        role: DriveRole,
        may_edit: bool,
        publication: Option<&str>,
    ) -> Value {
        json!({
            "id": self.id,
            "fileId": self.file_id,
            "name": self.name,
            "folderId": self.folder_id,
            "createdAt": self.created_at,
            "updatedAt": self.updated_at,
            "createdById": self.created_by_id,
            "updatedById": self.updated_by_id,
            "revision": self.revision,
            "isTemplate": self.is_template,
            "templateCategory": self.template_category,
            "hasThumbnail": self.thumbnail_key.is_some(),
            "role": role.as_str(),
            "canEdit": may_edit && matches!(role, DriveRole::Owner | DriveRole::Editor),
            "publication": publication,
        })
    }

    /// What a `presentation` entity event carries.
    pub(crate) fn event_data(&self) -> Value {
        json!({
            "id": self.id,
            "fileId": self.file_id,
            "name": self.name,
            "revision": self.revision,
            "isTemplate": self.is_template,
            "updatedById": self.updated_by_id,
        })
    }

    /// The key of the deck's checkpoint.
    pub(crate) fn snapshot_key_in(&self, workspace: &str) -> String {
        self.snapshot_key
            .clone()
            .unwrap_or_else(|| snapshot_key_for(workspace, &self.id))
    }

    /// The room's `RoomMeta`.
    pub(crate) fn room_meta(&self, workspace: &str) -> Value {
        json!({
            "workspaceId": workspace,
            "presentationId": self.id,
            "snapshotKey": self.snapshot_key_in(workspace),
        })
    }
}

/// The room of a deck: one per deck, named by workspace and id.
pub(crate) fn room_name(workspace: &str, presentation_id: &str) -> String {
    format!("{workspace}:{presentation_id}")
}

/// The key a deck's checkpoints are written to.
pub(crate) fn snapshot_key_for(workspace: &str, presentation_id: &str) -> String {
    format!("workspaces/{workspace}/presentations/{presentation_id}/presentation.json.gz")
}

/// Where a version's snapshot goes, next to the checkpoint.
pub(crate) fn version_key_for(deck_snapshot_key: &str, version_id: &str) -> String {
    let head = deck_snapshot_key
        .rfind('/')
        .map_or("", |slash| &deck_snapshot_key[..=slash]);
    format!("{head}versions/{version_id}.json.gz")
}

/// `join(files, eq(files.id, presentations.fileId))`.
fn deck_file() -> RelationDef {
    presentations::Entity::belongs_to(files::Entity)
        .from(presentations::Column::FileId)
        .to(files::Column::Id)
        .into()
}

/// `greatest(p.updated_at, f.updated_at)`: when the deck or its file last
/// changed.
fn changed() -> Expr {
    Func::greatest([
        Expr::col((presentations::Entity, presentations::Column::UpdatedAt)),
        Expr::col((files::Entity, files::Column::UpdatedAt)),
    ])
    .into()
}

/// The [`DeckRow`] columns of `presentations` joined with `files`.
fn deck_rows() -> Select<presentations::Entity> {
    use presentations::Column as P;
    presentations::Entity::find()
        .select_only()
        .columns([P::Id, P::FileId])
        .column_as(files::Column::FileName, "name")
        .column(files::Column::FolderId)
        .column(P::CreatedAt)
        .column_as(changed(), "updated_at")
        .column_as(files::Column::UploadedById, "created_by_id")
        .columns([
            P::UpdatedById,
            P::Revision,
            P::SnapshotKey,
            P::ThumbnailKey,
            P::IsTemplate,
            P::TemplateCategory,
        ])
        .columns([files::Column::GeneralAccess, files::Column::EntityType])
        .join(JoinType::InnerJoin, deck_file())
}

/// `visibleFilesCondition`: a project's file, the caller's own, one shared
/// with them, one in a folder that grants them a role, or one open to the
/// workspace outside any folder or in an open one.
fn visible_condition(visible: &VisibleFiles) -> Condition {
    let mut any = Condition::any().add(files::Column::EntityType.is_not_null());
    if let Some(user_id) = &visible.user_id {
        any = any.add(files::Column::UploadedById.eq(user_id));
    }
    // `= any('{}')` matches nothing: an empty list adds no way in.
    if !visible.file_share_ids.is_empty() {
        any = any.add(files::Column::Id.is_in(&visible.file_share_ids));
    }
    if !visible.granted_folder_ids.is_empty() {
        any = any.add(files::Column::FolderId.is_in(&visible.granted_folder_ids));
    }
    let mut folder = Condition::any().add(files::Column::FolderId.is_null());
    if !visible.open_folder_ids.is_empty() {
        folder = folder.add(files::Column::FolderId.is_in(&visible.open_folder_ids));
    }
    any.add(
        Condition::all()
            .add(files::Column::GeneralAccess.ne("restricted"))
            .add(folder),
    )
}

/// A deck with a checkpoint whose file is not trashed.
fn live() -> Condition {
    Condition::all()
        .add(presentations::Column::SnapshotKey.is_not_null())
        .add(files::Column::DeletedAt.is_null())
}

/// The list's filters.
pub(crate) struct ListDecks {
    /// `None` for an admin.
    pub(crate) visible: Option<VisibleFiles>,
    /// The `ilike` pattern, already escaped and wrapped in `%`.
    pub(crate) search: Option<String>,
    /// Only the workspace's templates.
    pub(crate) templates: bool,
    pub(crate) limit: i64,
    pub(crate) offset: i64,
}

/// The filter on `presentations` joined with `files`: a live deck, visible on
/// the drive, matching the search.
fn listed(params: &ListDecks) -> Condition {
    let mut condition = live();
    if let Some(visible) = &params.visible {
        condition = condition.add(visible_condition(visible));
    }
    if let Some(search) = &params.search {
        condition = condition.add(files::Column::FileName.ilike(search));
    }
    if params.templates {
        condition = condition.add(presentations::Column::IsTemplate.eq(true));
    }
    condition
}

/// Decks not in the trash, most recently changed first.
pub(crate) async fn list_decks(
    db: &PgPool,
    params: &ListDecks,
) -> Result<(Vec<DeckRecord>, i64), DbErr> {
    let db = &orm(db);
    let filter = listed(params);
    let rows = deck_rows()
        .filter(filter.clone())
        .order_by_desc(changed())
        .order_by_desc(presentations::Column::Id)
        .limit(rows_of(params.limit))
        .offset(rows_of(params.offset))
        .into_model::<DeckRow>()
        .all(db)
        .await?;
    let total = presentations::Entity::find()
        .join(JoinType::InnerJoin, deck_file())
        .filter(filter)
        .count(db)
        .await?;
    Ok((
        rows.into_iter().map(DeckRecord::from_row).collect(),
        count_of(total),
    ))
}

/// A deck not in the trash.
pub(crate) async fn get_deck(db: &PgPool, id: &str) -> Result<Option<DeckRecord>, DbErr> {
    let row = deck_rows()
        .filter(presentations::Column::Id.eq(id))
        .filter(live())
        .into_model::<DeckRow>()
        .one(&orm(db))
        .await?;
    Ok(row.map(DeckRecord::from_row))
}

/// The `presentations` row of a new deck (after its drive file).
pub(crate) async fn insert_deck(
    db: &PgPool,
    id: &str,
    file_id: &str,
    snapshot_key: &str,
    user_id: &str,
    now: PrimitiveDateTime,
) -> Result<(), DbErr> {
    presentations::Entity::insert(presentations::ActiveModel {
        id: Set(id.to_owned()),
        file_id: Set(file_id.to_owned()),
        snapshot_key: Set(Some(snapshot_key.to_owned())),
        revision: Set(0),
        snapshot_revision: Set(0),
        is_template: Set(false),
        template_category: Set(None),
        thumbnail_key: Set(None),
        updated_by_id: Set(Some(user_id.to_owned())),
        created_at: Set(now),
        updated_at: Set(now),
    })
    .exec_without_returning(&orm(db))
    .await?;
    Ok(())
}

/// What `PATCH` changes on the `presentations` row itself.
#[derive(Debug, Default)]
#[allow(clippy::option_option, reason = "absent keeps, null clears")]
pub(crate) struct DeckChange {
    pub(crate) is_template: Option<bool>,
    /// `Some(None)` clears the category.
    pub(crate) template_category: Option<Option<String>>,
}

impl DeckChange {
    pub(crate) fn is_empty(&self) -> bool {
        self.is_template.is_none() && self.template_category.is_none()
    }
}

/// Applies a template change to the row.
pub(crate) async fn update_deck(
    db: &PgPool,
    id: &str,
    change: &DeckChange,
    user_id: &str,
    now: PrimitiveDateTime,
) -> Result<(), DbErr> {
    use presentations::Column as P;
    let mut update = presentations::Entity::update_many()
        .col_expr(P::UpdatedAt, Expr::value(now))
        .col_expr(P::UpdatedById, Expr::value(user_id.to_owned()));
    if let Some(is_template) = change.is_template {
        update = update.col_expr(P::IsTemplate, Expr::value(is_template));
    }
    if let Some(category) = &change.template_category {
        update = update.col_expr(P::TemplateCategory, Expr::value(category.clone()));
    }
    update.filter(P::Id.eq(id)).exec(&orm(db)).await?;
    Ok(())
}

/// Who each deck of `ids` is published to (`workspace` or `public`).
pub(crate) async fn publication_access(
    db: &PgPool,
    ids: &[String],
) -> Result<HashMap<String, String>, DbErr> {
    use presentation_publications::Column as P;
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<(String, String)> = presentation_publications::Entity::find()
        .select_only()
        .columns([P::PresentationId, P::Access])
        .filter(P::PresentationId.is_in(ids))
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows.into_iter().collect())
}

/// The workspace's default brand kit as `BrandKit` in the API client, for a
/// new deck's theme.
pub(crate) async fn default_brand_kit(db: &PgPool) -> Result<Option<Value>, DbErr> {
    let row = brand_kits::Entity::find()
        .filter(brand_kits::Column::IsDefault.eq(true))
        .order_by_desc(brand_kits::Column::UpdatedAt)
        .one(&orm(db))
        .await?;
    Ok(row.map(|kit| {
        json!({
            "id": kit.id,
            "name": kit.name,
            "logos": kit.logos,
            "colors": kit.colors,
            "fonts": kit.fonts,
            "isDefault": kit.is_default,
            "updatedAt": iso(kit.updated_at),
        })
    }))
}

/// Display name and picture of a workspace member.
pub(crate) async fn member_profile(
    db: &PgPool,
    master: Option<&PgPool>,
    user_id: &str,
) -> Result<(Option<String>, Option<String>), DbErr> {
    use workspace_members::Column;
    let row: Option<(Option<String>, Option<String>)> = workspace_members::Entity::find()
        .select_only()
        .columns([Column::Name, Column::Email])
        .filter(Column::UserId.eq(user_id))
        .filter(Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await?;
    let (name, email) = row.unwrap_or_default();
    let name = name
        .filter(|name| !name.is_empty())
        .or(email.filter(|email| !email.is_empty()));
    // The avatar is the account picture, not the member row's copy.
    let picture = weldsuite_db::load_account_picture(master, user_id).await;
    Ok((name, picture))
}

// ── versions ────────────────────────────────────────────────────────────────

/// A version as `PresentationVersion` in the API client.
pub(crate) fn to_version(row: &presentation_versions::Model) -> Value {
    json!({
        "id": row.id,
        "presentationId": row.presentation_id,
        "revision": row.revision,
        "name": row.name,
        "size": row.size,
        "createdAt": iso(row.created_at),
        "createdById": row.created_by_id,
    })
}

/// What a `presentation_version` entity event carries.
pub(crate) fn version_event_data(row: &presentation_versions::Model) -> Value {
    json!({
        "id": row.id,
        "presentationId": row.presentation_id,
        "name": row.name,
        "revision": row.revision,
        "createdById": row.created_by_id,
    })
}

/// A version of a deck.
pub(crate) async fn get_version(
    db: &PgPool,
    presentation_id: &str,
    version_id: &str,
) -> Result<Option<presentation_versions::Model>, DbErr> {
    presentation_versions::Entity::find()
        .filter(presentation_versions::Column::PresentationId.eq(presentation_id))
        .filter(presentation_versions::Column::Id.eq(version_id))
        .one(&orm(db))
        .await
}

/// A new version row.
pub(crate) struct NewVersion<'a> {
    pub(crate) id: &'a str,
    pub(crate) presentation_id: &'a str,
    pub(crate) revision: i32,
    pub(crate) name: Option<&'a str>,
    pub(crate) snapshot_key: &'a str,
    pub(crate) size: i32,
    pub(crate) created_by_id: &'a str,
}

pub(crate) async fn insert_version(
    db: &PgPool,
    version: &NewVersion<'_>,
    now: PrimitiveDateTime,
) -> Result<presentation_versions::Model, DbErr> {
    presentation_versions::Entity::insert(presentation_versions::ActiveModel {
        id: Set(version.id.to_owned()),
        created_at: Set(now),
        presentation_id: Set(version.presentation_id.to_owned()),
        revision: Set(version.revision),
        name: Set(version.name.map(str::to_owned)),
        snapshot_key: Set(version.snapshot_key.to_owned()),
        size: Set(version.size),
        created_by_id: Set(Some(version.created_by_id.to_owned())),
    })
    .exec_with_returning(&orm(db))
    .await
}

/// A page of a deck's versions, newest first, after the version `after`; one
/// more than `limit` so the caller can tell whether there is a next page.
pub(crate) async fn list_versions(
    db: &PgPool,
    presentation_id: &str,
    limit: i64,
    after: Option<&presentation_versions::Model>,
    shown: Option<Expr>,
) -> Result<Vec<presentation_versions::Model>, DbErr> {
    use presentation_versions::Column;
    let mut query = presentation_versions::Entity::find().filter(
        Condition::all()
            .add(Column::PresentationId.eq(presentation_id))
            .add_option(shown),
    );
    if let Some(last) = after {
        query = query.filter(
            Condition::any()
                .add(Column::CreatedAt.lt(last.created_at))
                .add(
                    Condition::all()
                        .add(Column::CreatedAt.eq(last.created_at))
                        .add(Column::Id.lt(last.id.clone())),
                ),
        );
    }
    query
        .order_by_desc(Column::CreatedAt)
        .order_by_desc(Column::Id)
        .limit(rows_of(limit.saturating_add(1)))
        .all(&orm(db))
        .await
}

pub(crate) async fn count_versions(
    db: &PgPool,
    presentation_id: &str,
    shown: Option<Expr>,
) -> Result<i64, DbErr> {
    let count = presentation_versions::Entity::find()
        .filter(
            Condition::all()
                .add(presentation_versions::Column::PresentationId.eq(presentation_id))
                .add_option(shown),
        )
        .count(&orm(db))
        .await?;
    Ok(count_of(count))
}

/// Renames a version.
pub(crate) async fn rename_version(
    db: &PgPool,
    presentation_id: &str,
    version_id: &str,
    name: &str,
) -> Result<Option<presentation_versions::Model>, DbErr> {
    let rows = presentation_versions::Entity::update_many()
        .col_expr(presentation_versions::Column::Name, Expr::value(name))
        .filter(presentation_versions::Column::PresentationId.eq(presentation_id))
        .filter(presentation_versions::Column::Id.eq(version_id))
        .exec_with_returning(&orm(db))
        .await?;
    Ok(rows.into_iter().next())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_follow_the_interface() {
        assert_eq!(
            snapshot_key_for("ws_1", "prs_1"),
            "workspaces/ws_1/presentations/prs_1/presentation.json.gz"
        );
        assert_eq!(
            version_key_for(
                "workspaces/ws_1/presentations/prs_1/presentation.json.gz",
                "prsv_2"
            ),
            "workspaces/ws_1/presentations/prs_1/versions/prsv_2.json.gz"
        );
        assert_eq!(version_key_for("plain", "v"), "versions/v.json.gz");
        assert_eq!(room_name("ws_1", "prs_1"), "ws_1:prs_1");
    }

    fn record(thumbnail: Option<&str>) -> DeckRecord {
        DeckRecord {
            id: "prs_1".into(),
            file_id: "fil_1".into(),
            name: "Pitch".into(),
            folder_id: None,
            created_at: "2026-12-01T10:00:00.000Z".into(),
            updated_at: "2026-12-02T10:00:00.000Z".into(),
            created_by_id: Some("user_1".into()),
            updated_by_id: None,
            revision: 3,
            snapshot_key: None,
            thumbnail_key: thumbnail.map(str::to_owned),
            is_template: true,
            template_category: Some("pitch".into()),
            file: DriveFileRef {
                id: "fil_1".into(),
                uploaded_by_id: Some("user_1".into()),
                folder_id: None,
                general_access: DriveGeneralAccess::parse("restricted"),
                entity_type: None,
            },
        }
    }

    #[test]
    fn the_summary_has_the_contract_shape() {
        let deck = record(Some("workspaces/ws_1/presentations/prs_1/thumbnail.svg"));
        let summary = deck.summary(DriveRole::Editor, true, Some("workspace"));
        let keys: Vec<&str> = summary
            .as_object()
            .expect("object")
            .keys()
            .map(String::as_str)
            .collect();
        for key in [
            "id",
            "fileId",
            "name",
            "folderId",
            "createdAt",
            "updatedAt",
            "createdById",
            "updatedById",
            "revision",
            "isTemplate",
            "templateCategory",
            "hasThumbnail",
            "role",
            "canEdit",
            "publication",
        ] {
            assert!(keys.contains(&key), "{key}");
        }
        assert_eq!(keys.len(), 15);
        assert_eq!(summary["role"], "editor");
        assert_eq!(summary["canEdit"], true);
        assert_eq!(summary["hasThumbnail"], true);
        assert_eq!(summary["publication"], "workspace");
        // A viewer cannot edit even with the permission; no thumbnail yet.
        let viewer = record(None).summary(DriveRole::Viewer, true, None);
        assert_eq!(viewer["canEdit"], false);
        assert_eq!(viewer["hasThumbnail"], false);
        assert!(viewer["publication"].is_null());
    }

    #[test]
    fn a_deck_without_a_key_checkpoints_to_the_default_one() {
        let deck = record(None);
        assert_eq!(
            deck.snapshot_key_in("ws_1"),
            "workspaces/ws_1/presentations/prs_1/presentation.json.gz"
        );
        let meta = deck.room_meta("ws_1");
        assert_eq!(meta["workspaceId"], "ws_1");
        assert_eq!(meta["presentationId"], "prs_1");
    }
}
