//! `/api/partner`: what the partner portal reads and changes. A partner
//! resells WeldSuite:
//! it makes workspaces for its customers at a price per user it sets, from
//! the plan's yearly price per month up, and keeps its part of that price.
//!
//! The partner chooses who collects from the customers (`partners.collects`):
//!
//! - **WeldSuite** (what every partner may choose): the workspace is billed
//!   like any other (`billing_mode = 'direct'`), except that it is sold on
//!   the partner's terms alone (`weldsuite_core_billing::resale`).
//! - **The partner** (only one WeldSuite approved, `may_collect`):
//!   `billing_mode = 'partner'`, so the licence decides apps, credits and
//!   seats, and the workspace sees no prices or checkout.
//!
//! Either way `workspace_licences` holds the terms, and every change is a row
//! of `workspace_licence_changes`: the workspace's history in the portal.
//!
//! Behind the session layer only: a partner's rights come from
//! `partner_members`, never from a workspace. Nothing here opens a customer's
//! database. No entity events: what a partner sells is between the partner
//! and WeldSuite, not workspace data.

mod account;
mod credits;
mod customers;
mod me;
mod money;
mod terms;
mod view;

use std::sync::Arc;

use axum::Router;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post};
use http::{HeaderMap, StatusCode};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter};
use serde::Serialize;
use serde::de::DeserializeOwned;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::{ApiError, Data};
use weldsuite_ports::{BoxFuture, DynCache, DynSystemMail, Identity};
use weldsuite_schema::master::{partner_members, partners};

use crate::WorkspaceService;
use crate::caller::OnboardingCaller;
pub(crate) use customers::PartnerWorkspace;
pub use money::{ClosedMonths, close_months};
pub(crate) use terms::{answer_request, record_change};

/// Moves the running subscription of a workspace WeldSuite collects for to
/// the partner's new terms (`weldsuite_core_billing::staff::change_plan`;
/// module crates never depend on each other, so the server supplies it).
pub trait ResalePlans: Send + Sync {
    /// The plan now, `unit_amount` cents a seat from the next charge. `false`
    /// when no subscription runs yet: it will start on the licence's terms.
    fn change<'a>(
        &'a self,
        workspace_id: &'a str,
        plan_id: &'a str,
        unit_amount: i64,
    ) -> BoxFuture<'a, Result<bool, ApiError>>;
}

/// What the partner routes share.
#[derive(Clone)]
pub struct PartnerState {
    pub master: PgPool,
    pub identity: Option<Arc<dyn Identity>>,
    /// Creates workspaces; `None` on an install that can't.
    pub workspace_service: Option<Arc<WorkspaceService>>,
    pub mail: Option<Arc<dyn DynSystemMail>>,
    /// Holds each workspace's restrictions; dropped when a licence changes.
    pub cache: Option<Arc<dyn DynCache>>,
    /// `None` where plans aren't billed: WeldSuite can't collect there.
    pub resale: Option<Arc<dyn ResalePlans>>,
}

impl std::fmt::Debug for PartnerState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PartnerState")
            .field("workspace_service", &self.workspace_service.is_some())
            .field("resale", &self.resale.is_some())
            .finish_non_exhaustive()
    }
}

pub(crate) fn router() -> Router<PartnerState> {
    Router::new()
        .route("/me", get(me::me))
        .route("/account", get(account::read).patch(account::change))
        .route("/money", get(money::read))
        .route("/requests", get(customers::requests))
        .route("/workspaces", get(customers::list).post(customers::create))
        .route("/workspaces/{id}", patch(customers::change))
        .route("/workspaces/{id}/status", post(customers::set_paused))
        .route("/workspaces/{id}/invitation", post(customers::invite_again))
        .route("/workspaces/{id}/credits", post(credits::add))
        .route("/workspaces/{id}/activity", get(customers::activity))
}

type Answer = Result<Response, ApiError>;

fn data(value: impl Serialize) -> Response {
    Data(value).into_response()
}

#[allow(clippy::needless_pass_by_value, reason = "passed to map_err by name")]
fn failed(error: DbErr) -> ApiError {
    tracing::error!(%error, "partner: a query failed");
    ApiError::internal()
}

fn refused(status: StatusCode, code: &'static str, message: impl Into<String>) -> ApiError {
    ApiError::new(status, code, message)
}

