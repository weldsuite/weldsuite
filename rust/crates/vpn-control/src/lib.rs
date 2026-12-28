//! WeldVPN's control server: what WeldSuite asks of it, over the
//! [`OutboundHttp`] port.
//!
//! The control server is an unmodified `NetBird` management server. It hands
//! out the keys and addresses and tells each device whom it may talk to; the
//! traffic itself goes from device to device, encrypted, and never through
//! WeldSuite.
//!
//! - **Auth.** The server trusts tokens WeldSuite signs with
//!   `WELDVPN_SIGNING_KEY` ([`Issuer`]) and reads the public half from
//!   [`Issuer::jwks`]. WeldSuite is the only one that ever signs in, once per
//!   workspace, as that workspace's owner ([`SYSTEM_PERSON`]); people have no
//!   account there. The server needs `HttpConfig.AuthUserIDClaim` set to
//!   [`USER_ID_CLAIM`] and `--disable-single-account-mode`, or workspaces
//!   would share one account.
//! - **Workspaces.** Each is an account of its own, found by the domain in
//!   the token, so no call for one can reach another's.
//! - **People.** A group per person ([`person_group`]) holds their devices.
//!   Devices join with a one-off key that puts them in it.
//! - **Offices.** A network with the office's address range, a gateway group
//!   and one policy from the groups of the people who may reach it. Without a
//!   policy nobody can: `DisableDefaultPolicy` must be on.
//!
//! The control server is the store for all of this; WeldSuite keeps no copy.

mod api;
mod issuer;
mod lan;
mod office;
#[cfg(test)]
mod tests;

use std::sync::Arc;

use weldsuite_ports::OutboundHttp;

pub use api::{Peer, VpnError};
pub use issuer::{Issuer, SYSTEM_PERSON, USER_ID_CLAIM};
pub use lan::Lan;
pub use office::{Device, NewOffice, Office, Snapshot, person_group};

/// The audience of the control server's tokens (`HttpConfig.AuthAudience`).
pub const AUDIENCE: &str = "weldvpn";

/// Where the control server is and how WeldSuite signs in to it.
#[derive(Debug, Clone)]
pub struct Settings {
    /// `WELDVPN_API_URL`: its API as WeldSuite reaches it, inside the cluster.
    pub api_url: String,
    /// `WELDVPN_PUBLIC_URL`: its address as devices reach it.
    pub public_url: String,
    pub issuer: Issuer,
}

impl Settings {
    /// From the environment; `None` unless all of it is there, which turns
    /// WeldVPN off.
    ///
    /// # Errors
    ///
    /// The signing key is set but isn't an RSA key in PEM.
    pub fn from_lookup(lookup: &dyn Fn(&str) -> Option<String>) -> Result<Option<Self>, String> {
        let set = |name: &str| {
            lookup(name)
                .map(|value| value.trim().to_owned())
                .filter(|value| !value.is_empty())
        };
        let (Some(api_url), Some(public_url), Some(key)) = (
            set("WELDVPN_API_URL"),
            set("WELDVPN_PUBLIC_URL"),
            set("WELDVPN_SIGNING_KEY"),
        ) else {
            return Ok(None);
        };
        let issuer = Issuer::new(
            &key,
            set("WELDVPN_ISSUER").unwrap_or_else(|| "weldsuite".to_owned()),
        )?;
        Ok(Some(Self {
            api_url: api_url.trim_end_matches('/').to_owned(),
            public_url: public_url.trim_end_matches('/').to_owned(),
            issuer,
        }))
    }
}

/// The control server. Cheap to clone.
#[derive(Clone)]
pub struct VpnControl {
    settings: Arc<Settings>,
    http: OutboundHttp,
}

impl std::fmt::Debug for VpnControl {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("VpnControl")
            .field("api_url", &self.settings.api_url)
            .finish_non_exhaustive()
    }
}

impl VpnControl {
    pub fn new(settings: Settings, http: OutboundHttp) -> Self {
        Self {
            settings: Arc::new(settings),
            http,
        }
    }

    /// The key set the control server checks WeldSuite's tokens with.
    pub fn jwks(&self) -> &serde_json::Value {
        self.settings.issuer.jwks()
    }

    /// The address a device connects to.
    pub fn public_url(&self) -> &str {
        &self.settings.public_url
    }

    /// The control server as `workspace_id`'s account.
    pub fn workspace<'a>(&'a self, workspace_id: &'a str) -> Workspace<'a> {
        Workspace {
            control: self,
            id: workspace_id,
        }
    }
}

/// One workspace's account on the control server.
#[derive(Debug, Clone, Copy)]
pub struct Workspace<'a> {
    control: &'a VpnControl,
    id: &'a str,
}
