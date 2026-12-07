//! The master phone number registry (`lib/phone-registry.ts`): which
//! workspace (Clerk org id) a dialled number belongs to, for inbound calls.

use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect,
};
use time::PrimitiveDateTime;
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_schema::master::{phone_number_registry as registry, workspaces};

/// `normalizeE164(raw)`: digits with a leading `+`.
pub(crate) fn normalize_e164(raw: &str) -> String {
    let trimmed = weldsuite_kit::validation::js_trim(raw);
    let digits = |text: &str| -> String { text.chars().filter(char::is_ascii_digit).collect() };
    if let Some(rest) = trimmed.strip_prefix('+') {
        return format!("+{}", digits(rest));
    }
    let only = digits(trimmed);
    if only.is_empty() {
        trimmed.to_owned()
    } else {
        format!("+{only}")
    }
}

/// One registry entry to write.
pub(crate) struct Entry<'a> {
    pub(crate) phone_number: &'a str,
    pub(crate) clerk_org_id: &'a str,
    pub(crate) voip_phone_number_id: &'a str,
    pub(crate) is_active: bool,
}

/// `upsertPhoneNumberRegistry(env, args)`: a select, then an update or an
/// insert, as the worker does.
pub(crate) async fn upsert(master: Option<&PgPool>, entry: Entry<'_>) -> Result<(), String> {
    let master = orm(master.ok_or("no master database")?);
    let phone_number = normalize_e164(entry.phone_number);
    let now = utc_now();
    let existing: Option<String> = registry::Entity::find()
        .select_only()
        .column(registry::Column::PhoneNumber)
        .filter(registry::Column::PhoneNumber.eq(&phone_number))
        .limit(1)
        .into_tuple()
        .one(&master)
        .await
        .map_err(|error| error.to_string())?;
    if existing.is_some() {
        registry::Entity::update_many()
            .col_expr(
                registry::Column::ClerkOrgId,
                Expr::value(entry.clerk_org_id),
            )
            .col_expr(
                registry::Column::VoipPhoneNumberId,
                Expr::value(entry.voip_phone_number_id),
            )
            .col_expr(registry::Column::IsActive, Expr::value(entry.is_active))
            .col_expr(registry::Column::UpdatedAt, Expr::value(now))
            .filter(registry::Column::PhoneNumber.eq(&phone_number))
            .exec(&master)
            .await
            .map_err(|error| error.to_string())?;
        return Ok(());
    }
    registry::Entity::insert(registry::ActiveModel {
        phone_number: Set(phone_number),
        clerk_org_id: Set(entry.clerk_org_id.to_owned()),
        voip_phone_number_id: Set(entry.voip_phone_number_id.to_owned()),
        is_active: Set(entry.is_active),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    })
    .exec_without_returning(&master)
    .await
    .map_err(|error| error.to_string())?;
    Ok(())
}

/// A workspace's own registry row: the number, the workspace (Clerk org id)
/// and the number's row in its tenant (`OwnRegistryRow`).
pub(crate) struct OwnRow<'a> {
    pub(crate) phone_number: &'a str,
    pub(crate) clerk_org_id: &'a str,
    pub(crate) voip_phone_number_id: &'a str,
}

/// The caller's own entry: the number, the workspace and the tenant row.
fn own(row: &OwnRow<'_>) -> Condition {
    Condition::all()
        .add(registry::Column::PhoneNumber.eq(normalize_e164(row.phone_number)))
        .add(registry::Column::ClerkOrgId.eq(row.clerk_org_id))
        .add(registry::Column::VoipPhoneNumberId.eq(row.voip_phone_number_id))
}

