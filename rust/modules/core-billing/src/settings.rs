//! The settings that turn plan billing on (ADR BILL-014).
//!
//! | Setting | What it does |
//! |---|---|
//! | `BILLING_PROVIDER=mollie` | Turns plan billing on. Without it nothing here runs and `billing` stays in `/config.json`'s `unavailableFeatures`. |
//! | `MOLLIE_API_KEY`, `MOLLIE_API_URL`, `MOLLIE_WEBHOOK_URL` | BILL-013's: one key and one webhook for every Mollie payment. The webhook defaults to `<PUBLIC_API_URL or PUBLIC_URL>/api/webhooks/mollie`. |
//! | `BILLING_ISSUER_WORKSPACE_ID` | The workspace whose WeldBooks issues the invoices (WeldReach B.V.'s). |
//! | `BILLING_ISSUER_ENTITY_ID` | Its accounting entity; default: the workspace's first. |
//! | `BILLING_PAY_LINK_KEY` | Signs pay links (32 characters or more). |
//! | `BILLING_RETURN_URL` | Where checkouts return; default `<PUBLIC_APP_URL or PUBLIC_URL>/settings/billing`. |
//! | `BILLING_SELLER_COUNTRY` | The issuer entity's country, for VAT (default `NL`: WeldReach B.V.). |
//! | `BILLING_OSS_REGISTERED` | `true` once the issuer is registered for the One-Stop Shop: EU customers in another country without a valid VAT number then pay their own country's VAT. Default `false`: they pay the seller country's. |
//! | `BILLING_GRACE_DAYS` | How long a past-due plan keeps working before it ends on Free (default 14). |
//! | `BILLING_RENEWAL_NOTICE_DAYS` | How many days before its renewal a paid plan without a payment method is warned (default 14). |
//! | `BILLING_CONSUMER_TERMS_URL` | The terms a private person's order confirmation links to (default: none, no link). |
//! | `BILLING_CONSUMER_CONTACT` | Where a private person can send a withdrawal by email (default `support@weldsuite.eu`). |
//! | `WALLET_RULES` | `shadow` (default) or `live`: how the monthly grant runs (ADR BILL-018, `weldsuite_core_domain::wallet`). Read where the wallet is used, so it is not part of these settings. |
//!
//! `BILLING_PROVIDER=mollie` with anything missing is a start problem, so a
//! deployment never takes payments it can't confirm or invoice.

use crate::paylink::PayLinks;
use crate::vat::Seller;

/// Where the webhook is served (shared with BILL-013's top-up).
pub const WEBHOOK_PATH: &str = "/api/webhooks/mollie";

/// The default grace period of a past-due plan.
pub const DEFAULT_GRACE_DAYS: i64 = 14;

/// The default notice before the renewal of a plan without a payment method
/// (workspaces that moved from Global arrive without one: ADR BILL-014).
pub const DEFAULT_RENEWAL_NOTICE_DAYS: i64 = 14;

/// Where private people reach us about their order by default.
pub const DEFAULT_CONSUMER_CONTACT: &str = "support@weldsuite.eu";

/// Plan billing's settings.
#[derive(Clone)]
pub struct BillingSettings {
    pub api_key: String,
    pub api_url: String,
    pub webhook_url: String,
    /// The billing page checkouts return to.
    pub return_url: String,
    /// The platform's origin: pay links and invoice links are under it.
    pub public_url: String,
    pub issuer_workspace_id: String,
    pub issuer_entity_id: Option<String>,
    pub pay_links: PayLinks,
    pub grace_days: i64,
    /// How many days before its renewal a paid plan without a payment method
    /// is warned: one email, and the platform's banner from then on.
    pub renewal_notice_days: i64,
    /// Who sells, which decides the VAT.
    pub seller: Seller,
    /// The terms private people order under ([`crate::consumer`]).
    pub consumer_terms_url: Option<String>,
    /// The address they can email a withdrawal to.
    pub consumer_contact: String,
}

impl std::fmt::Debug for BillingSettings {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BillingSettings")
            .field("api_url", &self.api_url)
            .field("webhook_url", &self.webhook_url)
            .field("return_url", &self.return_url)
            .field("issuer_workspace_id", &self.issuer_workspace_id)
            .field("grace_days", &self.grace_days)
            .field("renewal_notice_days", &self.renewal_notice_days)
            .finish_non_exhaustive()
    }
}

fn first(lookup: &impl Fn(&str) -> Option<String>, names: &[&str]) -> Option<String> {
    names
        .iter()
        .filter_map(|name| lookup(name))
        .map(|value| value.trim().to_owned())
        .find(|value| !value.is_empty())
}

/// Whether `BILLING_PROVIDER` is `mollie`; `Err` for another provider.
fn mollie_chosen(lookup: &impl Fn(&str) -> Option<String>) -> Result<bool, String> {
    match first(lookup, &["BILLING_PROVIDER"]).as_deref() {
        None => Ok(false),
        Some("mollie") => Ok(true),
        Some(other) => Err(format!(
            "BILLING_PROVIDER={other} is not supported (only mollie)"
        )),
    }
}

