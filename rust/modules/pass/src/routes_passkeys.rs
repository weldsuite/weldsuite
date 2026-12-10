//! WeldPass passkeys (ADR PASS-013): `GET /passkeys/match`, saving a passkey
//! on a login, signing a sign-in and deleting one.
//!
//! The server makes each passkey's key pair, keeps the private key sealed
//! under the vault's key and signs; the browser extension only carries the
//! `clientDataJSON` it built and hands the answer to the page. `passwords:use`
//! opens the door and the role on the vault decides the rest, as for every
//! password-manager route. Saving and signing are checked as the contract
//! says (`webauthn`): the ceremony, the origin inside the RP id, no cross
//! origin frame.
//!
//! User verification (UV) is claimed only when the session confirmed at WeldID
//! in the last 12 hours, read by SEC-022's step-up check; where step-up is off
//! (not WeldID) the extension's own pick stands for it.

use std::collections::HashMap;

use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use http::{HeaderMap, StatusCode};
use serde_json::{Map, Value, json};
use weldsuite_auth::{REVERIFICATION_REQUIRED, StepUp, StepUpCheck, StepUpLevel, check_step_up};
use weldsuite_kit::validation::{Issues, Presence, Text};
use weldsuite_kit::{ApiError, NoContent, generate_id};

use crate::audit::{VaultEvent, record_vault_event, require_vault_event};
use crate::envelope::{PasskeyLocation, open_passkey_key, seal_passkey_key};
use crate::password_items as items;
use crate::password_vaults::{assert_vault_role, open_password_vault};
use crate::routes_passwords::{query, readable_vault_ids, vault_for};
use crate::schemas::{match_scope, read_item};
use crate::webauthn::{
    ALGORITHM_ES256, Attested, Ceremony, TRANSPORTS, VERIFICATION_WINDOW_MINUTES,
    attestation_object, authenticator_data, b64, check_client_data, generate_key, page_host,
    random_credential_id, sign, spki, unb64,
};
use crate::{
    Caller, PassError, PassResult, PassState, answer, created, ok, param, passkeys, validate,
};

type Params = Path<HashMap<String, String>>;

/// `MAX_USER_HANDLE_B64`, `MAX_CREDENTIAL_ID_B64`, `MAX_CLIENT_DATA_B64`,
/// `MAX_PASSKEY_NAME`, `MAX_EXCLUDED_CREDENTIALS` of the shared schema.
const MAX_USER_HANDLE_B64: usize = 86;
const MAX_CREDENTIAL_ID_B64: usize = 1366;
const MAX_CLIENT_DATA_B64: usize = 8192;
const MAX_PASSKEY_NAME: usize = 255;
const MAX_EXCLUDED_CREDENTIALS: usize = 100;
/// A `WebAuthn` user handle is at most 64 bytes.
const MAX_USER_HANDLE_BYTES: usize = 64;

/// `BASE64URL_PATTERN`.
fn is_base64url(text: &str) -> bool {
    text.bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

/// `rpIdSchema`: a lower-case host name.
fn is_rp_id_text(text: &str) -> bool {
    text.bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'-'))
}

/// `userVerificationSchema`.
const USER_VERIFICATION: [&str; 3] = ["required", "preferred", "discouraged"];

/// What the site asked of user verification.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Requirement {
    Required,
    Preferred,
    Discouraged,
}

impl Requirement {
    fn parse(text: Option<&str>) -> Self {
        match text {
            Some("required") => Self::Required,
            Some("discouraged") => Self::Discouraged,
            _ => Self::Preferred,
        }
    }
}

