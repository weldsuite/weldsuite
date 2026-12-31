//! Workspaces a partner resells while WeldSuite collects. They are billed like
//! any other (`billing_mode = 'direct'`), except that they are sold one plan at
//! the partner's price: what the partner agreed with its customer, in the
//! workspace's licence (`workspace_licences`, written by the partner portal's
//! API in `weldsuite-core-onboarding`). By the month only, as the partner's
//! part of it is settled by the month. The customer starts the plan and buys
//! seats itself; another plan or price comes from the partner.

use http::StatusCode;
use sea_orm::{
    ColumnTrait, DbErr, EntityTrait, FromQueryResult, JoinType, QueryFilter, QuerySelect,
};
use serde_json::Value;
use time::OffsetDateTime;
use weldsuite_db::{OrmConn, PgPool, orm};
use weldsuite_kit::ApiError;
use weldsuite_schema::master::{partners, workspace_licences, workspaces};

use crate::account::Account;
use crate::engine;
use crate::period::Cycle;
use crate::plans::Plan;
use crate::staff::{self, PlanChange, Refusal};
use crate::workspace::Workspace;
use crate::{BillingResult, BillingState};

/// What a partner sells a workspace.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Resale {
    plan_id: String,
    /// Cents per seat per month, before VAT.
    unit: i64,
    partner: String,
}

#[derive(FromQueryResult)]
struct Row {
    feature_plan_id: Option<String>,
    resale_pricing: Value,
    partner: String,
}

impl Row {
    /// `None` for terms this module can't charge.
    fn terms(self) -> Option<Resale> {
        let pricing = &self.resale_pricing;
        if pricing["type"] != "per_seat" || pricing["currency"] != "EUR" {
            return None;
        }
        Some(Resale {
            plan_id: self.feature_plan_id?,
            unit: pricing["amount"].as_i64().filter(|unit| *unit > 0)?,
            partner: self.partner,
        })
    }
}

impl Resale {
    /// The terms `workspace` is resold on; `None` for one that isn't, or whose
    /// partner collects itself.
    pub(crate) async fn load(
        master: &PgPool,
        workspace: &Workspace,
    ) -> Result<Option<Self>, DbErr> {
        if workspace.is_partner() {
            return Ok(None);
        }
        let row: Option<Row> = workspace_licences::Entity::find()
            .select_only()
            .columns([
                workspace_licences::Column::FeaturePlanId,
                workspace_licences::Column::ResalePricing,
            ])
            .column_as(partners::Column::Name, "partner")
            .join(
                JoinType::InnerJoin,
                workspace_licences::Entity::belongs_to(partners::Entity)
                    .from(workspace_licences::Column::PartnerId)
                    .to(partners::Column::Id)
                    .into(),
            )
            .join(
                JoinType::InnerJoin,
                workspace_licences::Entity::belongs_to(workspaces::Entity)
                    .from(workspace_licences::Column::WorkspaceId)
                    .to(workspaces::Column::Id)
                    .into(),
            )
            .filter(workspace_licences::Column::WorkspaceId.eq(&workspace.id))
            // A workspace that left its partner is sold at WeldSuite's prices.
            .filter(sea_orm::ExprTrait::equals(
                sea_orm::sea_query::Expr::col((workspaces::Entity, workspaces::Column::PartnerId)),
                (partners::Entity, partners::Column::Id),
            ))
            .into_model()
            .one(&orm(master))
            .await?;
        Ok(row.and_then(Row::terms))
    }

    /// Refuses any plan but the partner's, by any cycle but the month.
    fn refuse(&self, plan_id: &str, cycle: Cycle) -> Result<(), ApiError> {
        if self.plan_id == plan_id && cycle == Cycle::Monthly {
            return Ok(());
        }
        Err(ApiError::new(
            StatusCode::CONFLICT,
            "PARTNER_TERMS",
            format!(
                "{} arranges this plan for you, billed by the month. Contact them to change it.",
                self.partner
            ),
        ))
    }

    /// `plan` as this workspace sees it: the partner's price, by the month.
    /// `None` for a plan it isn't sold.
    pub(crate) fn offer(&self, plan: &Plan) -> Option<Plan> {
        (plan.id == self.plan_id).then(|| Plan {
            price_monthly: euros(self.unit),
            price_yearly: euros(self.unit * 12),
            ..plan.clone()
        })
    }
}

fn euros(cents: i64) -> String {
    format!("{}.{:02}", cents / 100, cents % 100)
}

