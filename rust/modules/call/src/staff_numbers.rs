//! Carrier numbers by hand, for staff (`weldsuite admin phone-numbers`), until
//! ordering numbers is built into the platform: attach a number the install
//! holds at the carrier (DIDWW) to a workspace, list a workspace's numbers and
//! take one away. A number is a tenant `voip_phone_numbers` row (provider
//! `didww`, `provider_phone_number_id` the carrier's DID id) and a master
//! `phone_number_registry` row, which says which workspace a dialled number
//! belongs to; the binary opens the databases and audits the change.

use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, EntityTrait, Order, QueryFilter, QueryOrder, QuerySelect,
};
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_schema::master::{phone_number_registry, workspaces};
use weldsuite_schema::tenant::voip_phone_numbers as numbers;

use crate::livekit_calls::{PROVIDER, e164};
use crate::registry::{self, OwnRow};

/// A workspace as the registry knows it.
#[derive(Debug, Clone, Copy)]
pub struct Workspace<'a> {
    /// `workspaces.id`.
    pub id: &'a str,
    /// The identity provider's organization id, when it has one.
    pub clerk_org_id: Option<&'a str>,
}

impl Workspace<'_> {
    /// What the registry stores for this workspace: its organization id when
    /// it has one, else `workspaces.id`.
    fn registry_org(&self) -> &str {
        self.clerk_org_id.unwrap_or(self.id)
    }

    /// Whether a registry row's workspace is this one.
    fn owns(&self, org: &str) -> bool {
        org == self.id || self.clerk_org_id == Some(org)
    }
}

/// The number to attach.
#[derive(Debug, Clone, Copy)]
pub struct NewNumber<'a> {
    pub number: &'a str,
    /// The carrier's id of the DID, kept as `provider_phone_number_id`.
    pub did_id: Option<&'a str>,
    /// The name members see for it.
    pub name: Option<&'a str>,
    pub make_default: bool,
}

/// One of a workspace's numbers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NumberRow {
    pub id: String,
    pub phone_number: String,
    pub provider: String,
    pub status: String,
    pub display_name: Option<String>,
    pub provider_phone_number_id: Option<String>,
    pub is_default: bool,
    pub allow_inbound: bool,
    pub allow_outbound: bool,
}

/// `number` as E.164, or why not.
pub fn parse_number(number: &str) -> Result<String, String> {
    e164(number).ok_or_else(|| {
        format!("{number} is not an international number (E.164, for example +31201234567).")
    })
}

/// The registry's workspace id for `workspace_id`: its organization id when
/// the workspace has one.
pub async fn organization_of(
    master: &PgPool,
    workspace_id: &str,
) -> Result<Option<String>, String> {
    let found: Option<Option<String>> = workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::ClerkOrgId)
        .filter(workspaces::Column::Id.eq(workspace_id))
        .limit(1)
        .into_tuple()
        .one(&orm(master))
        .await
        .map_err(|error| error.to_string())?;
    Ok(found.flatten().filter(|org| !org.is_empty()))
}

/// The country a number's code stands for, as the number list shows it; `INTL`
/// for the rest.
fn country_of(number: &str) -> &'static str {
    const CODES: &[(&str, &str)] = &[
        ("+1", "US"),
        ("+31", "NL"),
        ("+32", "BE"),
        ("+33", "FR"),
        ("+34", "ES"),
        ("+39", "IT"),
        ("+41", "CH"),
        ("+43", "AT"),
        ("+44", "GB"),
        ("+45", "DK"),
        ("+46", "SE"),
        ("+47", "NO"),
        ("+49", "DE"),
        ("+352", "LU"),
        ("+353", "IE"),
    ];
    CODES
        .iter()
        .filter(|(prefix, _)| number.starts_with(prefix))
        .max_by_key(|(prefix, _)| prefix.len())
        .map_or("INTL", |(_, country)| country)
}

/// The workspace's live row for `number`, whatever its provider.
async fn live_row(tenant: &PgPool, number: &str) -> Result<Option<(String, String)>, String> {
    numbers::Entity::find()
        .select_only()
        .columns([numbers::Column::Id, numbers::Column::Provider])
        .filter(numbers::Column::PhoneNumber.eq(number))
        .filter(numbers::Column::DeletedAt.is_null())
        .limit(1)
        .into_tuple()
        .one(&orm(tenant))
        .await
        .map_err(|error| error.to_string())
}