/// Whether the session counts as user-verified: on WeldID (`enabled`) it
/// confirmed within [`VERIFICATION_WINDOW_MINUTES`], as SEC-022's `Recent`
/// step-up reads `auth_time` and `amr` (a second factor in the session must
/// be that fresh, else the sign-in); elsewhere the extension's pick stands
/// for it. `Err` is the factor to confirm again.
fn session_verified(
    enabled: bool,
    factor_verification_age: Option<[f64; 2]>,
) -> Result<(), StepUpLevel> {
    if !enabled {
        return Ok(());
    }
    match check_step_up(
        factor_verification_age,
        StepUp::Recent,
        VERIFICATION_WINDOW_MINUTES,
    ) {
        StepUpCheck::Pass => Ok(()),
        StepUpCheck::Reverify(level) => Err(level),
        // `Recent` never asks for a second factor; if it did, that is the
        // factor to confirm.
        StepUpCheck::MfaRequired => Err(StepUpLevel::SecondFactor),
    }
}

/// The UV flag for a ceremony, or `403 REVERIFICATION_REQUIRED` (SEC-022's
/// shape) when the site requires user verification and the session is too
/// old for it.
fn decide_user_verification(
    requirement: Requirement,
    verified: Result<(), StepUpLevel>,
) -> Result<bool, ApiError> {
    match (requirement, verified) {
        (Requirement::Required, Err(level)) => Err(ApiError::new(
            StatusCode::FORBIDDEN,
            REVERIFICATION_REQUIRED,
            match level {
                StepUpLevel::SecondFactor => {
                    "Confirm your identity with your second factor to do this."
                }
                StepUpLevel::FirstFactor => "Sign in again to confirm your identity to do this.",
            },
        )
        .with_details(json!({
            "level": level.as_str(),
            "afterMinutes": VERIFICATION_WINDOW_MINUTES,
        }))),
        (Requirement::Discouraged, _) => Ok(false),
        (_, verified) => Ok(verified.is_ok()),
    }
}

fn user_verified(caller: &Caller, requirement: Requirement) -> PassResult<bool> {
    let verified = session_verified(caller.step_up_enabled, caller.factor_verification_age);
    Ok(decide_user_verification(requirement, verified)?)
}

/// A `base64url` string field: `z.string().min(1).max(max).regex(...)`.
fn base64url_field(
    issues: &mut Issues,
    fields: &Map<String, Value>,
    key: &str,
    max: usize,
) -> Option<String> {
    issues
        .pattern(
            fields,
            key,
            Presence::Required,
            Some(1),
            Some(max),
            is_base64url,
            "Not base64url",
        )
        .into_option()
}

/// `savePasskeySchema`.
struct SaveInput {
    item_id: Option<String>,
    new_login: Option<(String, String)>,
    rp_id: String,
    user_handle: String,
    user_name: String,
    user_display_name: Option<String>,
    client_data_json: String,
    requirement: Requirement,
    exclude: Vec<String>,
}

/// `rp`: its id (`rpIdSchema`); the name is not kept.
fn read_rp(issues: &mut Issues, fields: &Map<String, Value>) -> Option<String> {
    issues
        .nested(fields, "rp", Presence::Required, |issues, rp| {
            issues.text(rp, "name", Presence::Optional, None, Some(MAX_PASSKEY_NAME));
            issues
                .pattern(
                    rp,
                    "id",
                    Presence::Required,
                    Some(1),
                    Some(253),
                    is_rp_id_text,
                    "Not a host name",
                )
                .into_option()
        })
        .into_option()
        .flatten()
}

/// `user`: the handle, the name and the display name.
#[allow(clippy::type_complexity)] // read once, destructured at once
fn read_user(
    issues: &mut Issues,
    fields: &Map<String, Value>,
) -> Option<(Option<String>, Option<String>, Option<String>)> {
    issues
        .nested(fields, "user", Presence::Required, |issues, user| {
            (
                base64url_field(issues, user, "id", MAX_USER_HANDLE_B64),
                issues
                    .text(
                        user,
                        "name",
                        Presence::Required,
                        None,
                        Some(MAX_PASSKEY_NAME),
                    )
                    .into_option(),
                issues
                    .text(
                        user,
                        "displayName",
                        Presence::Optional,
                        None,
                        Some(MAX_PASSKEY_NAME),
                    )
                    .into_option(),
            )
        })
        .into_option()
}