/// The seat price `workspace` buys `plan` at on `cycle`, in cents: its
/// partner's, where one resells it.
pub(crate) async fn unit_for(
    master: &PgPool,
    workspace: &Workspace,
    plan: &Plan,
    cycle: Cycle,
) -> BillingResult<i64> {
    let list = engine::unit_for(plan, cycle)?;
    let Some(resale) = Resale::load(master, workspace).await? else {
        return Ok(list);
    };
    resale.refuse(&plan.id, cycle)?;
    Ok(resale.unit)
}

/// Moves the running subscription of a resold workspace to its partner's new
/// terms: the plan now, `unit` cents a seat from the next charge, nothing
/// charged or refunded in between (as staff do it, ADR BILL-021). `false` when
/// none runs yet: it will start on the licence's terms. What the customer
/// asked for itself, to stop or to have fewer seats, is never undone.
///
/// # Errors
///
/// A refusal to show the partner, or the database's error.
pub async fn change_terms(
    state: &BillingState,
    master: &PgPool,
    workspace_id: &str,
    plan_id: &str,
    unit: i64,
    now: OffsetDateTime,
) -> BillingResult<bool> {
    let Some(workspace) = Workspace::load(master, workspace_id).await? else {
        return Err(ApiError::not_found("Workspace", None).into());
    };
    let account = Account::load(master, workspace_id).await?;
    let Some(account) =
        account.filter(|a| a.next_charge_at.is_some() && workspace.has_running_subscription(now))
    else {
        return Ok(false);
    };
    if workspace.cancel_at_period_end {
        return Err(ApiError::conflict(
            "Your customer cancelled their plan, so it can't be changed.",
        )
        .into());
    }
    if account.scheduled().is_some() {
        return Err(ApiError::conflict(
            "Your customer already changed their plan from the next payment. Try again after it.",
        )
        .into());
    }
    let change = PlanChange {
        plan_id: plan_id.to_owned(),
        seats: i64::from(workspace.purchased_seats),
        unit_amount: unit,
    };
    let mut tx = master.begin().await?;
    let changed = staff::change_plan(
        Some(state),
        master,
        &OrmConn::new(&mut tx),
        workspace_id,
        &change,
        now,
    )
    .await?;
    match changed {
        Ok(_) => {
            tx.commit().await?;
            tracing::info!(
                workspace = workspace_id,
                plan = plan_id,
                unit,
                "billing: a partner changed its customer's terms"
            );
            Ok(true)
        }
        Err(Refusal::Unchanged) => Ok(false),
        Err(Refusal::PastDue) => Err(ApiError::conflict(
            "Your customer has a payment outstanding. Change this once it is paid.",
        )
        .into()),
        Err(Refusal::Seats { max: Some(max), .. }) => Err(ApiError::bad_request(format!(
            "This plan has at most {max} users, and your customer has more."
        ))
        .into()),
        Err(refusal) => {
            tracing::warn!(
                workspace = workspace_id,
                code = refusal.code(),
                "billing: a partner's change was refused"
            );
            Err(
                ApiError::conflict("This plan can't be changed right now. Contact WeldSuite.")
                    .into(),
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn row(pricing: Value) -> Row {
        Row {
            feature_plan_id: Some("plan_business".to_owned()),
            resale_pricing: pricing,
            partner: "Brightdesk IT".to_owned(),
        }
    }

    #[test]
    fn only_terms_that_can_be_charged_are_read() {
        let terms = row(json!({ "type": "per_seat", "currency": "EUR", "amount": 4500 }))
            .terms()
            .expect("terms");
        assert_eq!(terms.unit, 4500);
        for bad in [
            json!({}),
            json!({ "type": "flat", "currency": "EUR", "amount": 4500 }),
            json!({ "type": "per_seat", "currency": "USD", "amount": 4500 }),
            json!({ "type": "per_seat", "currency": "EUR", "amount": 0 }),
        ] {
            assert_eq!(row(bad.clone()).terms(), None, "{bad}");
        }
    }

    #[test]
    fn a_resold_workspace_buys_the_partners_plan_by_the_month() {
        let terms = row(json!({ "type": "per_seat", "currency": "EUR", "amount": 4500 }))
            .terms()
            .expect("terms");
        assert!(terms.refuse("plan_business", Cycle::Monthly).is_ok());
        for (plan, cycle) in [
            ("plan_business", Cycle::Yearly),
            ("plan_starter", Cycle::Monthly),
        ] {
            let refused = terms.refuse(plan, cycle).expect_err("refused");
            assert_eq!(refused.code(), "PARTNER_TERMS");
            assert!(refused.message().starts_with("Brightdesk IT"));
        }
    }
}
