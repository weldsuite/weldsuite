//! What WeldID asks about new addresses (`/api/weldid/new-addresses`): the
//! other half of its `[new_addresses]`. On installs that sign in with WeldID
//! the sign-up is on WeldID's own pages; the addresses and the hashes of
//! their recovery codes are WeldSuite's, because WeldMail hands out
//! addresses too.
//!
//! | Route | Answers |
//! |---|---|
//! | `POST /offer` | whether addresses are handed out now |
//! | `POST /check` | `{ name }`: the address, or why it can't be had |
//! | `POST /claim` | the same, and holds it for this sign-up |
//! | `POST /release` | `{ email }`: lets go of it again |
//! | `POST /attach` | `{ email, userId }`: whose it is now; its recovery code |
//! | `POST /recover` | `{ email, code }`: the account the code recovers |
//! | `POST /replace-code` | `{ userId, code }`: a new code for a used one |
//!
//! Only WeldID may ask: every call carries a token its platform issuer
//! signed for this API ([`AUDIENCE`]) about itself ([`SUBJECT`]), checked
//! against the keys sessions are checked with. A person's or a client's
//! token has another audience and is refused. No password ever comes by, and
//! WeldID limits how often people may try.

use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::Router;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, State};
use axum::routing::post;
use http::{HeaderMap, StatusCode, header};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_auth::{KeyError, OidcSettings, SessionVerifier, WorkspaceSource};
use weldsuite_core_domain::personal_addresses::{self, Refusal};
use weldsuite_db::PgPool;
use weldsuite_kit::{ApiError, Data};

use crate::new_address::{attach, database, not_available};
use crate::routes::{Fields, refused};

/// `aud` of WeldID's tokens for this API.
pub(crate) const AUDIENCE: &str = "weldid-new-addresses";
/// `sub` of them: WeldID itself.
const SUBJECT: &str = "weldid";
/// The largest body read.
const MAX_BODY_BYTES: usize = 8 * 1024;

/// What the routes run on.
#[derive(Clone)]
pub struct AddressBook {
    master: PgPool,
    domain: Arc<str>,
    /// At most this many in 24 hours.
    per_day: u64,
    verifier: Arc<SessionVerifier>,
}

impl AddressBook {
    /// `domain` and `per_day` as [`personal_addresses::domain`] and
    /// [`personal_addresses::per_day`] read them. `settings` are the
    /// install's own for WeldID's platform issuer.
    ///
    /// # Errors
    ///
    /// When the settings name no issuer.
    pub fn new(
        master: PgPool,
        domain: &str,
        per_day: u64,
        settings: &OidcSettings,
    ) -> Result<Self, KeyError> {
        Ok(Self::with_verifier(
            master,
            domain,
            per_day,
            SessionVerifier::oidc(for_this_api(settings))?,
        ))
    }

    fn with_verifier(
        master: PgPool,
        domain: &str,
        per_day: u64,
        verifier: SessionVerifier,
    ) -> Self {
        Self {
            master,
            domain: domain.into(),
            per_day,
            verifier: Arc::new(verifier),
        }
    }

    async fn only_weldid(&self, headers: &HeaderMap) -> Result<(), ApiError> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |since| since.as_secs());
        let authorization = headers
            .get(header::AUTHORIZATION)
            .and_then(|value| value.to_str().ok());
        let caller = self.verifier.authenticate(authorization, now).await?;
        if caller.user_id == SUBJECT {
            Ok(())
        } else {
            Err(ApiError::unauthorized())
        }
    }

    /// `email` when it is on the domain.
    fn ours<'a>(&self, email: &'a str) -> Result<&'a str, ApiError> {
        match email.rsplit_once('@') {
            Some((_, domain)) if domain.eq_ignore_ascii_case(&self.domain) => Ok(email),
            _ => Err(not_available(Refusal::Invalid)),
        }
    }
}

impl std::fmt::Debug for AddressBook {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AddressBook")
            .field("domain", &self.domain)
            .field("per_day", &self.per_day)
            .finish_non_exhaustive()
    }
}

/// The issuer's settings, for tokens meant for this API and no others.
fn for_this_api(settings: &OidcSettings) -> OidcSettings {
    OidcSettings {
        audiences: vec![AUDIENCE.to_owned()],
        workspace_source: WorkspaceSource::Header,
        ..settings.clone()
    }
}

