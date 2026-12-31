//! What a partner may sell, and the terms a workspace is sold on.

use sea_orm::prelude::BigDecimal;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, QueryFilter,
    QueryOrder,
};
use serde::Serialize;
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_catalogs::app_store;
use weldsuite_core_domain::plan_catalogue::PlanLimits;
use weldsuite_core_domain::plan_terms::{Audience, PlanTerms};
use weldsuite_core_domain::wallet::{WalletRules, wallet_rules};
use weldsuite_db::{PgPool, canonical_app_code, orm, plan_stated_apps};
use weldsuite_kit::{ApiError, generate_id};
use weldsuite_schema::master::{
    partner_contracts, partner_workspace_requests, plans, workspace_licence_changes,
    workspace_licences,
};

/// WeldSuite's part of the price without a contract that says otherwise.
const DEFAULT_SHARE_BPS: i32 = 7500;

/// The most a user may cost a month, in cents: €10,000, as staff may ask
/// (ADR BILL-015).
const MAX_PRICE: i64 = 1_000_000;

/// The apps a new workspace WeldSuite collects for starts with, as far as its
/// plan has them; its owner adds the others.
const FIRST_APPS: [&str; 5] = ["crm", "projects", "weldconnect", "mail", "helpdesk"];

/// The contract in force.
pub(super) async fn contract(
    master: &PgPool,
    partner_id: &str,
) -> Result<Option<partner_contracts::Model>, DbErr> {
    contract_at(master, partner_id, OffsetDateTime::now_utc()).await
}

/// The contract in force at `at`.
pub(super) async fn contract_at(
    master: &PgPool,
    partner_id: &str,
    at: OffsetDateTime,
) -> Result<Option<partner_contracts::Model>, DbErr> {
    use partner_contracts::Column;
    partner_contracts::Entity::find()
        .filter(Column::PartnerId.eq(partner_id))
        .filter(Column::EffectiveFrom.lte(at))
        .filter(
            Condition::any()
                .add(Column::EffectiveTo.is_null())
                .add(Column::EffectiveTo.gt(at)),
        )
        .order_by_desc(Column::EffectiveFrom)
        .one(&orm(master))
        .await
}

/// `WeldSuite`'s part of the price, in hundredths of a percent.
pub(super) fn share_bps(contract: Option<&partner_contracts::Model>) -> i32 {
    contract
        .map_or(DEFAULT_SHARE_BPS, |contract| contract.revenue_share_bps)
        .clamp(0, 10_000)
}

/// The part of the price the partner keeps, in percent.
pub(super) fn keep_percent(contract: Option<&partner_contracts::Model>) -> f64 {
    f64::from(10_000 - share_bps(contract)) / 100.0
}

/// A price column in cents.
pub(super) fn cents(amount: &BigDecimal) -> i64 {
    amount
        .with_scale(2)
        .to_plain_string()
        .replace('.', "")
        .parse()
        .unwrap_or(0)
}

/// A plan as a partner sells it. Prices are cents per user a month, before VAT.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Offer {
    #[serde(skip)]
    pub(super) id: String,
    pub(super) slug: String,
    pub(super) name: String,
    /// What it costs on weldsuite.eu.
    pub(super) price: i64,
    /// The lowest price a partner may set: a month of the yearly price.
    pub(super) minimum: i64,
    pub(super) max_users: Option<i32>,
    #[serde(skip)]
    features: Option<Value>,
    #[serde(skip)]
    monthly_credits: i32,
}

impl Offer {
    /// `None` for a plan that isn't sold per user, to businesses, in euros.
    fn of(plan: plans::Model) -> Option<Self> {
        let terms = PlanTerms::from_features(plan.features.as_ref());
        let price = cents(&plan.price_monthly);
        if terms.flat_price
            || terms.price_includes_vat
            || terms.audience != Audience::Business
            || price <= 0
            || !plan.currency.eq_ignore_ascii_case("EUR")
        {
            return None;
        }
        let minimum = match cents(&plan.price_yearly) {
            yearly if yearly > 0 => ((yearly + 11) / 12).min(price),
            _ => price,
        };
        Some(Self {
            id: plan.id,
            slug: plan.slug,
            name: plan.name,
            price,
            minimum,
            max_users: plan.max_users.filter(|max| *max > 0),
            features: plan.features,
            monthly_credits: plan.monthly_credits.unwrap_or(0).max(0),
        })
    }

