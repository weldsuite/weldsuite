//! `POST /api/reach/mailboxes`: connects a mailbox the workspace already has,
//! at whatever provider, by its SMTP and IMAP login. Both logins are tried
//! before anything is stored, then sealed with the tenant keyring. The same
//! address again is the way to enter a new password: it checks and replaces
//! the login, and brings back a mailbox that stopped on a refused one (or
//! that was deleted).
//!
//! A connected mailbox isn't in the warmup network, so it starts `active` at
//! the low end of the ramp, and [`crate::warmup`] raises its daily cap from
//! there. Its domain gets a `reach_domains` row of its own, which names
//! itself as the host ([`is_external_domain`]): `WeldHost` doesn't hold the
//! domain, so there is no registration to lapse.

use axum::body::Bytes;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use http::{HeaderMap, StatusCode};
use sea_orm::{ActiveValue::Set, ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use sqlx::PgPool;
use time::OffsetDateTime;
use weldsuite_catalogs::entity_events::{REACH_MAILBOX_CREATED, REACH_MAILBOX_UPDATED};
use weldsuite_db::{due_index, orm};
use weldsuite_kit::validation::{Format, Issues, Number, Presence, Text};
use weldsuite_kit::{Data, generate_id};
use weldsuite_outside_eu::{OFF_CODE, OutsideEuError, SETTINGS_PATH};
use weldsuite_ports::imap::IMAPS_PORT;
use weldsuite_ports::{ImapConfig, ImapErrorKind};
use weldsuite_reach_domain::access::utc_tomorrow;
use weldsuite_reach_domain::credentials::{MailServerCredentials, seal};
use weldsuite_reach_domain::mailboxes::without_credentials;
use weldsuite_reach_domain::schemas::{Limits, email_domain, is_consumer_email, sending};
use weldsuite_reach_domain::smtp::SmtpConfig;
use weldsuite_reach_domain::{
    EventSink, ReachError, ReachEvent, ReachResult, int, js_slice, text, warmup_pool,
};
use weldsuite_schema::tenant::{reach_domains, reach_mailboxes};

use crate::account::get_or_create_settings;
use crate::replies::REPLY_DUE_KIND;
use crate::warmup::WARMUP_DUE_KIND;
use crate::{Caller, ReachState, account_workspace, db_error, respond, row_json, validate};

/// `reach_mailboxes.type` of a mailbox the workspace connected itself.
const CONNECTED: &str = "connected";
/// Submission with STARTTLS, and over implicit TLS.
const SMTP_PORTS: [i64; 2] = [587, 465];
/// How much of a server's answer is passed on.
const MAX_SERVER_ANSWER: usize = 300;

/// Whether the domain isn't one of the workspace's `WeldHost` domains: its row
/// names itself as the host.
pub(crate) fn is_external_domain(domain: &Value) -> bool {
    text(domain, "hostDomainId") == text(domain, "id")
}

/// The validated body.
struct ConnectInput {
    email: String,
    first_name: String,
    last_name: String,
    username: String,
    password: String,
    smtp_host: String,
    smtp_port: u16,
    imap_host: String,
}

/// A host name: letters, digits, hyphens and dots, at least two labels.
fn is_host_name(text: &str) -> bool {
    text.len() <= 253
        && text.contains('.')
        && text.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
}

fn read_input(issues: &mut Issues, body: &Map<String, Value>) -> ConnectInput {
    let required = |issues: &mut Issues, key: &str, rules: Text| {
        issues
            .text_with(body, key, Presence::Required, rules)
            .into_option()
            .unwrap_or_default()
    };
    let email = required(
        issues,
        "email",
        Text {
            format: Some(Format::Email),
            ..Text::trimmed(None, Some(320))
        },
    )
    .to_lowercase();
    let first_name = required(issues, "firstName", Text::trimmed(Some(1), Some(100)));
    let last_name = required(issues, "lastName", Text::trimmed(Some(1), Some(100)));
    let username = issues
        .text_with(
            body,
            "username",
            Presence::Optional,
            Text::trimmed(None, Some(320)),
        )
        .into_option()
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| email.clone());
    let password = required(issues, "password", Text::length(Some(1), Some(500)));
    let host = |issues: &mut Issues, key: &str| {
        issues
            .pattern(
                body,
                key,
                Presence::Required,
                None,
                Some(253),
                is_host_name,
                "Enter a server name, such as mail.example.com",
            )
            .into_option()
            .unwrap_or_default()
            .to_lowercase()
    };
    let smtp_host = host(issues, "smtpHost");
    let imap_host = host(issues, "imapHost");
    let port = issues
        .whole_number(
            body,
            "smtpPort",
            Presence::Required,
            Number {
                coerce: false,
                int: true,
                min: Some(1.0),
                max: Some(65535.0),
            },
        )
        .into_option()
        .unwrap_or_default();
    ConnectInput {
        email,
        first_name,
        last_name,
        username,
        password,
        smtp_host,
        smtp_port: u16::try_from(port).unwrap_or_default(),
        imap_host,
    }
}

