//! The partner's customers: their requests, workspaces and history.

use std::collections::HashMap;

use axum::body::Bytes;
use axum::extract::{Path, State};
use http::{HeaderMap, StatusCode};
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde::Deserialize;
use serde_json::{Value, json};
use weldsuite_db::{OrmConn, orm, orm_error};
use weldsuite_events::iso_timestamp;
use weldsuite_kit::ApiError;
use weldsuite_ports::ListPage;
use weldsuite_schema::master::{
    partner_workspace_requests, users, workspace_licence_changes, workspace_licences, workspaces,
};

use super::account::COLLECTS_PARTNER;
use super::terms::{Offer, Terms, contract, euros, offers, record_change, stated_price};
use super::view::{Row, invited_owner, person_name, sold, views};
use super::{Answer, Member, Need, PartnerState, body, data, email, failed, member, refused};
use crate::caller::OnboardingCaller;
use crate::provision::OwnerInvite;
use crate::routes::invitation_redirect_url;
use crate::territory::system_mail;

/// A second workspace of the same name within this time is a request sent
/// twice.
const TWICE: &str = "2 minutes";

/// How long before an invitation can be sent again.
const INVITE_PAUSE: &str = "1 minute";

const SENT_AGAIN: &str = "sent the invitation again";

/// A workspace a partner makes (`WorkspaceService::create_for_partner`).
pub(crate) struct PartnerWorkspace<'a> {
    pub(crate) partner_id: &'a str,
    pub(crate) partner_name: &'a str,
    pub(crate) country: Option<&'a str>,
    /// Who at the partner makes it.
    pub(crate) user_id: &'a str,
    pub(crate) name: &'a str,
    pub(crate) owner_email: &'a str,
    pub(crate) terms: Terms<'a>,
    /// The customer's request it answers.
    pub(crate) request_id: Option<&'a str>,
}

/// The plans `member` may sell.
async fn offers_of(state: &PartnerState, member: &Member) -> Result<Vec<Offer>, ApiError> {
    let contract = contract(&state.master, &member.partner.id)
        .await
        .map_err(failed)?;
    offers(&state.master, contract.as_ref())
        .await
        .map_err(failed)
}

fn no_plan() -> ApiError {
    ApiError::bad_request("This plan can't be sold. Pick another one.")
}

/// One of the partner's workspaces, or 404.
pub(super) async fn own(
    state: &PartnerState,
    member: &Member,
    id: &str,
) -> Result<(Row, workspace_licences::Model), ApiError> {
    sold(&state.master, &member.partner.id, Some(id))
        .await
        .map_err(failed)?
        .pop()
        .ok_or_else(|| ApiError::not_found("Workspace", None))
}

pub(super) async fn shown(state: &PartnerState, member: &Member, id: &str) -> Answer {
    views(&state.master, &member.partner.id, Some(id))
        .await
        .map_err(failed)?
        .pop()
        .map(data)
        .ok_or_else(|| ApiError::not_found("Workspace", None))
}

/// The tenant layer keeps a workspace's apps and read-only state a while.
async fn forget(state: &PartnerState, row: &Row) {
    let (Some(cache), Some(org)) = (&state.cache, &row.clerk_org_id) else {
        return;
    };
    for reference in [org, &row.id] {
        for key in [format!("wsx:{reference}"), format!("ws:{reference}")] {
            if let Err(error) = cache.delete_boxed(&key).await {
                tracing::warn!(%error, "partner: cache delete failed");
            }
        }
    }
}

// ── GET /requests ───────────────────────────────────────────────────────────

