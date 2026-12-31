//! `GET|PATCH /account`: the partner, what it may sell and who works there.

use std::collections::HashMap;

use axum::body::Bytes;
use axum::extract::State;
use http::{HeaderMap, StatusCode};
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder};
use serde::Deserialize;
use serde_json::{Value, json};
use weldsuite_books_domain::identifiers::{is_valid_iban, normalize_iban};
use weldsuite_db::orm;
use weldsuite_kit::ApiError;
use weldsuite_schema::master::{partner_members, partners, users, workspaces};

use super::terms::{contract, keep_percent, offers};
use super::view::person_name;
use super::{Answer, Member, Need, PartnerState, body, data, email, failed, member, refused};
use crate::caller::OnboardingCaller;
use crate::territory::{partner_admin_emails, system_mail};

const COLLECTS_WELDSUITE: &str = "weldsuite";
pub(super) const COLLECTS_PARTNER: &str = "partner";

/// What 1,000 extra AI credits cost, in cents.
const CREDIT_PACK_PRICE: i64 = 1000;

/// The VAT on what WeldSuite and the partner invoice each other: the Dutch
/// rate within the Netherlands, elsewhere none (the receiver accounts for it).
pub(super) fn vat_percent(country: Option<&str>) -> u8 {
    if country.is_none_or(|country| country.eq_ignore_ascii_case("NL")) {
        21
    } else {
        0
    }
}

/// `NL91ABNA0417164300` as `NL•• •••• •••• 00`.
fn masked(iban: &str) -> String {
    let (Some(country), Some(end)) = (iban.get(..2), iban.len().checked_sub(2)) else {
        return "••••".to_owned();
    };
    format!(
        "{country}•• •••• •••• {}",
        iban.get(end..).unwrap_or_default()
    )
}

/// `Account` in the portal's `src/lib/types.ts`.
async fn account(state: &PartnerState, member: &Member) -> Result<Value, DbErr> {
    let partner = &member.partner;
    let master = &state.master;
    let contract = contract(master, &partner.id).await?;
    let plans = offers(master, contract.as_ref()).await?;
    let team = partner_members::Entity::find()
        .filter(partner_members::Column::PartnerId.eq(&partner.id))
        .order_by_asc(partner_members::Column::CreatedAt)
        .all(&orm(master))
        .await?;
    let people: HashMap<String, users::Model> = users::Entity::find()
        .filter(users::Column::Id.is_in(team.iter().filter_map(|m| m.user_id.as_ref())))
        .all(&orm(master))
        .await?
        .into_iter()
        .map(|user| (user.id.clone(), user))
        .collect();
    let me = people.get(&member.user_id);
    let names: Vec<Value> = team
        .iter()
        .map(|m| {
            let person = m.user_id.as_ref().and_then(|id| people.get(id));
            json!({
                "id": m.id,
                "name": person.map(person_name).unwrap_or_default(),
                "email": m.email,
                "role": m.role,
                "accepted": m.accepted_at.is_some(),
            })
        })
        .collect();
    Ok(json!({
        "id": partner.id,
        "name": partner.name,
        "status": partner.status,
        "me": {
            "firstName": me.and_then(|p| p.first_name.clone()).unwrap_or_default(),
            "name": me.map(person_name).unwrap_or_default(),
            "role": member.role,
        },
        "collects": partner.collects,
        "mayCollect": partner.may_collect,
        "collectRequested": partner.collect_requested_at.is_some() && !partner.may_collect,
        "keepPercent": keep_percent(contract.as_ref()),
        "vatPercent": vat_percent(partner.country.as_deref()),
        "payoutAccount": partner.payout_account.as_deref().map(masked),
        "creditPackPrice": CREDIT_PACK_PRICE,
        "supportEmail": partner.support_email,
        "supportPhone": partner.support_phone,
        "plans": plans,
        "team": names,
    }))
}

pub(super) async fn read(
    State(state): State<PartnerState>,
    caller: OnboardingCaller,
    headers: HeaderMap,
) -> Answer {
    let member = member(&state, caller, &headers, Need::Read).await?;
    Ok(data(account(&state, &member).await.map_err(failed)?))
}

/// What the owner changes; a field left out stays.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Change {
    name: Option<String>,
    /// Empty removes it, like the phone number.
    support_email: Option<String>,
    support_phone: Option<String>,
    collects: Option<String>,
    payout_account: Option<String>,
}

fn emptied(text: &str) -> Option<String> {
    Some(text.trim().to_owned()).filter(|text| !text.is_empty())
}

/// Who collects can't change while the partner has customers: each workspace
/// is billed one way, and so is the money between the partner and WeldSuite.
/// Read from the customers, as a partner that never chose can have some.
async fn refuse_switch(
    state: &PartnerState,
    partner: &partners::Model,
    collects: &str,
) -> Result<(), ApiError> {
    let billed = if collects == COLLECTS_PARTNER {
        "partner"
    } else {
        "direct"
    };
    let customers = workspaces::Entity::find()
        .filter(workspaces::Column::PartnerId.eq(&partner.id))
        .filter(workspaces::Column::DeletedAt.is_null())
        .filter(workspaces::Column::BillingMode.ne(billed))
        .count(&orm(&state.master))
        .await
        .map_err(failed)?;
    if customers == 0 {
        return Ok(());
    }
    Err(refused(
        StatusCode::CONFLICT,
        "HAS_CUSTOMERS",
        "You already have customers. Ask WeldSuite to change who collects from them.",
    ))
}

