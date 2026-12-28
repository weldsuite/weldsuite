//! The plans and their prices on the EU edition.
//!
//! Prices are the EU master's own `plans` rows, in EUR, excluding VAT
//! (`rust/deploy/hetzner/TEST-CLUSTER.md`, "Prices"; staff edit them on the
//! admin console's Plans page): `price_monthly` per seat per month on
//! monthly billing, `price_yearly` per seat per year (0: twelve months at the
//! monthly price). Three settings of a row change that (`plan_terms`): a flat
//! price is for the whole workspace, a price may include VAT, and a plan is
//! sold to companies or to private people. A paid plan priced at 0 is sold through sales ("On
//! request"). Global's per-country price list (BILL-007) is not read here
//! (ADR BILL-014, simpler first version). The amount is charged as is: there
//! are no price objects at Mollie.

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder};
use serde_json::{Value, json};
use weldsuite_core_domain::plan_catalogue::{PlanLimits, Stated};
use weldsuite_core_domain::plan_extras::ExtraOffers;
use weldsuite_core_domain::plan_limits::{FREE_SLUGS, PERSONAL_FREE_SLUG};
use weldsuite_core_domain::plan_terms::{Audience, PlanTerms};
use weldsuite_core_domain::storefront_fee::storefront_fee_mode;
use weldsuite_db::{PgPool, orm};
use weldsuite_mollie::Money;
use weldsuite_schema::master::plans;

use crate::period::Cycle;

/// The currency plans are sold in: SEPA Direct Debit is EUR only, and a
/// plan priced in another currency is refused, never converted.
pub(crate) const CURRENCY: &str = "EUR";

/// A `plans` row, numerics as text.
#[allow(clippy::struct_excessive_bools)] // the table's flags
#[derive(Debug, Clone)]
pub(crate) struct Plan {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) slug: String,
    pub(crate) description: Option<String>,
    pub(crate) price_monthly: String,
    pub(crate) price_yearly: String,
    pub(crate) currency: String,
    pub(crate) included_users: Option<i32>,
    pub(crate) monthly_credits: Option<i32>,
    pub(crate) features: Option<Value>,
    pub(crate) max_users: Option<i32>,
    pub(crate) max_custom_domains: Option<i32>,
    pub(crate) remove_branding: bool,
    pub(crate) is_active: bool,
    pub(crate) is_default: bool,
    pub(crate) has_api_access: bool,
    pub(crate) sort_order: i32,
    pub(crate) badge: Option<String>,
}

impl From<plans::Model> for Plan {
    /// The prices as `price_monthly::text` printed them: `numeric(18, 2)`,
    /// two decimals.
    fn from(row: plans::Model) -> Self {
        Self {
            id: row.id,
            name: row.name,
            slug: row.slug,
            description: row.description,
            price_monthly: row.price_monthly.with_scale(2).to_plain_string(),
            price_yearly: row.price_yearly.with_scale(2).to_plain_string(),
            currency: row.currency,
            included_users: row.included_users,
            monthly_credits: row.monthly_credits,
            features: row.features,
            max_users: row.max_users,
            max_custom_domains: row.max_custom_domains,
            remove_branding: row.remove_branding,
            is_active: row.is_active,
            is_default: row.is_default,
            has_api_access: row.has_api_access,
            sort_order: row.sort_order,
            badge: row.badge,
        }
    }
}

fn cents(text: &str) -> i64 {
    Money::parse(CURRENCY, text).map_or(0, |money| money.cents)
}

impl Plan {
    pub(crate) async fn load(master: &PgPool, id: &str) -> Result<Option<Self>, DbErr> {
        let row = plans::Entity::find_by_id(id.to_owned())
            .one(&orm(master))
            .await?;
        Ok(row.map(Self::from))
    }