fn read_save(issues: &mut Issues, fields: &Map<String, Value>) -> Option<SaveInput> {
    let item_id = issues
        .text(fields, "itemId", Presence::Optional, Some(1), Some(30))
        .into_option();
    let new_login = issues
        .nested(fields, "newLogin", Presence::Optional, |issues, login| {
            (
                issues
                    .text_with(
                        login,
                        "title",
                        Presence::Required,
                        Text::trimmed(Some(1), Some(200)),
                    )
                    .into_option(),
                issues
                    .text_with(
                        login,
                        "url",
                        Presence::Required,
                        Text::trimmed(None, Some(2048)),
                    )
                    .into_option(),
            )
        })
        .into_option();
    let rp_id = read_rp(issues, fields);
    let user = read_user(issues, fields);
    let client_data_json = base64url_field(issues, fields, "clientDataJSON", MAX_CLIENT_DATA_B64);
    let requirement = issues
        .choice(
            fields,
            "userVerification",
            Presence::Optional,
            &USER_VERIFICATION,
        )
        .into_option();
    let exclude = issues
        .list(
            fields,
            "excludeCredentialIds",
            Presence::Optional,
            None,
            Some(MAX_EXCLUDED_CREDENTIALS),
            |issues, item| {
                issues.item_pattern(
                    item,
                    Text::length(Some(1), Some(MAX_CREDENTIAL_ID_B64)),
                    is_base64url,
                    "Not base64url",
                )
            },
        )
        .into_option()
        .unwrap_or_default();
    if item_id.is_some() == new_login.is_some() {
        issues.custom("itemId", "Give either itemId or newLogin");
    }
    let (user_handle, user_name, user_display_name) = user?;
    let new_login = match new_login {
        Some((title, url)) => Some((title?, url?)),
        None => None,
    };
    Some(SaveInput {
        item_id,
        new_login,
        rp_id: rp_id?,
        user_handle: user_handle?,
        user_name: user_name?,
        user_display_name,
        client_data_json: client_data_json?,
        requirement: Requirement::parse(requirement.as_deref()),
        exclude,
    })
}

/// A login to hang a passkey on, made by a save with `newLogin`: its
/// username is the passkey's user name, its password empty.
fn new_login_document(
    title: &str,
    url: &str,
    username: &str,
) -> PassResult<crate::schemas::ItemDocument> {
    let body = json!({
        "type": "login",
        "title": title,
        "url": url,
        "fields": { "username": username, "password": "", "totp": "", "notes": "" },
    });
    let mut issues = Issues::default();
    let document = read_item(&mut issues, &body);
    issues
        .finish()
        .map_err(|_| PassError::BadRequest("The new login is not valid.".to_owned()))?;
    document.ok_or_else(|| PassError::Internal("validated login without a document".to_owned()))
}

fn passkey_exists() -> PassError {
    ApiError::new(
        StatusCode::CONFLICT,
        "PASSKEY_EXISTS",
        "A passkey for this account is already saved.",
    )
    .into()
}

