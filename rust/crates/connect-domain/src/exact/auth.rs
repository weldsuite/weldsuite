//! Exact Online's OAuth: the authorize URL, the code exchange, and renewing
//! a connection's tokens.
//!
//! An access token lives ten minutes and Exact refuses to renew it before it
//! is about to run out. Every renewal also replaces the refresh token, and
//! the old one is dead from then on: two renewals at once, or a renewal whose
//! answer is not stored, end the connection. So a renewal holds the
//! connection's row ([`change_credentials`]) from reading the refresh token
//! to storing its successor, and everything else that changes the stored
//! credentials goes through that lock as well.

use sea_orm::{
    ActiveValue::Set, ColumnTrait, DatabaseTransaction, EntityTrait, QueryFilter, QuerySelect,
    TransactionTrait,
};
use serde_json::{Map, Value, json};
use weldsuite_db::{Keyring, PgPool, orm, utc_now};
use weldsuite_ports::{HttpRequest, OutboundHttp};
use weldsuite_schema::tenant::connector_connections as connections;

use super::HOST;
use crate::clients::{Attempt, ConnectorError, Kind, decrypt_credentials, send};
use crate::connections::encrypt_credentials;

/// Milliseconds before its end that a token is renewed. Exact accepts a
/// renewal in the last thirty seconds only.
pub const RENEW_BEFORE_MS: i64 = 20_000;

const UNREACHABLE: &str = "Could not reach Exact Online";
const ENDED: &str = "Exact Online no longer accepts this connection. Connect again.";

/// `WeldSuite`'s app at Exact Online.
#[derive(Clone)]
pub struct ExactApp {
    pub client_id: String,
    pub client_secret: String,
}

impl std::fmt::Debug for ExactApp {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ExactApp").finish_non_exhaustive()
    }
}

impl ExactApp {
    /// The app from its two settings; `None` when either is missing.
    pub fn new(client_id: Option<String>, client_secret: Option<String>) -> Option<Self> {
        let set =
            |value: Option<String>| value.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
        Some(Self {
            client_id: set(client_id)?,
            client_secret: set(client_secret)?,
        })
    }

    /// The app from the process environment, for crons.
    pub fn from_process() -> Option<Self> {
        let env = |name: &str| std::env::var(name).ok();
        Self::new(
            env("EXACT_ONLINE_CLIENT_ID"),
            env("EXACT_ONLINE_CLIENT_SECRET"),
        )
    }
}

/// What Exact answers to a code or a refresh token.
#[derive(Clone)]
pub struct Tokens {
    pub access: String,
    pub refresh: String,
    /// When the access token runs out, in milliseconds.
    pub expires_at: i64,
}

impl std::fmt::Debug for Tokens {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Tokens")
            .field("expires_at", &self.expires_at)
            .finish_non_exhaustive()
    }
}

impl Tokens {
    /// Puts them into a connection's credentials.
    pub fn write(&self, credentials: &mut Map<String, Value>) {
        credentials.insert("accessToken".to_owned(), json!(self.access));
        credentials.insert("refreshToken".to_owned(), json!(self.refresh));
        credentials.insert("expiresAt".to_owned(), json!(self.expires_at.to_string()));
    }

    /// The tokens a connection's credentials hold.
    pub fn read(credentials: &Map<String, Value>) -> Self {
        let text = |key: &str| {
            credentials
                .get(key)
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned()
        };
        Self {
            access: text("accessToken"),
            refresh: text("refreshToken"),
            expires_at: text("expiresAt").parse().unwrap_or(0),
        }
    }

    pub fn is_fresh(&self) -> bool {
        !self.access.is_empty() && self.expires_at - now_ms() > RENEW_BEFORE_MS
    }
}

pub(super) fn now_ms() -> i64 {
    i64::try_from(time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000)
        .unwrap_or(i64::MAX)
}