/// A login that didn't work. `server` is what the mail server said.
fn login_refused(code: &str, message: &str, server: &str) -> ReachError {
    ReachError::new(StatusCode::UNPROCESSABLE_ENTITY.as_u16(), code, message)
        .with_details(json!({ "server": js_slice(server, MAX_SERVER_ANSWER) }))
}

/// A mail server outside the EU that the workspace hasn't switched on.
fn service_off(error: &OutsideEuError) -> ReachError {
    let Some(service) = error.service() else {
        return ReachError::unexpected(error);
    };
    ReachError::new(
        StatusCode::FORBIDDEN.as_u16(),
        OFF_CODE,
        OutsideEuError::message(service),
    )
    .with_details(json!({
        "service": service.as_str(),
        "name": service.service().name,
        "settingsPath": SETTINGS_PATH,
    }))
}

async fn check_smtp(state: &ReachState, caller: &Caller, input: &ConnectInput) -> ReachResult<()> {
    let smtp = caller
        .smtp(state)
        .ok_or_else(|| ReachError::unexpected(&"no SMTP transport"))?;
    let result = smtp
        .verify(SmtpConfig {
            host: input.smtp_host.clone(),
            port: input.smtp_port,
            secure: input.smtp_port == 465,
            username: input.username.clone(),
            password: input.password.clone(),
        })
        .await
        .map_err(ReachError::internal)?;
    if result.ok {
        return Ok(());
    }
    Err(if result.auth_failed {
        login_refused(
            "SMTP_LOGIN_FAILED",
            "The outgoing mail server refused this username and password.",
            &result.response,
        )
    } else {
        login_refused(
            "SMTP_UNREACHABLE",
            "The outgoing mail server could not be reached.",
            &result.response,
        )
    })
}

async fn check_imap(state: &ReachState, input: &ConnectInput) -> ReachResult<()> {
    let imap = state
        .imap
        .as_ref()
        .ok_or_else(|| ReachError::unexpected(&"no IMAP connector"))?;
    let config = ImapConfig::new(
        &input.imap_host,
        IMAPS_PORT,
        &input.username,
        &input.password,
    );
    match imap.connect(&config).await {
        Ok(session) => {
            session.logout().await;
            Ok(())
        }
        Err(error) if error.kind == ImapErrorKind::Auth => Err(login_refused(
            "IMAP_LOGIN_FAILED",
            "The incoming mail server refused this username and password.",
            error.detail(),
        )),
        Err(error) => Err(login_refused(
            "IMAP_UNREACHABLE",
            "The incoming mail server could not be reached.",
            error.detail(),
        )),
    }
}

/// The mailboxes in use, but for `except`: their ids and domains.
async fn others_in_use(db: &PgPool, except: Option<&str>) -> ReachResult<Vec<(String, String)>> {
    let rows: Vec<(String, String)> = reach_mailboxes::Entity::find()
        .select_only()
        .columns([
            reach_mailboxes::Column::Id,
            reach_mailboxes::Column::DomainId,
        ])
        .filter(reach_mailboxes::Column::Status.ne("deleted"))
        .filter(reach_mailboxes::Column::DeletedAt.is_null())
        // Mailboxes provisioned at Mailpool are not used.
        .filter(reach_mailboxes::Column::MailpoolMailboxId.is_null())
        .into_tuple()
        .all(&orm(db))
        .await
        .map_err(db_error)?;
    Ok(rows
        .into_iter()
        .filter(|(id, _)| Some(id.as_str()) != except)
        .collect())
}

/// Refuses one mailbox, or one domain, too many (the workspace's limits, set
/// by staff).
fn check_limits(
    limits: &Limits,
    others: &[(String, String)],
    domain_id: Option<&str>,
) -> ReachResult<()> {
    let limit = |code: &str, message: String, max: i64| {
        ReachError::new(StatusCode::FORBIDDEN.as_u16(), code, message)
            .with_details(json!({ "limit": max }))
    };
    if others.len() as i64 >= limits.max_mailboxes {
        return Err(limit(
            "MAILBOX_LIMIT_REACHED",
            format!(
                "This workspace can have at most {} mailboxes.",
                limits.max_mailboxes
            ),
            limits.max_mailboxes,
        ));
    }
    let domains = weldsuite_reach_domain::unique(
        &others
            .iter()
            .map(|(_, domain)| domain.clone())
            .collect::<Vec<_>>(),
    );
    let known = domain_id.is_some_and(|id| domains.iter().any(|d| d == id));
    if !known && domains.len() as i64 >= limits.max_domains {
        return Err(limit(
            "DOMAIN_LIMIT_REACHED",
            format!(
                "This workspace can send from at most {} domains.",
                limits.max_domains
            ),
            limits.max_domains,
        ));
    }
    Ok(())
}