/// The login the passkey goes on: the one named, or a new one. The last
/// answer says whether this request made it.
async fn resolve_login(
    caller: &Caller,
    kek: &crate::envelope::Key,
    vault_id: &str,
    input: &SaveInput,
) -> PassResult<(String, String, bool)> {
    match (&input.item_id, &input.new_login) {
        (Some(item_id), _) => {
            let item = items::require_item(&caller.db, vault_id, item_id).await?;
            if item.kind != "login" {
                return Err(PassError::BadRequest(
                    "A passkey belongs on a login.".to_owned(),
                ));
            }
            Ok((item.id, item.title, false))
        }
        (None, Some((title, url))) => {
            let document = new_login_document(title, url, &input.user_name)?;
            let item = items::create_items(
                &caller.db,
                kek,
                vault_id,
                std::slice::from_ref(&document),
                &caller.user_id,
            )
            .await?
            .into_iter()
            .next()
            .ok_or_else(|| PassError::Internal("the login was not created".to_owned()))?;
            record_vault_event(
                &caller.db,
                &caller.audit,
                VaultEvent::new(vault_id, &caller.user_id, "item.created")
                    .item(&item.id)
                    .label(&item.title)
                    .metadata(json!({ "type": item.kind })),
            )
            .await;
            Ok((item.id, item.title, true))
        }
        (None, None) => Err(PassError::BadRequest(
            "Give either itemId or newLogin".to_owned(),
        )),
    }
}

/// `POST /vaults/:vaultId/passkeys`: a new passkey on a login (an editor's).
pub(crate) async fn save_passkey(
    caller: Caller,
    State(state): State<PassState>,
    Path(params): Params,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let input = validate(&headers, &body, read_save)?
                .ok_or_else(|| PassError::Internal("validated passkey without a value".to_owned()))?;
            let (access, _) = vault_for(&caller, &params).await?;
            assert_vault_role(&access, "editor")?;
            let client = check_client_data(&input.client_data_json, Ceremony::Create, &input.rp_id)
                .map_err(PassError::BadRequest)?;
            match unb64(&input.user_handle) {
                Some(handle) if (1..=MAX_USER_HANDLE_BYTES).contains(&handle.len()) => {}
                _ => {
                    return Err(PassError::BadRequest(
                        "The user id is not 1 to 64 bytes.".to_owned(),
                    ));
                }
            }
            let verified = user_verified(&caller, input.requirement)?;

            let readable = readable_vault_ids(&caller).await?;
            if passkeys::any_exists(
                &caller.db,
                &caller.workspace_id,
                &readable,
                &input.exclude,
            )
            .await?
            {
                return Err(passkey_exists());
            }

            let keyring = caller.keyring(&state);
            let kek = open_password_vault(&caller.db, &keyring, &access.vault.id).await?;
            let (item_id, item_title, made_item) =
                resolve_login(&caller, &kek, &access.vault.id, &input).await?;

            let saved = make_passkey(
                &caller,
                &kek,
                &access.vault.id,
                &item_id,
                &input,
                verified,
            )
            .await;
            let saved = match saved {
                Ok(saved) => saved,
                Err(error) => {
                    // The login this request made is no use without its passkey.
                    if made_item
                        && let Err(cleanup) = items::delete_item(
                            &caller.db,
                            &access.vault.id,
                            &item_id,
                            &caller.user_id,
                        )
                        .await
                    {
                        tracing::error!(%item_id, error = ?cleanup, "[weldpass] a login made for a passkey was left behind");
                    }
                    return Err(error);
                }
            };
            record_vault_event(
                &caller.db,
                &caller.audit,
                VaultEvent::new(&access.vault.id, &caller.user_id, "passkey.created")
                    .item(&item_id)
                    .label(&item_title)
                    .metadata(json!({
                        "passkeyId": saved.id,
                        "rpId": input.rp_id,
                        "origin": client.origin,
                    })),
            )
            .await;
            Ok(created(saved.answer))
        }
        .await,
    )
}

/// What a save made.
struct Saved {
    id: String,
    answer: Value,
}

