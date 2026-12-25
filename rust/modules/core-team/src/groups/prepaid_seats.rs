//! `/api/prepaid-seats` (`app-api/src/routes/prepaid-seats`): the seats the
//! workspace has paid for (the plan's included users plus purchased seats, the
//! people a flat price lets in,
//! or a partner licence's cap), the seats in use (members from the identity
//! provider plus pending seat invitations), what is left, and whether
//! another member fits. Every member with `general:read` may read it, as
//! for `/api/member-limits`.

use std::sync::Arc;

use axum::Router;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use weldsuite_core_domain::plan_extras::load_extra_room;
use weldsuite_core_domain::plan_terms::PlanTerms;
use weldsuite_db::orm;
use weldsuite_kit::{ApiError, Data};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::master::{plans, workspace_licences as licences, workspaces};

use crate::groups::seats::{
    accurate_member_count, flat_seat_limit, identity, pending_seat_invitations,
};
use crate::{Caller, CoreTeamState};

pub(crate) fn router<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<CoreTeamState>
where
    Q: PermissionQueries + 'static,
{
    Router::new().route(
        "/",
        get(prepaid).route_layer(gate.require(["general:read"])),
    )
}

/// `GET /`.
async fn prepaid(State(state): State<CoreTeamState>, caller: Caller) -> Response {
    let Some(org_id) = caller.org_id.clone() else {
        return ApiError::org_required().into_response();
    };
    match prepaid_seats(&caller, &state, &org_id).await {
        Ok(Some(seats)) => Data(seats).into_response(),
        Ok(None) => ApiError::not_found("Workspace", None).into_response(),
        Err(error) => {
            tracing::error!(%error, "prepaid seats: failed to get prepaid seats");
            ApiError::internal()
                .with_message("Failed to get prepaid seats")
                .into_response()
        }
    }
}

/// `workspaces`: id, plan, purchased seats, billing mode.
type WorkspaceRow = (String, Option<String>, Option<i32>, String);

/// The body, or `None` when no workspace has the org.
async fn prepaid_seats(
    caller: &Caller,
    state: &CoreTeamState,
    org_id: &str,
) -> Result<Option<Value>, DbErr> {
    let master = orm(&caller.master(state));
    let workspace: Option<WorkspaceRow> = workspaces::Entity::find()
        .select_only()
        .columns([
            workspaces::Column::Id,
            workspaces::Column::PlanId,
            workspaces::Column::PurchasedSeats,
            workspaces::Column::BillingMode,
        ])
        .filter(workspaces::Column::ClerkOrgId.eq(org_id))
        .into_tuple()
        .one(&master)
        .await?;
    let Some((workspace_id, plan_id, purchased_seats, billing_mode)) = workspace else {
        return Ok(None);
    };

    // A partner-managed workspace has no prepaid seats: its licence's cap is
    // the limit (none = unlimited).
    if billing_mode == "partner" {
        let licence: Option<Option<i32>> = licences::Entity::find()
            .select_only()
            .column(licences::Column::MaxSeats)
            .filter(licences::Column::WorkspaceId.eq(&workspace_id))
            .into_tuple()
            .one(&master)
            .await?;
        let used = used_seats(caller, state, org_id, &workspace_id).await?;
        let Some(max_seats) = licence.flatten().map(i64::from) else {
            return Ok(Some(json!({
                "prepaidSeats": used,
                "usedSeats": used,
                "availableSeats": 0,
                "canAddMore": true,
            })));
        };
        let available = (max_seats - used).max(0);
        return Ok(Some(json!({
            "prepaidSeats": max_seats,
            "usedSeats": used,
            "availableSeats": available,
            "canAddMore": available > 0,
        })));
    }

    // Without billing on this install no seat can be bought, so none is
    // counted against the plan: unlimited, as a licence without a cap.
    if !state.plan_seat_limits {
        let used = used_seats(caller, state, org_id, &workspace_id).await?;
        return Ok(Some(json!({
            "prepaidSeats": used,
            "usedSeats": used,
            "availableSeats": 0,
            "canAddMore": true,
        })));
    }

    let mut included_users = 1;
    if let Some(plan_id) = plan_id.filter(|id| !id.is_empty()) {
        let plan: Option<(Option<i32>, Option<i32>, Option<Value>)> =
            plans::Entity::find_by_id(plan_id)
                .select_only()
                .columns([
                    plans::Column::IncludedUsers,
                    plans::Column::MaxUsers,
                    plans::Column::Features,
                ])
                .into_tuple()
                .one(&master)
                .await?;
        if let Some((included, max_users, features)) = plan {
            if PlanTerms::from_features(features.as_ref()).flat_price {
                let used = used_seats(caller, state, org_id, &workspace_id).await?;
                let extra =
                    load_extra_room(&caller.master(state), &workspace_id, features.as_ref())
                        .await?;
                return Ok(Some(flat_seats(
                    flat_seat_limit(max_users, extra.members),
                    used,
                )));
            }
            included_users = i64::from(included.unwrap_or(1));
        }
    }
    let prepaid = included_users + i64::from(purchased_seats.unwrap_or(0));
    let used = used_seats(caller, state, org_id, &workspace_id).await?;
    let available = (prepaid - used).max(0);
    Ok(Some(json!({
        "prepaidSeats": prepaid,
        "usedSeats": used,
        "availableSeats": available,
        "canAddMore": available > 0,
    })))
}

/// The seats of a flat price: `limit` people fit (`None`: any number), and
/// none can be bought.
fn flat_seats(limit: Option<i64>, used: i64) -> Value {
    let prepaid = limit.unwrap_or(used);
    let available = (prepaid - used).max(0);
    json!({
        "prepaidSeats": prepaid,
        "usedSeats": used,
        "availableSeats": available,
        "canAddMore": limit.is_none() || available > 0,
    })
}

/// Members plus pending invitations: the identity provider counts both
/// against its cap.
async fn used_seats(
    caller: &Caller,
    state: &CoreTeamState,
    org_id: &str,
    workspace_id: &str,
) -> Result<i64, DbErr> {
    let idp = identity(caller, state);
    let members = accurate_member_count(caller, state, &*idp, org_id, workspace_id).await?;
    let pending = pending_seat_invitations(&*idp, org_id).await;
    Ok(members + pending.unwrap_or(0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_flat_price_fits_its_people_and_sells_no_seats() {
        assert_eq!(
            flat_seats(flat_seat_limit(Some(6), 0), 2),
            json!({ "prepaidSeats": 6, "usedSeats": 2, "availableSeats": 4, "canAddMore": true })
        );
        assert_eq!(
            flat_seats(flat_seat_limit(Some(6), 0), 6),
            json!({ "prepaidSeats": 6, "usedSeats": 6, "availableSeats": 0, "canAddMore": false })
        );
        // Without a maximum anyone fits.
        assert_eq!(
            flat_seats(flat_seat_limit(None, 2), 9)["canAddMore"],
            json!(true)
        );
    }
}