/// The customers who asked this partner for a workspace and wait for one.
pub(super) async fn requests(
    State(state): State<PartnerState>,
    caller: OnboardingCaller,
    headers: HeaderMap,
) -> Answer {
    use partner_workspace_requests::Column;
    let member = member(&state, caller, &headers, Need::Read).await?;
    let rows = partner_workspace_requests::Entity::find()
        .filter(Column::PartnerId.eq(&member.partner.id))
        .filter(Column::Status.is_in(["new", "contacted"]))
        .order_by_desc(Column::CreatedAt)
        .limit(100)
        .all(&orm(&state.master))
        .await
        .map_err(failed)?;
    Ok(data(
        rows.into_iter()
            .map(|row| {
                json!({
                    "id": row.id,
                    "companyName": row.company_name,
                    "email": row.requester_email,
                    "users": Value::Null,
                })
            })
            .collect::<Vec<_>>(),
    ))
}

// ── /workspaces ─────────────────────────────────────────────────────────────

pub(super) async fn list(
    State(state): State<PartnerState>,
    caller: OnboardingCaller,
    headers: HeaderMap,
) -> Answer {
    let member = member(&state, caller, &headers, Need::Read).await?;
    Ok(data(
        views(&state.master, &member.partner.id, None)
            .await
            .map_err(failed)?,
    ))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct NewWorkspace {
    name: String,
    owner_email: String,
    plan: String,
    users: i32,
    price: i64,
    request_id: Option<String>,
}

/// The same workspace made a moment ago: the first answer was lost, or the
/// button was pressed twice.
async fn made_twice(state: &PartnerState, member: &Member, name: &str) -> Result<bool, ApiError> {
    use sea_orm::ExprTrait as _;
    let since = Expr::current_timestamp().sub(Expr::val(TWICE).cast_as("interval"));
    let found: Option<String> = workspace_licences::Entity::find()
        .select_only()
        .column(workspace_licences::Column::Id)
        .join(
            sea_orm::JoinType::InnerJoin,
            workspace_licences::Entity::belongs_to(workspaces::Entity)
                .from(workspace_licences::Column::WorkspaceId)
                .to(workspaces::Column::Id)
                .into(),
        )
        .filter(workspace_licences::Column::PartnerId.eq(&member.partner.id))
        .filter(
            Expr::col((
                workspace_licences::Entity,
                workspace_licences::Column::CreatedAt,
            ))
            .gte(since),
        )
        .filter(workspaces::Column::Name.eq(name))
        .filter(workspaces::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(&state.master))
        .await
        .map_err(failed)?;
    Ok(found.is_some())
}

/// Whether the partner has this request open.
async fn request_open(state: &PartnerState, member: &Member, id: &str) -> Result<bool, ApiError> {
    use partner_workspace_requests::Column;
    let found = partner_workspace_requests::Entity::find_by_id(id.to_owned())
        .filter(Column::PartnerId.eq(&member.partner.id))
        .filter(Column::Status.is_in(["new", "contacted"]))
        .one(&orm(&state.master))
        .await
        .map_err(failed)?;
    Ok(found.is_some())
}

/// `POST /workspaces`: the workspace, its terms and its provisioning, whose
/// last step invites the owner.
pub(super) async fn create(
    State(state): State<PartnerState>,
    caller: OnboardingCaller,
    headers: HeaderMap,
    bytes: Bytes,
) -> Answer {
    let member = member(&state, caller, &headers, Need::Sell).await?;
    let input: NewWorkspace = body(&bytes)?;
    let name = input.name.trim();
    if name.is_empty() || name.chars().count() > 255 {
        return Err(ApiError::bad_request(
            "Enter a company name of at most 255 characters.",
        ));
    }
    let owner_email = email(&input.owner_email)
        .ok_or_else(|| ApiError::bad_request("This isn't a valid email address."))?;
    let Some(collects) = member.partner.collects.as_deref() else {
        return Err(refused(
            StatusCode::CONFLICT,
            "CHOOSE_WHO_COLLECTS",
            "Choose who collects the money from your customers first.",
        ));
    };
    let collects_itself = collects == COLLECTS_PARTNER;
    if !collects_itself && state.resale.is_none() {
        return Err(refused(
            StatusCode::CONFLICT,
            "NO_COLLECTION",
            "WeldSuite can't collect payments on this install.",
        ));
    }
    let offers = offers_of(&state, &member).await?;
    let offer = offers
        .iter()
        .find(|offer| offer.slug == input.plan)
        .ok_or_else(no_plan)?;
    offer.refuse(input.users, input.price)?;
    if let Some(request) = input.request_id.as_deref()
        && !request_open(&state, &member, request).await?
    {
        return Err(refused(
            StatusCode::CONFLICT,
            "REQUEST_ANSWERED",
            "This request already has a workspace.",
        ));
    }
    if made_twice(&state, &member, name).await? {
        return Err(refused(
            StatusCode::CONFLICT,
            "MADE_ALREADY",
            format!("You just made a workspace for {name}."),
        ));
    }
    let Some(service) = &state.workspace_service else {
        tracing::error!("partner: no workspace service is configured");
        return Err(ApiError::internal());
    };
    let new = PartnerWorkspace {
        partner_id: &member.partner.id,
        partner_name: &member.partner.name,
        country: member.partner.country.as_deref(),
        user_id: &member.user_id,
        name,
        owner_email: &owner_email,
        terms: Terms {
            offer,
            users: input.users,
            price: input.price,
            collects_itself,
        },
        request_id: input.request_id.as_deref(),
    };
    let id = service.create_for_partner(&new).await.map_err(|error| {
        tracing::error!(%error, partner = %member.partner.id, "partner: a workspace could not be made");
        ApiError::internal()
    })?;
    let id = id.ok_or_else(ApiError::bad_gateway)?;
    tracing::info!(partner = %member.partner.id, workspace = %id, collects, "partner: made a workspace");
    shown(&state, &member, &id).await
}

/// What `PATCH /workspaces/{id}` changes; a field left out stays.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Change {
    plan: Option<String>,
    price: Option<i64>,
    /// Only where the partner collects: elsewhere the customer buys its own.
    users: Option<i32>,
}