/// `deactivatePhoneNumberRegistry(env, row)`: switch the caller's own entry
/// off. Another workspace's entry for the number is left alone.
pub(crate) async fn deactivate(master: Option<&PgPool>, row: OwnRow<'_>) -> Result<(), String> {
    let master = orm(master.ok_or("no master database")?);
    registry::Entity::update_many()
        .col_expr(registry::Column::IsActive, Expr::value(false))
        .col_expr(registry::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(own(&row))
        .exec(&master)
        .await
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// `releasePhoneNumberRegistry(env, row)`: delete the caller's own entry.
pub(crate) async fn release(master: Option<&PgPool>, row: OwnRow<'_>) -> Result<(), String> {
    let master = orm(master.ok_or("no master database")?);
    registry::Entity::delete_many()
        .filter(own(&row))
        .exec(&master)
        .await
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// `claimPhoneNumberRegistry(env, row)`: claim a number in one conditional
/// write. True when the number was free, or the existing entry is this
/// workspace's own and names this row or one of `reclaim_ids`; an entry of
/// another workspace holds the number (false, nothing written).
pub(crate) async fn claim(
    master: Option<&PgPool>,
    row: OwnRow<'_>,
    reclaim_ids: &[String],
) -> Result<bool, String> {
    let master = orm(master.ok_or("no master database")?);
    let mut ids: Vec<String> = vec![row.voip_phone_number_id.to_owned()];
    ids.extend(reclaim_ids.iter().cloned());
    let now = utc_now();
    // `on conflict (phone_number) do update … where` the entry is ours: the
    // insert, or the update its condition lets through, is the claim.
    let claimed = registry::Entity::insert(registry::ActiveModel {
        phone_number: Set(normalize_e164(row.phone_number)),
        clerk_org_id: Set(row.clerk_org_id.to_owned()),
        voip_phone_number_id: Set(row.voip_phone_number_id.to_owned()),
        is_active: Set(true),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    })
    .on_conflict(
        OnConflict::column(registry::Column::PhoneNumber)
            .update_columns([
                registry::Column::VoipPhoneNumberId,
                registry::Column::IsActive,
                registry::Column::UpdatedAt,
            ])
            .action_cond_where(
                Condition::all()
                    .add(registry::Column::ClerkOrgId.eq(row.clerk_org_id))
                    .add(registry::Column::VoipPhoneNumberId.is_in(ids)),
            )
            .to_owned(),
    )
    .exec_without_returning(&master)
    .await
    .map_err(|error| error.to_string())?;
    Ok(claimed > 0)
}

/// The reference a workspace's registry rows carry: its Clerk org id, or
/// its own id for a workspace without one. The tenant resolver takes either.
pub(crate) fn reference(clerk_org_id: Option<&str>, workspace_id: &str) -> String {
    clerk_org_id
        .filter(|org| !org.is_empty())
        .unwrap_or(workspace_id)
        .to_owned()
}

/// [`reference`] of a workspace known by its id only (a callback).
pub(crate) async fn reference_of(
    master: &PgPool,
    workspace_id: &str,
) -> Result<Option<String>, DbErr> {
    let found: Option<Option<String>> = workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::ClerkOrgId)
        .filter(workspaces::Column::Id.eq(workspace_id))
        .into_tuple()
        .one(&orm(master))
        .await?;
    Ok(found.map(|org| reference(org.as_deref(), workspace_id)))
}

/// A number bought from the carrier, as its registry row records it.
pub(crate) struct Bought<'a> {
    pub(crate) phone_number: &'a str,
    pub(crate) clerk_org_id: &'a str,
    pub(crate) voip_phone_number_id: &'a str,
    pub(crate) provider: &'a str,
    pub(crate) country_code: &'a str,
    pub(crate) number_type: &'a str,
    pub(crate) monthly_price_tokens: i32,
    /// The start of the first month not paid for.
    pub(crate) paid_until: PrimitiveDateTime,
}

/// Registers a bought number to the workspace, with what the renewal job
/// bills it by. False when another workspace holds the number.
pub(crate) async fn register_bought(
    master: Option<&PgPool>,
    bought: Bought<'_>,
) -> Result<bool, String> {
    let master = orm(master.ok_or("no master database")?);
    let now = utc_now();
    let written = registry::Entity::insert(registry::ActiveModel {
        phone_number: Set(normalize_e164(bought.phone_number)),
        clerk_org_id: Set(bought.clerk_org_id.to_owned()),
        voip_phone_number_id: Set(bought.voip_phone_number_id.to_owned()),
        is_active: Set(true),
        created_at: Set(now),
        updated_at: Set(now),
        provider: Set(Some(bought.provider.to_owned())),
        country_code: Set(Some(bought.country_code.to_owned())),
        number_type: Set(Some(bought.number_type.to_owned())),
        monthly_price_tokens: Set(Some(bought.monthly_price_tokens)),
        paid_until: Set(Some(bought.paid_until)),
        paused_at: Set(None),
        renewal_reminded_at: Set(None),
    })
    .on_conflict(
        OnConflict::column(registry::Column::PhoneNumber)
            .update_columns([
                registry::Column::VoipPhoneNumberId,
                registry::Column::IsActive,
                registry::Column::UpdatedAt,
                registry::Column::Provider,
                registry::Column::CountryCode,
                registry::Column::NumberType,
                registry::Column::MonthlyPriceTokens,
                registry::Column::PaidUntil,
                registry::Column::PausedAt,
                registry::Column::RenewalRemindedAt,
            ])
            // A number the carrier sold again, after this workspace
            // released it, may be taken over by its new owner.
            .action_cond_where(
                Condition::any()
                    .add(registry::Column::ClerkOrgId.eq(bought.clerk_org_id))
                    .add(registry::Column::IsActive.eq(false)),
            )
            .to_owned(),
    )
    .exec_without_returning(&master)
    .await
    .map_err(|error| error.to_string())?;
    Ok(written > 0)
}

/// Stops billing a released number: no more renewals, nothing paused.
pub(crate) async fn stop_billing(master: Option<&PgPool>, row: OwnRow<'_>) -> Result<(), String> {
    let master = orm(master.ok_or("no master database")?);
    registry::Entity::update_many()
        .col_expr(registry::Column::IsActive, Expr::value(false))
        .col_expr(
            registry::Column::MonthlyPriceTokens,
            Expr::value(Option::<i32>::None),
        )
        .col_expr(
            registry::Column::PausedAt,
            Expr::value(Option::<PrimitiveDateTime>::None),
        )
        .col_expr(registry::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(own(&row))
        .exec(&master)
        .await
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// What the registry records about one of the workspace's numbers beyond who
/// owns it: `(monthly tokens, paid until, paused at)`.
pub(crate) type Billing = (
    Option<i32>,
    Option<PrimitiveDateTime>,
    Option<PrimitiveDateTime>,
);

/// The billing columns of the active registry rows of `ids` (the workspace's
/// `voip_phone_numbers` ids), keyed by that id.
pub(crate) async fn billing_of(
    master: &PgPool,
    clerk_org_id: &str,
    ids: &[String],
) -> Result<std::collections::HashMap<String, Billing>, DbErr> {
    if ids.is_empty() {
        return Ok(std::collections::HashMap::new());
    }
    let rows: Vec<(String, Billing)> = registry::Entity::find()
        .select_only()
        .columns([
            registry::Column::VoipPhoneNumberId,
            registry::Column::MonthlyPriceTokens,
            registry::Column::PaidUntil,
            registry::Column::PausedAt,
        ])
        .filter(registry::Column::ClerkOrgId.eq(clerk_org_id))
        .filter(registry::Column::VoipPhoneNumberId.is_in(ids))
        .into_tuple::<(
            String,
            Option<i32>,
            Option<PrimitiveDateTime>,
            Option<PrimitiveDateTime>,
        )>()
        .all(&orm(master))
        .await?
        .into_iter()
        .map(|(id, price, until, paused)| (id, (price, until, paused)))
        .collect();
    Ok(rows.into_iter().collect())
}

/// Whether the number's registry entry is paused for an unpaid month: such a
/// number takes and makes no calls.
pub(crate) async fn is_paused(master: &PgPool, phone_number: &str) -> Result<bool, DbErr> {
    let paused: Option<Option<PrimitiveDateTime>> = registry::Entity::find()
        .select_only()
        .column(registry::Column::PausedAt)
        .filter(registry::Column::PhoneNumber.eq(normalize_e164(phone_number)))
        .filter(registry::Column::IsActive.eq(true))
        .limit(1)
        .into_tuple()
        .one(&orm(master))
        .await?;
    Ok(paused.flatten().is_some())
}

/// `lookupPhoneNumberRegistry(masterDb, phoneNumber)`: the active entry's
/// `(clerkOrgId, voipPhoneNumberId)`.
pub(crate) async fn lookup(
    master: &PgPool,
    phone_number: &str,
) -> Result<Option<(String, String)>, DbErr> {
    let row: Option<(String, String, bool)> = registry::Entity::find()
        .select_only()
        .columns([
            registry::Column::ClerkOrgId,
            registry::Column::VoipPhoneNumberId,
            registry::Column::IsActive,
        ])
        .filter(registry::Column::PhoneNumber.eq(normalize_e164(phone_number)))
        .limit(1)
        .into_tuple()
        .one(&orm(master))
        .await?;
    Ok(row
        .filter(|(_, _, active)| *active)
        .map(|(org, id, _)| (org, id)))
}

#[cfg(test)]
mod tests {
    use super::normalize_e164;

    #[test]
    fn numbers_normalise_like_the_worker() {
        assert_eq!(normalize_e164(" +31 (20) 123-4567 "), "+31201234567");
        assert_eq!(normalize_e164("0031 20 1234567"), "+0031201234567");
        assert_eq!(normalize_e164("unknown"), "unknown");
    }
}
