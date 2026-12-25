//! Signing up without an email address: the person chooses a new one on the
//! deployment's own domain (`name@weldmail.com`), which is their login and
//! becomes their first mailbox.
//!
//! Nothing can be emailed to somebody who has no mailbox yet, so sign-up
//! answers a recovery code, shown once, that sets a new password later.
//! What an emailed code does against bots is done here by a proof of work
//! (`weldsuite_core_domain::altcha`) and a daily limit per caller.
//!
//! None are handed out while no paid plan for private people is on sale, or
//! once the day's number is reached (`personal_addresses::is_open`).

use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::State;
use axum::response::Response;
use http::{HeaderMap, StatusCode};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_core_domain::altcha;
use weldsuite_core_domain::personal_addresses::{self, Refusal};
use weldsuite_db::PgPool;
use weldsuite_kit::{ApiError, Data};
use weldsuite_ports::{CodeDelivery, NewUser, SignInError, UserStatus};

use crate::SignInState;
use crate::cookie::Change;
use crate::flow::{Known, Step, now_ms};
use crate::limits::{
    ADDRESS_CHECKS_PER_CALLER, CODES_PER_CALLER, CODES_PER_TARGET, NEW_ADDRESSES_PER_CALLER, READS,
};
use crate::routes::{
    DEFAULT_SESSION_LIFETIME, Fields, ask_credentials, first_session, invalid_code,
    load_request_of, refusal, refused, respond, settings, settle, sign_up_disabled,
};

/// About a second of work for a browser.
const MAX_NUMBER: u32 = 150_000;

/// Tries to write down whose a new address is. The account exists by then.
const ATTACH_TRIES: u32 = 3;

/// What handing out addresses takes.
#[derive(Clone)]
pub struct NewAddresses {
    master: PgPool,
    domain: Arc<str>,
    /// Signs the proofs of work.
    key: Arc<str>,
    /// At most this many in 24 hours.
    per_day: u64,
}

impl NewAddresses {
    /// `domain` and `per_day` as [`personal_addresses::domain`] and
    /// [`personal_addresses::per_day`] read them.
    pub fn new(master: PgPool, domain: &str, key: &str, per_day: u64) -> Self {
        Self {
            master,
            domain: domain.into(),
            key: key.into(),
            per_day,
        }
    }

    /// Whether they are handed out now.
    async fn is_open(&self) -> Result<bool, ApiError> {
        let now = OffsetDateTime::now_utc();
        personal_addresses::is_open(&self.master, &self.domain, self.per_day, now)
            .await
            .map_err(database)
    }

    /// Whether `email` is on the domain.
    pub(crate) fn covers(&self, email: &str) -> bool {
        email
            .rsplit_once('@')
            .is_some_and(|(_, domain)| domain.eq_ignore_ascii_case(&self.domain))
    }
}

impl std::fmt::Debug for NewAddresses {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("NewAddresses")
            .field("domain", &self.domain)
            .field("per_day", &self.per_day)
            .finish_non_exhaustive()
    }
}

pub(crate) fn database(error: impl std::fmt::Display) -> ApiError {
    tracing::error!(%error, "sign-in: personal addresses unavailable");
    ApiError::unavailable("Sign-in is temporarily unavailable. Try again in a moment.")
}

fn closed() -> ApiError {
    refused(
        StatusCode::FORBIDDEN,
        "NEW_ADDRESS_UNAVAILABLE",
        "New addresses can't be chosen here",
    )
}

pub(crate) fn not_available(refusal: Refusal) -> ApiError {
    match refusal {
        Refusal::Invalid => refused(
            StatusCode::BAD_REQUEST,
            "ADDRESS_INVALID",
            "This name can't be used in an address",
        ),
        Refusal::Reserved => refused(
            StatusCode::CONFLICT,
            "ADDRESS_RESERVED",
            "This address is not available",
        ),
        Refusal::Taken => refused(
            StatusCode::CONFLICT,
            "ADDRESS_TAKEN",
            "This address is already taken",
        ),
    }
}

fn addresses(state: &SignInState) -> Result<&NewAddresses, ApiError> {
    state.new_addresses.as_deref().ok_or_else(closed)
}

