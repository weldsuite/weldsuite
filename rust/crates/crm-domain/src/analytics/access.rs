//! Which deals, leads and activities a CRM list or number counts: the live
//! ones, and only the caller's own without the type's `scope:all`
//! (`opportunities:scope:all`, `leads:scope:all`, `activities:scope:all`).
//! A deal and a lead are the owner's (`owner_id`), an activity its
//! assignee's (`assigned_to_id`).
//!
//! The list endpoints (`/api/opportunities`, `/api/activities`) start their
//! conditions with [`deals`] and [`activities`]; the metrics use
//! [`visible`]. One rule for both, so a number can't count a record its
//! list doesn't show (plans/app-analytics.md, "Numbers follow access").
//! `/api/leads` keeps the order of the TypeScript worker's conditions
//! (its count drops one when a cursor is missing), so its rule is written
//! there; `tests/analytics.rs` in the CRM module holds the two against each
//! other.

use sea_orm::{ColumnTrait, Condition};
use weldsuite_analytics::RowAccess;
use weldsuite_schema::tenant::{crm_activities, crm_leads, crm_opportunities};

use super::Records;

/// The live deals; only `owner`'s when one is given.
pub fn deals(owner: Option<&str>) -> Condition {
    let mut condition = Condition::all().add(crm_opportunities::Column::DeletedAt.is_null());
    if let Some(owner) = owner {
        condition = condition.add(crm_opportunities::Column::OwnerId.eq(owner));
    }
    condition
}

/// The live leads; only `owner`'s when one is given.
pub fn leads(owner: Option<&str>) -> Condition {
    let mut condition = Condition::all().add(crm_leads::Column::DeletedAt.is_null());
    if let Some(owner) = owner {
        condition = condition.add(crm_leads::Column::OwnerId.eq(owner));
    }
    condition
}

/// The live activities; only those assigned to `assignee` when one is given.
pub fn activities(assignee: Option<&str>) -> Condition {
    let mut condition = Condition::all().add(crm_activities::Column::DeletedAt.is_null());
    if let Some(assignee) = assignee {
        condition = condition.add(crm_activities::Column::AssignedToId.eq(assignee));
    }
    condition
}

/// The `records` that `rows` sees; `None` when it sees none.
pub fn visible(records: Records, rows: &RowAccess) -> Option<Condition> {
    let owner = match rows {
        RowAccess::All => None,
        RowAccess::OwnedBy(user) => Some(user.as_str()),
        RowAccess::Within(ids) if ids.is_empty() => return None,
        RowAccess::Within(ids) => {
            // Several owners: the live records of any of them.
            let ids = ids.iter().map(String::as_str);
            let (live, column) = match records {
                Records::Deals => (deals(None), crm_opportunities::Column::OwnerId.is_in(ids)),
                Records::Leads => (leads(None), crm_leads::Column::OwnerId.is_in(ids)),
                Records::Activities => (
                    activities(None),
                    crm_activities::Column::AssignedToId.is_in(ids),
                ),
            };
            return Some(live.add(column));
        }
        RowAccess::Nothing => return None,
    };
    Some(match records {
        Records::Deals => deals(owner),
        Records::Leads => leads(owner),
        Records::Activities => activities(owner),
    })
}

#[cfg(test)]
mod tests {
    use sea_orm::{EntityTrait, QueryFilter, QueryTrait};

    use super::*;

    fn sql(records: Records, rows: &RowAccess) -> Option<String> {
        let condition = visible(records, rows)?;
        let statement = match records {
            Records::Deals => crm_opportunities::Entity::find()
                .filter(condition)
                .build(sea_orm::DatabaseBackend::Postgres),
            Records::Leads => crm_leads::Entity::find()
                .filter(condition)
                .build(sea_orm::DatabaseBackend::Postgres),
            Records::Activities => crm_activities::Entity::find()
                .filter(condition)
                .build(sea_orm::DatabaseBackend::Postgres),
        };
        let text = statement.to_string();
        Some(text[text.find(" WHERE ").unwrap_or(0)..].to_owned())
    }

    #[test]
    fn owners_see_their_own_and_scope_all_sees_every_live_row() {
        let own = RowAccess::OwnedBy("usr_1".to_owned());
        assert_eq!(
            sql(Records::Deals, &own).as_deref(),
            Some(
                r#" WHERE "crm_opportunities"."deleted_at" IS NULL AND "crm_opportunities"."owner_id" = 'usr_1'"#
            )
        );
        assert_eq!(
            sql(Records::Activities, &own).as_deref(),
            Some(
                r#" WHERE "crm_activities"."deleted_at" IS NULL AND "crm_activities"."assigned_to_id" = 'usr_1'"#
            )
        );
        assert_eq!(
            sql(Records::Leads, &RowAccess::All).as_deref(),
            Some(r#" WHERE "crm_leads"."deleted_at" IS NULL"#)
        );
        assert_eq!(sql(Records::Leads, &RowAccess::Nothing), None);
        let two = RowAccess::Within(["usr_1".to_owned(), "usr_2".to_owned()].into());
        assert!(
            sql(Records::Deals, &two)
                .is_some_and(|sql| sql.contains(r#""owner_id" IN ('usr_1', 'usr_2')"#))
        );
    }
}
