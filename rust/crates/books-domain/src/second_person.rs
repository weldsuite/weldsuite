//! Who gives the second yes to a large payment.

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use weldsuite_db::TenantPermissionQueries;
use weldsuite_db::{PgPool, orm};
use weldsuite_legal_entities::{can_see_entity, load_entity_access, permissions_in_entity};
use weldsuite_permissions::{has_app_permission, resolve_effective_permissions};
use weldsuite_schema::tenant::workspace_members;

use crate::assistant::{Area, AssistantSettings};
use crate::entity_settings;

/// The active owners and admins.
async fn managers(db: &PgPool) -> Result<Vec<String>, DbErr> {
    use workspace_members::Column;
    workspace_members::Entity::find()
        .select_only()
        .column(Column::UserId)
        .filter(Column::Role.is_in(["OWNER", "ADMIN"]))
        .filter(Column::Status.eq("ACTIVE"))
        .filter(Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(db))
        .await
}

/// Those of `people` who can say yes for this entity: active, let into it and
/// with the permission the yes takes.
async fn who_can(db: &PgPool, entity_id: &str, people: Vec<String>) -> Result<Vec<String>, DbErr> {
    let queries = TenantPermissionQueries::new(db.clone());
    let mut able = Vec::new();
    for user in people {
        let workspace = resolve_effective_permissions(&queries, &user).await?;
        let access = load_entity_access(db, &user, workspace).await?;
        if can_see_entity(&access, Some(entity_id))
            && has_app_permission(
                &permissions_in_entity(db, &access, entity_id).await?,
                "banking:manage",
                Some("weldbooks"),
            )
        {
            able.push(user);
        }
    }
    Ok(able)
}

/// The people asked for the second yes: who the entity named for purchases,
/// else the owners and admins; never the maker, nor who may not approve a payment. Empty: nobody else can say yes.
///
/// # Errors
///
/// The database's.
pub async fn asked(db: &PgPool, entity_id: &str, maker: &str) -> Result<Vec<String>, DbErr> {
    let settings = AssistantSettings::of(entity_settings::load(db, entity_id).await?.as_ref());
    let mut people = settings.asked(Area::Purchases).to_vec();
    people.retain(|user| user != maker);
    people.dedup();
    let able = who_can(db, entity_id, people).await?;
    if !able.is_empty() {
        return Ok(able);
    }
    let mut people = managers(db).await?;
    people.retain(|user| user != maker);
    who_can(db, entity_id, people).await
}
