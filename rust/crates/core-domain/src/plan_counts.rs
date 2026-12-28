//! The count limits of a plan (`limits.counts` in the plan row, ADR
//! BILL-017): how many of the costly things a workspace may have, checked
//! when one more is made or switched on.
//!
//! - **Counting.** The things are counted in the workspace's own database,
//!   in the request that adds one ([`count_in_use`]). A plan that doesn't
//!   limit the count is never counted.
//! - **At the limit** the request is refused with 403 `PLAN_LIMIT_REACHED`,
//!   which names the count and its limit ([`refusal`]). A workspace over a
//!   limit (its plan became smaller) keeps what it has and adds nothing.
//! - **Shadow mode** (`COUNTS_ENFORCE`). A count that isn't enforced logs
//!   what it would have refused and lets it through. Every count starts
//!   there on the plans for work; the plans for private people are always
//!   held to theirs.
//! - **Failure.** When the plan or the count can't be read, the request goes
//!   on and it is logged, as a metered use does.
//!
//! Two requests at the same moment can both take the last place: these are
//! limits on what a plan is for, not on money or security.

use std::collections::{BTreeMap, BTreeSet};
use std::convert::Infallible;
use std::sync::LazyLock;

use axum::extract::FromRequestParts;
use http::StatusCode;
use http::request::Parts;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, PaginatorTrait, QueryFilter};
use serde_json::json;
use weldsuite_db::{MasterDb, PgPool, Tenant, orm};
use weldsuite_kit::ApiError;
use weldsuite_schema::tenant::{
    bank_connections, dns_zones, entities, mail_domains, social_accounts, storefront_sites,
    warehouses, workflows,
};

use crate::plan_catalogue::{PlanLimits, load_plan_allowances};

/// Something a plan limits the number of: a key of `PLAN_COUNTS` in
/// `@weldsuite/app-api-client/schemas/plan-limits`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Count {
    CustomEmailDomains,
    /// Mailboxes more than one person has; `WeldMail` counts them.
    SharedMailboxes,
    /// Mailboxes and email groups together; `WeldMail` counts them.
    MailAccounts,
    DnsZones,
    /// Workflows switched on; drafts and paused ones don't count.
    ActiveWorkflows,
    SocialProfiles,
    Warehouses,
    OnlineStores,
    /// Companies (legal entities), whichever app made them.
    BooksCompanies,
    BankFeeds,
}

impl Count {
    pub const ALL: [Self; 10] = [
        Self::CustomEmailDomains,
        Self::SharedMailboxes,
        Self::MailAccounts,
        Self::DnsZones,
        Self::ActiveWorkflows,
        Self::SocialProfiles,
        Self::Warehouses,
        Self::OnlineStores,
        Self::BooksCompanies,
        Self::BankFeeds,
    ];

    /// The count's key in `rust/catalogs/plan-limits.json`.
    pub const fn key(self) -> &'static str {
        match self {
            Self::CustomEmailDomains => "custom_email_domains",
            Self::SharedMailboxes => "shared_mailboxes",
            Self::MailAccounts => "mail_accounts",
            Self::DnsZones => "dns_zones",
            Self::ActiveWorkflows => "active_workflows",
            Self::SocialProfiles => "social_profiles",
            Self::Warehouses => "warehouses",
            Self::OnlineStores => "online_stores",
            Self::BooksCompanies => "books_companies",
            Self::BankFeeds => "bank_feeds",
        }
    }

    pub fn parse(key: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|count| count.key() == key)
    }
}

/// `COUNTS_ENFORCE`: the counts this install enforces on the plans for work.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct CountsEnforce {
    all: bool,
    counts: BTreeSet<Count>,
}

