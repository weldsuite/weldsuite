//! The `campaign_emails` monthly allowance and its usage (ADR BOUND-003).
//!
//! The allowance comes from the plan catalogue (`rust/catalogs/plan-limits.json`,
//! meter `campaign_emails`). Until the meter engine counts usage, the month's
//! count is the sends WeldBound handed to the MTA this month
//! (`bound_sends.submitted_at`), as WeldForms counts its responses. Free
//! stops at the allowance; a paid plan goes over it once the engine charges
//! tokens, so nothing stops a paid plan here. Test sends and double opt-in
//! mails are not counted (they are not `bound_sends`).

use sea_orm::{ColumnTrait, DbErr, EntityTrait, PaginatorTrait, QueryFilter, QuerySelect};
use serde::Serialize;
use time::OffsetDateTime;
use weldsuite_core_domain::plan_catalogue::{PastAllowance, load_plan_allowances, pooled_seats};
use weldsuite_core_domain::plan_limits::utc_month_range;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::master::enums::MembershipStatus;
use weldsuite_schema::master::{user_workspaces, workspaces};
use weldsuite_schema::tenant::bound_sends;

/// The meter's key in the plan catalogue.
pub const METER: &str = "campaign_emails";

/// What a workspace may send this month.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Allowance {
    /// The plan's emails a month; `None` is unlimited.
    pub monthly: Option<i64>,
    /// Whether the plan refuses past the allowance (Free) rather than
    /// charging for more.
    pub stops: bool,
}

impl Allowance {
    /// No limit.
    pub const UNLIMITED: Self = Self {
        monthly: None,
        stops: false,
    };

    /// Emails that may still go out this month given `used`; `None` is
    /// unlimited. Past the allowance on a plan that pays for more is
    /// unlimited too.
    #[must_use]
    pub fn remaining(&self, used: i64) -> Option<i64> {
        match (self.monthly, self.stops) {
            (Some(monthly), true) => Some((monthly - used).max(0)),
            _ => None,
        }
    }
}

/// The workspace's allowance from its plan.
///
/// # Errors
/// The master database failed.
pub async fn allowance(master: &PgPool, workspace_id: &str) -> Result<Allowance, DbErr> {
    let (plan, allowances) = load_plan_allowances(master, workspace_id).await?;
    let Some(meter) = allowances.meters.get(METER) else {
        return Ok(Allowance::UNLIMITED);
    };
    let db = orm(master);
    let purchased: Option<i32> = workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::PurchasedSeats)
        .filter(workspaces::Column::Id.eq(workspace_id))
        .into_tuple()
        .one(&db)
        .await?;
    let members = user_workspaces::Entity::find()
        .filter(user_workspaces::Column::WorkspaceId.eq(workspace_id))
        .filter(user_workspaces::Column::Status.eq(MembershipStatus::ACTIVE))
        .count(&db)
        .await?;
    let seats = pooled_seats(
        plan.paid,
        i64::from(purchased.unwrap_or(0)),
        plan.pooled_members(i64::try_from(members).unwrap_or(i64::MAX)),
    );
    Ok(Allowance {
        monthly: Some(meter.pooled(seats)),
        stops: allowances.past_allowance == PastAllowance::Stop,
    })
}

/// Recipients handed to the MTA in the calendar month (UTC) of `now`.
///
/// # Errors
/// The tenant database failed.
pub async fn sent_this_month(tenant: &PgPool, now: OffsetDateTime) -> Result<i64, DbErr> {
    let (start, end) = utc_month_range(now);
    let count = bound_sends::Entity::find()
        .filter(bound_sends::Column::SubmittedAt.gte(start))
        .filter(bound_sends::Column::SubmittedAt.lt(end))
        .count(&orm(tenant))
        .await?;
    Ok(i64::try_from(count).unwrap_or(i64::MAX))
}

/// The allowance and what is left of it, for the checks and the worker.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Quota {
    pub allowance: Allowance,
    pub used: i64,
}

impl Quota {
    /// Emails that may still go out; `None` is unlimited.
    #[must_use]
    pub fn remaining(&self) -> Option<i64> {
        self.allowance.remaining(self.used)
    }
}

/// The workspace's quota now.
///
/// # Errors
/// A database failed.
pub async fn quota(
    master: &PgPool,
    tenant: &PgPool,
    workspace_id: &str,
    now: OffsetDateTime,
) -> Result<Quota, DbErr> {
    Ok(Quota {
        allowance: allowance(master, workspace_id).await?,
        used: sent_this_month(tenant, now).await?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn free_stops_at_the_allowance() {
        let free = Allowance {
            monthly: Some(5_000),
            stops: true,
        };
        assert_eq!(free.remaining(0), Some(5_000));
        assert_eq!(free.remaining(4_200), Some(800));
        assert_eq!(free.remaining(6_000), Some(0));
    }

    #[test]
    fn a_paid_plan_goes_over() {
        let paid = Allowance {
            monthly: Some(5_000),
            stops: false,
        };
        assert_eq!(paid.remaining(9_000), None);
        assert_eq!(Allowance::UNLIMITED.remaining(1), None);
    }
}