/// The domain's row, made or brought back; its id.
async fn save_domain(
    db: &PgPool,
    known: Option<reach_domains::Model>,
    name: &str,
    user_id: &str,
    at: OffsetDateTime,
) -> ReachResult<String> {
    let id = known
        .as_ref()
        .map_or_else(|| generate_id("rdom"), |domain| domain.id.clone());
    let row = reach_domains::ActiveModel {
        id: Set(id.clone()),
        host_domain_id: Set(id.clone()),
        name: Set(name.to_owned()),
        mailpool_domain_id: Set(None),
        status: Set("active".to_owned()),
        connected_at: Set(Some(at)),
        connected_by: Set(Some(user_id.to_owned())),
        last_error: Set(None),
        updated_at: Set(at),
        ..Default::default()
    };
    if known.is_some() {
        reach_domains::Entity::update(row)
            .exec(&orm(db))
            .await
            .map_err(db_error)?;
    } else {
        reach_domains::Entity::insert(row)
            .exec_without_returning(&orm(db))
            .await
            .map_err(db_error)?;
    }
    Ok(id)
}

/// What a new or renewed login leaves of the mailbox's state: a pause its
/// user chose stays, everything else is `active` again.
fn status_after(known: Option<&reach_mailboxes::Model>) -> (&'static str, Option<String>) {
    match known {
        Some(mailbox)
            if mailbox.status == "paused"
                && mailbox.deleted_at.is_none()
                && mailbox.mailpool_mailbox_id.is_none()
                && mailbox.paused_reason.as_deref() == Some("user") =>
        {
            ("paused", mailbox.paused_reason.clone())
        }
        _ => ("active", None),
    }
}

pub(crate) async fn connect(
    State(state): State<ReachState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = match validate(&headers, &body, read_input) {
        Ok(input) => input,
        Err(response) => return response,
    };
    respond(store(&state, &caller, &input).await)
}

