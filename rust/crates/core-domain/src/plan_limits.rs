//! Plan limits (`@weldsuite/core-domain/plan-limits`): what a workspace's
//! plan allows, read from a small table per feature instead of one meter per
//! feature. A module keeps a table from plan slug to limit (`None` =
//! unlimited) and asks [`plan_limit`]; WeldForms' is its monthly response
//! quota.

use sea_orm::prelude::BigDecimal;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, FromQueryResult, QueryFilter, QuerySelect, Select};
use serde_json::Value;
use time::{Date, Month, OffsetDateTime, Time};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::master::{plans, workspaces};

use crate::plan_terms::{Audience, PlanTerms, workspace_audience};

/// `plans.slug` of the free plan of private people. A row of its own, so that
/// Free for work keeps its own allowances.
pub const PERSONAL_FREE_SLUG: &str = "personal-free";

/// The plans that cost nothing and are never checked out.
pub const FREE_SLUGS: [&str; 2] = ["free", PERSONAL_FREE_SLUG];

/// The plan a workspace is on (`WorkspacePlan`).
#[derive(Debug, Clone, PartialEq)]
pub struct WorkspacePlan {
    /// `plans.id`; `None` for a workspace on no plan at all.
    pub id: Option<String>,
    /// `plans.slug` (`free`, `starter`, …); `None` without a plan.
    pub slug: Option<String>,
    pub name: String,
    pub features: Value,
    /// Charges a price (monthly or per user): paid plans are never held to
    /// the free tier's numbers.
    pub paid: bool,
    /// The plan may switch off WeldSuite branding (`plans.remove_branding`).
    pub remove_branding: bool,
}

impl WorkspacePlan {
    /// `NO_PLAN`: no plan and no default plan.
    pub fn none() -> Self {
        Self {
            id: None,
            slug: None,
            name: "Free".to_owned(),
            features: Value::Object(serde_json::Map::new()),
            paid: false,
            remove_branding: false,
        }
    }
}

impl WorkspacePlan {
    /// A plan for private people (`audience: personal`): its allowances and
    /// counts are enforced whatever the install does for plans for work.
    pub fn is_private(&self) -> bool {
        self.slug.as_deref() == Some(PERSONAL_FREE_SLUG)
            || PlanTerms::from_features(Some(&self.features)).audience == Audience::Personal
    }

    /// The active members an unpaid plan's per-seat values are pooled over.
    /// One on the free plan of private people: a duo or a family that ended
    /// up there keeps its members, who share one person's allowance.
    pub fn pooled_members(&self, active_members: i64) -> i64 {
        if self.slug.as_deref() == Some(PERSONAL_FREE_SLUG) {
            1
        } else {
            active_members
        }
    }
}