    /// The Free plan new workspaces start on (`slug = 'free'`).
    pub(crate) async fn free(master: &PgPool) -> Result<Option<Self>, DbErr> {
        let row = plans::Entity::find()
            .filter(plans::Column::Slug.eq("free"))
            .filter(plans::Column::DeletedAt.is_null())
            .one(&orm(master))
            .await?;
        Ok(row.map(Self::from))
    }

    /// The free plan of private people ([`PERSONAL_FREE_SLUG`]), which their
    /// workspace moves to when its paid plan ends. Read whether or not it is
    /// on sale: Free can open to new people later than the paid plans do.
    /// Without that row, the Free plan of workspaces for work.
    pub(crate) async fn personal_free(master: &PgPool) -> Result<Option<Self>, DbErr> {
        let row = plans::Entity::find()
            .filter(plans::Column::Slug.eq(PERSONAL_FREE_SLUG))
            .filter(plans::Column::DeletedAt.is_null())
            .one(&orm(master))
            .await?;
        match row {
            Some(row) => Ok(Some(Self::from(row))),
            None => Self::free(master).await,
        }
    }

    /// Active plans in ladder order (Free included).
    pub(crate) async fn active(master: &PgPool) -> Result<Vec<Self>, DbErr> {
        let rows = plans::Entity::find()
            .filter(plans::Column::IsActive.eq(true))
            .filter(plans::Column::DeletedAt.is_null())
            .order_by_asc(plans::Column::SortOrder)
            .all(&orm(master))
            .await?;
        Ok(rows.into_iter().map(Self::from).collect())
    }

    pub(crate) fn is_free(&self) -> bool {
        FREE_SLUGS.contains(&self.slug.as_str())
    }

    /// How it is sold: flat or per seat, with or without VAT, to whom.
    pub(crate) fn terms(&self) -> PlanTerms {
        PlanTerms::from_features(self.features.as_ref())
    }

    /// The most people the plan lets in; `None`: no limit of its own.
    pub(crate) fn member_cap(&self) -> Option<i64> {
        self.max_users.filter(|max| *max > 0).map(i64::from)
    }

    /// The monthly extras it offers.
    pub(crate) fn extras(&self) -> ExtraOffers {
        ExtraOffers::from_features(self.features.as_ref())
    }

    /// Whether the plan pages list this plan to a workspace of `audience` on
    /// `current_plan_id`. Free is no longer offered (ADR BILL-020): only a
    /// workspace still on it sees it, as its current plan, and a private
    /// person's new workspace ([`Self::starts_free`]).
    pub(crate) fn offered_to(&self, audience: Audience, current_plan_id: Option<&str>) -> bool {
        current_plan_id == Some(self.id.as_str())
            || (!self.is_free() && self.terms().audience == audience)
    }

    /// Whether a new workspace of `audience` can start on this plan without a
    /// payment method: private people on their free plan, once it is on
    /// sale. A company starts with a trial (ADR BILL-020).
    pub(crate) fn starts_free(&self, audience: Audience) -> bool {
        audience == Audience::Personal && self.is_active && self.slug == PERSONAL_FREE_SLUG
    }

    /// Per seat per month (the workspace's on a flat price), cents.
    pub(crate) fn monthly_cents(&self) -> i64 {
        cents(&self.price_monthly)
    }

    /// Per seat per year (the workspace's on a flat price), cents: `price_yearly`, else twelve months.
    pub(crate) fn yearly_cents(&self) -> i64 {
        match cents(&self.price_yearly) {
            0 => self.monthly_cents() * 12,
            yearly => yearly,
        }
    }

    /// The price of a billed seat for `cycle`, in cents, before VAT unless the
    /// plan's price includes it ([`PlanTerms::price_includes_vat`]), when this plan is
    /// sold by checkout: in EUR and priced.
    pub(crate) fn unit_amount(&self, cycle: Cycle) -> Option<i64> {
        if self.is_free() || !self.currency.eq_ignore_ascii_case(CURRENCY) {
            return None;
        }
        let amount = match cycle {
            Cycle::Monthly => self.monthly_cents(),
            Cycle::Yearly => self.yearly_cents(),
        };
        (amount > 0).then_some(amount)
    }

