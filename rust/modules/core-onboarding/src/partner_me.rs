//! `GET /api/partner/me`: the reseller partners the signed-in user belongs to.
//!
//! The platform asks on every Settings visit whether to show the link to the
//! partner portal (`apps/web/platform/components/partner/partner-portal-link.tsx`),
//! so everyone who is not a partner member gets `{ "data": [] }`. It is about the
//! user, not a workspace: the session is enough, no workspace permission.
//! Read-only, so no entity event. The rest of the portal's API is not served yet.

use axum::Router;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use sea_orm::{
    ColumnTrait, DbErr, EntityTrait, FromQueryResult, JoinType, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde::Serialize;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::{ApiError, Data};
use weldsuite_schema::master::{partner_members, partners};

use crate::caller::OnboardingCaller;

/// `PartnerMembership` (`@weldsuite/app-api-client/schemas/partners`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, FromQueryResult)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PartnerMembership {
    pub(crate) partner_id: String,
    pub(crate) partner_name: String,
    pub(crate) role: String,
    pub(crate) status: String,
}

/// `/api/partner`, relative to it: only `GET /me` is served so far.
pub(crate) fn router() -> Router<PgPool> {
    Router::new().route("/me", get(me))
}

/// The partners `user_id` is an accepted member of, by partner name.
pub(crate) async fn memberships(
    master: &PgPool,
    user_id: &str,
) -> Result<Vec<PartnerMembership>, DbErr> {
    partner_members::Entity::find()
        .select_only()
        .column_as(partner_members::Column::PartnerId, "partner_id")
        .column_as(partners::Column::Name, "partner_name")
        .column_as(partner_members::Column::Role, "role")
        .column_as(partners::Column::Status, "status")
        .join(
            JoinType::InnerJoin,
            partner_members::Entity::belongs_to(partners::Entity)
                .from(partner_members::Column::PartnerId)
                .to(partners::Column::Id)
                .into(),
        )
        .filter(partner_members::Column::UserId.eq(user_id))
        .filter(partner_members::Column::AcceptedAt.is_not_null())
        .order_by_asc(partners::Column::Name)
        .into_model::<PartnerMembership>()
        .all(&orm(master))
        .await
}

async fn me(State(master): State<PgPool>, caller: OnboardingCaller) -> Response {
    let Some(user_id) = caller.user_id else {
        return ApiError::unauthorized()
            .with_message("Not authenticated")
            .into_response();
    };
    match memberships(&master, &user_id).await {
        Ok(rows) => Data(rows).into_response(),
        Err(error) => {
            tracing::error!(%error, "partner: reading the user's memberships failed");
            ApiError::internal()
                .with_message("Failed to load partner memberships")
                .into_response()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_membership_serialises_as_the_client_reads_it() {
        let row = PartnerMembership {
            partner_id: "prt_1".to_owned(),
            partner_name: "Acme Reseller".to_owned(),
            role: "owner".to_owned(),
            status: "active".to_owned(),
        };
        assert_eq!(
            serde_json::to_value(&row).expect("a membership serialises"),
            serde_json::json!({
                "partnerId": "prt_1",
                "partnerName": "Acme Reseller",
                "role": "owner",
                "status": "active",
            })
        );
    }
}