/// The routes, relative to `/api/weldid/new-addresses`, ahead of the session
/// check: WeldID is no person.
pub fn address_book_router<S>(book: AddressBook) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route("/offer", post(offer))
        .route("/check", post(check))
        .route("/claim", post(claim))
        .route("/release", post(release))
        .route("/attach", post(attach_to))
        .route("/recover", post(recover))
        .route("/replace-code", post(replace_code))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .with_state(book)
}

type Answer = Result<Data<Value>, ApiError>;

async fn is_open(book: &AddressBook) -> Result<bool, ApiError> {
    let now = OffsetDateTime::now_utc();
    personal_addresses::is_open(&book.master, &book.domain, book.per_day, now)
        .await
        .map_err(database)
}

async fn offer(State(book): State<AddressBook>, headers: HeaderMap) -> Answer {
    book.only_weldid(&headers).await?;
    Ok(Data(json!({ "available": is_open(&book).await? })))
}

fn named(name: Result<String, Refusal>) -> Data<Value> {
    Data(match name {
        Ok(email) => json!({ "email": email }),
        Err(refusal) => json!({ "reason": refusal.name() }),
    })
}

/// `name` as an address on the domain nobody has. Whether WeldID has an
/// account with it, it looks up itself.
async fn free(book: &AddressBook, name: &str) -> Result<Result<String, Refusal>, ApiError> {
    let name = match personal_addresses::check_name(name) {
        Ok(name) => name,
        Err(refusal) => return Ok(Err(refusal)),
    };
    let email = format!("{name}@{}", book.domain);
    let free = personal_addresses::is_free(&book.master, &email, OffsetDateTime::now_utc())
        .await
        .map_err(database)?;
    Ok(if free { Ok(email) } else { Err(Refusal::Taken) })
}

async fn check(State(book): State<AddressBook>, headers: HeaderMap, body: Bytes) -> Answer {
    book.only_weldid(&headers).await?;
    let fields = Fields::parse(&headers, &body)?;
    Ok(named(free(&book, fields.text("name", 100)?).await?))
}

async fn claim(State(book): State<AddressBook>, headers: HeaderMap, body: Bytes) -> Answer {
    book.only_weldid(&headers).await?;
    let fields = Fields::parse(&headers, &body)?;
    if !is_open(&book).await? {
        return Err(refused(
            StatusCode::FORBIDDEN,
            "NEW_ADDRESS_UNAVAILABLE",
            "New addresses can't be chosen here",
        ));
    }
    let email = match free(&book, fields.text("name", 100)?).await? {
        Ok(email) => email,
        Err(refusal) => return Ok(named(Err(refusal))),
    };
    let claimed = personal_addresses::claim(&book.master, &email, OffsetDateTime::now_utc())
        .await
        .map_err(database)?;
    Ok(named(if claimed {
        Ok(email)
    } else {
        Err(Refusal::Taken)
    }))
}

async fn release(State(book): State<AddressBook>, headers: HeaderMap, body: Bytes) -> Answer {
    book.only_weldid(&headers).await?;
    let fields = Fields::parse(&headers, &body)?;
    personal_addresses::release(&book.master, book.ours(fields.email("email")?)?)
        .await
        .map_err(database)?;
    Ok(Data(json!({})))
}

async fn attach_to(State(book): State<AddressBook>, headers: HeaderMap, body: Bytes) -> Answer {
    book.only_weldid(&headers).await?;
    let fields = Fields::parse(&headers, &body)?;
    let email = book.ours(fields.email("email")?)?;
    let code = personal_addresses::new_code();
    attach(&book.master, email, fields.text("userId", 200)?, &code).await?;
    Ok(Data(json!({ "recoveryCode": code })))
}

async fn recover(State(book): State<AddressBook>, headers: HeaderMap, body: Bytes) -> Answer {
    book.only_weldid(&headers).await?;
    let fields = Fields::parse(&headers, &body)?;
    let user_id = personal_addresses::recovers(
        &book.master,
        fields.email("email")?,
        fields.text("code", 100)?,
    )
    .await
    .map_err(database)?;
    Ok(Data(json!({ "userId": user_id })))
}

async fn replace_code(State(book): State<AddressBook>, headers: HeaderMap, body: Bytes) -> Answer {
    book.only_weldid(&headers).await?;
    let fields = Fields::parse(&headers, &body)?;
    let next = personal_addresses::new_code();
    let replaced = personal_addresses::replace_code(
        &book.master,
        fields.text("userId", 200)?,
        fields.text("code", 100)?,
        &next,
    )
    .await
    .map_err(database)?;
    Ok(Data(json!({ "recoveryCode": replaced.then_some(next) })))
}

#[cfg(test)]
mod tests;
