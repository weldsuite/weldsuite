//! What a use of a paid service costs, in credits: the one list behind the
//! per-use charges (`SERVICE_CREDIT_RATES` in TypeScript). The master
//! `system_settings` row [`SETTING_KEY`] overrides a price without a release:
//!
//! ```json
//! { "web_search": 2, "sms": 2.5 }
//! ```
//!
//! A service without a default isn't charged until that row names its price,
//! so adding one here changes nothing for customers. Prices that depend on
//! more than the use have their own rate cards: calls by destination
//! (`telephony_service_rates`), parcel labels (`shipping`), and the meeting
//! AI's setting `weldmeet.ai_pricing`, whose defaults are here.

use std::sync::LazyLock;
use std::time::Duration;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::master::system_settings;

use crate::credits::{
    Charged, CreditsError, LedgerEntry, charge_up_to, check_credits, resolve_internal_workspace_id,
};

/// The master `system_settings` row with the prices.
pub const SETTING_KEY: &str = "billing.service_rates";

/// How long a replica keeps the prices it read.
const CACHE_TTL: Duration = Duration::from_secs(60);

/// Hundredths of a credit: prices have at most two decimals.
pub type Hundredths = i64;

/// A service charged per use.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Service {
    /// A minute of a call at the flat rate.
    CallMinute,
    /// A minute of a meeting's transcript.
    TranscriptionMinute,
    /// A minute of a meeting, summarized.
    SummaryMinute,
    /// A web search by an agent.
    WebSearch,
    /// A text message sent over WeldSuite's own carrier account.
    Sms,
}

impl Service {
    pub const ALL: [Self; 5] = [
        Self::CallMinute,
        Self::TranscriptionMinute,
        Self::SummaryMinute,
        Self::WebSearch,
        Self::Sms,
    ];

    /// The service's key in the setting and `service_type` in the ledger.
    pub const fn key(self) -> &'static str {
        match self {
            Self::CallMinute => "voip_call",
            Self::TranscriptionMinute => "meeting_transcription",
            Self::SummaryMinute => "meeting_summary",
            Self::WebSearch => "web_search",
            Self::Sms => "sms",
        }
    }

    /// The price without a setting; `None` isn't charged.
    pub const fn default_rate(self) -> Option<Hundredths> {
        match self {
            Self::CallMinute | Self::WebSearch => Some(300),
            Self::TranscriptionMinute | Self::SummaryMinute => Some(100),
            Self::Sms => None,
        }
    }
}

/// The setting's price for `service`, else its default. A price that isn't a
/// number from 0 to 1000 with at most two decimals is left out, logged.
pub fn rate_in(setting: &Value, service: Service) -> Option<Hundredths> {
    let Some(value) = setting.get(service.key()).filter(|value| !value.is_null()) else {
        return service.default_rate();
    };
    let hundredths = value
        .as_f64()
        .filter(|rate| (0.0..=1000.0).contains(rate))
        .map(|rate| rate * 100.0)
        .filter(|rate| (rate - rate.round()).abs() < 1e-6);
    #[allow(clippy::cast_possible_truncation, reason = "0 to 100000")]
    let hundredths = hundredths.map(|rate| rate.round() as i64);
    if hundredths.is_none() {
        tracing::error!(service = service.key(), %value, "[service-rates] unreadable price; using the default");
    }
    hundredths.or(service.default_rate())
}

/// Whole credits for `quantity` uses at `rate`, rounded up.
pub const fn cost_of(rate: Hundredths, quantity: i64) -> i64 {
    if rate <= 0 || quantity <= 0 {
        return 0;
    }
    (rate.saturating_mul(quantity).saturating_add(99)) / 100
}

static SETTING: LazyLock<moka::sync::Cache<(), Value>> = LazyLock::new(|| {
    moka::sync::Cache::builder()
        .max_capacity(1)
        .time_to_live(CACHE_TTL)
        .build()
});

async fn read_setting(master: &PgPool) -> Result<Value, DbErr> {
    let value: Option<Option<Value>> = system_settings::Entity::find()
        .select_only()
        .column(system_settings::Column::Value)
        .filter(system_settings::Column::Key.eq(SETTING_KEY))
        .into_tuple()
        .one(&orm(master))
        .await?;
    Ok(value.flatten().unwrap_or(Value::Null))
}

/// What a use of `service` costs now; `None` or 0 is free. When the setting
/// can't be read, the default.
pub async fn rate(master: &PgPool, service: Service) -> Option<Hundredths> {
    if let Some(setting) = SETTING.get(&()) {
        return rate_in(&setting, service);
    }
    match read_setting(master).await {
        Ok(setting) => {
            let rate = rate_in(&setting, service);
            SETTING.insert((), setting);
            rate
        }
        Err(error) => {
            tracing::warn!(%error, "[service-rates] prices not read; using the defaults");
            service.default_rate()
        }
    }
}

