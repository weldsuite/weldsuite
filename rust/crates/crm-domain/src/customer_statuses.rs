//! The workspace's customer statuses (`crm_customer_statuses`), the statuses
//! a company or person can have.
//!
//! Every workspace starts with five built-in ones (prospect, active, inactive,
//! churned, blacklisted). They are rows like the workspace's own, added the
//! first time anything reads the statuses, so a workspace can rename,
//! recolour, reorder and delete them. Only their slug is fixed: records store
//! the slug, and the client translates a built-in's name while nobody has
//! renamed it.

use sea_orm::sea_query::OnConflict;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_schema::tenant::crm_customer_statuses::{self as statuses, Column};

/// A status every workspace starts with.
pub struct BuiltInStatus {
    pub slug: &'static str,
    /// Its name in English, until the workspace renames it.
    pub name: &'static str,
    pub color: &'static str,
    /// Below zero, so the built-ins come before the statuses a workspace
    /// added before they were rows (those start at 0).
    pub sort_order: i32,
}

/// The five built-in statuses, in their starting order.
pub const BUILT_IN_STATUSES: [BuiltInStatus; 5] = [
    BuiltInStatus {
        slug: "prospect",
        name: "Prospect",
        color: "blue",
        sort_order: -5,
    },
    BuiltInStatus {
        slug: "active",
        name: "Active",
        color: "green",
        sort_order: -4,
    },
    BuiltInStatus {
        slug: "inactive",
        name: "Inactive",
        color: "gray",
        sort_order: -3,
    },
    BuiltInStatus {
        slug: "churned",
        name: "Churned",
        color: "red",
        sort_order: -2,
    },
    BuiltInStatus {
        slug: "blacklisted",
        name: "Blacklisted",
        color: "zinc",
        sort_order: -1,
    },
];

/// What a new company gets when the workspace has deleted every status.
pub const FALLBACK_STATUS: &str = "prospect";

/// Whether `slug` is a built-in status's slug, which can't be changed.
#[must_use]
pub fn is_built_in(slug: &str) -> bool {
    BUILT_IN_STATUSES.iter().any(|status| status.slug == slug)
}

/// A built-in status's row id. It is fixed, so two requests adding the
/// built-ins at once add them once.
#[must_use]
pub fn built_in_id(slug: &str) -> String {
    format!("ccst_{slug}")
}

/// Add the built-in statuses the workspace has never had. A deleted one
/// keeps its row, so it stays deleted.
///
/// # Errors
///
/// A database failure.
pub async fn ensure_built_ins(db: &PgPool) -> Result<(), DbErr> {
    let ids: Vec<String> = BUILT_IN_STATUSES
        .iter()
        .map(|status| built_in_id(status.slug))
        .collect();
    let present: Vec<String> = statuses::Entity::find()
        .select_only()
        .column(Column::Id)
        .filter(Column::Id.is_in(ids.clone()))
        .into_tuple()
        .all(&orm(db))
        .await?;
    if present.len() == ids.len() {
        return Ok(());
    }
    let now = utc_now();
    let missing: Vec<statuses::ActiveModel> = BUILT_IN_STATUSES
        .iter()
        .filter(|status| !present.contains(&built_in_id(status.slug)))
        .map(|status| statuses::ActiveModel {
            id: Set(built_in_id(status.slug)),
            name: Set(status.name.to_owned()),
            slug: Set(status.slug.to_owned()),
            color: Set(status.color.to_owned()),
            sort_order: Set(status.sort_order),
            created_at: Set(now),
            updated_at: Set(now),
            deleted_at: Set(None),
        })
        .collect();
    statuses::Entity::insert_many(missing)
        .on_conflict(OnConflict::new().do_nothing().to_owned())
        .exec_without_returning(&orm(db))
        .await?;
    Ok(())
}

/// The status a new company gets when none is given: the workspace's first
/// status, in the order of Settings → Apps → WeldCRM.
///
/// # Errors
///
/// A database failure.
pub async fn default_status(db: &PgPool) -> Result<String, DbErr> {
    ensure_built_ins(db).await?;
    let first: Option<String> = statuses::Entity::find()
        .select_only()
        .column(Column::Slug)
        .filter(Column::DeletedAt.is_null())
        .order_by_asc(Column::SortOrder)
        .order_by_asc(Column::Name)
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(first.unwrap_or_else(|| FALLBACK_STATUS.to_owned()))
}

/// `wanted` while it is one of the workspace's statuses, else the
/// workspace's default status: for the writes that pick a built-in on their
/// own (a WeldBooks contact is `active`), which the workspace may have
/// deleted.
///
/// # Errors
///
/// A database failure.
pub async fn status_or_default(db: &PgPool, wanted: &str) -> Result<String, DbErr> {
    ensure_built_ins(db).await?;
    let live: Option<String> = statuses::Entity::find()
        .select_only()
        .column(Column::Id)
        .filter(Column::Slug.eq(wanted))
        .filter(Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await?;
    if live.is_some() {
        Ok(wanted.to_owned())
    } else {
        default_status(db).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn built_ins_have_valid_fixed_ids() {
        for status in &BUILT_IN_STATUSES {
            assert!(is_built_in(status.slug));
            // `id` and `slug` are varchar(30).
            assert!(built_in_id(status.slug).len() <= 30);
        }
        assert!(!is_built_in("on_hold"));
        assert_eq!(built_in_id("prospect"), "ccst_prospect");
    }

    #[test]
    fn built_ins_come_first_in_their_order() {
        let orders: Vec<i32> = BUILT_IN_STATUSES.iter().map(|s| s.sort_order).collect();
        assert!(orders.windows(2).all(|pair| pair[0] < pair[1]));
        assert!(orders.iter().all(|order| *order < 0));
        assert_eq!(BUILT_IN_STATUSES[0].slug, FALLBACK_STATUS);
    }
}
