//! The install's AI (`weldsuite_ai`, ADR AI-012), built once per process from
//! [`AiConfig`] (`config.rs` reads it with every other setting): `serve` keeps
//! it in [`AppState::ai`](crate::server::AppState), and `consume` and the cron
//! jobs build theirs the same way. `None` is AI off (no
//! `AI_DEFAULT_PROVIDER`): the AI features are listed in `/config.json`'s
//! `unavailableFeatures` and their routes answer as the workers do without
//! their model.
//!
//! A route takes the AI it calls from the request first, then the app:
//!
//! ```ignore
//! // In a module crate, where the state holds `ai: Option<weldsuite_ai::Ai>`:
//! let ai = parts.extensions.get::<weldsuite_ai::Ai>().or(state.ai.as_ref())
//!     .filter(|ai| ai.enabled()).cloned();
//! // In this crate:
//! let ai = crate::ai::for_request(state.ai.as_ref(), &parts.extensions);
//! ```
//!
//! Nothing puts an `Ai` on a request today, so that is the app's.

use std::sync::Arc;
use std::time::Duration;

use weldsuite_ai::{Ai, AiConfig};
use weldsuite_ports::{DynCache, OutboundHttp, PortError};

/// The longest one exchange with a provider may take. The crate gives each
/// call its own, shorter deadline (120 s; 300 s for OCR and transcription);
/// this only ends a connection that hangs past them.
const HTTP_TIMEOUT: Duration = Duration::from_secs(330);

/// The process's AI over a plain HTTP client, with the settings cache in
/// Valkey when there is one (`cache`). `None` with AI off.
pub(crate) fn build(
    config: &AiConfig,
    cache: Option<Arc<dyn DynCache>>,
) -> Result<Option<Ai>, PortError> {
    let Some(provider) = config.default_provider else {
        tracing::info!("AI_DEFAULT_PROVIDER is not set: AI is off and its features are hidden");
        return Ok(None);
    };
    let http = weldsuite_adapters_oss::ReqwestOutbound::new(HTTP_TIMEOUT)?;
    if cache.is_none() {
        tracing::warn!(
            "VALKEY_URL is not set: workspaces' AI settings are read on every call, and the \
             per-workspace concurrency cap holds per process"
        );
    }
    tracing::info!(
        provider = provider.as_str(),
        region = config.region(provider).as_str(),
        "AI on"
    );
    Ok(Some(Ai::new(
        config.clone(),
        OutboundHttp(Arc::new(http)),
        cache,
    )))
}

/// `serve`'s AI: [`build`]'s.
pub(crate) fn for_app(
    config: &AiConfig,
    cache: Option<Arc<dyn DynCache>>,
) -> Result<Option<Ai>, PortError> {
    build(config, cache)
}

/// The AI a request calls: the request's own when a layer put one in its
/// extensions, else the app's; `None` when it is off.
#[allow(
    dead_code,
    reason = "for the AI routes this crate mounts as they are ported"
)]
pub(crate) fn for_request(app: Option<&Ai>, extensions: &http::Extensions) -> Option<Ai> {
    extensions
        .get::<Ai>()
        .or(app)
        .filter(|ai| ai.enabled())
        .cloned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(vars: &[(&str, &str)]) -> AiConfig {
        let lookup = |name: &str| {
            vars.iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| (*value).to_owned())
        };
        let mut problems = Vec::new();
        let config = AiConfig::from_lookup(&lookup, &mut problems);
        assert!(problems.is_empty(), "{problems:?}");
        config
    }

    #[test]
    fn off_without_an_install_provider() {
        assert!(build(&config(&[]), None).expect("client").is_none());
        let ai = build(
            &config(&[
                ("AI_DEFAULT_PROVIDER", "mistral"),
                ("MISTRAL_API_KEY", "mk"),
            ]),
            None,
        )
        .expect("client")
        .expect("on");
        assert!(ai.enabled());
        assert_eq!(
            ai.config().default_provider,
            Some(weldsuite_ai::ProviderId::Mistral)
        );
    }

    #[test]
    fn a_request_uses_its_own_ai_first() {
        let app = build(
            &config(&[
                ("AI_DEFAULT_PROVIDER", "mistral"),
                ("MISTRAL_API_KEY", "mk"),
            ]),
            None,
        )
        .expect("client");
        let mut extensions = http::Extensions::new();
        assert!(
            for_request(app.as_ref(), &extensions).is_some(),
            "the app's"
        );
        assert!(for_request(None, &extensions).is_none(), "AI off");
        // A request's AI that is off wins over the app's.
        let off = Ai::new(
            AiConfig::default(),
            OutboundHttp(Arc::new(Unreachable)),
            None,
        );
        extensions.insert(off);
        assert!(for_request(app.as_ref(), &extensions).is_none());
        // And one that is on, over its own HTTP.
        let own = app
            .as_ref()
            .expect("on")
            .with_http(OutboundHttp(Arc::new(Unreachable)));
        extensions.insert(own);
        assert!(for_request(None, &extensions).is_some());
    }

    /// An HTTP client the tests never reach.
    struct Unreachable;

    impl weldsuite_ports::DynOutboundHttp for Unreachable {
        fn send(
            &self,
            _request: weldsuite_ports::HttpRequest,
        ) -> weldsuite_ports::BoxFuture<'_, Result<weldsuite_ports::HttpResponse, PortError>>
        {
            Box::pin(std::future::ready(Err(PortError::backend("unreachable"))))
        }
    }
}