/// Attach `new` to the workspace: the registry entry first (a number of
/// another workspace is refused before anything is written), then the row.
/// The new row's id, or why it was refused.
pub async fn add(
    master: &PgPool,
    tenant: &PgPool,
    workspace: Workspace<'_>,
    new: NewNumber<'_>,
) -> Result<(String, String), String> {
    let number = parse_number(new.number)?;
    if let Some((id, provider)) = live_row(tenant, &number).await? {
        return Err(format!(
            "{number} is already attached to this workspace ({id}, provider {provider})."
        ));
    }
    let entry: Option<(String, String)> = phone_number_registry::Entity::find()
        .select_only()
        .columns([
            phone_number_registry::Column::ClerkOrgId,
            phone_number_registry::Column::VoipPhoneNumberId,
        ])
        .filter(phone_number_registry::Column::PhoneNumber.eq(&number))
        .limit(1)
        .into_tuple()
        .one(&orm(master))
        .await
        .map_err(|error| error.to_string())?;
    let mut reclaim = Vec::new();
    if let Some((org, voip_id)) = entry {
        if !workspace.owns(&org) {
            return Err(format!(
                "{number} is registered to another workspace; release it there first."
            ));
        }
        // This workspace's own entry, left by a number taken away before.
        reclaim.push(voip_id);
    }
    let id = weldsuite_kit::generate_id("vpn");
    let org = workspace.registry_org();
    let claimed = registry::claim(
        Some(master),
        OwnRow {
            phone_number: &number,
            clerk_org_id: org,
            voip_phone_number_id: &id,
        },
        &reclaim,
    )
    .await?;
    if !claimed {
        return Err(format!("{number} is registered to another workspace."));
    }
    let now = utc_now();
    if new.make_default
        && let Err(error) = numbers::Entity::update_many()
            .col_expr(numbers::Column::IsDefault, Expr::value(false))
            .col_expr(numbers::Column::UpdatedAt, Expr::value(now))
            .filter(numbers::Column::IsDefault.eq(true))
            .filter(numbers::Column::DeletedAt.is_null())
            .exec(&orm(tenant))
            .await
    {
        release(master, &number, org, &id).await;
        return Err(error.to_string());
    }
    let inserted = numbers::Entity::insert(numbers::ActiveModel {
        id: Set(id.clone()),
        provider: Set(PROVIDER.to_owned()),
        phone_number: Set(number.clone()),
        formatted_number: Set(Some(number.clone())),
        country_code: Set(country_of(&number).to_owned()),
        number_type: Set(Some("local".to_owned())),
        status: Set("active".to_owned()),
        provider_phone_number_id: Set(new.did_id.map(str::to_owned)),
        display_name: Set(new.name.map(str::to_owned)),
        is_default: Set(Some(new.make_default)),
        allow_inbound: Set(Some(true)),
        allow_outbound: Set(Some(true)),
        enable_recording: Set(Some(false)),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    })
    .exec_without_returning(&orm(tenant))
    .await;
    if let Err(error) = inserted {
        release(master, &number, org, &id).await;
        return Err(error.to_string());
    }
    Ok((id, number))
}

/// Undo a registry claim whose row could not be written.
async fn release(master: &PgPool, number: &str, org: &str, id: &str) {
    let own = OwnRow {
        phone_number: number,
        clerk_org_id: org,
        voip_phone_number_id: id,
    };
    if let Err(error) = registry::release(Some(master), own).await {
        tracing::error!(%error, number, "[staff numbers] releasing the registry entry failed");
    }
}

/// The workspace's numbers that are not taken away, oldest first.
pub async fn list(tenant: &PgPool) -> Result<Vec<NumberRow>, String> {
    let rows = numbers::Entity::find()
        .filter(numbers::Column::DeletedAt.is_null())
        .order_by(numbers::Column::CreatedAt, Order::Asc)
        .all(&orm(tenant))
        .await
        .map_err(|error| error.to_string())?;
    Ok(rows
        .into_iter()
        .map(|row| NumberRow {
            id: row.id,
            phone_number: row.phone_number,
            provider: row.provider,
            status: row.status,
            display_name: row.display_name,
            provider_phone_number_id: row.provider_phone_number_id,
            is_default: row.is_default.unwrap_or(false),
            allow_inbound: row.allow_inbound.unwrap_or(true),
            allow_outbound: row.allow_outbound.unwrap_or(true),
        })
        .collect())
}

/// Take a carrier number away from the workspace: the row is marked deleted and
/// the registry entry switched off, as removing a number in the platform does.
/// The row's id; `None` when the workspace has no such number.
pub async fn remove(
    master: &PgPool,
    tenant: &PgPool,
    workspace: Workspace<'_>,
    number: &str,
) -> Result<Option<String>, String> {
    let number = parse_number(number)?;
    let found: Option<String> = numbers::Entity::find()
        .select_only()
        .column(numbers::Column::Id)
        .filter(numbers::Column::PhoneNumber.eq(&number))
        .filter(numbers::Column::Provider.eq(PROVIDER))
        .filter(numbers::Column::DeletedAt.is_null())
        .limit(1)
        .into_tuple()
        .one(&orm(tenant))
        .await
        .map_err(|error| error.to_string())?;
    let Some(id) = found else {
        return Ok(None);
    };
    let now = utc_now();
    numbers::Entity::update_many()
        .col_expr(numbers::Column::DeletedAt, Expr::value(now))
        .col_expr(numbers::Column::UpdatedAt, Expr::value(now))
        .filter(numbers::Column::Id.eq(&id))
        .exec(&orm(tenant))
        .await
        .map_err(|error| error.to_string())?;
    registry::deactivate(
        Some(master),
        OwnRow {
            phone_number: &number,
            clerk_org_id: workspace.registry_org(),
            voip_phone_number_id: &id,
        },
    )
    .await?;
    Ok(Some(id))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_longest_country_code_names_the_country() {
        assert_eq!(country_of("+31612345678"), "NL");
        assert_eq!(country_of("+35312345678"), "IE");
        assert_eq!(country_of("+14155550100"), "US");
        assert_eq!(country_of("+819012345678"), "INTL");
    }

    #[test]
    fn a_workspace_owns_its_registry_rows_under_either_id() {
        let workspace = Workspace {
            id: "ws_1",
            clerk_org_id: Some("org_1"),
        };
        assert!(workspace.owns("ws_1"));
        assert!(workspace.owns("org_1"));
        assert!(!workspace.owns("org_2"));
        assert_eq!(workspace.registry_org(), "org_1");
        let bare = Workspace {
            id: "ws_1",
            clerk_org_id: None,
        };
        assert_eq!(bare.registry_org(), "ws_1");
    }

    #[test]
    fn numbers_must_be_international() {
        assert_eq!(
            parse_number("+31 20 123 4567").as_deref(),
            Ok("+31201234567")
        );
        assert!(parse_number("020 123 4567").is_err());
    }
}
