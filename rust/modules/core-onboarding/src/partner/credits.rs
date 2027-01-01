//! `POST /workspaces/{id}/credits`: extra AI credits for a customer, on the
//! partner's account. They are bought tokens at once, and settled with the
//! month ([`super::money`]).

use axum::body::Bytes;
use axum::extract::{Path, State};
use http::{HeaderMap, StatusCode};
use sea_orm::prelude::BigDecimal;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, ConnectionTrait, DbErr, EntityTrait, ExprTrait as _,
    QueryFilter, QuerySelect,
};
use serde::Deserialize;
use serde_json::json;
use weldsuite_core_domain::wallet::add_bought_tokens;
use weldsuite_db::{OrmConn, orm_error};
use weldsuite_kit::{ApiError, generate_id};
use weldsuite_schema::master::{partner_credit_grants, partners};

use super::customers::{own, shown};
use super::money::next_payout;
use super::terms::{cents, record_change};
use super::{Answer, Member, Need, PartnerState, body, failed, member, refused};
use crate::caller::OnboardingCaller;

/// Credits are sold by this many.
const PACK: i32 = 1000;

/// What a pack costs, in cents.
pub(super) const PACK_PRICE: i64 = 1000;

/// The packs of one request.
const MOST_PACKS: i32 = 10;

/// What a partner that collects itself may add within 30 days, in cents: it
/// pays afterwards.
const MOST_OWED: i64 = 100_000;

#[derive(Deserialize)]
struct Asked {
    credits: i32,
}

/// The cents of the extra credits the partner gave in the last 30 days.
async fn given(db: &impl ConnectionTrait, partner_id: &str) -> Result<i64, DbErr> {
    use partner_credit_grants::Column;
    let since = Expr::current_timestamp().sub(Expr::val("30 days").cast_as("interval"));
    let amounts: Vec<BigDecimal> = partner_credit_grants::Entity::find()
        .select_only()
        .column(Column::Amount)
        .filter(Column::PartnerId.eq(partner_id))
        .filter(Expr::col(Column::CreatedAt).gte(since))
        .into_tuple()
        .all(db)
        .await?;
    Ok(amounts.iter().map(cents).sum())
}

/// Refuses credits the partner has no money coming for, or too many to owe.
async fn refuse_unpaid(
    state: &PartnerState,
    db: &impl ConnectionTrait,
    member: &Member,
    invoiced: bool,
    cost: i64,
) -> Result<(), ApiError> {
    let partner = &member.partner;
    if invoiced {
        let owed = given(db, &partner.id).await.map_err(failed)?;
        if owed + cost > MOST_OWED {
            return Err(refused(
                StatusCode::CONFLICT,
                "CREDITS_LIMIT",
                "You added the most extra credits a partner can in 30 days. Contact WeldSuite for more.",
            ));
        }
    } else if next_payout(&state.master, partner).await.map_err(failed)? < cost {
        return Err(refused(
            StatusCode::CONFLICT,
            "PAYOUT_TOO_LOW",
            "Your next payout doesn't cover these credits yet. Add them once your customers have paid.",
        ));
    }
    Ok(())
}

pub(super) async fn add(
    State(state): State<PartnerState>,
    caller: OnboardingCaller,
    Path(id): Path<String>,
    headers: HeaderMap,
    bytes: Bytes,
) -> Answer {
    let member = member(&state, caller, &headers, Need::Sell).await?;
    let Asked { credits } = body(&bytes)?;
    if credits < PACK || credits % PACK != 0 || credits > PACK * MOST_PACKS {
        return Err(ApiError::bad_request(
            "Add credits by the thousand, at most 10,000 at a time.",
        ));
    }
    let key = headers
        .get("idempotency-key")
        .and_then(|value| value.to_str().ok())
        .filter(|key| !key.is_empty() && key.len() <= 64)
        .ok_or_else(|| ApiError::bad_request("Idempotency-Key is required"))?;
    let (row, _) = own(&state, &member, &id).await?;
    let partner = &member.partner;
    let cost = i64::from(credits / PACK) * PACK_PRICE;
    let begun = state.master.begin().await;
    let mut tx = begun.map_err(orm_error).map_err(failed)?;
    let db = OrmConn::new(&mut tx);
    // One grant of a partner at a time, so two can't spend the same payout.
    partners::Entity::find_by_id(partner.id.clone())
        .lock_exclusive()
        .one(&db)
        .await
        .map_err(failed)?;
    let added = add_bought_tokens(
        &db,
        &id,
        credits,
        format!("partner_credits:{}:{id}:{key}", partner.id),
        format!("Added by {}", partner.name),
        json!({ "partnerId": partner.id }),
    )
    .await
    .map_err(failed)?;
    if let Some(transaction) = added {
        refuse_unpaid(&state, &db, &member, row.partner_collects(), cost).await?;
        partner_credit_grants::Entity::insert(partner_credit_grants::ActiveModel {
            id: Set(generate_id("pcg")),
            partner_id: Set(partner.id.clone()),
            workspace_id: Set(id.clone()),
            credits: Set(credits),
            unit_price: Set(BigDecimal::new(PACK_PRICE.into(), 2) / BigDecimal::from(PACK)),
            amount: Set(BigDecimal::new(cost.into(), 2)),
            credit_transaction_id: Set(Some(transaction)),
            granted_by: Set(Some(member.user_id.clone())),
            ..Default::default()
        })
        .exec_without_returning(&db)
        .await
        .map_err(failed)?;
        let what = format!("added {},000 AI credits", credits / PACK);
        let snapshot = json!({ "credits": credits });
        record_change(&db, &partner.id, &id, &member.user_id, &what, snapshot)
            .await
            .map_err(failed)?;
        tx.commit().await.map_err(orm_error).map_err(failed)?;
    }
    shown(&state, &member, &id).await
}