/// A module's limit per plan slug; `None` = unlimited.
pub type PlanLimitTable = [(&'static str, Option<i64>)];

/// The `plans` columns a [`WorkspacePlan`] is read from.
#[derive(Debug, FromQueryResult)]
struct PlanRow {
    id: String,
    slug: String,
    name: String,
    features: Option<Value>,
    price_monthly: Option<BigDecimal>,
    price_per_user: Option<BigDecimal>,
    remove_branding: Option<bool>,
}

fn plan_rows() -> Select<plans::Entity> {
    plans::Entity::find().select_only().columns([
        plans::Column::Id,
        plans::Column::Slug,
        plans::Column::Name,
        plans::Column::Features,
        plans::Column::PriceMonthly,
        plans::Column::PricePerUser,
        plans::Column::RemoveBranding,
    ])
}

/// `Number(price) > 0`, with a missing price as 0.
fn charges(price: Option<&BigDecimal>) -> bool {
    use sea_orm::sea_query::prelude::bigdecimal::Signed as _;

    price.is_some_and(BigDecimal::is_positive)
}

fn to_plan(row: PlanRow) -> WorkspacePlan {
    WorkspacePlan {
        paid: charges(row.price_monthly.as_ref()) || charges(row.price_per_user.as_ref()),
        id: Some(row.id),
        slug: Some(row.slug),
        name: row.name,
        features: row
            .features
            .unwrap_or_else(|| Value::Object(serde_json::Map::new())),
        remove_branding: row.remove_branding == Some(true),
    }
}

/// `loadWorkspacePlan(master, workspaceId)`: the plan a workspace
/// (`workspaces.id`) is on: its own, else the default plan, else none.
pub async fn load_workspace_plan(
    master: &PgPool,
    workspace_id: &str,
) -> Result<WorkspacePlan, DbErr> {
    let db = orm(master);
    let plan_id: Option<Option<String>> = workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::PlanId)
        .filter(workspaces::Column::Id.eq(workspace_id))
        .into_tuple()
        .one(&db)
        .await?;
    if let Some(plan_id) = plan_id.flatten() {
        let own = plan_rows()
            .filter(plans::Column::Id.eq(plan_id))
            .into_model::<PlanRow>()
            .one(&db)
            .await?;
        if let Some(own) = own {
            return Ok(to_plan(own));
        }
    }
    let fallback = plan_rows()
        .filter(plans::Column::IsDefault.eq(true))
        .into_model::<PlanRow>()
        .one(&db)
        .await?;
    Ok(fallback.map_or_else(WorkspacePlan::none, to_plan))
}

/// Whether a workspace (`workspaces.id`) is one of private people: it signed
/// up for private use, or its plan is for private people
/// ([`workspace_audience`]). Any other workspace is for work.
pub async fn is_private_workspace(master: &PgPool, workspace_id: &str) -> Result<bool, DbErr> {
    let db = orm(master);
    let row: Option<(Option<String>, Option<String>)> = workspaces::Entity::find()
        .select_only()
        .columns([workspaces::Column::PlanId, workspaces::Column::Audience])
        .filter(workspaces::Column::Id.eq(workspace_id))
        .into_tuple()
        .one(&db)
        .await?;
    let Some((plan_id, stated)) = row else {
        return Ok(false);
    };
    let plan = match plan_id {
        Some(plan_id) => {
            plan_rows()
                .filter(plans::Column::Id.eq(plan_id))
                .into_model::<PlanRow>()
                .one(&db)
                .await?
        }
        None => None,
    };
    let audience = workspace_audience(
        stated.as_deref().and_then(Audience::parse),
        plan.map(|plan| PlanTerms::from_features(plan.features.as_ref()).audience),
    );
    Ok(audience == Audience::Personal)
}

/// `planLimit(table, plan)`: a slug in the table wins; a plan the table does
/// not list is unlimited when it is paid, and gets the `free` row otherwise.
pub fn plan_limit(table: &PlanLimitTable, plan: &WorkspacePlan) -> Option<i64> {
    let row = |slug: &str| table.iter().find(|(key, _)| *key == slug).map(|(_, v)| *v);
    if let Some(limit) = plan.slug.as_deref().and_then(row) {
        return limit;
    }
    if plan.paid {
        return None;
    }
    row("free").flatten()
}

/// `utcMonthRange(now)`: the UTC calendar month containing `now`, `[start, end)`.
pub fn utc_month_range(now: OffsetDateTime) -> (OffsetDateTime, OffsetDateTime) {
    let now = now.to_offset(time::UtcOffset::UTC);
    let first = |year: i32, month: Month| {
        Date::from_calendar_date(year, month, 1)
            .map_or(now, |date| date.with_time(Time::MIDNIGHT).assume_utc())
    };
    let start = first(now.year(), now.month());
    let (year, month) = match now.month() {
        Month::December => (now.year() + 1, Month::January),
        month => (now.year(), month.next()),
    };
    (start, first(year, month))
}

#[cfg(test)]
mod tests {
    use super::*;

    const QUOTAS: &PlanLimitTable = &[
        ("free", Some(100)),
        ("starter", Some(1_000)),
        ("pro", Some(10_000)),
        ("business", None),
    ];

    fn plan(slug: Option<&str>, paid: bool) -> WorkspacePlan {
        WorkspacePlan {
            slug: slug.map(str::to_owned),
            paid,
            ..WorkspacePlan::none()
        }
    }

    #[test]
    fn limits_follow_plan_limit() {
        assert_eq!(plan_limit(QUOTAS, &plan(Some("pro"), true)), Some(10_000));
        assert_eq!(plan_limit(QUOTAS, &plan(Some("business"), true)), None);
        assert_eq!(plan_limit(QUOTAS, &plan(Some("custom"), true)), None);
        assert_eq!(plan_limit(QUOTAS, &plan(Some("custom"), false)), Some(100));
        assert_eq!(plan_limit(QUOTAS, &plan(None, false)), Some(100));
    }

    #[test]
    fn a_family_on_free_shares_one_persons_allowance() {
        assert_eq!(plan(Some(PERSONAL_FREE_SLUG), false).pooled_members(6), 1);
        assert_eq!(plan(Some("free"), false).pooled_members(2), 2);
    }

    #[test]
    fn a_plan_is_private_by_its_audience() {
        let mut family = plan(Some("family"), true);
        assert!(!family.is_private());
        family.features = serde_json::json!({ "audience": "personal" });
        assert!(family.is_private());
        assert!(plan(Some(PERSONAL_FREE_SLUG), false).is_private());
        assert!(!plan(Some("free"), false).is_private());
        assert!(!plan(None, false).is_private());
    }

    fn utc(year: i32, month: Month, day: u8, hour: u8) -> OffsetDateTime {
        Date::from_calendar_date(year, month, day)
            .expect("a date")
            .with_hms(hour, 0, 0)
            .expect("a time")
            .assume_utc()
    }

    #[test]
    fn month_ranges_are_utc_calendar_months() {
        let (start, end) = utc_month_range(utc(2026, Month::December, 15, 10));
        assert_eq!(start, utc(2026, Month::December, 1, 0));
        assert_eq!(end, utc(2027, Month::January, 1, 0));
    }
}