/// Where a person signs in and allows access.
pub fn authorize_url(client_id: &str, redirect_uri: &str, state: &str) -> String {
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("client_id", client_id)
        .append_pair("redirect_uri", redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("force_login", "0")
        .append_pair("state", state)
        .finish();
    format!("{HOST}/api/oauth2/auth?{query}")
}

async fn token_request(
    http: Option<&OutboundHttp>,
    app: &ExactApp,
    fields: &[(&str, &str)],
) -> Result<Tokens, ConnectorError> {
    let form = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("client_id", &app.client_id)
        .append_pair("client_secret", &app.client_secret)
        .extend_pairs(fields)
        .finish();
    let request = HttpRequest {
        method: "POST".to_owned(),
        url: format!("{HOST}/api/oauth2/token"),
        headers: vec![
            ("Accept".to_owned(), "application/json".to_owned()),
            (
                "Content-Type".to_owned(),
                "application/x-www-form-urlencoded".to_owned(),
            ),
        ],
        body: Some(form.into_bytes()),
    };
    // Once: a code and a refresh token each work a single time.
    let response = send(http, request).await.map_err(|failed| match failed {
        Attempt::Api(error) => error,
        Attempt::Network { .. } => ConnectorError::new(UNREACHABLE, 503, Kind::Transient),
    })?;
    match response.status {
        200..=299 => {}
        429 | 500.. => {
            return Err(ConnectorError::new(
                UNREACHABLE,
                response.status,
                Kind::Transient,
            ));
        }
        status => return Err(ConnectorError::new(ENDED, status, Kind::Auth)),
    }
    let body: Value = serde_json::from_slice(&response.body).unwrap_or(Value::Null);
    let text = |key: &str| {
        body[key]
            .as_str()
            .filter(|v| !v.is_empty())
            .map(str::to_owned)
    };
    let (Some(access), Some(refresh)) = (text("access_token"), text("refresh_token")) else {
        return Err(ConnectorError::new(
            "Exact Online sent an answer WeldSuite cannot read",
            502,
            Kind::Transient,
        ));
    };
    // A number, which Exact sends as text.
    let seconds = body["expires_in"]
        .as_i64()
        .or_else(|| body["expires_in"].as_str().and_then(|s| s.parse().ok()))
        .unwrap_or(600);
    Ok(Tokens {
        access,
        refresh,
        expires_at: now_ms() + seconds * 1000,
    })
}

/// The tokens for the code the browser came back with.
///
/// # Errors
///
/// Exact refused the code, or could not be reached.
pub async fn exchange_code(
    http: Option<&OutboundHttp>,
    app: &ExactApp,
    code: &str,
    redirect_uri: &str,
) -> Result<Tokens, ConnectorError> {
    token_request(
        http,
        app,
        &[
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", redirect_uri),
        ],
    )
    .await
    .map_err(|mut error| {
        if error.kind == Kind::Auth {
            "Exact Online did not accept the sign-in. Try again.".clone_into(&mut error.message);
        }
        error
    })
}

fn database(error: &sea_orm::DbErr) -> ConnectorError {
    tracing::error!(%error, "[connectors/exact] stored tokens");
    ConnectorError::new("Could not read the stored connection", 500, Kind::Transient)
}

/// The connection's credentials, its row held until `tx` ends.
async fn locked_credentials(
    tx: &DatabaseTransaction,
    keyring: &Keyring,
    connection_id: &str,
) -> Result<Map<String, Value>, ConnectorError> {
    let stored: Option<Option<Value>> = connections::Entity::find()
        .select_only()
        .column(connections::Column::Credentials)
        .filter(connections::Column::Id.eq(connection_id))
        .filter(connections::Column::DeletedAt.is_null())
        .lock_exclusive()
        .into_tuple()
        .one(tx)
        .await
        .map_err(|error| database(&error))?;
    let Some(stored) = stored else {
        return Err(ConnectorError::new(
            "Connection not found",
            404,
            Kind::Permanent,
        ));
    };
    Ok(decrypt_credentials(stored.as_ref(), keyring))
}

async fn store_credentials(
    tx: &DatabaseTransaction,
    keyring: &Keyring,
    connection_id: &str,
    credentials: &Map<String, Value>,
) -> Result<(), ConnectorError> {
    let sealed = encrypt_credentials(credentials, keyring)
        .map_err(|message| ConnectorError::new(message, 500, Kind::Transient))?;
    connections::Entity::update_many()
        .set(connections::ActiveModel {
            credentials: Set(Some(Value::Object(sealed))),
            updated_at: Set(utc_now()),
            ..Default::default()
        })
        .filter(connections::Column::Id.eq(connection_id))
        .exec(tx)
        .await
        .map(|_| ())
        .map_err(|error| database(&error))
}

/// Changes a connection's stored credentials without losing a renewal that
/// happens meanwhile.
///
/// # Errors
///
/// The tenant database's, or the connection is gone.
pub async fn change_credentials(
    db: &PgPool,
    keyring: &Keyring,
    connection_id: &str,
    change: impl FnOnce(&mut Map<String, Value>) + Send,
) -> Result<(), ConnectorError> {
    let tx = orm(db).begin().await.map_err(|error| database(&error))?;
    let mut credentials = locked_credentials(&tx, keyring, connection_id).await?;
    change(&mut credentials);
    store_credentials(&tx, keyring, connection_id, &credentials).await?;
    tx.commit().await.map_err(|error| database(&error))
}

/// Renews a connection's tokens, or takes the ones another process stored
/// since. `refused` is an access token Exact just turned down: one that is
/// stored still is not taken again.
///
/// # Errors
///
/// Exact refused the refresh token (the connection has ended), could not be
/// reached, or the tenant database failed.
pub async fn renew(
    db: &PgPool,
    http: Option<&OutboundHttp>,
    keyring: &Keyring,
    app: Option<&ExactApp>,
    connection_id: &str,
    refused: Option<&str>,
) -> Result<Tokens, ConnectorError> {
    let tx = orm(db).begin().await.map_err(|error| database(&error))?;
    let mut credentials = locked_credentials(&tx, keyring, connection_id).await?;
    let stored = Tokens::read(&credentials);
    if stored.is_fresh() && refused != Some(stored.access.as_str()) {
        return Ok(stored);
    }
    let Some(app) = app else {
        return Err(ConnectorError::new(
            "Exact Online is not configured on this install",
            400,
            Kind::Permanent,
        ));
    };
    let tokens = token_request(
        http,
        app,
        &[
            ("grant_type", "refresh_token"),
            ("refresh_token", &stored.refresh),
        ],
    )
    .await?;
    tokens.write(&mut credentials);
    store_credentials(&tx, keyring, connection_id, &credentials).await?;
    tx.commit().await.map_err(|error| database(&error))?;
    Ok(tokens)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_survive_the_credentials() {
        let mut credentials = Map::new();
        credentials.insert("entityId".to_owned(), json!("ent_1"));
        let tokens = Tokens {
            access: "a".to_owned(),
            refresh: "r".to_owned(),
            expires_at: now_ms() + 600_000,
        };
        tokens.write(&mut credentials);
        let read = Tokens::read(&credentials);
        assert_eq!(
            (read.access.as_str(), read.refresh.as_str(), read.expires_at),
            ("a", "r", tokens.expires_at)
        );
        assert!(read.is_fresh());
        assert_eq!(credentials["entityId"], "ent_1");
        assert!(!Tokens::read(&Map::new()).is_fresh());
    }

    #[test]
    fn the_app_needs_both_settings() {
        let some = |s: &str| Some(s.to_owned());
        assert!(ExactApp::new(some("id"), some("secret")).is_some());
        assert!(ExactApp::new(some("id"), some(" ")).is_none());
        assert!(ExactApp::new(None, some("secret")).is_none());
    }
}