/// `name` as an address nobody has, or why not.
async fn free_address(
    state: &SignInState,
    addresses: &NewAddresses,
    name: &str,
) -> Result<Result<String, Refusal>, ApiError> {
    let name = match personal_addresses::check_name(name) {
        Ok(name) => name,
        Err(refusal) => return Ok(Err(refusal)),
    };
    let email = format!("{name}@{}", addresses.domain);
    let free = personal_addresses::is_free(&addresses.master, &email, OffsetDateTime::now_utc())
            .await
            .map_err(database)?
            // An account from before there was such a list.
            && state
                .provider
                .find_user(&email, true)
                .await
                .map_err(refusal)?
                .is_none();
    Ok(if free { Ok(email) } else { Err(Refusal::Taken) })
}

fn data_response(headers: &HeaderMap, answer: Result<(Value, Change), ApiError>) -> Response {
    match answer {
        Ok((body, change)) => respond(headers, Data(body), &change),
        Err(error) => respond(headers, error, &Change::Keep),
    }
}

// ── GET /new-address ────────────────────────────────────────────────────────

/// Whether new addresses are handed out, on which domain, and the proof of
/// work a sign-up needs. The domain is answered while they aren't on sale
/// too: whoever has one already can still recover it.
pub(crate) async fn offer(State(state): State<SignInState>, headers: HeaderMap) -> Response {
    let answer = async {
        state
            .limits
            .hit(READS, &state.limits.caller(&headers))
            .await?;
        let Some(addresses) = state.new_addresses.as_deref() else {
            return Ok((
                json!({ "available": false, "domain": null, "challenge": null }),
                Change::Keep,
            ));
        };
        let available = settings(&state, None).await?.allow_register && addresses.is_open().await?;
        let challenge = available.then(|| altcha::create(&addresses.key, MAX_NUMBER, now_ms()));
        Ok((
            json!({
                "available": available,
                "domain": &*addresses.domain,
                "challenge": challenge,
            }),
            Change::Keep,
        ))
    }
    .await;
    data_response(&headers, answer)
}

// ── POST /new-address/check ─────────────────────────────────────────────────

/// Whether a name can be had, while it is typed.
pub(crate) async fn check(
    State(state): State<SignInState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let answer = async {
        let fields = Fields::parse(&headers, &body)?;
        let name = fields.text("name", 100)?;
        state
            .limits
            .hit(ADDRESS_CHECKS_PER_CALLER, &state.limits.caller(&headers))
            .await?;
        let addresses = addresses(&state)?;
        let answer = match free_address(&state, addresses, name).await? {
            Ok(email) => json!({ "available": true, "email": email, "reason": null }),
            Err(refusal) => {
                json!({ "available": false, "email": null, "reason": refusal.name() })
            }
        };
        Ok((answer, Change::Keep))
    }
    .await;
    data_response(&headers, answer)
}

// ── POST /new-address ───────────────────────────────────────────────────────

/// The account's address and the hash of its code, written down. Tried more
/// than once: the account exists, and without this row it has no way back in
/// and no mailbox.
pub(crate) async fn attach(
    master: &PgPool,
    email: &str,
    user_id: &str,
    code: &str,
) -> Result<(), ApiError> {
    let mut tried = 0;
    loop {
        tried += 1;
        match personal_addresses::attach(master, email, user_id, code).await {
            Ok(true) => return Ok(()),
            Ok(false) => return Err(database("the claim on a new address is gone")),
            Err(error) if tried >= ATTACH_TRIES => return Err(database(error)),
            Err(error) => {
                tracing::warn!(%error, "sign-up: new address not written down, trying again");
                tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            }
        }
    }
}

