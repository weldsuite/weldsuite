//! The bindings a send path reaches the outside through: the transport and
//! the ledgers. A module keeps the deployment's in its state; a request may
//! carry its own ([`RequestOutbound`]), which wins: conformance builds insert
//! the test's (its `SEND_EMAIL` stub and `OUTBOUND_LEDGER` namespace through
//! the harness's bridges, or none when the test has none, as the worker
//! then runs without them).

use std::sync::Arc;

use weldsuite_db::PgPool;
use weldsuite_ports::{DynCache, MailTransport};

use super::guard::{Backstop, OutboundGuard};
use super::ledger::{OutboundLedger, PlatformBudget};

/// `SEND_EMAIL`, `OUTBOUND_LEDGER`, `OUTBOUND_PLATFORM` and
/// `OUTBOUND_BACKSTOP`, each optional as in a worker's env.
#[derive(Clone, Default)]
pub struct OutboundBindings {
    /// Customer mail: what a workspace writes, from its own addresses.
    pub transport: Option<Arc<dyn MailTransport>>,
    /// Mail from WeldSuite's own address (`SYSTEM_EMAIL_FROM`), when the
    /// install sends it under a separate identity. The customer relay may
    /// refuse that address (the MTA does: its domain is only registered for
    /// the system pool). Read it through [`Self::system_transport`].
    pub system: Option<Arc<dyn MailTransport>>,
    pub ledger: Option<Arc<dyn OutboundLedger>>,
    pub platform: Option<Arc<dyn PlatformBudget>>,
    pub backstop: Option<Arc<dyn Backstop>>,
}

impl std::fmt::Debug for OutboundBindings {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("OutboundBindings")
            .field("transport", &self.transport.is_some())
            .field("system", &self.system.is_some())
            .field("ledger", &self.ledger.is_some())
            .field("platform", &self.platform.is_some())
            .field("backstop", &self.backstop.is_some())
            .finish()
    }
}

impl OutboundBindings {
    /// The transport for mail from WeldSuite's own address (invitations,
    /// booking mail, reports): the system relay, else the customer one where
    /// there is no other.
    pub fn system_transport(&self) -> Option<Arc<dyn MailTransport>> {
        self.system.clone().or_else(|| self.transport.clone())
    }

    /// The guard over these bindings, the master database (sender ownership)
    /// and the ownership cache.
    pub fn guard(&self, master: Option<PgPool>, cache: Option<Arc<dyn DynCache>>) -> OutboundGuard {
        OutboundGuard {
            ledger: self.ledger.clone(),
            platform: self.platform.clone(),
            backstop: self.backstop.clone(),
            master,
            cache,
        }
    }
}

/// A request's own bindings, ahead of the module's (a request extension).
#[derive(Clone, Debug, Default)]
pub struct RequestOutbound(pub OutboundBindings);

#[cfg(test)]
mod tests {
    use weldsuite_ports::RecordingMailTransport;

    use super::*;

    fn transport() -> Arc<dyn MailTransport> {
        Arc::new(RecordingMailTransport::default())
    }

    fn is(bindings: &OutboundBindings, expected: &Arc<dyn MailTransport>) -> bool {
        bindings
            .system_transport()
            .is_some_and(|found| Arc::ptr_eq(&found, expected))
    }

    #[test]
    fn system_mail_takes_the_system_relay_before_the_customer_one() {
        let (customer, system) = (transport(), transport());
        let both = OutboundBindings {
            transport: Some(Arc::clone(&customer)),
            system: Some(Arc::clone(&system)),
            ..OutboundBindings::default()
        };
        assert!(is(&both, &system));

        let customer_only = OutboundBindings {
            system: None,
            ..both
        };
        assert!(is(&customer_only, &customer));
        assert!(OutboundBindings::default().system_transport().is_none());
    }
}
