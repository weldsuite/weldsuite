//! A partner's workspaces as the portal lists them.

use std::collections::HashMap;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde::Serialize;
use time::PrimitiveDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_events::iso_timestamp;
use weldsuite_schema::master::enums::MembershipStatus;
use weldsuite_schema::master::{
    plans, user_workspaces, users, workspace_credits, workspace_licence_changes,
    workspace_licences, workspaces,
};

use super::terms::stated_price;

/// One workspace, as `Workspace` in the portal's `src/lib/types.ts`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct View {
    pub(super) id: String,
    pub(super) name: String,
    /// `None` until the owner joined.
    pub(super) owner_name: Option<String>,
    pub(super) owner_email: String,
    /// The plan's slug.
    pub(super) plan: String,
    pub(super) users: i32,
    /// Cents per user a month.
    pub(super) price: i64,
    pub(super) status: &'static str,
    pub(super) credits_left: i32,
    pub(super) invited_at: Option<String>,
    /// The next attempt to collect after a failed payment; not known yet.
    pub(super) retry_at: Option<String>,
}

/// The columns of a workspace the portal's answers and changes need.
#[derive(Debug, Clone, sea_orm::FromQueryResult)]
pub(super) struct Row {
    pub(super) id: String,
    pub(super) clerk_org_id: Option<String>,
    pub(super) name: String,
    pub(super) billing_mode: String,
    pub(super) purchased_seats: i32,
    pub(super) subscription_status: Option<String>,
    pub(super) provisioning_status: String,
    pub(super) database_provisioned_at: Option<PrimitiveDateTime>,
}

impl Row {
    /// The partner collects from this customer.
    pub(super) fn partner_collects(&self) -> bool {
        self.billing_mode == "partner"
    }
}

/// Who runs the workspace: the member who joined first.
struct Owner {
    name: String,
    email: String,
}

/// The partner's live workspaces and their licences, the newest first; only
/// `id` when given. One without a licence isn't sold through the portal.
pub(super) async fn sold(
    master: &PgPool,
    partner_id: &str,
    id: Option<&str>,
) -> Result<Vec<(Row, workspace_licences::Model)>, DbErr> {
    use workspaces::Column;
    let mut query = workspaces::Entity::find()
        .select_only()
        .columns([
            Column::Id,
            Column::ClerkOrgId,
            Column::Name,
            Column::BillingMode,
            Column::PurchasedSeats,
            Column::SubscriptionStatus,
            Column::ProvisioningStatus,
            Column::DatabaseProvisionedAt,
        ])
        .filter(Column::PartnerId.eq(partner_id))
        .filter(Column::DeletedAt.is_null());
    if let Some(id) = id {
        query = query.filter(Column::Id.eq(id));
    }
    let rows: Vec<Row> = query
        .order_by_desc(Column::CreatedAt)
        .into_model()
        .all(&orm(master))
        .await?;
    let mut licences: HashMap<String, workspace_licences::Model> =
        workspace_licences::Entity::find()
            .filter(workspace_licences::Column::PartnerId.eq(partner_id))
            .filter(workspace_licences::Column::WorkspaceId.is_in(rows.iter().map(|r| &r.id)))
            .all(&orm(master))
            .await?
            .into_iter()
            .map(|licence| (licence.workspace_id.clone(), licence))
            .collect();
    Ok(rows
        .into_iter()
        .filter_map(|row| licences.remove(&row.id).map(|licence| (row, licence)))
        .collect())
}

/// The address the owner of `workspace_id` was invited at.
pub(super) async fn invited_owner(
    master: &PgPool,
    workspace_id: &str,
) -> Result<Option<String>, DbErr> {
    Ok(invited(master, &[workspace_id.to_owned()])
        .await?
        .remove(workspace_id))
}

async fn invited(master: &PgPool, ids: &[String]) -> Result<HashMap<String, String>, DbErr> {
    use workspace_licence_changes::Column;
    let rows: Vec<(String, serde_json::Value)> = workspace_licence_changes::Entity::find()
        .select_only()
        .columns([Column::WorkspaceId, Column::Snapshot])
        .filter(Column::WorkspaceId.is_in(ids))
        .order_by_asc(Column::ChangedAt)
        .into_tuple()
        .all(&orm(master))
        .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(id, snapshot)| Some((id, snapshot["ownerEmail"].as_str()?.to_owned())))
        .collect())
}