/// What a change did, as the history tells it after a name; `None` when
/// nothing changed.
fn told(before: (&str, i32, i64), after: &Terms<'_>) -> Option<String> {
    let (plan_id, users, price) = before;
    let mut parts = Vec::new();
    if after.offer.id != plan_id {
        parts.push(format!("the plan to {}", after.offer.name));
    }
    if after.price != price {
        parts.push(format!("the price to {} per user", euros(after.price)));
    }
    if after.users != users {
        parts.push(format!("the number of users to {}", after.users));
    }
    (!parts.is_empty()).then(|| format!("changed {}", parts.join(" and ")))
}

pub(super) async fn change(
    State(state): State<PartnerState>,
    caller: OnboardingCaller,
    Path(id): Path<String>,
    headers: HeaderMap,
    bytes: Bytes,
) -> Answer {
    let member = member(&state, caller, &headers, Need::Sell).await?;
    let change: Change = body(&bytes)?;
    let (row, licence) = own(&state, &member, &id).await?;
    let collects_itself = row.partner_collects();
    if change.users.is_some() && !collects_itself {
        return Err(refused(
            StatusCode::CONFLICT,
            "CUSTOMER_BUYS_USERS",
            "Your customer adds and removes users in their own settings.",
        ));
    }
    let offers = offers_of(&state, &member).await?;
    let plan_id = licence.feature_plan_id.clone().unwrap_or_default();
    let offer = offers
        .iter()
        .find(|offer| match &change.plan {
            Some(slug) => offer.slug == *slug,
            None => offer.id == plan_id,
        })
        .ok_or_else(no_plan)?;
    let users = licence.max_seats.unwrap_or(1);
    let price = stated_price(&licence.resale_pricing);
    let terms = Terms {
        offer,
        users: change.users.unwrap_or(users),
        price: change.price.unwrap_or(price),
        collects_itself,
    };
    let billed = if collects_itself {
        terms.users
    } else {
        terms.users.max(row.purchased_seats)
    };
    offer.refuse(billed, terms.price)?;
    let Some(what) = told((&plan_id, users, price), &terms) else {
        return shown(&state, &member, &id).await;
    };
    let mut running = false;
    if !collects_itself {
        let Some(resale) = &state.resale else {
            return Err(ApiError::unavailable(
                "Payments aren't available right now.",
            ));
        };
        running = resale.change(&id, terms.plan_id(), terms.price).await?;
    }
    let mut tx = state
        .master
        .begin()
        .await
        .map_err(orm_error)
        .map_err(failed)?;
    {
        let db = OrmConn::new(&mut tx);
        terms
            .update(&db, &id, &member.user_id)
            .await
            .map_err(failed)?;
        if collects_itself {
            workspaces::Entity::update_many()
                .col_expr(workspaces::Column::PlanId, Expr::value(terms.plan_id()))
                .col_expr(workspaces::Column::UpdatedAt, Expr::current_timestamp())
                .filter(workspaces::Column::Id.eq(&id))
                .exec(&db)
                .await
                .map_err(failed)?;
        }
        record_change(
            &db,
            &member.partner.id,
            &id,
            &member.user_id,
            &what,
            json!({ "terms": terms.snapshot() }),
        )
        .await
        .map_err(failed)?;
    }
    tx.commit().await.map_err(orm_error).map_err(failed)?;
    forget(&state, &row).await;
    if running {
        tell_customer(&state, &member, &row, &terms).await;
    }
    shown(&state, &member, &id).await
}

