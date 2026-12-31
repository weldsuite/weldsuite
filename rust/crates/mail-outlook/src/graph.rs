//! Requests to Microsoft Graph for one mailbox: the sign-in's tokens, kept
//! sealed on the mailbox's row, and a call with a fresh one.

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use time::{Duration, OffsetDateTime};
use weldsuite_db::{Keyring, PgPool, decrypt_field, encrypt_field, orm, utc_now};
use weldsuite_msgraph as msgraph;
use weldsuite_ports::{HttpRequest, HttpResponse, OutboundHttp};
use weldsuite_schema::tenant::mail_accounts;

/// A token this close to its end is renewed first.
const EXPIRY_MARGIN: Duration = Duration::minutes(3);

/// Why a request to Graph gave nothing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GraphError {
    /// The sign-in ended (withdrawn, a changed password): only its owner can
    /// connect it again.
    SignedOut,
    /// Not there (any more).
    NotFound,
    /// The change token is too old: read the folder from the start.
    Expired,
    /// Asked too much of the mailbox; try again after this long.
    Throttled(std::time::Duration),
    Failed(String),
}

impl std::fmt::Display for GraphError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::SignedOut => f.write_str("the sign-in ended"),
            Self::NotFound => f.write_str("not found"),
            Self::Expired => f.write_str("the change token expired"),
            Self::Throttled(wait) => write!(f, "throttled for {}s", wait.as_secs()),
            Self::Failed(message) => f.write_str(message),
        }
    }
}

impl std::error::Error for GraphError {}

pub(crate) fn failed(error: impl std::fmt::Display) -> GraphError {
    GraphError::Failed(error.to_string())
}

/// A sign-in's tokens.
#[derive(Clone, PartialEq, Eq)]
pub struct Tokens {
    pub access: String,
    pub refresh: String,
    pub expires_at: OffsetDateTime,
}

/// Whose mailbox a sign-in opened.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Profile {
    pub id: String,
    /// Lower-cased.
    pub email: String,
    pub name: Option<String>,
}

/// The install's Microsoft app.
#[derive(Clone)]
pub struct Outlook {
    pub http: OutboundHttp,
    pub client_id: String,
    pub client_secret: String,
    /// Seals the tokens on the mailbox's row.
    pub keyring: Keyring,
    /// This server's public origin, where Graph delivers its notifications
    /// (`APP_API_PUBLIC_URL`). Without one, new mail comes with the catch-up.
    pub public_url: Option<String>,
}

impl Outlook {
    /// `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET`, or `None` where
    /// the install has no Microsoft app.
    pub fn from_lookup(
        lookup: &dyn Fn(&str) -> Option<String>,
        http: OutboundHttp,
        keyring: Keyring,
    ) -> Option<Self> {
        let set = |name: &str| {
            lookup(name)
                .map(|v| v.trim().to_owned())
                .filter(|v| !v.is_empty())
        };
        Some(Self {
            http,
            client_id: set("MICROSOFT_CLIENT_ID")?,
            client_secret: set("MICROSOFT_CLIENT_SECRET")?,
            keyring,
            public_url: set("APP_API_PUBLIC_URL").map(|url| url.trim_end_matches('/').to_owned()),
        })
    }

    /// Whether Graph can tell this server of new mail: it delivers over
    /// https only.
    pub fn is_notified(&self) -> bool {
        self.public_url
            .as_deref()
            .is_some_and(|url| url.starts_with("https://"))
    }

    /// Where a person signs in.
    pub fn authorize_url(&self, redirect_uri: &str, state: &str) -> String {
        let query = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("client_id", &self.client_id)
            .append_pair("response_type", "code")
            .append_pair("redirect_uri", redirect_uri)
            .append_pair("response_mode", "query")
            .append_pair("scope", msgraph::MAIL_SCOPES)
            .append_pair("state", state)
            .append_pair("prompt", "select_account")
            .finish();
        format!("{}?{query}", msgraph::AUTHORIZE_URL)
    }

    /// The tokens for the code a sign-in came back with.
    ///
    /// # Errors
    ///
    /// When Microsoft refuses the code or can't be reached.
    pub async fn exchange_code(
        &self,
        code: &str,
        redirect_uri: &str,
    ) -> Result<Tokens, GraphError> {
        self.tokens(
            &[
                ("grant_type", "authorization_code"),
                ("code", code),
                ("redirect_uri", redirect_uri),
            ],
            None,
        )
        .await
    }