/// `SYSTEM_EMAIL_FROM`.
fn mail_from() -> String {
    std::env::var("SYSTEM_EMAIL_FROM")
        .unwrap_or_else(|_| "notifications@mail.weldsuite.eu".to_owned())
}

/// The request's JSON body.
fn body<T: DeserializeOwned>(bytes: &[u8]) -> Result<T, ApiError> {
    serde_json::from_slice(bytes)
        .map_err(|error| ApiError::bad_request(format!("This request can't be read: {error}")))
}

/// Something that looks like an email address, trimmed and in lower case.
fn email(text: &str) -> Option<String> {
    let address = text.trim().to_lowercase();
    let (name, domain) = address.split_once('@')?;
    let fits = !name.is_empty()
        && address.len() <= 255
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && !domain.contains('@')
        && !address.contains(|c: char| c.is_whitespace() || c.is_control() || "<>,;\"".contains(c));
    fits.then_some(address)
}

/// What a route needs of the caller.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Need {
    /// Any member.
    Read,
    /// Making and changing workspaces: owners and admins.
    Sell,
    /// The partner's own settings: owners.
    Settings,
}

impl Need {
    fn met_by(self, role: &str) -> bool {
        match self {
            Self::Read => true,
            Self::Sell => matches!(role, "owner" | "admin"),
            Self::Settings => role == "owner",
        }
    }
}

/// The caller as a member of the partner `X-Partner-Id` names.
struct Member {
    user_id: String,
    role: String,
    partner: partners::Model,
}

/// The caller's membership, checked against `need`. A partner they don't
/// belong to and one that doesn't exist answer alike.
async fn member(
    state: &PartnerState,
    caller: OnboardingCaller,
    headers: &HeaderMap,
    need: Need,
) -> Result<Member, ApiError> {
    let Some(user_id) = caller.user_id else {
        return Err(ApiError::unauthorized().with_message("Not authenticated"));
    };
    let partner_id = headers
        .get("x-partner-id")
        .and_then(|value| value.to_str().ok())
        .filter(|id| !id.is_empty())
        .ok_or_else(|| ApiError::bad_request("X-Partner-Id is required"))?;
    let found = partner_members::Entity::find()
        .filter(partner_members::Column::PartnerId.eq(partner_id))
        .filter(partner_members::Column::UserId.eq(&user_id))
        .filter(partner_members::Column::AcceptedAt.is_not_null())
        .one(&orm(&state.master))
        .await
        .map_err(failed)?;
    let partner = match &found {
        Some(member) => partners::Entity::find_by_id(member.partner_id.clone())
            .one(&orm(&state.master))
            .await
            .map_err(failed)?,
        None => None,
    };
    let (Some(found), Some(partner)) = (found, partner) else {
        return Err(refused(
            StatusCode::FORBIDDEN,
            "NOT_A_PARTNER",
            "You don't belong to this partner.",
        ));
    };
    if !need.met_by(&found.role) {
        return Err(refused(
            StatusCode::FORBIDDEN,
            "PARTNER_ROLE",
            "Your role in this partner doesn't allow this. Ask an owner.",
        ));
    }
    if need != Need::Read && partner.status == "suspended" {
        return Err(refused(
            StatusCode::FORBIDDEN,
            "PARTNER_SUSPENDED",
            "This partner account is suspended. Contact WeldSuite.",
        ));
    }
    Ok(Member {
        user_id,
        role: found.role,
        partner,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roles_do_what_the_portal_shows() {
        for (role, sell, settings) in [
            ("owner", true, true),
            ("admin", true, false),
            ("billing", false, false),
            ("viewer", false, false),
            ("", false, false),
        ] {
            assert!(Need::Read.met_by(role));
            assert_eq!(Need::Sell.met_by(role), sell, "{role}");
            assert_eq!(Need::Settings.met_by(role), settings, "{role}");
        }
    }

    #[test]
    fn addresses_are_cleaned_and_checked() {
        assert_eq!(email(" Els@Linde.NL ").as_deref(), Some("els@linde.nl"));
        for bad in [
            "",
            "els",
            "@linde.nl",
            "els@linde",
            "els@.nl",
            "a@b@c.nl",
            "a b@c.nl",
            "a@c.nl,b@d.nl",
            "a\n@c.nl",
        ] {
            assert_eq!(email(bad), None, "{bad:?}");
        }
    }
}
