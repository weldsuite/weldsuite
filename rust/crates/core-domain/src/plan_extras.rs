//! Monthly extras on top of a plan: more people, or more storage. A plan row
//! states which it offers at the top level of `plans.features`, beside
//! `flatPrice` ([`crate::plan_terms`]):
//!
//! ```json
//! "extras": {
//!   "member":     { "price": 200, "max": 4 },
//!   "storage100": { "price": 200, "max": 10 }
//! }
//! ```
//!
//! - `price`: cents a month for one, including VAT when the plan's price does
//!   (`priceIncludesVat`). Read again on every anchor: a changed price reaches
//!   the extras already running then.
//! - `max`: the most a workspace can have. It limits new orders only, so 0
//!   stops the sale and leaves what runs.
//! - A kind the plan doesn't state is no part of it: it is not billed and
//!   gives nothing, also when an earlier plan had it. A plan without `extras`
//!   offers none.
//!
//! What a workspace has is on its `billing_accounts` row: `extras` now, and in
//! `scheduled_extras` the kinds that go down on the next anchor. Both only
//! count while a subscription runs (`next_charge_at`). Ordering, billing and
//! ending them is `weldsuite-core-billing`'s `extras`.

use std::collections::BTreeMap;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::master::billing_accounts;

/// What can be added to a plan.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExtraKind {
    /// One more person than `plans.max_users`.
    Member,
    /// 100 GB more storage.
    Storage100,
    /// 500 GB more storage.
    Storage500,
}

impl ExtraKind {
    pub const ALL: [Self; 3] = [Self::Member, Self::Storage100, Self::Storage500];

    /// As a plan row, an account and the API write it.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Member => "member",
            Self::Storage100 => "storage100",
            Self::Storage500 => "storage500",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|kind| kind.as_str() == text)
    }

    /// The GB one of it adds.
    pub fn storage_gb(self) -> i64 {
        match self {
            Self::Member => 0,
            Self::Storage100 => 100,
            Self::Storage500 => 500,
        }
    }
}

/// How a plan sells one kind.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ExtraOffer {
    /// Cents a month for one.
    pub price: i64,
    /// The most a workspace can have.
    pub max: i64,
}

/// The extras a plan offers.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ExtraOffers(BTreeMap<ExtraKind, ExtraOffer>);

impl ExtraOffers {
    /// Reads `plans.features.extras`, leniently: a kind stated wrongly is
    /// logged and read as not offered.
    pub fn from_features(features: Option<&Value>) -> Self {
        let Some(stated) = features
            .and_then(|features| features.get("extras"))
            .and_then(Value::as_object)
        else {
            return Self::default();
        };
        let offers = stated.iter().filter_map(|(key, value)| {
            let field = |name: &str| value.get(name).and_then(Value::as_i64);
            let offer = match (ExtraKind::parse(key), field("price"), field("max")) {
                (Some(kind), Some(price), Some(max)) if price > 0 && max >= 0 => {
                    Some((kind, ExtraOffer { price, max }))
                }
                _ => None,
            };
            if offer.is_none() {
                tracing::warn!(key, %value, "plan extras: unknown or incomplete, not offered");
            }
            offer
        });
        Self(offers.collect())
    }

    pub fn get(&self, kind: ExtraKind) -> Option<ExtraOffer> {
        self.0.get(&kind).copied()
    }

    pub fn iter(&self) -> impl Iterator<Item = (ExtraKind, ExtraOffer)> + '_ {
        self.0.iter().map(|(kind, offer)| (*kind, *offer))
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

/// Quantities by kind, as `billing_accounts` keeps them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Extras(BTreeMap<ExtraKind, i64>);

impl Extras {
    /// Reads a column. Null, or anything that isn't quantities, is none.
    pub fn from_json(value: Option<&Value>) -> Self {
        value.map_or_else(Self::default, |value| {
            serde_json::from_value(value.clone()).unwrap_or_else(|error| {
                tracing::error!(%error, %value, "billing account: extras unreadable, read as none");
                Self::default()
            })
        })
    }

    /// For the column: null when there is nothing to say.
    pub fn to_json(&self) -> Option<Value> {
        (!self.0.is_empty())
            .then(|| serde_json::to_value(self).ok())
            .flatten()
    }

    /// How many of `kind`; none stated is 0.
    pub fn quantity(&self, kind: ExtraKind) -> i64 {
        self.stated(kind).unwrap_or(0)
    }

    /// The quantity stated for `kind`: in `scheduled_extras`, a kind left out
    /// stays as it is.
    pub fn stated(&self, kind: ExtraKind) -> Option<i64> {
        self.0.get(&kind).map(|quantity| (*quantity).max(0))
    }

    #[must_use]
    pub fn with(mut self, kind: ExtraKind, quantity: i64) -> Self {
        self.0.insert(kind, quantity.max(0));
        self
    }

    #[must_use]
    pub fn without(mut self, kind: ExtraKind) -> Self {
        self.0.remove(&kind);
        self
    }

