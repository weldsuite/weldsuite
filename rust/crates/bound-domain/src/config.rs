//! The deployment's WeldBound settings: the link domain, its signing key
//! and the `marketing` pool's submission transport, from the server's
//! environment. The module, the forms step, the public API and the MCP
//! server read the same three variables.

use std::sync::Arc;

use crate::submit::{MarketingTransport, transport_from_url};

/// What WeldBound needs to send and to sign its links.
#[derive(Clone, Default)]
pub struct BoundConfig {
    /// `BOUND_LINK_DOMAIN`: the host of the link domain (tracking, the
    /// unsubscribe and preference pages, the web view, images). Unset, the
    /// install cannot send campaigns.
    pub link_domain: Option<String>,
    /// `BOUND_LINK_KEY`: the HMAC secret the tokens are signed with.
    pub link_key: Option<String>,
    /// Submission to the MTA's `marketing` pool (`MAIL_MARKETING_SMTP_URL`).
    pub transport: Option<Arc<dyn MarketingTransport>>,
}

impl std::fmt::Debug for BoundConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BoundConfig")
            .field("link_domain", &self.link_domain)
            .field("link_key", &self.link_key.is_some())
            .field("transport", &self.transport.is_some())
            .finish()
    }
}

impl BoundConfig {
    /// `BOUND_LINK_DOMAIN`, `BOUND_LINK_KEY` and `MAIL_MARKETING_SMTP_URL`
    /// from the process environment; an unusable URL is logged and left out.
    #[must_use]
    pub fn from_env() -> Self {
        let env = |name: &str| {
            std::env::var(name)
                .ok()
                .map(|value| value.trim().to_owned())
                .filter(|value| !value.is_empty())
        };
        let transport = env("MAIL_MARKETING_SMTP_URL").and_then(|url| {
            transport_from_url(&url)
                .inspect_err(|error| {
                    tracing::error!(%error, "MAIL_MARKETING_SMTP_URL is not a usable SMTP URL");
                })
                .ok()
        });
        Self {
            link_domain: env("BOUND_LINK_DOMAIN")
                .map(|host| host.trim_end_matches('/').to_ascii_lowercase()),
            link_key: env("BOUND_LINK_KEY"),
            transport,
        }
    }

    /// Whether campaigns can go out: a transport, a link domain and a key.
    #[must_use]
    pub fn can_send(&self) -> bool {
        self.transport.is_some() && self.link_domain.is_some() && self.link_key.is_some()
    }
}