/// A number of days from 1 to `max`, `default` when unset; `None` when it is
/// something else.
fn days(
    lookup: &impl Fn(&str) -> Option<String>,
    name: &str,
    max: i64,
    default: i64,
) -> Option<i64> {
    match first(lookup, &[name]) {
        None => Some(default),
        Some(text) => text
            .parse::<i64>()
            .ok()
            .filter(|days| (1..=max).contains(days)),
    }
}

fn is_web_url(text: &str) -> bool {
    url::Url::parse(text).is_ok_and(|url| matches!(url.scheme(), "http" | "https"))
}

/// Who sells (`BILLING_SELLER_COUNTRY`, `BILLING_OSS_REGISTERED`).
fn seller(lookup: &impl Fn(&str) -> Option<String>, problems: &mut Vec<&'static str>) -> Seller {
    let country = first(lookup, &["BILLING_SELLER_COUNTRY"])
        .map_or_else(|| "NL".to_owned(), |c| c.to_ascii_uppercase());
    if country.len() != 2 || !country.bytes().all(|b| b.is_ascii_uppercase()) {
        problems.push("BILLING_SELLER_COUNTRY (ISO alpha-2)");
    }
    let oss_registered = match first(lookup, &["BILLING_OSS_REGISTERED"]).as_deref() {
        None | Some("false") => false,
        Some("true") => true,
        Some(_) => {
            problems.push("BILLING_OSS_REGISTERED (true or false)");
            false
        }
    };
    Seller {
        country,
        oss_registered,
    }
}

impl BillingSettings {
    /// `Ok(None)` without `BILLING_PROVIDER=mollie`; `Err` (a start problem)
    /// when it is set but something it needs is missing.
    pub fn from_lookup(lookup: &impl Fn(&str) -> Option<String>) -> Result<Option<Self>, String> {
        if !mollie_chosen(lookup)? {
            return Ok(None);
        }
        let mut problems = Vec::new();
        let api_key = first(lookup, &["MOLLIE_API_KEY"]).unwrap_or_else(|| {
            problems.push("MOLLIE_API_KEY");
            String::new()
        });
        let api_url = first(lookup, &["MOLLIE_API_URL"])
            .unwrap_or_else(|| weldsuite_mollie::DEFAULT_API_URL.to_owned());
        let public_url = first(lookup, &["PUBLIC_APP_URL", "PUBLIC_URL", "PLATFORM_URL"])
            .map(|url| url.trim_end_matches('/').to_owned());
        let webhook_url = first(lookup, &["MOLLIE_WEBHOOK_URL"]).or_else(|| {
            first(
                lookup,
                &["PUBLIC_API_URL", "APP_API_PUBLIC_URL", "PUBLIC_URL"],
            )
            .map(|origin| format!("{}{WEBHOOK_PATH}", origin.trim_end_matches('/')))
        });
        let return_url = first(lookup, &["BILLING_RETURN_URL"]).or_else(|| {
            public_url
                .as_ref()
                .map(|origin| format!("{origin}/settings/billing"))
        });
        let issuer = first(lookup, &["BILLING_ISSUER_WORKSPACE_ID"]);
        let pay_links = first(lookup, &["BILLING_PAY_LINK_KEY"])
            .as_deref()
            .and_then(PayLinks::new);
        let mut days = |name, needs, max, default| {
            days(lookup, name, max, default).unwrap_or_else(|| {
                problems.push(needs);
                default
            })
        };
        let grace_days = days(
            "BILLING_GRACE_DAYS",
            "BILLING_GRACE_DAYS (1 to 90)",
            90,
            DEFAULT_GRACE_DAYS,
        );
        let renewal_notice_days = days(
            "BILLING_RENEWAL_NOTICE_DAYS",
            "BILLING_RENEWAL_NOTICE_DAYS (1 to 60)",
            60,
            DEFAULT_RENEWAL_NOTICE_DAYS,
        );
        let consumer_terms_url = first(lookup, &["BILLING_CONSUMER_TERMS_URL"]);
        if !consumer_terms_url.as_deref().is_none_or(is_web_url) {
            problems.push("BILLING_CONSUMER_TERMS_URL (an absolute URL)");
        }
        let seller = seller(lookup, &mut problems);
        let urls_ok = [&webhook_url, &return_url, &public_url]
            .iter()
            .all(|url| url.as_deref().is_some_and(is_web_url))
            && is_web_url(&api_url);
        if !urls_ok {
            problems.push("MOLLIE_WEBHOOK_URL / BILLING_RETURN_URL / PUBLIC_URL (absolute URLs)");
        }
        if issuer.is_none() {
            problems.push("BILLING_ISSUER_WORKSPACE_ID");
        }
        if pay_links.is_none() {
            problems.push("BILLING_PAY_LINK_KEY (32 characters or more)");
        }
        if !problems.is_empty() {
            return Err(format!(
                "BILLING_PROVIDER=mollie needs {}",
                problems.join(", ")
            ));
        }
        match (webhook_url, return_url, public_url, issuer, pay_links) {
            (
                Some(webhook_url),
                Some(return_url),
                Some(public_url),
                Some(issuer),
                Some(pay_links),
            ) => Ok(Some(Self {
                api_key,
                api_url,
                webhook_url,
                return_url,
                public_url,
                issuer_workspace_id: issuer,
                issuer_entity_id: first(lookup, &["BILLING_ISSUER_ENTITY_ID"]),
                pay_links,
                grace_days,
                renewal_notice_days,
                seller,
                consumer_terms_url,
                consumer_contact: first(lookup, &["BILLING_CONSUMER_CONTACT"])
                    .unwrap_or_else(|| DEFAULT_CONSUMER_CONTACT.to_owned()),
            })),
            _ => Err("BILLING_PROVIDER=mollie is not fully configured".to_owned()),
        }
    }