    async fn tokens(
        &self,
        grant: &[(&str, &str)],
        previous: Option<&str>,
    ) -> Result<Tokens, GraphError> {
        let form = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("client_id", &self.client_id)
            .append_pair("client_secret", &self.client_secret)
            .extend_pairs(grant)
            .finish();
        let mut request = HttpRequest::empty("POST", msgraph::TOKEN_URL)
            .header("Content-Type", "application/x-www-form-urlencoded");
        request.body = Some(form.into_bytes());
        let response = self.http.send(request).await.map_err(failed)?;
        let answer = response.json();
        if !response.ok() {
            let code = answer["error"].as_str().unwrap_or_default();
            return Err(
                if matches!(code, "invalid_grant" | "interaction_required") {
                    GraphError::SignedOut
                } else {
                    // Its description names the app and the tenant, no secret.
                    GraphError::Failed(format!(
                        "Microsoft refused the sign-in ({}): {}",
                        response.status,
                        answer["error_description"].as_str().unwrap_or(code)
                    ))
                },
            );
        }
        let access = answer["access_token"].as_str().filter(|t| !t.is_empty());
        // Each renewal gives a new refresh token; the old one goes on working.
        let refresh = answer["refresh_token"]
            .as_str()
            .filter(|t| !t.is_empty())
            .or(previous);
        let (Some(access), Some(refresh)) = (access, refresh) else {
            return Err(GraphError::Failed(
                "Microsoft's answer to the sign-in has no tokens".to_owned(),
            ));
        };
        let seconds = answer["expires_in"].as_i64().unwrap_or(3600);
        Ok(Tokens {
            access: access.to_owned(),
            refresh: refresh.to_owned(),
            expires_at: OffsetDateTime::now_utc() + Duration::seconds(seconds),
        })
    }

    /// Whose mailbox the tokens open. An account without a mailbox has no
    /// address of its own and is refused.
    ///
    /// # Errors
    ///
    /// When Graph refuses, or names no mailbox.
    pub async fn profile(&self, tokens: &Tokens) -> Result<Profile, GraphError> {
        let request = HttpRequest::empty(
            "GET",
            format!(
                "{}/me?$select=id,mail,userPrincipalName,displayName",
                msgraph::API_BASE
            ),
        );
        let me = answer(self.send(request, &tokens.access).await?)?.json();
        let text = |key: &str| {
            me[key]
                .as_str()
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .map(str::to_owned)
        };
        // A personal account has its address in `userPrincipalName` only.
        let email = text("mail")
            .or_else(|| text("userPrincipalName"))
            .filter(|address| address.contains('@'))
            .map(|address| address.to_lowercase());
        let (Some(id), Some(email)) = (text("id"), email) else {
            return Err(GraphError::NotFound);
        };
        // Reading the Inbox proves there is a mailbox behind the account.
        let inbox = HttpRequest::empty(
            "GET",
            format!("{}/me/mailFolders/inbox?$select=id", msgraph::API_BASE),
        );
        answer(self.send(inbox, &tokens.access).await?)?;
        Ok(Profile {
            id,
            email,
            name: text("displayName"),
        })
    }

    async fn send(&self, request: HttpRequest, token: &str) -> Result<HttpResponse, GraphError> {
        self.http
            .send(request.header("Authorization", format!("Bearer {token}")))
            .await
            .map_err(failed)
    }

    /// The tokens as the row keeps them: `(access_token, refresh_token)`.
    ///
    /// # Errors
    ///
    /// When the install has no encryption key.
    pub fn seal(&self, tokens: &Tokens) -> Result<(String, String), GraphError> {
        let access = json!({
            "token": tokens.access,
            "expiresAt": tokens.expires_at.unix_timestamp(),
        });
        Ok((
            encrypt_field(&access.to_string(), &self.keyring).map_err(failed)?,
            encrypt_field(&tokens.refresh, &self.keyring).map_err(failed)?,
        ))
    }

