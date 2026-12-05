//! The master registry of join codes and publication links
//! (`presentation_links`): a public route resolves a code or a token to its
//! workspace here, without opening a tenant database. Only hashes are stored.

use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter};
use time::OffsetDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::generate_id;
use weldsuite_schema::master::presentation_links as links;

/// What to register.
pub(crate) struct NewLink<'a> {
    pub kind: &'a str,
    pub token_hash: String,
    pub workspace_id: &'a str,
    pub presentation_id: &'a str,
    pub show_id: Option<&'a str>,
    pub snapshot_key: Option<String>,
    pub access: &'a str,
    pub password_hash: Option<String>,
    pub expires_at: Option<OffsetDateTime>,
}

/// Registers a link, or revives and updates the one with this hash.
pub(crate) async fn upsert(master: &PgPool, link: NewLink<'_>) -> Result<(), DbErr> {
    use links::Column as C;
    links::Entity::insert(links::ActiveModel {
        id: Set(generate_id("plk")),
        kind: Set(link.kind.to_owned()),
        token_hash: Set(link.token_hash),
        workspace_id: Set(link.workspace_id.to_owned()),
        presentation_id: Set(link.presentation_id.to_owned()),
        show_id: Set(link.show_id.map(str::to_owned)),
        snapshot_key: Set(link.snapshot_key),
        access: Set(link.access.to_owned()),
        password_hash: Set(link.password_hash),
        expires_at: Set(link.expires_at),
        revoked_at: Set(None),
        ..Default::default()
    })
    .on_conflict(
        OnConflict::column(C::TokenHash)
            .update_columns([
                C::SnapshotKey,
                C::Access,
                C::PasswordHash,
                C::ExpiresAt,
                C::RevokedAt,
            ])
            .to_owned(),
    )
    .exec_without_returning(&orm(master))
    .await?;
    Ok(())
}

/// The link with this hash.
pub(crate) async fn find(master: &PgPool, token_hash: &str) -> Result<Option<links::Model>, DbErr> {
    links::Entity::find()
        .filter(links::Column::TokenHash.eq(token_hash))
        .one(&orm(master))
        .await
}

/// Revokes a deck's links of `kind` (all kinds for `None`) at once.
pub(crate) async fn revoke_for_deck(
    master: &PgPool,
    workspace_id: &str,
    presentation_id: &str,
    kind: Option<&str>,
) -> Result<(), DbErr> {
    use links::Column as C;
    let mut update = links::Entity::update_many()
        .col_expr(C::RevokedAt, Expr::current_timestamp())
        .filter(C::WorkspaceId.eq(workspace_id))
        .filter(C::PresentationId.eq(presentation_id))
        .filter(C::RevokedAt.is_null());
    if let Some(kind) = kind {
        update = update.filter(C::Kind.eq(kind));
    }
    update.exec(&orm(master)).await?;
    Ok(())
}

/// Revokes every public publication link of a workspace (the policy turned
/// public links off).
pub(crate) async fn revoke_public_publications(
    master: &PgPool,
    workspace_id: &str,
) -> Result<(), DbErr> {
    use links::Column as C;
    links::Entity::update_many()
        .col_expr(C::RevokedAt, Expr::current_timestamp())
        .filter(C::WorkspaceId.eq(workspace_id))
        .filter(C::Kind.eq("publication"))
        .filter(C::RevokedAt.is_null())
        .exec(&orm(master))
        .await?;
    Ok(())
}

/// Revokes a show's join code.
pub(crate) async fn revoke_show(master: &PgPool, show_id: &str) -> Result<(), DbErr> {
    use links::Column as C;
    links::Entity::update_many()
        .col_expr(C::RevokedAt, Expr::current_timestamp())
        .filter(C::ShowId.eq(show_id))
        .filter(C::RevokedAt.is_null())
        .exec(&orm(master))
        .await?;
    Ok(())
}

/// Moves a link's expiry (a show's code lives 12 hours after its last move).
pub(crate) async fn set_expiry(
    master: &PgPool,
    token_hash: &str,
    expires_at: OffsetDateTime,
) -> Result<(), DbErr> {
    use links::Column as C;
    links::Entity::update_many()
        .col_expr(C::ExpiresAt, Expr::value(expires_at))
        .filter(C::TokenHash.eq(token_hash))
        .exec(&orm(master))
        .await?;
    Ok(())
}

/// Deletes the links that expired or were revoked a day ago. Master only:
/// it never opens a tenant database. Returns how many it deleted.
///
/// # Errors
///
/// When the query fails.
pub async fn cleanup_links(master: &PgPool) -> Result<u64, DbErr> {
    use links::Column as C;
    let cutoff = OffsetDateTime::now_utc() - time::Duration::days(1);
    let deleted = links::Entity::delete_many()
        .filter(
            sea_orm::Condition::any()
                .add(C::ExpiresAt.lt(cutoff))
                .add(C::RevokedAt.lt(cutoff)),
        )
        .exec(&orm(master))
        .await?;
    Ok(deleted.rows_affected)
}