/// Tells a customer WeldSuite charges what its next payment will be: it is
/// taken without asking again. A failure is logged.
async fn tell_customer(state: &PartnerState, member: &Member, row: &Row, terms: &Terms<'_>) {
    let to = match views(&state.master, &member.partner.id, Some(&row.id)).await {
        Ok(mut found) => found.pop().map(|view| view.owner_email),
        Err(error) => {
            tracing::error!(%error, workspace = %row.id, "partner: new terms not mailed");
            return;
        }
    };
    let (Some(mail), Some(to)) = (&state.mail, to.filter(|to| !to.is_empty())) else {
        tracing::error!(workspace = %row.id, "partner: new terms not mailed: no transport or address");
        return;
    };
    let partner = &member.partner;
    let help = [
        partner.support_email.as_deref(),
        partner.support_phone.as_deref(),
    ]
    .into_iter()
    .flatten()
    .collect::<Vec<_>>()
    .join(" or ");
    let mut text = format!(
        "{} changed the plan of {}.\n\nFrom your next payment: {}, {} per user a month, before VAT.\n",
        partner.name,
        row.name,
        terms.offer.name,
        euros(terms.price)
    );
    if !help.is_empty() {
        text.push_str("\nQuestions? Contact ");
        text.push_str(&help);
        text.push('.');
    }
    let message = system_mail(
        super::mail_from(),
        &[to],
        format!("Your WeldSuite plan for {} changed", one_line(&row.name)),
        text,
    );
    if let Err(error) = mail.send_boxed(message).await {
        tracing::error!(%error, workspace = %row.id, "partner: new terms not mailed");
    }
}

/// A name in a subject line.
fn one_line(text: &str) -> String {
    text.split(char::is_control).collect::<Vec<_>>().join(" ")
}

#[derive(Debug, Deserialize)]
struct Paused {
    paused: bool,
}