    /// The mailbox's access token, renewed when it is about to end, or when
    /// `renew` says Graph no longer takes it.
    async fn access_token(
        &self,
        db: &PgPool,
        account_id: &str,
        renew: bool,
    ) -> Result<String, GraphError> {
        use mail_accounts::Column;
        let row: Option<(Option<String>, Option<String>)> =
            mail_accounts::Entity::find_by_id(account_id.to_owned())
                .select_only()
                .columns([Column::AccessToken, Column::RefreshToken])
                .filter(Column::DeletedAt.is_null())
                .into_tuple()
                .one(&orm(db))
                .await
                .map_err(failed)?;
        let Some((access, Some(refresh))) = row else {
            return Err(GraphError::SignedOut);
        };
        if !renew && let Some(token) = access.and_then(|sealed| self.open_access(&sealed)) {
            return Ok(token);
        }
        let refresh = decrypt_field(&refresh, &self.keyring).map_err(failed)?;
        let tokens = self
            .tokens(
                &[("grant_type", "refresh_token"), ("refresh_token", &refresh)],
                Some(&refresh),
            )
            .await?;
        let (sealed_access, sealed_refresh) = self.seal(&tokens)?;
        mail_accounts::Entity::update_many()
            .col_expr(Column::AccessToken, Expr::value(sealed_access))
            .col_expr(Column::RefreshToken, Expr::value(sealed_refresh))
            .col_expr(Column::UpdatedAt, Expr::value(utc_now()))
            .filter(Column::Id.eq(account_id))
            // Not over a sign-in that was ended meanwhile.
            .filter(Column::RefreshToken.is_not_null())
            .exec(&orm(db))
            .await
            .map_err(failed)?;
        Ok(tokens.access)
    }

    /// The stored access token while it lasts.
    fn open_access(&self, sealed: &str) -> Option<String> {
        let stored: Value =
            serde_json::from_str(&decrypt_field(sealed, &self.keyring).ok()?).ok()?;
        let ends = OffsetDateTime::from_unix_timestamp(stored["expiresAt"].as_i64()?).ok()?;
        (ends > OffsetDateTime::now_utc() + EXPIRY_MARGIN)
            .then(|| stored["token"].as_str().map(str::to_owned))
            .flatten()
    }

    /// One request as the mailbox's owner, with ids that stay the same when a
    /// message moves. A token Graph refuses is renewed once.
    ///
    /// # Errors
    ///
    /// [`GraphError`], by what the answer means.
    pub async fn call(
        &self,
        db: &PgPool,
        account_id: &str,
        request: HttpRequest,
    ) -> Result<HttpResponse, GraphError> {
        let request = request.header("Prefer", msgraph::IMMUTABLE_IDS);
        let token = self.access_token(db, account_id, false).await?;
        let response = self.send(request.clone(), &token).await?;
        if response.status != 401 {
            return answer(response);
        }
        let token = self.access_token(db, account_id, true).await?;
        answer(self.send(request, &token).await?)
    }
}

/// A successful answer, or what the refusal means.
pub(crate) fn answer(response: HttpResponse) -> Result<HttpResponse, GraphError> {
    if response.ok() {
        return Ok(response);
    }
    Err(match response.status {
        401 => GraphError::SignedOut,
        404 => GraphError::NotFound,
        410 => GraphError::Expired,
        429 | 503 => GraphError::Throttled(std::time::Duration::from_secs(
            response
                .header("retry-after")
                .and_then(|value| value.trim().parse().ok())
                .unwrap_or(30)
                .clamp(1, 900),
        )),
        status => {
            let error = &response.json()["error"];
            GraphError::Failed(format!(
                "Microsoft Graph answered {status}: {} {}",
                error["code"].as_str().unwrap_or_default(),
                error["message"].as_str().unwrap_or_default()
            ))
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refusals_say_what_to_do() {
        let of = |status: u16, headers: Vec<(String, String)>| {
            answer(HttpResponse {
                status,
                body: br#"{"error":{"code":"X","message":"why"}}"#.to_vec(),
                headers,
            })
            .expect_err("a refusal")
        };
        assert_eq!(of(401, vec![]), GraphError::SignedOut);
        assert_eq!(of(410, vec![]), GraphError::Expired);
        assert_eq!(
            of(429, vec![("retry-after".to_owned(), "7".to_owned())]),
            GraphError::Throttled(std::time::Duration::from_secs(7))
        );
        assert_eq!(
            of(400, vec![]),
            GraphError::Failed("Microsoft Graph answered 400: X why".to_owned())
        );
    }
}