pub(super) async fn change(
    State(state): State<PartnerState>,
    caller: OnboardingCaller,
    headers: HeaderMap,
    bytes: Bytes,
) -> Answer {
    use partners::Column;
    let mut member = member(&state, caller, &headers, Need::Settings).await?;
    let change: Change = body(&bytes)?;
    let mut update = partners::Entity::update_many();
    if let Some(name) = &change.name {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 255 {
            return Err(ApiError::bad_request(
                "Enter a name of at most 255 characters.",
            ));
        }
        update = update.col_expr(Column::Name, Expr::value(name));
    }
    if let Some(text) = change.support_email.as_deref() {
        let address = match emptied(text) {
            Some(text) => Some(
                email(&text)
                    .ok_or_else(|| ApiError::bad_request("This isn't a valid email address."))?,
            ),
            None => None,
        };
        update = update.col_expr(Column::SupportEmail, Expr::value(address));
    }
    if let Some(text) = change.support_phone.as_deref() {
        let phone = emptied(text);
        if phone.as_ref().is_some_and(|p| p.chars().count() > 40) {
            return Err(ApiError::bad_request(
                "A phone number has at most 40 characters.",
            ));
        }
        update = update.col_expr(Column::SupportPhone, Expr::value(phone));
    }
    let mut new_account = false;
    if let Some(text) = change.payout_account.as_deref() {
        if !is_valid_iban(text) {
            return Err(ApiError::bad_request("This isn't a valid IBAN."));
        }
        let iban = normalize_iban(text);
        new_account = member.partner.payout_account.as_ref() != Some(&iban);
        update = update.col_expr(Column::PayoutAccount, Expr::value(iban));
    }
    if let Some(collects) = change.collects.as_deref() {
        let asked = match collects {
            COLLECTS_WELDSUITE | COLLECTS_PARTNER => collects,
            _ => return Err(ApiError::bad_request("Choose who collects.")),
        };
        // Not approved yet: WeldSuite collects until it is.
        let applied = if asked == COLLECTS_PARTNER && !member.partner.may_collect {
            update = update.col_expr(Column::CollectRequestedAt, Expr::current_timestamp());
            COLLECTS_WELDSUITE
        } else {
            // Choosing WeldSuite takes back an earlier request.
            if asked == COLLECTS_WELDSUITE {
                let none = Option::<time::OffsetDateTime>::None;
                update = update.col_expr(Column::CollectRequestedAt, Expr::value(none));
            }
            asked
        };
        refuse_switch(&state, &member.partner, applied).await?;
        update = update.col_expr(Column::Collects, Expr::value(applied));
    }
    update
        .col_expr(Column::UpdatedAt, Expr::current_timestamp())
        .filter(Column::Id.eq(&member.partner.id))
        .exec(&orm(&state.master))
        .await
        .map_err(failed)?;
    if let Some(partner) = partners::Entity::find_by_id(member.partner.id.clone())
        .one(&orm(&state.master))
        .await
        .map_err(failed)?
    {
        member.partner = partner;
    }
    if new_account {
        tell_new_account(&state, &member.partner).await;
    }
    Ok(data(account(&state, &member).await.map_err(failed)?))
}

/// Tells the partner's owners and admins that payouts go elsewhere from now
/// on, in case it wasn't one of them. A failure is logged.
async fn tell_new_account(state: &PartnerState, partner: &partners::Model) {
    let Some(mail) = &state.mail else {
        return;
    };
    let to = match partner_admin_emails(&state.master, &partner.id).await {
        Ok(to) if !to.is_empty() => to,
        Ok(_) => return,
        Err(error) => {
            tracing::error!(%error, partner = %partner.id, "partner: new payout account not mailed");
            return;
        }
    };
    let account = partner
        .payout_account
        .as_deref()
        .map(masked)
        .unwrap_or_default();
    let text = format!(
        "The bank account for payouts to {} was changed to {account}.\n\n\
         Didn't you or a colleague do this? Contact WeldSuite right away.",
        partner.name
    );
    let message = system_mail(
        super::mail_from(),
        &to,
        "Your bank account for payouts was changed".to_owned(),
        text,
    );
    if let Err(error) = mail.send_boxed(message).await {
        tracing::error!(%error, partner = %partner.id, "partner: new payout account not mailed");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_account_number_never_comes_back_whole() {
        assert_eq!(masked("NL91ABNA0417164300"), "NL•• •••• •••• 00");
        assert_eq!(masked("N"), "••••");
        assert_eq!(masked(""), "••••");
    }

    #[test]
    fn vat_is_dutch_or_none() {
        assert_eq!(vat_percent(Some("nl")), 21);
        assert_eq!(vat_percent(None), 21);
        assert_eq!(vat_percent(Some("BE")), 0);
    }
}