/// The key pair, sealed and stored, and the registration answer.
async fn make_passkey(
    caller: &Caller,
    kek: &crate::envelope::Key,
    vault_id: &str,
    item_id: &str,
    input: &SaveInput,
    user_verified: bool,
) -> PassResult<Saved> {
    let key = generate_key().map_err(PassError::Internal)?;
    let credential = random_credential_id().map_err(PassError::Internal)?;
    let credential_id = b64(&credential);
    let id = generate_id("wpk");
    let sealed = seal_passkey_key(
        kek,
        &PasskeyLocation::new(vault_id, item_id, &id),
        &key.pkcs8,
    )?;
    let authenticator = authenticator_data(
        &input.rp_id,
        user_verified,
        Some(&Attested {
            credential_id: &credential,
            point: &key.point,
        }),
    )
    .map_err(PassError::Internal)?;
    let passkey = passkeys::insert(
        &caller.db,
        &passkeys::NewPasskey {
            id: &id,
            workspace_id: &caller.workspace_id,
            vault_id,
            item_id,
            credential_id: &credential_id,
            rp_id: &input.rp_id,
            user_handle: &input.user_handle,
            user_name: &input.user_name,
            user_display_name: input.user_display_name.as_deref(),
            algorithm: ALGORITHM_ES256,
            private_key: &sealed,
            created_by: &caller.user_id,
        },
    )
    .await?;
    let answer = json!({
        "passkey": passkey,
        "credentialId": credential_id,
        "attestationObject": b64(&attestation_object(&authenticator)),
        "authenticatorData": b64(&authenticator),
        "publicKey": b64(&spki(&key.point)),
        "publicKeyAlgorithm": ALGORITHM_ES256,
        "transports": TRANSPORTS,
        "userVerified": user_verified,
    });
    Ok(Saved { id, answer })
}

/// `assertPasskeySchema`.
fn read_assert(issues: &mut Issues, fields: &Map<String, Value>) -> Option<(String, Requirement)> {
    let client_data_json = base64url_field(issues, fields, "clientDataJSON", MAX_CLIENT_DATA_B64);
    let requirement = issues
        .choice(
            fields,
            "userVerification",
            Presence::Optional,
            &USER_VERIFICATION,
        )
        .into_option();
    Some((
        client_data_json?,
        Requirement::parse(requirement.as_deref()),
    ))
}

/// `POST /vaults/:vaultId/items/:itemId/passkeys/:passkeyId/assert`: sign a
/// sign-in. The trail row comes first and is required: no row, no signature.
pub(crate) async fn assert_passkey(
    caller: Caller,
    State(state): State<PassState>,
    Path(params): Params,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let (client_data_json, requirement) = validate(&headers, &body, read_assert)?
                .ok_or_else(|| PassError::Internal("validated sign-in without a value".to_owned()))?;
            let (access, _) = vault_for(&caller, &params).await?;
            assert_vault_role(&access, "viewer")?;
            let item =
                items::require_item(&caller.db, &access.vault.id, param(&params, "itemId")).await?;
            let row = passkeys::find(
                &caller.db,
                &caller.workspace_id,
                &access.vault.id,
                &item.id,
                param(&params, "passkeyId"),
            )
            .await?;
            let client = check_client_data(&client_data_json, Ceremony::Get, &row.rp_id)
                .map_err(PassError::BadRequest)?;
            let verified = user_verified(&caller, requirement)?;

            require_vault_event(
                &caller.db,
                &caller.audit,
                VaultEvent::new(&access.vault.id, &caller.user_id, "passkey.used")
                    .item(&item.id)
                    .label(&item.title)
                    .metadata(json!({
                        "passkeyId": row.id,
                        "rpId": row.rp_id,
                        "origin": client.origin,
                    })),
            )
            .await?;

            let kek =
                open_password_vault(&caller.db, &caller.keyring(&state), &access.vault.id).await?;
            let pkcs8 = open_passkey_key(
                &kek,
                &PasskeyLocation::new(&access.vault.id, &item.id, &row.id),
                &row.private_key,
            )?;
            let authenticator =
                authenticator_data(&row.rp_id, verified, None).map_err(PassError::Internal)?;
            let signature =
                sign(&pkcs8, &authenticator, &client.raw).map_err(PassError::Internal)?;
            if let Err(error) = passkeys::mark_used(&caller.db, &row.id).await {
                tracing::error!(passkey_id = %row.id, error = ?error, "[weldpass] a passkey's last use was not recorded");
            }
            Ok(ok(json!({
                "credentialId": row.credential_id,
                "authenticatorData": b64(&authenticator),
                "signature": b64(&signature),
                "userHandle": row.user_handle,
                "userVerified": verified,
            })))
        }
        .await,
    )
}