async fn store(state: &ReachState, caller: &Caller, input: &ConnectInput) -> ReachResult<Response> {
    let (_, limits) = account_workspace(caller)?;
    let master = crate::require_master(caller, state)?;
    let db = &caller.db;
    if is_consumer_email(&input.email) {
        return Err(ReachError::new(
            400,
            "CONSUMER_MAILBOX",
            "Connect a mailbox on your own domain. Personal addresses, such as gmail.com, can't send campaigns.",
        ));
    }
    if !SMTP_PORTS.contains(&i64::from(input.smtp_port)) {
        return Err(ReachError::new(
            400,
            "SMTP_PORT_NOT_SUPPORTED",
            "Use port 587 or 465 for the outgoing mail server.",
        ));
    }
    for host in [&input.smtp_host, &input.imap_host] {
        weldsuite_outside_eu::require_mail_host(db, host)
            .await
            .map_err(|error| service_off(&error))?;
    }
    let known = reach_mailboxes::Entity::find()
        .filter(reach_mailboxes::Column::Email.eq(input.email.as_str()))
        .one(&orm(db))
        .await
        .map_err(db_error)?;
    let domain_name = email_domain(&input.email);
    let domain = reach_domains::Entity::find()
        .filter(reach_domains::Column::Name.eq(domain_name.as_str()))
        .one(&orm(db))
        .await
        .map_err(db_error)?;
    let others = others_in_use(db, known.as_ref().map(|m| m.id.as_str())).await?;
    check_limits(&limits, &others, domain.as_ref().map(|d| d.id.as_str()))?;

    let (smtp, imap) =
        futures_util::future::join(check_smtp(state, caller, input), check_imap(state, input))
            .await;
    smtp?;
    imap?;

    let keyring = caller.keyring(state);
    let sealed = |host: &str, port: u16| {
        seal(
            &keyring,
            &MailServerCredentials {
                host: host.to_owned(),
                port,
                tls: true,
                username: input.username.clone(),
                password: input.password.clone(),
            },
        )
        .map_err(ReachError::internal)
    };
    let at = caller.now();
    // A mailbox that was in the warmup network leaves it: its login there is
    // the old one.
    if let Some(mailbox) = &known {
        warmup_pool::remove(&master, &caller.clerk_org_id, &mailbox.id).await?;
    }
    let domain_id = save_domain(db, domain, &domain_name, &caller.user_id, at).await?;
    let (status, paused_reason) = status_after(known.as_ref());
    // A mailbox that is in use keeps the cap and the ramp it has.
    let in_use = known
        .as_ref()
        .is_some_and(|m| m.deleted_at.is_none() && m.mailpool_mailbox_id.is_none());
    let mut row = reach_mailboxes::ActiveModel {
        domain_id: Set(domain_id),
        mailpool_mailbox_id: Set(None),
        email: Set(input.email.clone()),
        first_name: Set(input.first_name.clone()),
        last_name: Set(input.last_name.clone()),
        type_: Set(CONNECTED.to_owned()),
        status: Set(status.to_owned()),
        smtp_credentials: Set(Some(sealed(&input.smtp_host, input.smtp_port)?)),
        imap_credentials: Set(Some(sealed(&input.imap_host, IMAPS_PORT)?)),
        warmup_started_at: Set(None),
        warmup_day: Set(0),
        warmup_status: Set(None),
        warmup_inbox_rate: Set(None),
        paused_reason: Set(paused_reason),
        last_error: Set(None),
        updated_at: Set(at),
        deleted_at: Set(None),
        ..Default::default()
    };
    if !in_use {
        let settings = get_or_create_settings(db).await?;
        let cap = int(&settings, "defaultMailboxDailyCap").clamp(1, sending::MAILBOX_DAILY_CAP_MAX);
        row.daily_cap = Set(cap as i32);
        row.ramp_current = Set(sending::RAMP_START.min(cap) as i32);
        row.ramp_updated_at = Set(Some(at));
    }
    let created = known.is_none();
    let saved = if let Some(mailbox) = known {
        row.id = Set(mailbox.id);
        reach_mailboxes::Entity::update(row).exec(&orm(db)).await
    } else {
        row.id = Set(generate_id("rmbx"));
        // Unused (its replies are read over IMAP), but the column is unique
        // and required.
        row.inbound_token = Set(generate_id("tok"));
        row.created_by = Set(Some(caller.user_id.clone()));
        reach_mailboxes::Entity::insert(row)
            .exec_with_returning(&orm(db))
            .await
    };
    let saved = row_json(saved.map_err(db_error)?)?;
    let id = text(&saved, "id").unwrap_or_default().to_owned();
    // The ramp from tomorrow, the replies from now.
    due_index::mark_due(
        &master,
        WARMUP_DUE_KIND,
        &caller.workspace_id,
        utc_tomorrow(at),
    )
    .await;
    due_index::mark_due(&master, REPLY_DUE_KIND, &caller.workspace_id, at).await;
    caller.sink(state).emit(ReachEvent::new(
        if created {
            REACH_MAILBOX_CREATED
        } else {
            REACH_MAILBOX_UPDATED
        },
        &id,
        without_credentials(&saved),
    ));
    let dto = weldsuite_reach_domain::mailboxes::get(
        db,
        &crate::mailboxes::source(caller, Some(&master)),
        &id,
    )
    .await?;
    let status = if created {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    Ok((status, Data(dto)).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_names() {
        for good in ["smtp.example.com", "mail-1.example.co.uk", "s.nl"] {
            assert!(is_host_name(good), "{good}");
        }
        for bad in [
            "localhost",
            "smtp.example.com:587",
            "https://smtp.example.com",
            "-a.example.com",
            "a..b",
            "a b.com",
            "",
        ] {
            assert!(!is_host_name(bad), "{bad}");
        }
    }

    #[test]
    fn limits_count_mailboxes_and_their_domains() {
        let limits = Limits {
            max_domains: 1,
            max_mailboxes: 2,
            ..Limits::default()
        };
        let one = [("m1".to_owned(), "d1".to_owned())];
        assert!(check_limits(&limits, &[], None).is_ok());
        assert!(check_limits(&limits, &one, Some("d1")).is_ok());
        let domain = check_limits(&limits, &one, Some("d2")).expect_err("second domain");
        assert_eq!(domain.code, "DOMAIN_LIMIT_REACHED");
        let two = [one[0].clone(), ("m2".to_owned(), "d1".to_owned())];
        let mailbox = check_limits(&limits, &two, Some("d1")).expect_err("third mailbox");
        assert_eq!(mailbox.code, "MAILBOX_LIMIT_REACHED");
    }
}
