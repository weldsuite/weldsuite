//! A private person starts on their free plan (`personal-free`): no trial, no
//! payment method. Companies keep starting with a trial (ADR BILL-020).
//!
//! - Only a new workspace that waits for its trial, of a private person,
//!   and only while the plan is on sale (`plans.is_active`).
//! - Not for somebody who signed up with one of our own addresses
//!   (`personal_addresses`): those are for the paid plans. A paid plan that
//!   ends still moves here, and the address stays theirs.
//! - One per person: someone who is an admin of a workspace on that plan
//!   can't start another. A paid plan that ends still moves to it
//!   (`engine::end_subscription`), so nobody loses a workspace to this rule.
//! - From here on the workspace's use is tracked
//!   ([`weldsuite_db::unused_free`]): unused for a year, it is cleaned up.

use http::StatusCode;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, ConnectionTrait, DbErr, EntityTrait, JoinType, QueryFilter, QuerySelect,
};
use time::OffsetDateTime;
use weldsuite_core_domain::personal_addresses;
use weldsuite_core_domain::plan_limits::PERSONAL_FREE_SLUG;
use weldsuite_db::{OrmConn, PgPool, unused_free, utc_timestamp};
use weldsuite_kit::ApiError;
use weldsuite_schema::master::enums::MembershipStatus;
use weldsuite_schema::master::{plans, user_workspaces, users, workspaces};

use crate::engine::{self, Actor};
use crate::plans::Plan;
use crate::workspace::Workspace;
use crate::{BillingResult, BillingState, credits, seats};

fn unavailable() -> ApiError {
    ApiError::new(
        StatusCode::CONFLICT,
        "FREE_UNAVAILABLE",
        "This workspace can't start on the Free plan. Choose another plan instead.",
    )
}

/// `POST /api/billing/free`: puts the caller's new workspace on the free plan
/// of private people. The plan's id.
pub async fn start(
    state: &BillingState,
    master: &PgPool,
    actor: &Actor,
    now: OffsetDateTime,
) -> BillingResult<String> {
    let Some(user_id) = actor.user_id.as_deref() else {
        return Err(ApiError::unauthorized().into());
    };
    if personal_addresses::of_user(master, user_id)
        .await?
        .is_some()
    {
        return Err(unavailable().into());
    }
    let Some(plan) = Plan::personal_free(master)
        .await?
        .filter(|plan| plan.starts_free(plan.terms().audience))
    else {
        return Err(unavailable().into());
    };
    let Some(workspace) = Workspace::load(master, &actor.workspace_id).await? else {
        return Err(ApiError::not_found("Workspace", None).into());
    };
    engine::refuse_partner(&workspace)?;
    if !workspace.is_personal() || !workspace.trial_available() {
        return Err(unavailable().into());
    }
    // People invited before the plan was chosen don't fit in a plan for one.
    let in_use = engine::seats_in_use(state, master, &workspace).await?;
    if let Some(max) = plan.member_cap().filter(|max| in_use > *max) {
        return Err(ApiError::bad_request(format!(
            "The {} plan is for up to {max} people — you have {in_use} active members. Remove members first.",
            plan.name
        ))
        .into());
    }

    let mut tx = master.begin().await?;
    // The person's row first: two workspaces of theirs started at once are
    // decided one after the other.
    lock_person(&OrmConn::new(&mut tx), user_id).await?;
    let locked = Workspace::lock(&OrmConn::new(&mut tx), &workspace.id).await?;
    if !locked.is_some_and(|workspace| workspace.trial_available()) {
        return Err(unavailable().into());
    }
    if has_one(&OrmConn::new(&mut tx), user_id).await? {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "FREE_ALREADY_USED",
            "You already have a workspace on the Free plan. Choose another plan for this one.",
        )
        .into());
    }
    put_on(&OrmConn::new(&mut tx), &workspace.id, &plan.id, now).await?;
    credits::reset_allocation(
        &OrmConn::new(&mut tx),
        &workspace.id,
        plan.monthly_credits.map_or(0, i64::from),
    )
    .await?;
    tx.commit().await?;

    unused_free::track(master, &workspace.id, now).await;
    seats::write_cap(
        state.identity.as_ref(),
        workspace.organization(),
        seats::seat_cap(&plan, 0, 0),
    )
    .await;
    tracing::info!(workspace = %workspace.id, "billing: started on the free plan of private people");
    Ok(plan.id)
}

async fn lock_person(tx: &impl ConnectionTrait, user_id: &str) -> Result<(), DbErr> {
    users::Entity::find_by_id(user_id.to_owned())
        .select_only()
        .column(users::Column::Id)
        .lock_exclusive()
        .into_tuple::<String>()
        .one(tx)
        .await
        .map(drop)
}

/// Whether the person is an active admin of a workspace on the free plan of
/// private people that isn't deleted.
async fn has_one(tx: &impl ConnectionTrait, user_id: &str) -> Result<bool, DbErr> {
    let found: Option<String> = user_workspaces::Entity::find()
        .select_only()
        .column(user_workspaces::Column::WorkspaceId)
        .join(
            JoinType::InnerJoin,
            user_workspaces::Entity::belongs_to(workspaces::Entity)
                .from(user_workspaces::Column::WorkspaceId)
                .to(workspaces::Column::Id)
                .into(),
        )
        .join(
            JoinType::InnerJoin,
            workspaces::Entity::belongs_to(plans::Entity)
                .from(workspaces::Column::PlanId)
                .to(plans::Column::Id)
                .into(),
        )
        .filter(user_workspaces::Column::UserId.eq(user_id))
        .filter(user_workspaces::Column::Status.eq(MembershipStatus::ACTIVE))
        .filter(user_workspaces::Column::Role.eq("org:admin"))
        .filter(workspaces::Column::DeletedAt.is_null())
        .filter(plans::Column::Slug.eq(PERSONAL_FREE_SLUG))
        .into_tuple()
        .one(tx)
        .await?;
    Ok(found.is_some())
}

/// On the plan, with no subscription, and out of the trial paywall: no paid
/// plan is required and the deletion of a workspace that never started one
/// is off. A deletion somebody asked for stays.
async fn put_on(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
    plan_id: &str,
    now: OffsetDateTime,
) -> Result<(), DbErr> {
    use workspaces::Column as W;
    workspaces::Entity::update_many()
        .col_expr(W::PlanId, Expr::value(plan_id))
        .col_expr(W::PurchasedSeats, Expr::value(0))
        .col_expr(W::UpdatedAt, Expr::value(utc_timestamp(now)))
        .filter(W::Id.eq(workspace_id))
        .exec(tx)
        .await?;
    engine::release_from_paid_plan(tx, workspace_id).await
}