/// Create the account with its new address. Answers the next step, as every
/// sign-in route, with the recovery code beside it: the one time it is shown.
pub(crate) async fn sign_up(
    State(state): State<SignInState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let answer = async {
        let fields = Fields::parse(&headers, &body)?;
        let name = fields.text("name", 100)?;
        let password = fields.password()?;
        let token = fields.text("botCheck", 4096)?;
        let first_name = fields.optional("firstName", 200)?.unwrap_or_default();
        let last_name = fields.optional("lastName", 200)?.unwrap_or_default();
        let addresses = addresses(&state)?;
        let Some(request) = load_request_of(&state, &fields).await? else {
            return Ok((Step::Expired.to_json(), Change::Keep));
        };
        let policy = settings(&state, None).await?;
        if !policy.allow_register {
            return Err(sign_up_disabled());
        }
        if !addresses.is_open().await? {
            return Err(closed());
        }
        let solved = state.limits.solved(&addresses.key, token, now_ms()).await?;
        if !solved {
            return Err(refused(
                StatusCode::BAD_REQUEST,
                "BOT_CHECK_FAILED",
                "The check that you are not a bot has expired. Try again.",
            ));
        }
        let email = free_address(&state, addresses, name)
            .await?
            .map_err(not_available)?;
        // Counted last: a name that is taken is no sign-up.
        state
            .limits
            .hit(NEW_ADDRESSES_PER_CALLER, &state.limits.caller(&headers))
            .await?;

        // The claim comes before the account, so two people can't both get
        // an address that reads the same.
        if !personal_addresses::claim(&addresses.master, &email, OffsetDateTime::now_utc())
            .await
            .map_err(database)?
        {
            return Err(not_available(Refusal::Taken));
        }
        let user = NewUser {
            email: email.clone(),
            password: password.to_owned(),
            first_name: first_name.to_owned(),
            last_name: last_name.to_owned(),
            // Nobody else can have the address, and there is no mailbox to
            // send a code to.
            email_verified: true,
        };
        let user_id = match state
            .provider
            .create_user(&user, CodeDelivery::Return)
            .await
        {
            Ok((user_id, _)) => user_id,
            Err(error) => {
                if let Err(error) = personal_addresses::release(&addresses.master, &email).await {
                    tracing::warn!(%error, "sign-up: new address stays held for a while");
                }
                return Err(match error {
                    SignInError::EmailTaken => not_available(Refusal::Taken),
                    error => refusal(error),
                });
            }
        };
        let code = personal_addresses::new_code();
        attach(&addresses.master, &email, &user_id, &code).await?;

        // From here on the answer always carries the code: when signing in
        // doesn't work out, the person does it on the sign-in form.
        let lifetime = policy.password_lifetime.unwrap_or(DEFAULT_SESSION_LIFETIME);
        let signed_in = async {
            let session = first_session(&state, &user_id, password, lifetime).await?;
            let known = Known {
                email_verified: true,
            };
            settle(&state, &request, session, true, known, None).await
        }
        .await;
        let (step, change) = match signed_in {
            Ok(answer) => answer,
            Err(_) => (
                ask_credentials(&state, &request)
                    .await
                    .unwrap_or(Step::Expired),
                Change::Keep,
            ),
        };
        let mut body = step.to_json();
        body["email"] = json!(email);
        body["recoveryCode"] = json!(code);
        Ok((body, change))
    }
    .await;
    data_response(&headers, answer)
}

// ── POST /password-reset/recovery-code ──────────────────────────────────────

/// Set a new password with the recovery code. The code works once: the
/// answer has the next one. An address nobody has is answered like a wrong
/// code.
pub(crate) async fn recover(
    State(state): State<SignInState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let answer = async {
        let fields = Fields::parse(&headers, &body)?;
        let email = fields.email("email")?;
        let code = fields.text("code", 100)?;
        let password = fields.password()?;
        state
            .limits
            .hit(CODES_PER_CALLER, &state.limits.caller(&headers))
            .await?;
        state.limits.hit(CODES_PER_TARGET, email).await?;
        let addresses = addresses(&state)?;
        let user_id = personal_addresses::recovers(&addresses.master, email, code)
            .await
            .map_err(database)?
            .ok_or_else(invalid_code)?;
        let policy = settings(&state, None).await?;
        let active = state
            .provider
            .user(&user_id)
            .await
            .map_err(refusal)?
            .is_some_and(|user| user.status == UserStatus::Active);
        if !policy.allow_password_reset || !active {
            return Err(invalid_code());
        }
        let reset = state
            .provider
            .send_password_reset(&user_id, CodeDelivery::Return)
            .await
            .map_err(refusal)?
            .ok_or_else(|| {
                refusal(SignInError::Unavailable(
                    "no reset code returned".to_owned(),
                ))
            })?;
        state
            .provider
            .reset_password(&user_id, &reset, password)
            .await
            .map_err(refusal)?;
        // The password is set. A code that couldn't be replaced still works,
        // so nothing is shown in its place.
        let next = personal_addresses::new_code();
        let replaced =
            personal_addresses::replace_code(&addresses.master, &user_id, code, &next).await;
        let next = match replaced {
            Ok(replaced) => replaced.then_some(next),
            Err(error) => {
                tracing::error!(%error, "sign-in: used recovery code not replaced");
                None
            }
        };
        Ok((json!({ "recoveryCode": next }), Change::Keep))
    }
    .await;
    data_response(&headers, answer)
}
