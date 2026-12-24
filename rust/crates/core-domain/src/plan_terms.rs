//! How a plan is sold: three settings at the top level of `plans.features`,
//! beside `sso` and `limits`. A row that states none of them is sold as every
//! business plan is: per seat, before VAT, to companies.
//!
//! - `flatPrice`: one price for the whole workspace. One seat is billed
//!   (and pooled over, so per-seat allowances are the workspace's) and
//!   `plans.max_users` says how many people fit.
//! - `priceIncludesVat`: `price_monthly` and `price_yearly` are what the
//!   customer pays; the VAT is taken out of them instead of added.
//! - `audience`: `personal` for a plan sold to private people. A workspace is
//!   offered the plans of its own audience only ([`workspace_audience`]).
//!
//! Read leniently like the plan catalogue ([`crate::plan_catalogue`]): a
//! setting a row states wrongly is logged and read as unstated.

use serde_json::Value;

/// Who a plan is sold to.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Audience {
    #[default]
    Business,
    Personal,
}

impl Audience {
    /// As a plan row and the API write it.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Business => "business",
            Self::Personal => "personal",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "business" => Some(Self::Business),
            "personal" => Some(Self::Personal),
            _ => None,
        }
    }
}

/// The settings of one plan.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PlanTerms {
    pub flat_price: bool,
    pub price_includes_vat: bool,
    pub audience: Audience,
}

impl PlanTerms {
    /// Reads them from `plans.features`: next to `limits`, or in it.
    pub fn from_features(features: Option<&Value>) -> Self {
        let stated = |key: &str| {
            let features = features?;
            [Some(features), features.get("limits")]
                .into_iter()
                .flatten()
                .filter_map(|holder| holder.get(key))
                .find(|value| !value.is_null())
        };
        let flag = |key: &str| {
            stated(key).is_some_and(|value| {
                value.as_bool().unwrap_or_else(|| {
                    tracing::warn!(key, %value, "plan terms: not true or false, read as false");
                    false
                })
            })
        };
        let audience = stated("audience").map_or(Audience::Business, |value| {
            value.as_str().and_then(Audience::parse).unwrap_or_else(|| {
                tracing::warn!(%value, "plan terms: unknown audience, read as business");
                Audience::Business
            })
        });
        Self {
            flat_price: flag("flatPrice"),
            price_includes_vat: flag("priceIncludesVat"),
            audience,
        }
    }

    /// The seats billed when `asked` are asked for: one on a flat price.
    pub fn billed_seats(self, asked: i64) -> i64 {
        if self.flat_price { 1 } else { asked }
    }
}

/// Whose plans a workspace is offered: what the workspace itself `stated`,
/// else those of the plan it is on (`on_plan`), else business.
pub fn workspace_audience(stated: Option<Audience>, on_plan: Option<Audience>) -> Audience {
    stated.or(on_plan).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn the_settings_may_stand_in_the_limits() {
        let features = json!({ "limits": { "flatPrice": true, "audience": "personal" } });
        let terms = PlanTerms::from_features(Some(&features));
        assert!(terms.flat_price && !terms.price_includes_vat);
        assert_eq!(terms.audience, Audience::Personal);
    }

    #[test]
    fn a_plan_that_states_nothing_is_a_business_plan_per_seat_before_vat() {
        let business = PlanTerms::default();
        assert_eq!(PlanTerms::from_features(None), business);
        assert_eq!(
            PlanTerms::from_features(Some(&json!({ "sso": true, "limits": {} }))),
            business
        );
        assert_eq!(
            PlanTerms::from_features(Some(
                &json!({ "flatPrice": false, "priceIncludesVat": null, "audience": "business" })
            )),
            business
        );
        assert_eq!(business.billed_seats(7), 7);
    }

    #[test]
    fn a_family_plan_states_all_three() {
        let family = PlanTerms::from_features(Some(&json!({
            "flatPrice": true,
            "priceIncludesVat": true,
            "audience": "personal",
        })));
        assert!(family.flat_price);
        assert!(family.price_includes_vat);
        assert_eq!(family.audience, Audience::Personal);
        assert_eq!(family.billed_seats(6), 1);
    }

    #[test]
    fn a_setting_stated_wrongly_is_read_as_unstated() {
        let wrong = json!({ "flatPrice": "yes", "priceIncludesVat": 1, "audience": "families" });
        assert_eq!(PlanTerms::from_features(Some(&wrong)), PlanTerms::default());
    }

    #[test]
    fn the_plan_a_workspace_is_on_decides_its_audience() {
        use Audience::{Business, Personal};
        assert_eq!(workspace_audience(None, None), Business);
        assert_eq!(workspace_audience(Some(Personal), None), Personal);
        assert_eq!(workspace_audience(Some(Personal), Some(Business)), Personal);
        assert_eq!(workspace_audience(None, Some(Personal)), Personal);
        for audience in [Business, Personal] {
            assert_eq!(Audience::parse(audience.as_str()), Some(audience));
        }
    }
}