    /// Why `users` at `price` can't be sold on this plan.
    pub(super) fn refuse(&self, users: i32, price: i64) -> Result<(), ApiError> {
        if users < 1 {
            return Err(ApiError::bad_request("Enter at least 1 user."));
        }
        if let Some(max) = self.max_users.filter(|max| users > *max) {
            return Err(ApiError::bad_request(format!(
                "{} has at most {max} users.",
                self.name
            )));
        }
        if price < self.minimum {
            return Err(ApiError::new(
                http::StatusCode::BAD_REQUEST,
                "BELOW_MINIMUM",
                format!(
                    "{} costs at least {} per user.",
                    self.name,
                    euros(self.minimum)
                ),
            ));
        }
        if price > MAX_PRICE {
            return Err(ApiError::bad_request(format!(
                "A user costs at most {} a month.",
                euros(MAX_PRICE)
            )));
        }
        Ok(())
    }

    /// The apps the plan lists; every app of the store when it lists none.
    fn apps(&self) -> Vec<String> {
        self.features
            .as_ref()
            .and_then(plan_stated_apps)
            .unwrap_or_else(|| app_store().iter().map(|app| app.code.clone()).collect())
    }

    /// The plan's monthly credits for `users`, as a paid plan grants them.
    fn credits(&self, users: i32) -> i32 {
        let per_seat = self
            .features
            .as_ref()
            .and_then(|features| PlanLimits::from_features(features).included_tokens_per_seat);
        match (wallet_rules(), per_seat) {
            (WalletRules::Live, Some(per_seat)) => {
                i32::try_from(per_seat.max(0).saturating_mul(i64::from(users))).unwrap_or(i32::MAX)
            }
            _ => self.monthly_credits,
        }
    }
}

/// Cents as `€12.50`.
pub(super) fn euros(cents: i64) -> String {
    format!("€{}.{:02}", cents / 100, cents % 100)
}

/// The plans the partner may sell, in ladder order.
pub(super) async fn offers(
    master: &PgPool,
    contract: Option<&partner_contracts::Model>,
) -> Result<Vec<Offer>, DbErr> {
    let allowed: Vec<&str> = contract
        .and_then(|contract| contract.allowed_feature_plan_ids.as_array())
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let rows = plans::Entity::find()
        .filter(plans::Column::IsActive.eq(true))
        .filter(plans::Column::DeletedAt.is_null())
        .order_by_asc(plans::Column::SortOrder)
        .all(&orm(master))
        .await?;
    Ok(rows
        .into_iter()
        .filter(|plan| allowed.is_empty() || allowed.contains(&plan.id.as_str()))
        .filter_map(Offer::of)
        .collect())
}

/// The terms a workspace is sold on.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Terms<'a> {
    pub(super) offer: &'a Offer,
    pub(super) users: i32,
    /// Cents per user a month.
    pub(super) price: i64,
    /// The partner collects, not WeldSuite.
    pub(crate) collects_itself: bool,
}

/// `workspace_licences.resale_pricing`; `weldsuite_core_billing::resale` reads
/// it.
pub(super) fn pricing(price: i64) -> Value {
    json!({ "type": "per_seat", "currency": "EUR", "amount": price })
}

/// The price a licence states, in cents.
pub(super) fn stated_price(pricing: &Value) -> i64 {
    pricing["amount"].as_i64().unwrap_or(0)
}

impl Terms<'_> {
    pub(crate) fn plan_id(&self) -> &str {
        &self.offer.id
    }

    pub(super) fn first_apps_of(offer: &Offer) -> Vec<String> {
        let apps = offer.apps();
        FIRST_APPS
            .into_iter()
            .filter(|code| {
                let code = canonical_app_code(code);
                apps.iter().any(|app| canonical_app_code(app) == code)
            })
            .map(str::to_owned)
            .collect()
    }

    /// The apps installed at the start.
    pub(crate) fn first_apps(&self) -> Vec<String> {
        Self::first_apps_of(self.offer)
    }

    pub(crate) fn snapshot(&self) -> Value {
        json!({ "plan": self.offer.slug, "users": self.users, "price": self.price })
    }

    /// The licence row of a new workspace.
    pub(crate) async fn insert(
        &self,
        db: &impl ConnectionTrait,
        partner_id: &str,
        workspace_id: &str,
        user_id: &str,
    ) -> Result<(), DbErr> {
        workspace_licences::Entity::insert(workspace_licences::ActiveModel {
            id: Set(generate_id("wsl")),
            workspace_id: Set(workspace_id.to_owned()),
            partner_id: Set(partner_id.to_owned()),
            allowed_apps: Set(json!(self.offer.apps())),
            monthly_credits: Set(self.offer.credits(self.users)),
            max_seats: Set(Some(self.users)),
            feature_plan_id: Set(Some(self.offer.id.clone())),
            resale_pricing: Set(pricing(self.price)),
            status: Set("active".to_owned()),
            updated_by: Set(Some(user_id.to_owned())),
            ..Default::default()
        })
        .exec_without_returning(db)
        .await
        .map(drop)
    }

    /// The licence row after a change.
    pub(super) async fn update(
        &self,
        db: &impl ConnectionTrait,
        workspace_id: &str,
        user_id: &str,
    ) -> Result<(), DbErr> {
        use workspace_licences::Column;
        workspace_licences::Entity::update_many()
            .col_expr(Column::AllowedApps, Expr::value(json!(self.offer.apps())))
            .col_expr(
                Column::MonthlyCredits,
                Expr::value(self.offer.credits(self.users)),
            )
            .col_expr(Column::MaxSeats, Expr::value(self.users))
            .col_expr(Column::FeaturePlanId, Expr::value(self.offer.id.as_str()))
            .col_expr(Column::ResalePricing, Expr::value(pricing(self.price)))
            .col_expr(Column::UpdatedBy, Expr::value(user_id))
            .col_expr(Column::UpdatedAt, Expr::current_timestamp())
            .filter(Column::WorkspaceId.eq(workspace_id))
            .exec(db)
            .await
            .map(drop)
    }
}