impl CountsEnforce {
    /// Empty, `false` or unset is none (shadow), `true` is all, or a
    /// comma-separated list of count keys. An unknown key is an error.
    pub fn parse(value: Option<&str>) -> Result<Self, String> {
        let text = value.map(str::trim).unwrap_or_default();
        if matches!(text, "" | "false") {
            return Ok(Self::default());
        }
        if text == "true" {
            return Ok(Self {
                all: true,
                counts: BTreeSet::new(),
            });
        }
        let counts = text
            .split(',')
            .map(str::trim)
            .filter(|key| !key.is_empty())
            .map(|key| {
                Count::parse(key).ok_or_else(|| {
                    format!("COUNTS_ENFORCE: {key:?} is not a count (true, false or count keys)")
                })
            })
            .collect::<Result<_, _>>()?;
        Ok(Self { all: false, counts })
    }

    pub fn enforces(&self, count: Count) -> bool {
        self.all || self.counts.contains(&count)
    }
}

static COUNTS_ENFORCE: LazyLock<CountsEnforce> = LazyLock::new(|| {
    CountsEnforce::parse(std::env::var("COUNTS_ENFORCE").ok().as_deref()).unwrap_or_else(|error| {
        tracing::error!(%error, "[plan-counts] COUNTS_ENFORCE unreadable; every count runs in shadow");
        CountsEnforce::default()
    })
});

/// This install's `COUNTS_ENFORCE`.
pub fn counts_enforce() -> &'static CountsEnforce {
    &COUNTS_ENFORCE
}

/// The count limits of one workspace's plan.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlanCounts {
    workspace_id: String,
    /// A plan for private people, always held to its counts.
    pub private: bool,
    limits: BTreeMap<String, i64>,
}

impl PlanCounts {
    pub async fn load(master: &PgPool, workspace_id: &str) -> Result<Self, DbErr> {
        let (plan, allowances) = load_plan_allowances(master, workspace_id).await?;
        let private = plan.is_private();
        // Always enforced, so only what the plan says itself: an unpaid one
        // would otherwise take the counts of the Free plan for work.
        let limits = if private {
            let own = PlanLimits::from_features(&plan.features);
            own.resolve(true, &own).counts
        } else {
            allowances.counts
        };
        Ok(Self {
            workspace_id: workspace_id.to_owned(),
            private,
            limits,
        })
    }

    /// The most the plan allows; `None` is unlimited.
    pub fn limit(&self, count: Count) -> Option<i64> {
        self.limits.get(count.key()).copied()
    }

    /// The limit that stops one more when `used` are there; `None` lets it
    /// through. A limit in shadow is logged and lets it through.
    pub fn stops(&self, count: Count, used: i64, enforce: &CountsEnforce) -> Option<i64> {
        let limit = self.limit(count).filter(|limit| used >= *limit)?;
        if self.private || enforce.enforces(count) {
            return Some(limit);
        }
        tracing::info!(
            workspace = self.workspace_id,
            count = count.key(),
            used,
            limit,
            "[plan-counts] shadow: would have refused one more"
        );
        None
    }
}

/// 403 `PLAN_LIMIT_REACHED`, naming the count and its limit.
fn limit_reached(count: &str, limit: i64, message: String) -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, "PLAN_LIMIT_REACHED", message)
        .with_details(json!({ "count": count, "limit": limit }))
}

