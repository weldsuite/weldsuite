//! WeldHost's DNS hosting, shared by WeldHost's own routes
//! (`weldsuite-host`, `/api/dns-*`), the public API
//! (`weldsuite-external-api`, `/v1/domains/:domainId/zones/...`, which the
//! MCP server's DNS tools call) and WeldMail (`weldsuite-mail`, the records of
//! a mail domain):
//!
//! - the DNS host port ([`dns_host::DnsHost`]) and Hetzner's Cloud DNS behind
//!   it ([`hetzner`], ADR HOST-008), configured by [`DnsSettings`];
//! - whether a record's name and value fit its type ([`record_check`]);
//! - writing a zone's records ([`records`]): the DNS host first, then the
//!   zone's re-sync ([`sync`]). The DNS host is the source of truth and
//!   `dns_records` its mirror (ADR HOST-003), so no surface writes a record
//!   row by itself;
//! - the record locks and the records WeldReach keeps ([`weldreach`]), which
//!   no surface may change;
//! - WeldMail's records in a zone ([`mail_records`]): which are there, which
//!   stand in the way, and writing the missing ones (ADR MAIL-019);
//! - which fields of a domain row a workspace writes itself
//!   ([`domain_fields`]);
//! - DNS over HTTPS ([`doh`]): the ownership TXT record, the record scan and
//!   the delegation check.

pub mod dns_host;
pub mod doh;
pub mod domain_fields;
pub mod errors;
pub mod hetzner;
pub mod js;
pub mod mail_records;
pub mod record_check;
pub mod records;
pub mod rows;
pub mod sync;
pub mod weldreach;

use std::sync::Arc;

use serde_json::Value;
use time::OffsetDateTime;
use weldsuite_events::iso_timestamp;
use weldsuite_ports::{
    BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, OutboundHttp, PortError,
};

use crate::dns_host::Dns;

/// The DNS host WeldHost keeps customer zones at (`dns_zones.provider`).
pub const DNS_PROVIDER: &str = "hetzner";

/// The DNS host's name in messages.
pub const DNS_PROVIDER_LABEL: &str = "Hetzner";

/// `dns_zones.provider` of the zones the former Cloudflare DNS host made
/// (ADR OPS-029). WeldHost no longer manages them, but they still answer for
/// their domains: such a domain stays verified, and its zone row is never taken
/// over by a Hetzner zone.
pub const FORMER_DNS_PROVIDER: &str = "cloudflare";

/// The error code of a refusal the DNS host answered.
pub const DNS_ERROR_CODE: &str = "HETZNER_DNS_ERROR";

/// The DNS host of one zone row.
pub enum ZoneDns {
    /// A zone WeldHost doesn't manage: no external id, or a provider this
    /// install doesn't keep zones at.
    Unmanaged,
    /// The DNS host's credentials aren't configured.
    Unconfigured,
    Ready(Dns),
}

/// Where customer zones are kept, for one request.
#[derive(Clone)]
pub struct DnsSettings {
    pub http: OutboundHttp,
    /// `HETZNER_DNS_API_TOKEN`: a read and write token of the Hetzner project
    /// that holds the customer zones (and nothing else).
    pub token: Option<String>,
    /// `WELDHOST_NAMESERVERS`: the branded nameservers customers point their
    /// domains at (comma separated, e.g. `ns1.weldhost.com,ns2.weldhost.com`),
    /// glue for the provider's own. Empty: the provider's names.
    pub nameservers: Vec<String>,
    /// The caller's workspace (`workspaces.id`): Hetzner zones are labelled
    /// with it and only its own are touched. `None` (the webhook, the sweep)
    /// touches none.
    pub workspace: Option<String>,
}