    /// Sold through sales: a paid plan without a price.
    pub(crate) fn on_request(&self) -> bool {
        !self.is_free() && self.monthly_cents() == 0
    }

    pub(crate) fn features(&self) -> Value {
        self.features.clone().unwrap_or_else(|| json!({}))
    }

    /// `GET /plans` row (app-api's shape).
    pub(crate) fn list_json(&self) -> Value {
        let on_request = self.on_request();
        let terms = self.terms();
        let money = |cents: i64| format!("{}.{:02}", cents / 100, cents % 100);
        json!({
            "id": self.id,
            "name": self.name,
            "slug": self.slug,
            "description": self.description,
            "priceMonthly": if on_request { Value::Null } else { json!(money(self.monthly_cents())) },
            "priceYearly": if on_request { Value::Null } else { json!(money(self.yearly_cents())) },
            "currency": self.currency,
            "pricePerUser": if on_request || self.is_free() || terms.flat_price { Value::Null } else { json!(money(self.monthly_cents())) },
            "priceOnRequest": on_request,
            "flatPrice": terms.flat_price,
            "priceIncludesVat": terms.price_includes_vat,
            "audience": terms.audience.as_str(),
            "includedUsers": self.included_users,
            "maxUsers": self.max_users,
            "features": self.features(),
            "monthlyCredits": self.monthly_credits,
            "isDefault": self.is_default,
            "hasApiAccess": self.has_api_access,
            "badge": self.badge,
            "sortOrder": self.sort_order,
            "stripePriceIdMonthly": Value::Null,
            "stripePriceIdYearly": Value::Null,
            "partnerManaged": Value::Null,
        })
    }

    /// The plan's storefront transaction fee (ADR COM-015), in hundredths of
    /// a percent; `None` until the install takes it (`live`), or when the
    /// row states none.
    fn storefront_fee(features: &Value, live: bool) -> Option<i64> {
        if !live {
            return None;
        }
        PlanLimits::parse(features).0.storefront_fee_basis_points
    }

    /// `GET /plans-page` row (app-api's shape, prices in cents).
    pub(crate) fn page_json(&self) -> Value {
        let features = self.features();
        let storefront_fee = Self::storefront_fee(&features, storefront_fee_mode().is_live());
        let limits = PlanLimits::parse(&features).0;
        let on_request = self.on_request();
        let terms = self.terms();
        let (monthly, yearly) = if on_request {
            (0, 0)
        } else {
            (self.monthly_cents(), self.yearly_cents())
        };
        let flag = |key: &str| features.get(key).and_then(Value::as_bool).unwrap_or(false);
        let number = |key: &str| features.get(key).cloned().unwrap_or(Value::Null);
        json!({
            "id": self.id,
            "name": self.name,
            "slug": self.slug,
            "description": self.description,
            "monthlyPrice": monthly,
            "yearlyPrice": yearly,
            "currency": self.currency,
            "pricePerSeat": if self.is_free() || terms.flat_price { 0 } else { monthly },
            "priceOnRequest": on_request,
            "isPerSeatPricing": !self.is_free() && !terms.flat_price,
            "flatPrice": terms.flat_price,
            "priceIncludesVat": terms.price_includes_vat,
            "audience": terms.audience.as_str(),
            "includedUsers": self.included_users,
            "maxMembers": self.max_users,
            "emailsPerMonth": features.get("emailsPerMonth").and_then(Value::as_i64).unwrap_or(0),
            "aiCreditsPerMonth": features.get("aiCreditsPerMonth").and_then(Value::as_i64).unwrap_or(0),
            "monthlyCredits": self.monthly_credits,
            "isDefault": self.is_default,
            "isActive": self.is_active,
            "hasApiAccess": self.has_api_access,
            "badge": self.badge,
            "displayOrder": self.sort_order,
            "highlighted": self.slug == "scale" || self.slug == "business" || self.badge.is_some(),
            "requiresContact": on_request,
            "maxDomains": number("maxDomains"),
            "maxEmailAccounts": number("maxEmailAccounts"),
            "maxCustomDomains": self.max_custom_domains.map_or_else(|| number("maxCustomDomains"), |n| json!(n)),
            "taskExecutions": number("taskExecutions"),
            "removeBranding": self.remove_branding || flag("removeBranding"),
            "prioritySupport": flag("prioritySupport"),
            "customEmailDomain": flag("customEmailDomain"),
            "sso": flag("sso"),
            "customIntegrations": flag("customIntegrations"),
            "storefrontFeeBasisPoints": storefront_fee,
            "apps": limits.apps,
            "includedCreditsPerSeat": limits.included_tokens_per_seat,
            "fileStorageGbPerSeat": stated_limit(limits.file_storage_gb_per_seat),
            "apiRequestsPerMinute": stated_limit(limits.api_requests_per_minute),
            "stripePriceIdMonthly": Value::Null,
            "stripePriceIdYearly": Value::Null,
        })
    }
}