/// The refusal of one more `count` past `limit`, in English (translated per
/// request through `rust/catalogs/i18n/errors.*.json`).
pub fn refusal(count: Count, limit: i64) -> ApiError {
    let key = count.key();
    if limit == 0 && count != Count::MailAccounts {
        return match count {
            Count::SharedMailboxes => limit_reached(
                key,
                limit,
                "Shared mailboxes aren't included in your plan.".to_owned(),
            ),
            _ => limit_reached(
                key,
                limit,
                "This isn't included in your plan. Choose a larger plan to add it.".to_owned(),
            ),
        };
    }
    match count {
        Count::CustomEmailDomains => limit_reached(
            key,
            limit,
            format!(
                "Your plan's limit for email domains is {limit}. Delete one or choose a larger plan to add another."
            ),
        ),
        Count::SharedMailboxes => limit_reached(
            key,
            limit,
            format!(
                "Your plan's limit for shared mailboxes is {limit}. Make another one private first."
            ),
        ),
        Count::MailAccounts => limit_reached(
            key,
            limit,
            format!(
                "Your plan's limit for email addresses is {limit}. Delete one or choose a larger plan to add another."
            ),
        ),
        Count::DnsZones => limit_reached(
            key,
            limit,
            format!(
                "Your plan's limit for DNS zones is {limit}. Delete one or choose a larger plan to add another."
            ),
        ),
        Count::ActiveWorkflows => limit_reached(
            key,
            limit,
            format!(
                "Your plan's limit for active workflows is {limit}. Pause one or choose a larger plan to switch on another."
            ),
        ),
        Count::SocialProfiles => limit_reached(
            key,
            limit,
            format!(
                "Your plan's limit for social profiles is {limit}. Delete one or choose a larger plan to add another."
            ),
        ),
        Count::Warehouses => limit_reached(
            key,
            limit,
            format!(
                "Your plan's limit for warehouses is {limit}. Delete one or choose a larger plan to add another."
            ),
        ),
        Count::OnlineStores => limit_reached(
            key,
            limit,
            format!(
                "Your plan's limit for online stores is {limit}. Delete one or choose a larger plan to add another."
            ),
        ),
        Count::BooksCompanies => limit_reached(
            key,
            limit,
            format!(
                "Your plan's limit for companies is {limit}. Delete one or choose a larger plan to add another."
            ),
        ),
        Count::BankFeeds => limit_reached(
            key,
            limit,
            format!(
                "Your plan's limit for bank connections is {limit}. Remove one or choose a larger plan to add another."
            ),
        ),
    }
}

/// How many of `count` the workspace has, in its own database. `None` for
/// the two `WeldMail` counts itself.
pub async fn count_in_use(tenant: &PgPool, count: Count) -> Result<Option<i64>, DbErr> {
    let db = orm(tenant);
    let used = match count {
        Count::SharedMailboxes | Count::MailAccounts => return Ok(None),
        Count::CustomEmailDomains => {
            mail_domains::Entity::find()
                .filter(mail_domains::Column::DeletedAt.is_null())
                .count(&db)
                .await?
        }
        Count::DnsZones => {
            dns_zones::Entity::find()
                .filter(dns_zones::Column::DeletedAt.is_null())
                .count(&db)
                .await?
        }
        Count::ActiveWorkflows => {
            workflows::Entity::find()
                .filter(workflows::Column::DeletedAt.is_null())
                .filter(workflows::Column::Status.eq("active"))
                .count(&db)
                .await?
        }
        Count::SocialProfiles => {
            social_accounts::Entity::find()
                .filter(social_accounts::Column::DeletedAt.is_null())
                .count(&db)
                .await?
        }
        Count::Warehouses => {
            warehouses::Entity::find()
                .filter(warehouses::Column::DeletedAt.is_null())
                .count(&db)
                .await?
        }
        Count::OnlineStores => {
            storefront_sites::Entity::find()
                .filter(storefront_sites::Column::DeletedAt.is_null())
                .count(&db)
                .await?
        }
        Count::BooksCompanies => {
            entities::Entity::find()
                .filter(entities::Column::DeletedAt.is_null())
                .count(&db)
                .await?
        }
        Count::BankFeeds => {
            bank_connections::Entity::find()
                .filter(bank_connections::Column::DeletedAt.is_null())
                .count(&db)
                .await?
        }
    };
    Ok(Some(i64::try_from(used).unwrap_or(i64::MAX)))
}

/// Refuses one more `count` past the plan's limit, as `enforce` says.
pub async fn check_count_as(
    master: &PgPool,
    tenant: &PgPool,
    workspace_id: &str,
    count: Count,
    enforce: &CountsEnforce,
) -> Result<(), ApiError> {
    let stopped = async {
        let plan = PlanCounts::load(master, workspace_id).await?;
        if plan.limit(count).is_none() {
            return Ok(None);
        }
        let used = count_in_use(tenant, count).await?;
        Ok::<_, DbErr>(used.and_then(|used| plan.stops(count, used, enforce)))
    }
    .await;
    match stopped {
        Ok(Some(limit)) => Err(refusal(count, limit)),
        Ok(None) => Ok(()),
        Err(error) => {
            tracing::warn!(%error, workspace = workspace_id, count = count.key(), "[plan-counts] not checked; allowed");
            Ok(())
        }
    }
}