/// `DELETE /vaults/:vaultId/items/:itemId/passkeys/:passkeyId` (an editor's).
pub(crate) async fn delete_passkey(caller: Caller, Path(params): Params) -> Response {
    answer(
        async {
            let (access, _) = vault_for(&caller, &params).await?;
            assert_vault_role(&access, "editor")?;
            let item =
                items::require_item(&caller.db, &access.vault.id, param(&params, "itemId")).await?;
            let row = passkeys::find(
                &caller.db,
                &caller.workspace_id,
                &access.vault.id,
                &item.id,
                param(&params, "passkeyId"),
            )
            .await?;
            passkeys::delete(&caller.db, &row).await?;
            record_vault_event(
                &caller.db,
                &caller.audit,
                VaultEvent::new(&access.vault.id, &caller.user_id, "passkey.deleted")
                    .item(&item.id)
                    .label(&item.title)
                    .metadata(json!({ "passkeyId": row.id, "rpId": row.rp_id })),
            )
            .await;
            Ok(NoContent.into_response())
        }
        .await,
    )
}

/// `GET /passkeys/match?url=`: the passkeys whose RP id is the page's host or
/// a parent of it that is not a public suffix, in the vaults the caller can
/// read.
pub(crate) async fn match_passkeys(caller: Caller, RawQuery(raw): RawQuery) -> Response {
    answer(
        async {
            let Some(host) = page_host(query(raw.as_deref(), "url").as_deref()) else {
                return Ok(ok(json!([])));
            };
            let readable = readable_vault_ids(&caller).await?;
            let hosts = match_scope(&host).hosts;
            Ok(ok(Value::Array(
                passkeys::matching(&caller.db, &caller.workspace_id, &readable, &hosts).await?,
            )))
        }
        .await,
    )
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn read(body: &Value) -> Result<Option<SaveInput>, Vec<Value>> {
        let mut issues = Issues::default();
        let read = issues
            .object(body)
            .map(|fields| read_save(&mut issues, fields));
        issues
            .finish()
            .map_err(|invalid| invalid.issues().to_vec())?;
        Ok(read.flatten())
    }

    fn body(extra: &Value) -> Value {
        let mut body = json!({
            "itemId": "wpi_1",
            "rp": { "id": "example.com", "name": "Example" },
            "user": { "id": "dXNlcg", "name": "ann@example.com" },
            "clientDataJSON": "e30",
        });
        if let (Some(base), Some(extra)) = (body.as_object_mut(), extra.as_object()) {
            for (key, value) in extra {
                if value.is_null() {
                    base.remove(key);
                } else {
                    base.insert(key.clone(), value.clone());
                }
            }
        }
        body
    }

    #[test]
    fn a_save_takes_an_item_or_a_new_login_not_both() {
        let input = read(&body(&json!({}))).expect("valid").expect("input");
        assert_eq!(input.item_id.as_deref(), Some("wpi_1"));
        assert_eq!(input.requirement, Requirement::Preferred);
        assert_eq!(input.exclude.len(), 0);

        let login =
            json!({ "itemId": null, "newLogin": { "title": " Example ", "url": "example.com" } });
        let input = read(&body(&login)).expect("valid").expect("input");
        assert_eq!(
            input.new_login,
            Some(("Example".to_owned(), "example.com".to_owned()))
        );

        let both = json!({ "newLogin": { "title": "x", "url": "" } });
        assert!(read(&body(&both)).is_err());
        assert!(read(&body(&json!({ "itemId": null }))).is_err());
    }

    #[test]
    fn a_save_checks_the_shapes_of_the_shared_schema() {
        assert!(read(&body(&json!({ "rp": { "id": "Example.com" } }))).is_err());
        assert!(read(&body(&json!({ "rp": { "id": "" } }))).is_err());
        assert!(
            read(&body(
                &json!({ "user": { "id": "not base64!", "name": "a" } })
            ))
            .is_err()
        );
        assert!(read(&body(&json!({ "clientDataJSON": "" }))).is_err());
        assert!(read(&body(&json!({ "userVerification": "always" }))).is_err());
        assert!(read(&body(&json!({ "excludeCredentialIds": ["ok", "no no"] }))).is_err());
        let input = read(&body(&json!({
            "userVerification": "required",
            "excludeCredentialIds": ["abc", "def"],
            "user": { "id": "dXNlcg", "name": "ann", "displayName": "Ann" },
        })))
        .expect("valid")
        .expect("input");
        assert_eq!(input.requirement, Requirement::Required);
        assert_eq!(input.exclude, ["abc", "def"]);
        assert_eq!(input.user_display_name.as_deref(), Some("Ann"));
    }

    #[test]
    fn a_new_login_is_a_login_with_the_user_name_and_no_password() {
        let document =
            new_login_document("Example", "example.com", "ann@example.com").expect("login");
        assert_eq!(document.kind(), "login");
        assert_eq!(document.password(), "");
        assert!(new_login_document("", "example.com", "ann").is_err());
    }

    #[test]
    fn off_weldid_the_pick_stands_for_verification() {
        assert_eq!(session_verified(false, None), Ok(()));
        assert_eq!(session_verified(false, Some([9_999.0, -1.0])), Ok(()));
    }

    #[test]
    fn on_weldid_the_window_is_twelve_hours() {
        // No second factor: the sign-in must be inside the window.
        assert_eq!(session_verified(true, Some([719.0, -1.0])), Ok(()));
        assert_eq!(
            session_verified(true, Some([720.0, -1.0])),
            Err(StepUpLevel::FirstFactor)
        );
        // A second factor in the session: it must be that fresh.
        assert_eq!(session_verified(true, Some([900.0, 30.0])), Ok(()));
        assert_eq!(
            session_verified(true, Some([5.0, 721.0])),
            Err(StepUpLevel::SecondFactor)
        );
        // A token without auth_time.
        assert_eq!(session_verified(true, None), Err(StepUpLevel::FirstFactor));
    }

    #[test]
    fn required_verification_is_refused_with_sec_022s_shape() {
        let stale = Err(StepUpLevel::SecondFactor);
        let refused = decide_user_verification(Requirement::Required, stale).expect_err("refused");
        assert_eq!(refused.status(), StatusCode::FORBIDDEN);
        assert_eq!(refused.code(), "REVERIFICATION_REQUIRED");
        assert_eq!(
            refused.details(),
            Some(&json!({ "level": "second_factor", "afterMinutes": 720 }))
        );
        let first = decide_user_verification(Requirement::Required, Err(StepUpLevel::FirstFactor))
            .expect_err("refused");
        assert_eq!(
            first.details(),
            Some(&json!({ "level": "first_factor", "afterMinutes": 720 }))
        );
    }

    #[test]
    fn the_uv_flag_follows_the_session_and_the_sites_wish() {
        let fresh = Ok(());
        let stale = Err(StepUpLevel::FirstFactor);
        let uv = |requirement, verified| {
            decide_user_verification(requirement, verified).expect("decided")
        };
        assert!(uv(Requirement::Required, fresh));
        assert!(uv(Requirement::Preferred, fresh));
        assert!(!uv(Requirement::Discouraged, fresh));
        // Preferred and discouraged go through without it.
        assert!(!uv(Requirement::Preferred, stale));
        assert!(!uv(Requirement::Discouraged, stale));
    }
}