/// `POST /workspaces/{id}/status`: a paused workspace can be read, not
/// changed. Only where the partner collects: WeldSuite never charges for a
/// workspace that is paused.
pub(super) async fn set_paused(
    State(state): State<PartnerState>,
    caller: OnboardingCaller,
    Path(id): Path<String>,
    headers: HeaderMap,
    bytes: Bytes,
) -> Answer {
    use workspace_licences::Column;
    let member = member(&state, caller, &headers, Need::Sell).await?;
    let Paused { paused } = body(&bytes)?;
    let (row, licence) = own(&state, &member, &id).await?;
    if !row.partner_collects() {
        return Err(refused(
            StatusCode::CONFLICT,
            "WELDSUITE_COLLECTS",
            "WeldSuite collects from this customer, so you can't pause them. They can cancel in their own settings.",
        ));
    }
    let status = if paused { "suspended" } else { "active" };
    if licence.status != status {
        let mut tx = state
            .master
            .begin()
            .await
            .map_err(orm_error)
            .map_err(failed)?;
        {
            let db = OrmConn::new(&mut tx);
            workspace_licences::Entity::update_many()
                .col_expr(Column::Status, Expr::value(status))
                .col_expr(Column::UpdatedBy, Expr::value(member.user_id.as_str()))
                .col_expr(Column::UpdatedAt, Expr::current_timestamp())
                .filter(Column::WorkspaceId.eq(&id))
                .exec(&db)
                .await
                .map_err(failed)?;
            let what = if paused {
                "paused the workspace"
            } else {
                "started the workspace again"
            };
            record_change(
                &db,
                &member.partner.id,
                &id,
                &member.user_id,
                what,
                json!({ "status": status }),
            )
            .await
            .map_err(failed)?;
        }
        tx.commit().await.map_err(orm_error).map_err(failed)?;
        forget(&state, &row).await;
    }
    shown(&state, &member, &id).await
}

/// Whether an invitation of `workspace_id` went out again a moment ago.
async fn just_invited(state: &PartnerState, workspace_id: &str) -> Result<bool, ApiError> {
    use sea_orm::ExprTrait as _;
    use workspace_licence_changes::Column;
    let since = Expr::current_timestamp().sub(Expr::val(INVITE_PAUSE).cast_as("interval"));
    let found: Option<String> = workspace_licence_changes::Entity::find()
        .select_only()
        .column(Column::Id)
        .filter(Column::WorkspaceId.eq(workspace_id))
        .filter(Column::Reason.eq(SENT_AGAIN))
        .filter(Expr::col(Column::ChangedAt).gte(since))
        .into_tuple()
        .one(&orm(&state.master))
        .await
        .map_err(failed)?;
    Ok(found.is_some())
}