/// The caller's plan room, for a handler that adds something a plan limits:
/// `room.for_one_more(Count::Warehouses).await?`. Behind the tenant layer,
/// which puts both databases on the request; without them nothing is
/// checked.
#[derive(Debug, Clone, Default)]
pub struct PlanRoom {
    databases: Option<(PgPool, Tenant)>,
}

impl PlanRoom {
    /// The room of `tenant`'s plan, where no tenant layer ran (an OAuth
    /// callback).
    pub fn of(master: PgPool, tenant: &Tenant) -> Self {
        Self {
            databases: Some((master, tenant.clone())),
        }
    }

    /// Refuses one more `count` past the plan's limit (403
    /// `PLAN_LIMIT_REACHED`), as this install's `COUNTS_ENFORCE` says.
    pub async fn for_one_more(&self, count: Count) -> Result<(), ApiError> {
        let Some((master, tenant)) = &self.databases else {
            return Ok(());
        };
        check_count_as(
            master,
            &tenant.db,
            &tenant.workspace_id,
            count,
            counts_enforce(),
        )
        .await
    }
}

impl<S: Send + Sync> FromRequestParts<S> for PlanRoom {
    type Rejection = Infallible;

    fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        let master = parts.extensions.get::<MasterDb>();
        let tenant = parts.extensions.get::<Tenant>();
        std::future::ready(Ok(Self {
            databases: master
                .zip(tenant)
                .map(|(master, tenant)| (master.0.clone(), tenant.clone())),
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plan_catalogue::count_keys;

    fn counts(private: bool, limits: &[(Count, i64)]) -> PlanCounts {
        PlanCounts {
            workspace_id: "ws_1".to_owned(),
            private,
            limits: limits
                .iter()
                .map(|(count, limit)| (count.key().to_owned(), *limit))
                .collect(),
        }
    }

    #[test]
    fn every_count_is_in_the_catalogue() {
        for count in Count::ALL {
            assert!(
                count_keys().iter().any(|key| key == count.key()),
                "{count:?}"
            );
            assert_eq!(Count::parse(count.key()), Some(count));
        }
    }

    #[test]
    fn the_setting_names_counts() {
        let none = CountsEnforce::parse(None).expect("unset");
        assert!(!none.enforces(Count::DnsZones));
        assert_eq!(CountsEnforce::parse(Some("false")), Ok(none));
        let all = CountsEnforce::parse(Some("true")).expect("true");
        assert!(all.enforces(Count::DnsZones));
        let some = CountsEnforce::parse(Some("dns_zones, warehouses")).expect("a list");
        assert!(some.enforces(Count::DnsZones));
        assert!(some.enforces(Count::Warehouses));
        assert!(!some.enforces(Count::BankFeeds));
        assert!(CountsEnforce::parse(Some("dns_zone")).is_err());
    }

    #[test]
    fn a_plan_stops_at_its_limit_once_enforced() {
        let shadow = CountsEnforce::default();
        let all = CountsEnforce::parse(Some("true")).expect("true");
        let work = counts(false, &[(Count::DnsZones, 2)]);
        assert_eq!(work.stops(Count::DnsZones, 1, &all), None);
        assert_eq!(work.stops(Count::DnsZones, 2, &all), Some(2));
        assert_eq!(work.stops(Count::DnsZones, 5, &all), Some(2));
        assert_eq!(work.stops(Count::DnsZones, 5, &shadow), None);
        assert_eq!(work.stops(Count::Warehouses, 99, &all), None);
        let private = counts(true, &[(Count::DnsZones, 0)]);
        assert_eq!(private.stops(Count::DnsZones, 0, &shadow), Some(0));
    }

    #[test]
    fn a_refusal_names_the_count_and_its_limit() {
        for count in Count::ALL {
            for limit in [0, 3] {
                let error = refusal(count, limit);
                assert_eq!(error.status(), StatusCode::FORBIDDEN);
                assert_eq!(error.code(), "PLAN_LIMIT_REACHED");
            }
        }
    }
}