/// A use of a service, for a workspace by either of its ids.
#[derive(Debug, Clone, Copy)]
pub struct ServiceUse<'a> {
    pub workspace_ref: &'a str,
    pub service: Service,
    pub quantity: i64,
    /// Stable for the use across retries; the ledger key is made of it.
    pub idempotency_key: &'a str,
}

/// Whether the wallet can pay `item` before it happens. Always, for a
/// service without a price, an unknown workspace, or a wallet that can't be
/// read (fail open, as metering does).
pub async fn can_pay(master: &PgPool, item: ServiceUse<'_>) -> bool {
    let Some(rate) = rate(master, item.service).await else {
        return true;
    };
    can_pay_at(master, item, rate).await
}

/// [`can_pay`] at the rate given.
pub async fn can_pay_at(master: &PgPool, item: ServiceUse<'_>, rate: Hundredths) -> bool {
    let cost = cost_of(rate, item.quantity);
    if cost <= 0 {
        return true;
    }
    let available = async {
        let Some(workspace) = resolve_internal_workspace_id(master, item.workspace_ref).await?
        else {
            return Ok(true);
        };
        Ok::<_, CreditsError>(check_credits(master, &workspace, cost).await?.available)
    }
    .await;
    available.unwrap_or_else(|error| {
        tracing::warn!(%error, service = item.service.key(), "[service-rates] wallet not read; allowed (fail open)");
        true
    })
}

/// Charges a use that happened, up to what the wallet holds (ADR BILL-019);
/// nothing for a service without a price. Best effort: a failure is logged,
/// the use stands.
pub async fn charge_done(master: &PgPool, item: ServiceUse<'_>) {
    let Some(rate) = rate(master, item.service).await else {
        return;
    };
    if let Err(error) = charge_done_at(master, item, rate).await {
        tracing::error!(%error, service = item.service.key(), "[service-rates] use not charged");
    }
}

/// [`charge_done`] at the rate given; `None` when nothing was due.
pub async fn charge_done_at(
    master: &PgPool,
    item: ServiceUse<'_>,
    rate: Hundredths,
) -> Result<Option<Charged>, CreditsError> {
    let cost = cost_of(rate, item.quantity);
    if cost <= 0 {
        return Ok(None);
    }
    let Some(workspace) = resolve_internal_workspace_id(master, item.workspace_ref).await? else {
        return Ok(None);
    };
    let service = item.service.key();
    let entry = LedgerEntry {
        workspace_id: &workspace,
        amount: cost,
        service_type: Some(service),
        idempotency_key: Some(format!("{service}:{}", item.idempotency_key)),
        reference_id: None,
        reference_type: Some("service_use"),
        description: Some(format!("{service} x{}", item.quantity)),
        metadata: Some(json!({ "quantity": item.quantity, "rateHundredths": rate })),
    };
    charge_up_to(master, &entry, None).await.map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_service_is_free_until_the_setting_prices_it() {
        assert_eq!(rate_in(&Value::Null, Service::Sms), None);
        assert_eq!(rate_in(&Value::Null, Service::WebSearch), Some(300));
        assert_eq!(
            rate_in(&Value::Null, Service::TranscriptionMinute),
            Some(100)
        );
        assert_eq!(rate_in(&Value::Null, Service::CallMinute), Some(300));
        let setting = json!({ "web_search": 2, "sms": 2.55, "voip_call": 0 });
        assert_eq!(rate_in(&setting, Service::WebSearch), Some(200));
        assert_eq!(rate_in(&setting, Service::Sms), Some(255));
        assert_eq!(rate_in(&setting, Service::CallMinute), Some(0));
        assert_eq!(rate_in(&setting, Service::SummaryMinute), Some(100));
    }

    #[test]
    fn an_unreadable_price_falls_back() {
        for value in [json!(-1), json!(1.234), json!("3"), json!(1001)] {
            let setting = json!({ "sms": value, "voip_call": value });
            assert_eq!(rate_in(&setting, Service::Sms), None);
            assert_eq!(rate_in(&setting, Service::CallMinute), Some(300));
        }
    }

    #[test]
    fn costs_round_up_to_whole_credits() {
        assert_eq!(cost_of(255, 1), 3);
        assert_eq!(cost_of(255, 2), 6);
        assert_eq!(cost_of(0, 5), 0);
        assert_eq!(cost_of(300, 0), 0);
    }

    #[test]
    fn keys_are_unique() {
        let keys: std::collections::BTreeSet<_> = Service::ALL.map(Service::key).into();
        assert_eq!(keys.len(), Service::ALL.len());
    }
}