/// `POST /workspaces/{id}/invitation`: a new invitation for the owner, in
/// place of the last one. Where provisioning failed it runs again, and
/// invites the owner itself.
pub(super) async fn invite_again(
    State(state): State<PartnerState>,
    caller: OnboardingCaller,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Answer {
    let member = member(&state, caller, &headers, Need::Sell).await?;
    let (row, licence) = own(&state, &member, &id).await?;
    let view = views(&state.master, &member.partner.id, Some(&id))
        .await
        .map_err(failed)?
        .pop();
    if view.is_none_or(|view| view.owner_name.is_some()) {
        return Err(ApiError::conflict("The owner has already joined."));
    }
    if just_invited(&state, &id).await? {
        return Err(refused(
            StatusCode::TOO_MANY_REQUESTS,
            "RATE_LIMITED",
            "The invitation was just sent. Try again in a minute.",
        ));
    }
    let owner = invited_owner(&state.master, &id).await.map_err(failed)?;
    let (Some(org), Some(owner)) = (row.clerk_org_id.as_deref(), owner) else {
        return Err(ApiError::conflict("There is no owner to invite."));
    };
    if row.database_provisioned_at.is_none() {
        if row.provisioning_status != "failed" {
            return Err(ApiError::conflict(
                "The workspace is still being made. The invitation goes out once it is ready.",
            ));
        }
        provision_again(&state, &member, &row, &licence, org, &owner).await?;
    } else {
        send_again(&state, &member, org, &owner).await?;
    }
    record_change(
        &orm(&state.master),
        &member.partner.id,
        &id,
        &member.user_id,
        SENT_AGAIN,
        json!({}),
    )
    .await
    .map_err(failed)?;
    shown(&state, &member, &id).await
}

async fn send_again(
    state: &PartnerState,
    member: &Member,
    org: &str,
    owner: &str,
) -> Result<(), ApiError> {
    let unreachable = |error: weldsuite_ports::IdentityError| {
        tracing::error!(%error, org, "partner: the owner could not be invited again");
        ApiError::bad_gateway()
    };
    let identity = state.identity.as_ref().ok_or_else(ApiError::bad_gateway)?;
    let pending = identity
        .invitations(org, Some("pending"), ListPage::limit(500))
        .await
        .map_err(unreachable)?;
    for old in pending
        .data
        .iter()
        .filter(|old| old.email_address.eq_ignore_ascii_case(owner))
    {
        identity
            .revoke_invitation(org, &old.id)
            .await
            .map_err(unreachable)?;
    }
    let invite = OwnerInvite {
        email: owner.to_owned(),
        redirect_url: invitation_redirect_url(|name| std::env::var(name).ok(), org),
        invited_by_name: member.partner.name.clone(),
    };
    identity
        .invite(org, &invite.invitation())
        .await
        .map(drop)
        .map_err(unreachable)
}

async fn provision_again(
    state: &PartnerState,
    member: &Member,
    row: &Row,
    licence: &workspace_licences::Model,
    org: &str,
    owner: &str,
) -> Result<(), ApiError> {
    let offers = offers_of(state, member).await?;
    let offer = offers
        .iter()
        .find(|offer| licence.feature_plan_id.as_deref() == Some(offer.id.as_str()))
        .ok_or_else(no_plan)?;
    let service = state
        .workspace_service
        .as_ref()
        .ok_or_else(ApiError::internal)?;
    let new = PartnerWorkspace {
        partner_id: &member.partner.id,
        partner_name: &member.partner.name,
        country: None,
        user_id: &member.user_id,
        name: &row.name,
        owner_email: owner,
        terms: Terms {
            offer,
            users: licence.max_seats.unwrap_or(1),
            price: stated_price(&licence.resale_pricing),
            collects_itself: row.partner_collects(),
        },
        request_id: None,
    };
    service
        .provision_for_partner(&new, &row.id, org, true)
        .await
        .map_err(|error| {
            tracing::error!(%error, workspace = %row.id, "partner: provisioning did not start again");
            ApiError::internal()
        })
}

/// `GET /workspaces/{id}/activity`: what the partner did, the newest first.
pub(super) async fn activity(
    State(state): State<PartnerState>,
    caller: OnboardingCaller,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Answer {
    use workspace_licence_changes::Column;
    let member = member(&state, caller, &headers, Need::Read).await?;
    own(&state, &member, &id).await?;
    let rows = workspace_licence_changes::Entity::find()
        .filter(Column::WorkspaceId.eq(&id))
        .filter(Column::PartnerId.eq(&member.partner.id))
        .order_by_desc(Column::ChangedAt)
        .limit(100)
        .all(&orm(&state.master))
        .await
        .map_err(failed)?;
    let people: HashMap<String, String> = users::Entity::find()
        .filter(users::Column::Id.is_in(rows.iter().filter_map(|row| row.changed_by.as_ref())))
        .all(&orm(&state.master))
        .await
        .map_err(failed)?
        .into_iter()
        .map(|user| (user.id.clone(), person_name(&user)))
        .collect();
    Ok(data(
        rows.into_iter()
            .map(|row| {
                // Staff are "WeldSuite", never a name.
                let who = (row.changed_by_type == "partner")
                    .then(|| row.changed_by.as_ref().and_then(|id| people.get(id)))
                    .flatten()
                    .map_or("WeldSuite", String::as_str);
                json!({
                    "id": row.id,
                    "text": format!("{who} {}", row.reason.as_deref().unwrap_or("changed the workspace")),
                    "at": iso_timestamp(row.changed_at),
                })
            })
            .collect::<Vec<_>>(),
    ))
}