impl DnsSettings {
    /// The settings `value(name)` gives (`HETZNER_DNS_API_TOKEN`,
    /// `WELDHOST_NAMESERVERS`), reaching the DNS host over `http`.
    pub fn from_env(value: &dyn Fn(&str) -> Option<String>, http: OutboundHttp) -> Self {
        Self {
            http,
            token: value("HETZNER_DNS_API_TOKEN").filter(|token| !token.is_empty()),
            nameservers: value("WELDHOST_NAMESERVERS")
                .map(|list| nameserver_list(&list))
                .unwrap_or_default(),
            workspace: None,
        }
    }

    /// The settings for one workspace's zones.
    #[must_use]
    pub fn for_workspace(mut self, workspace: &str) -> Self {
        self.workspace = Some(workspace.to_owned());
        self
    }

    /// Whether the DNS host has its credentials.
    pub fn configured(&self) -> bool {
        self.token.is_some()
    }

    /// The DNS host, `None` without its credentials.
    pub fn host(&self) -> Option<Dns> {
        self.token.as_deref().map(|token| {
            Arc::new(hetzner::HetznerDns::new(
                self.http.clone(),
                token,
                &self.nameservers,
                self.workspace.as_deref(),
            )) as Dns
        })
    }

    /// The DNS host of a zone row (`provider`, `externalZoneId`): only
    /// Hetzner zones with an external id are WeldHost's; any other row stays a
    /// record kept by hand.
    pub fn zone_dns(&self, zone: Option<&Value>) -> ZoneDns {
        let Some(zone) = zone else {
            return ZoneDns::Unmanaged;
        };
        let external = zone
            .get("externalZoneId")
            .and_then(Value::as_str)
            .is_some_and(|e| !e.is_empty());
        if zone.get("provider").and_then(Value::as_str) != Some(DNS_PROVIDER) || !external {
            return ZoneDns::Unmanaged;
        }
        match self.host() {
            Some(dns) => ZoneDns::Ready(dns),
            None => ZoneDns::Unconfigured,
        }
    }
}

/// `WELDHOST_NAMESERVERS` as names: lower case, without the final dot,
/// blanks left out.
pub fn nameserver_list(list: &str) -> Vec<String> {
    list.split([',', ' ', '\n'])
        .map(|ns| ns.trim().trim_end_matches('.').to_lowercase())
        .filter(|ns| !ns.is_empty())
        .collect()
}

/// An HTTP client for a deployment without one: every call fails like a
/// `fetch` that can't connect.
pub fn unreachable_http() -> OutboundHttp {
    OutboundHttp(Arc::new(Unreachable))
}

struct Unreachable;

impl DynOutboundHttp for Unreachable {
    fn send(&self, _request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        Box::pin(std::future::ready(Err(PortError::backend(
            "no outbound HTTP client",
        ))))
    }
}

/// `new Date()` as Drizzle writes it.
fn now() -> String {
    iso_timestamp(OffsetDateTime::now_utc())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn nameservers_read_from_the_setting() {
        assert_eq!(
            nameserver_list("NS1.weldhost.com., ns2.weldhost.com\n"),
            ["ns1.weldhost.com", "ns2.weldhost.com"]
        );
    }

    #[test]
    fn only_hetzner_zones_with_an_id_are_managed() {
        let settings = DnsSettings::from_env(
            &|name| (name == "HETZNER_DNS_API_TOKEN").then(|| "token".to_owned()),
            unreachable_http(),
        )
        .for_workspace("ws_a");
        let managed = json!({ "provider": "hetzner", "externalZoneId": "example.com" });
        assert!(matches!(
            settings.zone_dns(Some(&managed)),
            ZoneDns::Ready(_)
        ));
        for zone in [
            json!({ "provider": "hetzner", "externalZoneId": null }),
            json!({ "provider": "custom", "externalZoneId": "example.com" }),
        ] {
            assert!(matches!(settings.zone_dns(Some(&zone)), ZoneDns::Unmanaged));
        }
        let without = DnsSettings::from_env(&|_| None, unreachable_http());
        assert!(!without.configured());
        assert!(matches!(
            without.zone_dns(Some(&managed)),
            ZoneDns::Unconfigured
        ));
    }
}