/// The number a row states; nothing when it is unlimited or left out.
fn stated_limit(value: Stated<i64>) -> Option<i64> {
    match value {
        Stated::Limited(limit) => Some(limit),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan(slug: &str, monthly: &str, yearly: &str, currency: &str) -> Plan {
        Plan {
            id: format!("plan_{slug}"),
            name: slug.to_owned(),
            slug: slug.to_owned(),
            description: None,
            price_monthly: monthly.to_owned(),
            price_yearly: yearly.to_owned(),
            currency: currency.to_owned(),
            included_users: Some(0),
            monthly_credits: Some(0),
            features: None,
            max_users: None,
            max_custom_domains: None,
            remove_branding: false,
            is_active: true,
            is_default: false,
            has_api_access: false,
            sort_order: 1,
            badge: None,
        }
    }

    #[test]
    fn eu_prices_follow_the_rows() {
        // Starter: €12 a month, €120 a year (TEST-CLUSTER.md).
        let starter = plan("starter", "12.00", "120.00", "EUR");
        assert_eq!(starter.unit_amount(Cycle::Monthly), Some(1200));
        assert_eq!(starter.unit_amount(Cycle::Yearly), Some(12_000));
        // No annual price: twelve months.
        let business = plan("business", "25.00", "0", "EUR");
        assert_eq!(business.unit_amount(Cycle::Yearly), Some(30_000));
        // Free, on request and other currencies are never checked out.
        assert_eq!(
            plan("free", "0", "0", "EUR").unit_amount(Cycle::Monthly),
            None
        );
        let enterprise = plan("enterprise", "0", "0", "EUR");
        assert!(enterprise.on_request());
        assert_eq!(enterprise.unit_amount(Cycle::Monthly), None);
        assert_eq!(
            plan("pro", "25.00", "0", "USD").unit_amount(Cycle::Monthly),
            None
        );
        assert_eq!(starter.page_json()["monthlyPrice"], 1200);
        assert_eq!(enterprise.page_json()["requiresContact"], true);
        assert_eq!(starter.list_json()["priceYearly"], "120.00");
    }

    #[test]
    fn the_plans_page_says_what_a_plan_includes() {
        let mut starter = plan("starter", "25.00", "240.00", "EUR");
        assert_eq!(starter.page_json()["apps"], Value::Null);
        assert_eq!(starter.page_json()["fileStorageGbPerSeat"], Value::Null);
        starter.features = Some(json!({
            "sso": true,
            "limits": { "apps": ["weldmail"], "includedTokensPerSeat": 200,
                "fileStorageGbPerSeat": 250, "apiRequestsPerMinute": null },
        }));
        let page = starter.page_json();
        assert_eq!(page["apps"], json!(["weldmail"]));
        assert_eq!(page["includedCreditsPerSeat"], 200);
        assert_eq!(page["fileStorageGbPerSeat"], 250);
        assert_eq!(page["apiRequestsPerMinute"], Value::Null);
        assert_eq!(page["sso"], true);
    }

    #[test]
    fn free_is_listed_only_to_a_workspace_on_it() {
        let free = plan("free", "0", "0", "EUR");
        assert!(free.offered_to(Audience::Business, Some("plan_free")));
        assert!(!free.offered_to(Audience::Business, Some("plan_business")));
        // A workspace without a plan (waiting for its trial) isn't on Free.
        assert!(!free.offered_to(Audience::Business, None));

        let business = plan("business", "25.00", "0", "EUR");
        assert!(business.offered_to(Audience::Business, Some("plan_free")));
        assert!(business.offered_to(Audience::Business, None));
    }

    #[test]
    fn only_private_people_start_on_their_free_plan() {
        let mut free = plan("personal-free", "0", "0", "EUR");
        assert!(free.starts_free(Audience::Personal));
        assert!(!free.starts_free(Audience::Business));
        assert!(!plan("free", "0", "0", "EUR").starts_free(Audience::Personal));
        assert!(!plan("personal", "9.00", "0", "EUR").starts_free(Audience::Personal));
        free.is_active = false;
        assert!(!free.starts_free(Audience::Personal), "not on sale yet");
    }

    #[test]
    fn companies_and_private_people_see_their_own_plans() {
        let business = plan("business", "25.00", "0", "EUR");
        let mut family = plan("family", "24.00", "240.00", "EUR");
        family.features = Some(json!({ "audience": "personal" }));
        assert!(!family.offered_to(Audience::Business, Some("plan_business")));
        assert!(!family.offered_to(Audience::Business, None));
        assert!(family.offered_to(Audience::Personal, None));
        assert!(!business.offered_to(Audience::Personal, Some("plan_family")));
    }

    #[test]
    fn a_flat_price_including_vat_says_so() {
        let mut family = plan("family", "24.00", "240.00", "EUR");
        family.max_users = Some(6);
        family.features =
            Some(json!({ "flatPrice": true, "priceIncludesVat": true, "audience": "personal" }));
        assert_eq!(family.unit_amount(Cycle::Monthly), Some(2400));
        let page = family.page_json();
        assert_eq!(page["monthlyPrice"], 2400);
        assert_eq!(page["pricePerSeat"], 0);
        assert_eq!(page["isPerSeatPricing"], false);
        assert_eq!(page["flatPrice"], true);
        assert_eq!(page["priceIncludesVat"], true);
        assert_eq!(page["audience"], "personal");
        assert_eq!(family.list_json()["pricePerUser"], Value::Null);

        let business = plan("business", "25.00", "0", "EUR").page_json();
        assert_eq!(business["pricePerSeat"], 2500);
        assert_eq!(business["isPerSeatPricing"], true);
        assert_eq!(business["flatPrice"], false);
        assert_eq!(business["priceIncludesVat"], false);
        assert_eq!(business["audience"], "business");
    }

    #[test]
    fn the_free_plan_of_private_people_is_free_too() {
        let free = plan("personal-free", "0", "0", "EUR");
        assert!(free.is_free());
        assert!(!free.on_request(), "not \"price on request\"");
        assert_eq!(free.unit_amount(Cycle::Monthly), None);
        assert!(free.offered_to(Audience::Business, Some("plan_personal-free")));
        assert!(!free.offered_to(Audience::Business, None));
        assert!(!plan("personal", "10.00", "100.00", "EUR").is_free());
    }

    #[test]
    fn the_storefront_fee_shows_once_it_is_live() {
        let features = json!({ "limits": { "storefrontFeeBasisPoints": 150 } });
        assert_eq!(Plan::storefront_fee(&features, true), Some(150));
        assert_eq!(Plan::storefront_fee(&features, false), None);
        assert_eq!(Plan::storefront_fee(&json!({}), true), None);
    }
}
