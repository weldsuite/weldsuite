//! The control server's API, as far as WeldSuite uses it.

use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_ports::HttpRequest;

use crate::Workspace;

/// Why a call to the control server failed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VpnError {
    /// What the call names isn't there.
    NotFound,
    /// The server can't be reached, or answered something else. For the log.
    Failed(String),
}

impl std::fmt::Display for VpnError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotFound => f.write_str("not found on the VPN control server"),
            Self::Failed(why) => f.write_str(why),
        }
    }
}

impl std::error::Error for VpnError {}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Group {
    pub(crate) id: String,
    pub(crate) name: String,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Network {
    pub(crate) id: String,
    pub(crate) name: String,
    #[serde(default)]
    pub(crate) description: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Policy {
    pub(crate) id: String,
    pub(crate) name: String,
    #[serde(default)]
    pub(crate) rules: Vec<Rule>,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Rule {
    #[serde(default)]
    pub(crate) sources: Option<Vec<Group>>,
    #[serde(default)]
    pub(crate) destinations: Option<Vec<Group>>,
}

/// A device on the network, a gateway included.
#[derive(Debug, Clone, Deserialize)]
pub struct Peer {
    pub id: String,
    pub name: String,
    pub ip: String,
    pub connected: bool,
    pub os: String,
    pub last_seen: String,
    #[serde(default)]
    pub(crate) groups: Vec<Group>,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct SetupKey {
    pub(crate) id: String,
    pub(crate) key: String,
    #[serde(default)]
    pub(crate) auto_groups: Vec<String>,
}

#[derive(Deserialize)]
struct Identified {
    id: String,
}

impl Workspace<'_> {
    async fn send(
        &self,
        method: &str,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Vec<u8>, VpnError> {
        let settings = &self.control.settings;
        let token = settings
            .issuer
            .token(self.id, OffsetDateTime::now_utc())
            .map_err(VpnError::Failed)?;
        let url = format!("{}/api/{path}", settings.api_url);
        let request = match body {
            Some(body) => HttpRequest::json(method, url, body),
            None => HttpRequest::empty(method, url),
        }
        .header("authorization", format!("Bearer {token}"));
        let response = self
            .control
            .http
            .send(request)
            .await
            .map_err(|error| VpnError::Failed(format!("{method} {path}: {error}")))?;
        match response.status {
            200..=299 => Ok(response.body),
            404 => Err(VpnError::NotFound),
            status => {
                let why = String::from_utf8_lossy(&response.body);
                let why: String = why.chars().take(300).collect();
                Err(VpnError::Failed(format!("{method} {path}: {status} {why}")))
            }
        }
    }

    pub(crate) async fn list<T: DeserializeOwned>(&self, path: &str) -> Result<Vec<T>, VpnError> {
        let body = self.send("GET", path, None).await?;
        // An empty list may be `null`.
        serde_json::from_slice::<Option<Vec<T>>>(&body)
            .map(Option::unwrap_or_default)
            .map_err(|error| VpnError::Failed(format!("GET {path}: {error}")))
    }

    async fn write<T: DeserializeOwned>(
        &self,
        method: &str,
        path: &str,
        body: &Value,
    ) -> Result<T, VpnError> {
        let answer = self.send(method, path, Some(body)).await?;
        serde_json::from_slice(&answer)
            .map_err(|error| VpnError::Failed(format!("{method} {path}: {error}")))
    }

    /// Creates or changes one thing and answers its id.
    pub(crate) async fn put(
        &self,
        method: &str,
        path: &str,
        body: &Value,
    ) -> Result<String, VpnError> {
        self.write::<Identified>(method, path, body)
            .await
            .map(|made| made.id)
    }

    /// Deletes one thing; one that is already gone is fine.
    pub(crate) async fn delete(&self, path: &str) -> Result<(), VpnError> {
        match self.send("DELETE", path, None).await {
            Ok(_) | Err(VpnError::NotFound) => Ok(()),
            Err(error) => Err(error),
        }
    }

    /// The id of the group called `name`, made when it isn't there.
    pub(crate) async fn ensure_group(
        &self,
        groups: &[Group],
        name: &str,
    ) -> Result<String, VpnError> {
        if let Some(group) = groups.iter().find(|group| group.name == name) {
            return Ok(group.id.clone());
        }
        self.put("POST", "groups", &json!({ "name": name })).await
    }

    /// A key that lets one device join, once, and puts it in `group`.
    pub(crate) async fn one_off_key(
        &self,
        label: &str,
        group: &str,
        lifetime: std::time::Duration,
    ) -> Result<SetupKey, VpnError> {
        self.write(
            "POST",
            "setup-keys",
            &json!({
                "name": label,
                "type": "one-off",
                "expires_in": lifetime.as_secs(),
                "auto_groups": [group],
                "usage_limit": 1,
                "ephemeral": false,
            }),
        )
        .await
    }
}
