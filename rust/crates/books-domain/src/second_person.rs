//! Who gives the second yes to a large payment.

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use weldsuite_db::{PgPool, orm};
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

/// The people asked for the second yes: who the entity named for purchases,
/// else the owners and admins; never the maker. Empty: nobody else can say yes.
///
/// # Errors
///
/// The database's.
pub async fn asked(db: &PgPool, entity_id: &str, maker: &str) -> Result<Vec<String>, DbErr> {
    let settings = AssistantSettings::of(entity_settings::load(db, entity_id).await?.as_ref());
    let mut people = settings.asked(Area::Purchases).to_vec();
    people.retain(|user| user != maker);
    if people.is_empty() {
        people = managers(db).await?;
        people.retain(|user| user != maker);
    }
    people.dedup();
    Ok(people)
}