/// One line of the workspace's history: `what` reads after the name of who
/// did it.
pub(crate) async fn record_change(
    db: &impl ConnectionTrait,
    partner_id: &str,
    workspace_id: &str,
    user_id: &str,
    what: &str,
    snapshot: Value,
) -> Result<(), DbErr> {
    workspace_licence_changes::Entity::insert(workspace_licence_changes::ActiveModel {
        id: Set(generate_id("wlc")),
        workspace_id: Set(workspace_id.to_owned()),
        partner_id: Set(partner_id.to_owned()),
        snapshot: Set(snapshot),
        changed_by: Set(Some(user_id.to_owned())),
        changed_by_type: Set("partner".to_owned()),
        reason: Set(Some(what.to_owned())),
        ..Default::default()
    })
    .exec_without_returning(db)
    .await
    .map(drop)
}

/// The customer's request has its workspace.
pub(crate) async fn answer_request(
    db: &impl ConnectionTrait,
    partner_id: &str,
    request_id: &str,
    workspace_id: &str,
) -> Result<(), DbErr> {
    use partner_workspace_requests::Column;
    partner_workspace_requests::Entity::update_many()
        .col_expr(Column::Status, Expr::value("provisioned"))
        .col_expr(Column::WorkspaceId, Expr::value(workspace_id))
        .col_expr(Column::UpdatedAt, Expr::current_timestamp())
        .filter(Column::Id.eq(request_id))
        .filter(Column::PartnerId.eq(partner_id))
        .exec(db)
        .await
        .map(drop)
}

#[cfg(test)]
mod tests {
    use std::str::FromStr as _;

    use super::*;

    fn offer(features: Option<Value>) -> Offer {
        Offer {
            id: "plan_business".to_owned(),
            slug: "business".to_owned(),
            name: "Business".to_owned(),
            price: 4000,
            minimum: 3200,
            max_users: Some(50),
            features,
            monthly_credits: 100,
        }
    }

    #[test]
    fn amounts_are_whole_cents() {
        for (text, expected) in [("40.00", 4000), ("0", 0), ("12.5", 1250), ("384", 38_400)] {
            let amount = BigDecimal::from_str(text).expect("a number");
            assert_eq!(cents(&amount), expected, "{text}");
        }
        assert_eq!(euros(3205), "€32.05");
    }

    #[test]
    fn a_price_starts_at_the_minimum_and_users_fit_the_plan() {
        let business = offer(None);
        assert!(business.refuse(1, 3200).is_ok());
        assert!(business.refuse(50, 1_000_000).is_ok());
        assert_eq!(
            business.refuse(1, 3199).expect_err("too low").code(),
            "BELOW_MINIMUM"
        );
        for (users, price) in [
            (0, 4000),
            (-1, 4000),
            (51, 4000),
            (1, 1_000_001),
            (1, -4000),
        ] {
            assert!(business.refuse(users, price).is_err(), "{users} at {price}");
        }
    }

    #[test]
    fn a_workspace_starts_with_the_apps_its_plan_has() {
        let some = offer(Some(
            json!({ "limits": { "apps": ["weldcrm", "weldmail"] } }),
        ));
        let first = Terms::first_apps_of(&some);
        assert_eq!(first.len(), 2, "{first:?}");
        assert_eq!(Terms::first_apps_of(&offer(None)).len(), 5);
    }
}