    /// Whether the environment turns plan billing on (the `billing`
    /// edition feature).
    pub fn configured(lookup: &impl Fn(&str) -> Option<String>) -> bool {
        matches!(Self::from_lookup(lookup), Ok(Some(_)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lookup(vars: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let vars: Vec<(String, String)> = vars
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        move |name: &str| {
            vars.iter()
                .find(|(key, _)| key == name)
                .map(|(_, value)| value.clone())
        }
    }

    const FULL: &[(&str, &str)] = &[
        ("BILLING_PROVIDER", "mollie"),
        ("MOLLIE_API_KEY", "test_abc"),
        ("PUBLIC_URL", "https://app.weldsuite.eu/"),
        ("BILLING_ISSUER_WORKSPACE_ID", "ws_issuer"),
        ("BILLING_PAY_LINK_KEY", "0123456789abcdef0123456789abcdef"),
    ];

    #[test]
    fn off_without_the_provider_and_complete_with_it() {
        assert!(
            BillingSettings::from_lookup(&lookup(&[]))
                .expect("ok")
                .is_none()
        );
        let settings = BillingSettings::from_lookup(&lookup(FULL))
            .expect("valid")
            .expect("on");
        assert_eq!(
            settings.webhook_url,
            "https://app.weldsuite.eu/api/webhooks/mollie"
        );
        assert_eq!(
            settings.return_url,
            "https://app.weldsuite.eu/settings/billing"
        );
        assert_eq!(settings.public_url, "https://app.weldsuite.eu");
        assert_eq!(settings.grace_days, DEFAULT_GRACE_DAYS);
        assert_eq!(settings.renewal_notice_days, DEFAULT_RENEWAL_NOTICE_DAYS);
        let mut notice = FULL.to_vec();
        notice.push(("BILLING_RENEWAL_NOTICE_DAYS", "21"));
        assert_eq!(
            BillingSettings::from_lookup(&lookup(&notice))
                .expect("valid")
                .expect("on")
                .renewal_notice_days,
            21
        );
        assert_eq!(settings.seller, Seller::new("NL", false));
        let mut oss = FULL.to_vec();
        oss.push(("BILLING_OSS_REGISTERED", "true"));
        assert_eq!(
            BillingSettings::from_lookup(&lookup(&oss))
                .expect("valid")
                .expect("on")
                .seller,
            Seller::new("NL", true)
        );
        assert!(
            !format!("{settings:?}").contains("test_abc"),
            "no key in logs"
        );
        assert!(BillingSettings::configured(&lookup(FULL)));
    }

    #[test]
    fn a_half_configured_provider_stops_the_start() {
        let error = BillingSettings::from_lookup(&lookup(&[("BILLING_PROVIDER", "mollie")]))
            .expect_err("problems");
        assert!(error.contains("MOLLIE_API_KEY"), "{error}");
        assert!(error.contains("BILLING_ISSUER_WORKSPACE_ID"), "{error}");
        assert!(error.contains("BILLING_PAY_LINK_KEY"), "{error}");
        assert!(BillingSettings::from_lookup(&lookup(&[("BILLING_PROVIDER", "stripe")])).is_err());
        let mut short_key = FULL.to_vec();
        short_key[4] = ("BILLING_PAY_LINK_KEY", "short");
        assert!(BillingSettings::from_lookup(&lookup(&short_key)).is_err());
        let mut grace = FULL.to_vec();
        grace.push(("BILLING_GRACE_DAYS", "0"));
        assert!(BillingSettings::from_lookup(&lookup(&grace)).is_err());
        let mut oss = FULL.to_vec();
        oss.push(("BILLING_OSS_REGISTERED", "yes"));
        assert!(BillingSettings::from_lookup(&lookup(&oss)).is_err());
        let mut notice = FULL.to_vec();
        notice.push(("BILLING_RENEWAL_NOTICE_DAYS", "61"));
        assert!(BillingSettings::from_lookup(&lookup(&notice)).is_err());
    }
}
