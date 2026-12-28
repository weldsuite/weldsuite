//! The tokens WeldSuite signs for the control server.

use jsonwebtoken::jwk::Jwk;
use jsonwebtoken::{Algorithm, EncodingKey, Header};
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};
use time::OffsetDateTime;

use crate::AUDIENCE;

/// The claim the control server takes a user's id from: the person within one
/// workspace, so the same person in two workspaces is two users.
pub const USER_ID_CLAIM: &str = "weldvpn_sub";

/// Who WeldSuite signs in as: the owner of a workspace's account.
pub const SYSTEM_PERSON: &str = "system";

/// How long a token lives. One is signed per request.
const TOKEN_SECONDS: i64 = 300;

/// Signs WeldSuite's tokens.
#[derive(Clone)]
pub struct Issuer {
    key: EncodingKey,
    key_id: String,
    name: String,
    jwks: Value,
}

impl std::fmt::Debug for Issuer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Issuer")
            .field("name", &self.name)
            .field("key_id", &self.key_id)
            .finish_non_exhaustive()
    }
}

impl Issuer {
    /// `pem`: an RSA private key. `name`: the token's `iss`
    /// (`HttpConfig.AuthIssuer`).
    ///
    /// # Errors
    ///
    /// The key does not import.
    pub fn new(pem: &str, name: String) -> Result<Self, String> {
        let failed = |error| format!("WELDVPN_SIGNING_KEY: {error}");
        // A one-line secret writes its line breaks as `\n`.
        let pem = pem.replace("\\n", "\n");
        let key = EncodingKey::from_rsa_pem(pem.as_bytes()).map_err(failed)?;
        let public = Jwk::from_encoding_key(&key, Algorithm::RS256).map_err(failed)?;
        let mut public =
            serde_json::to_value(public).map_err(|e| format!("WELDVPN_SIGNING_KEY: {e}"))?;
        // The key names itself, so a new key is a new id.
        let modulus = public["n"].as_str().unwrap_or_default();
        let key_id = hex::encode(&Sha256::digest(modulus.as_bytes())[..8]);
        public["kid"] = json!(key_id);
        public["use"] = json!("sig");
        Ok(Self {
            key,
            key_id,
            name,
            jwks: json!({ "keys": [public] }),
        })
    }

    /// The public half, as a JSON Web Key Set.
    pub fn jwks(&self) -> &Value {
        &self.jwks
    }

    /// A token for the owner of `workspace_id`'s account.
    ///
    /// # Errors
    ///
    /// The token does not sign.
    pub fn token(&self, workspace_id: &str, now: OffsetDateTime) -> Result<String, String> {
        let now = now.unix_timestamp();
        let mut claims = json!({
            "iss": self.name,
            "aud": AUDIENCE,
            "sub": SYSTEM_PERSON,
            "name": "WeldSuite",
            "iat": now,
            "nbf": now - 30,
            "auth_time": now,
            "exp": now + TOKEN_SECONDS,
        });
        claims[USER_ID_CLAIM] = json!(format!("{workspace_id}:{SYSTEM_PERSON}"));
        // What makes a workspace an account of its own.
        claims[format!("{AUDIENCE}/wt_account_domain")] = json!(domain(workspace_id));
        claims[format!("{AUDIENCE}/wt_account_domain_category")] = json!("private");
        let mut header = Header::new(Algorithm::RS256);
        header.kid = Some(self.key_id.clone());
        jsonwebtoken::encode(&header, &claims, &self.key).map_err(|error| error.to_string())
    }
}

/// The account's domain. Hashed: the server lowercases domains, and two ids
/// that differ only in case must not become one account.
fn domain(workspace_id: &str) -> String {
    let digest = hex::encode(&Sha256::digest(workspace_id.as_bytes())[..16]);
    format!("w{digest}.workspaces.weldvpn.internal")
}