/// The first active member of each workspace.
async fn owners(master: &PgPool, ids: &[String]) -> Result<HashMap<String, Owner>, DbErr> {
    use user_workspaces::Column;
    let joined: Vec<(String, String)> = user_workspaces::Entity::find()
        .select_only()
        .columns([Column::WorkspaceId, Column::UserId])
        .filter(Column::WorkspaceId.is_in(ids))
        .filter(Column::Status.eq(MembershipStatus::ACTIVE))
        .order_by_asc(Column::JoinedAt)
        .order_by_asc(Column::CreatedAt)
        .into_tuple()
        .all(&orm(master))
        .await?;
    let mut first: HashMap<String, String> = HashMap::new();
    for (workspace, user) in joined {
        first.entry(workspace).or_insert(user);
    }
    let people: HashMap<String, users::Model> = users::Entity::find()
        .filter(users::Column::Id.is_in(first.values()))
        .all(&orm(master))
        .await?
        .into_iter()
        .map(|user| (user.id.clone(), user))
        .collect();
    Ok(first
        .into_iter()
        .map(|(workspace, user)| {
            let person = people.get(&user);
            let owner = Owner {
                name: person.map(person_name).unwrap_or_default(),
                email: person.map(|p| p.email.clone()).unwrap_or_default(),
            };
            (workspace, owner)
        })
        .collect())
}

/// First and last name, else the address.
pub(super) fn person_name(user: &users::Model) -> String {
    let name = [user.first_name.as_deref(), user.last_name.as_deref()]
        .into_iter()
        .flatten()
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    if name.is_empty() {
        user.email.clone()
    } else {
        name
    }
}

fn status(row: &Row, licence: &workspace_licences::Model, joined: bool) -> &'static str {
    if row.partner_collects() && licence.status != "active" {
        "paused"
    } else if !joined {
        "invited"
    } else if row.subscription_status.as_deref() == Some("past_due") {
        "payment_failed"
    } else {
        "active"
    }
}

/// The partner's workspaces as the portal shows them; only `id` when given.
pub(super) async fn views(
    master: &PgPool,
    partner_id: &str,
    id: Option<&str>,
) -> Result<Vec<View>, DbErr> {
    let sold = sold(master, partner_id, id).await?;
    let ids: Vec<String> = sold.iter().map(|(row, _)| row.id.clone()).collect();
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let mut owners = owners(master, &ids).await?;
    let mut invited = invited(master, &ids).await?;
    let slugs: HashMap<String, String> = plans::Entity::find()
        .select_only()
        .columns([plans::Column::Id, plans::Column::Slug])
        .into_tuple::<(String, String)>()
        .all(&orm(master))
        .await?
        .into_iter()
        .collect();
    let credits: HashMap<String, i32> = workspace_credits::Entity::find()
        .select_only()
        .columns([
            workspace_credits::Column::WorkspaceId,
            workspace_credits::Column::CurrentBalance,
        ])
        .filter(workspace_credits::Column::WorkspaceId.is_in(&ids))
        .into_tuple::<(String, i32)>()
        .all(&orm(master))
        .await?
        .into_iter()
        .collect();
    Ok(sold
        .into_iter()
        .map(|(row, licence)| {
            let owner = owners.remove(&row.id);
            let status = status(&row, &licence, owner.is_some());
            let asked = invited.remove(&row.id).unwrap_or_default();
            // Seats bought by the customer; until then what the partner filled in.
            let users = if !row.partner_collects() && row.purchased_seats > 0 {
                row.purchased_seats
            } else {
                licence.max_seats.unwrap_or(0)
            };
            let (owner_name, owner_email) = match owner {
                Some(owner) => (
                    Some(owner.name).filter(|name| !name.is_empty()),
                    Some(owner.email).filter(|e| !e.is_empty()).unwrap_or(asked),
                ),
                None => (None, asked),
            };
            View {
                owner_name,
                owner_email,
                plan: licence
                    .feature_plan_id
                    .as_ref()
                    .and_then(|plan| slugs.get(plan).cloned())
                    .unwrap_or_default(),
                users,
                price: stated_price(&licence.resale_pricing),
                status,
                credits_left: credits.get(&row.id).copied().unwrap_or(0),
                invited_at: Some(iso_timestamp(licence.created_at)),
                retry_at: None,
                id: row.id,
                name: row.name,
            }
        })
        .collect())
}