    /// These after `scheduled` applied.
    #[must_use]
    pub fn after(&self, scheduled: &Self) -> Self {
        let mut next = self.clone();
        for kind in ExtraKind::ALL {
            if let Some(quantity) = scheduled.stated(kind) {
                next = next.with(kind, quantity);
            }
        }
        next
    }

    /// These on a plan with `offers`: what it doesn't offer falls away.
    #[must_use]
    pub fn on_plan(&self, offers: &ExtraOffers) -> Self {
        Self(
            self.0
                .iter()
                .filter(|(kind, quantity)| offers.get(**kind).is_some() && **quantity > 0)
                .map(|(kind, quantity)| (*kind, *quantity))
                .collect(),
        )
    }

    /// The GB they add.
    pub fn storage_gb(&self) -> i64 {
        ExtraKind::ALL
            .into_iter()
            .map(|kind| self.quantity(kind).saturating_mul(kind.storage_gb()))
            .fold(0, i64::saturating_add)
    }
}

/// What a workspace's extras add to its plan now.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ExtraRoom {
    pub storage_gb: i64,
    /// More people than the plan's own limit. A place that ends on the next
    /// anchor is not given away any more.
    pub members: i64,
}

impl ExtraRoom {
    pub fn of(offers: &ExtraOffers, now: &Extras, scheduled: &Extras) -> Self {
        let now = now.on_plan(offers);
        let next = now.after(scheduled).quantity(ExtraKind::Member);
        Self {
            storage_gb: now.storage_gb(),
            members: now.quantity(ExtraKind::Member).min(next),
        }
    }
}

/// The [`ExtraRoom`] of a workspace on a plan with these `features`. A plan
/// that offers no extras is answered without a query.
pub async fn load_extra_room(
    master: &PgPool,
    workspace_id: &str,
    features: Option<&Value>,
) -> Result<ExtraRoom, DbErr> {
    use billing_accounts::Column;
    let offers = ExtraOffers::from_features(features);
    if offers.is_empty() {
        return Ok(ExtraRoom::default());
    }
    let row: Option<(Option<Value>, Option<Value>)> = billing_accounts::Entity::find()
        .select_only()
        .columns([Column::Extras, Column::ScheduledExtras])
        .filter(Column::WorkspaceId.eq(workspace_id))
        .filter(Column::NextChargeAt.is_not_null())
        .into_tuple()
        .one(&orm(master))
        .await?;
    Ok(row.map_or_else(ExtraRoom::default, |(now, scheduled)| {
        ExtraRoom::of(
            &offers,
            &Extras::from_json(now.as_ref()),
            &Extras::from_json(scheduled.as_ref()),
        )
    }))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn offers(value: &Value) -> ExtraOffers {
        ExtraOffers::from_features(Some(&json!({ "extras": value })))
    }

    #[test]
    fn a_plan_offers_what_its_row_states() {
        assert!(ExtraOffers::from_features(None).is_empty());
        assert!(ExtraOffers::from_features(Some(&json!({ "limits": {} }))).is_empty());
        let family = offers(&json!({
            "member": { "price": 200, "max": 4 },
            "storage100": { "price": 200, "max": 0 },
            "storage500": { "price": 0, "max": 2 },
            "phone": { "price": 100, "max": 1 },
        }));
        assert_eq!(
            family.get(ExtraKind::Member),
            Some(ExtraOffer { price: 200, max: 4 })
        );
        // No longer sold, but still part of the plan.
        assert_eq!(family.get(ExtraKind::Storage100).map(|o| o.max), Some(0));
        assert_eq!(family.get(ExtraKind::Storage500), None);
        assert_eq!(family.iter().count(), 2);
    }

    #[test]
    fn quantities_survive_the_column() {
        assert_eq!(Extras::from_json(None), Extras::default());
        assert_eq!(Extras::default().to_json(), None);
        assert_eq!(Extras::from_json(Some(&json!("x"))), Extras::default());
        let extras = Extras::default()
            .with(ExtraKind::Member, 1)
            .with(ExtraKind::Storage500, 2);
        assert_eq!(
            extras.to_json(),
            Some(json!({ "member": 1, "storage500": 2 }))
        );
        assert_eq!(Extras::from_json(extras.to_json().as_ref()), extras);
        assert_eq!(extras.storage_gb(), 1000);
    }

    #[test]
    fn a_place_that_ends_is_not_given_away() {
        let family = offers(&json!({
            "member": { "price": 200, "max": 4 },
            "storage100": { "price": 200, "max": 5 },
        }));
        let now = Extras::default()
            .with(ExtraKind::Member, 3)
            .with(ExtraKind::Storage100, 2);
        let ending = Extras::default()
            .with(ExtraKind::Member, 1)
            .with(ExtraKind::Storage100, 0);
        // Storage paid for this month stays until the anchor.
        assert_eq!(
            ExtraRoom::of(&family, &now, &ending),
            ExtraRoom {
                storage_gb: 200,
                members: 1
            }
        );
        // Another plan, without extra people.
        let duo = offers(&json!({ "storage100": { "price": 200, "max": 5 } }));
        assert_eq!(
            ExtraRoom::of(&duo, &now, &Extras::default()),
            ExtraRoom {
                storage_gb: 200,
                members: 0
            }
        );
    }
}
