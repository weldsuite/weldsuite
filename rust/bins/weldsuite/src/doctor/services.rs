//! The checks of what the install depends on: the master database's
//! migrations, Valkey, NATS, Restate, the object store, the OIDC issuer
//! (discovery, its keys, and this machine's clock against it), the system
//! mail relay and the install's own public URL. Each one only reads, or
//! writes one probe object it deletes again.

use std::time::Duration;

use serde_json::Value;
use sqlx::Connection;
use weldsuite_migrations::{Folder, Journal, pending};
use weldsuite_ports::{FileStore, PutOptions};

use super::{Check, Status};
use crate::config::Config;

const TIMEOUT: Duration = Duration::from_secs(10);

/// More difference than this with the issuer's clock and tokens are refused
/// as not yet valid or already expired.
const MAX_CLOCK_SKEW_SECONDS: i64 = 30;

pub(super) async fn checks(config: &Config) -> Vec<Check> {
    let http = match reqwest::Client::builder().timeout(TIMEOUT).build() {
        Ok(http) => http,
        Err(error) => {
            return vec![Check::new(
                Status::Fail,
                "services",
                format!("no HTTP client: {error}"),
            )];
        }
    };
    let mut out = vec![
        master_migrations(config).await,
        valkey(config).await,
        nats(config).await,
        restate(config, &http).await,
        object_store(config).await,
    ];
    out.extend(oidc(config, &http).await);
    out.push(system_mail(config).await);
    out.push(public_url(&http).await);
    out
}

async fn master_migrations(config: &Config) -> Check {
    let name = "master migrations";
    let connected = tokio::time::timeout(
        TIMEOUT,
        sqlx::PgConnection::connect(&config.master_database_url),
    )
    .await;
    let Ok(Ok(mut conn)) = connected else {
        return Check::new(Status::Skip, name, "the master database doesn't answer");
    };
    let journal = Journal::embedded(Folder::Master);
    let result = pending(&mut conn, journal).await;
    let _ = conn.close().await;
    match result {
        Ok(left) if left.is_empty() => Check::new(Status::Pass, name, "up to date"),
        Ok(left) => Check::new(
            Status::Fail,
            name,
            format!(
                "{} not applied, the newest {}: run `weldsuite migrate` (the chart runs it before \
                 the server starts)",
                left.len(),
                left.last().map_or("", String::as_str)
            ),
        ),
        Err(error) => Check::new(Status::Fail, name, error.to_string()),
    }
}

async fn valkey(config: &Config) -> Check {
    let name = "valkey";
    let Some(url) = &config.infra.valkey_url else {
        return Check::new(
            Status::Warn,
            name,
            "VALKEY_URL is not set: no cache, and realtime updates are off",
        );
    };
    let ping = tokio::time::timeout(TIMEOUT, async {
        let mut conn = weldsuite_adapters_oss::connect_valkey(url)
            .await
            .map_err(|error| error.to_string())?;
        redis::cmd("PING")
            .query_async::<String>(&mut conn)
            .await
            .map_err(|error| error.to_string())
    })
    .await;
    match ping {
        Ok(Ok(_)) => Check::new(Status::Pass, name, "answers"),
        Ok(Err(error)) => Check::new(
            Status::Fail,
            name,
            format!("{error} (check VALKEY_URL and its password)"),
        ),
        Err(_) => Check::new(
            Status::Fail,
            name,
            format!("no answer in {} s", TIMEOUT.as_secs()),
        ),
    }
}

async fn nats(config: &Config) -> Check {
    let name = "nats";
    let infra = &config.infra;
    let Some(url) = &infra.nats_url else {
        return Check::new(
            Status::Warn,
            name,
            "NATS_URL is not set: entity events (audit log, search, webhooks, workflows) are skipped",
        );
    };
    let options = weldsuite_adapters_oss::NatsOptions {
        url: url.clone(),
        user: infra.nats_user.clone(),
        token: infra.nats_token.clone(),
        name: Some("weldsuite-doctor".to_owned()),
    };
    let connected = tokio::time::timeout(
        TIMEOUT,
        weldsuite_adapters_oss::JetStreamEventBus::connect(&options),
    )
    .await;
    let bus = match connected {
        Ok(Ok(bus)) => bus,
        Ok(Err(error)) => {
            return Check::new(
                Status::Fail,
                name,
                format!("{error} (check NATS_URL and its token)"),
            );
        }
        Err(_) => {
            return Check::new(
                Status::Fail,
                name,
                format!("no answer in {} s", TIMEOUT.as_secs()),
            );
        }
    };
    let stream = &infra.nats_stream;
    match tokio::time::timeout(TIMEOUT, bus.context().get_stream(stream)).await {
        Ok(Ok(_)) => Check::new(
            Status::Pass,
            name,
            format!("answers, with the {stream} stream"),
        ),
        Ok(Err(_)) if infra.nats_ensure_streams => Check::new(
            Status::Warn,
            name,
            format!("answers, but has no {stream} stream yet: the server makes it when it starts"),
        ),
        Ok(Err(error)) => Check::new(
            Status::Fail,
            name,
            format!(
                "answers, but the {stream} stream: {error} (NATS_ENTITY_EVENTS_STREAM, or NATS_ENSURE_STREAMS=true to let the server make it)"
            ),
        ),
        Err(_) => Check::new(
            Status::Fail,
            name,
            format!(
                "no answer about the {stream} stream in {} s",
                TIMEOUT.as_secs()
            ),
        ),
    }
}

async fn restate(config: &Config, http: &reqwest::Client) -> Check {
    let name = "restate";
    let jobs = &config.infra.jobs;
    if jobs.restate_ingress_url.is_none() {
        return Check::new(
            Status::Skip,
            name,
            "durable jobs run in the server process (RESTATE_INGRESS_URL is not set)",
        );
    }
    let Some(admin) = &jobs.restate_admin_url else {
        return Check::new(
            Status::Skip,
            name,
            "jobs run on Restate, but it can't be checked without RESTATE_ADMIN_URL",
        );
    };
    let url = format!("{}/health", admin.trim_end_matches('/'));
    match http.get(&url).send().await {
        Ok(response) if response.status().is_success() => {
            Check::new(Status::Pass, name, "the admin API answers")
        }
        Ok(response) => Check::new(
            Status::Fail,
            name,
            format!(
                "the admin API answers {} (RESTATE_ADMIN_URL)",
                response.status()
            ),
        ),
        Err(error) => Check::new(
            Status::Fail,
            name,
            format!("the admin API: {} (RESTATE_ADMIN_URL)", without_url(&error)),
        ),
    }
}

async fn object_store(config: &Config) -> Check {
    let name = "object store";
    let Some(files) = &config.infra.files else {
        return Check::new(
            Status::Fail,
            name,
            "S3_ENDPOINT is not set: files, avatars and attachments can't be stored",
        );
    };
    let client = match reqwest::Client::builder().timeout(TIMEOUT).build() {
        Ok(client) => client,
        Err(error) => return Check::new(Status::Fail, name, format!("no HTTP client: {error}")),
    };
    let store = match weldsuite_adapters_oss::S3FileStore::new(&files.private, client) {
        Ok(store) => store,
        Err(error) => return Check::new(Status::Fail, name, error.to_string()),
    };
    let key = format!(
        "doctor/probe-{}",
        weldsuite_kit::random_string(12, weldsuite_kit::id::BASE36_LOWER)
    );
    let body = b"weldsuite doctor".to_vec();
    if let Err(error) = store
        .put(&key, body.clone(), &PutOptions::content_type("text/plain"))
        .await
    {
        return Check::new(
            Status::Fail,
            name,
            format!("writing to the private bucket: {error} (S3_* settings and the key's rights)"),
        );
    }
    let read = store.get(&key).await;
    let deleted = store.delete(&key).await;
    match (read, deleted) {
        (Ok(Some(object)), Ok(())) if object.bytes == body => Check::new(
            Status::Pass,
            name,
            "the private bucket takes, returns and deletes an object",
        ),
        (Ok(_), Ok(())) => Check::new(
            Status::Fail,
            name,
            "the private bucket returned something else than was written",
        ),
        (Err(error), _) => Check::new(
            Status::Fail,
            name,
            format!("reading from the private bucket: {error}"),
        ),
        (_, Err(error)) => Check::new(
            Status::Fail,
            name,
            format!("deleting from the private bucket: {error} ({key} is left behind)"),
        ),
    }
}

/// The issuer's discovery document, its keys, and the clock against the
/// issuer's `Date` header.
async fn oidc(config: &Config, http: &reqwest::Client) -> Vec<Check> {
    let settings = &config.auth.settings;
    let issuer = settings.issuer.trim_end_matches('/');
    let discovery_url = format!("{issuer}/.well-known/openid-configuration");
    let response = match http.get(&discovery_url).send().await {
        Ok(response) if response.status().is_success() => response,
        Ok(response) => {
            return vec![Check::new(
                Status::Fail,
                "sign-in issuer",
                format!("{discovery_url} answers {}", response.status()),
            )];
        }
        Err(error) => {
            return vec![Check::new(
                Status::Fail,
                "sign-in issuer",
                format!("{discovery_url}: {} (OIDC_ISSUER)", without_url(&error)),
            )];
        }
    };
    let clock = clock_check(response.headers().get(reqwest::header::DATE));
    let document = match json_body(response).await {
        Ok(document) => document,
        Err(error) => {
            return vec![
                Check::new(
                    Status::Fail,
                    "sign-in issuer",
                    format!("{discovery_url} is not a discovery document: {error}"),
                ),
                clock,
            ];
        }
    };
    let named = document.get("issuer").and_then(Value::as_str).unwrap_or("");
    if named != settings.issuer {
        return vec![
            Check::new(
                Status::Fail,
                "sign-in issuer",
                format!(
                    "the discovery document names {named:?}, OIDC_ISSUER is {:?}: tokens would \
                     be refused",
                    settings.issuer
                ),
            ),
            clock,
        ];
    }
    let jwks_url = settings.jwks_url.clone().or_else(|| {
        document
            .get("jwks_uri")
            .and_then(Value::as_str)
            .map(str::to_owned)
    });
    let keys = match jwks_url {
        None => Check::new(
            Status::Fail,
            "sign-in keys",
            "the discovery document names no jwks_uri (or set OIDC_JWKS_URL)",
        ),
        Some(url) => match http.get(&url).send().await {
            Ok(response) if response.status().is_success() => match json_body(response).await {
                Ok(set) => match set.get("keys").and_then(Value::as_array) {
                    Some(keys) if !keys.is_empty() => Check::new(
                        Status::Pass,
                        "sign-in keys",
                        format!("{} published", keys.len()),
                    ),
                    _ => Check::new(Status::Fail, "sign-in keys", format!("{url} holds no keys")),
                },
                Err(error) => Check::new(
                    Status::Fail,
                    "sign-in keys",
                    format!("{url} is not a key set: {error}"),
                ),
            },
            Ok(response) => Check::new(
                Status::Fail,
                "sign-in keys",
                format!("{url} answers {}", response.status()),
            ),
            Err(error) => Check::new(
                Status::Fail,
                "sign-in keys",
                format!("{url}: {}", without_url(&error)),
            ),
        },
    };
    vec![
        Check::new(Status::Pass, "sign-in issuer", format!("{issuer} answers")),
        keys,
        clock,
    ]
}

fn clock_check(date: Option<&reqwest::header::HeaderValue>) -> Check {
    let name = "clock";
    let Some(theirs) = date
        .and_then(|value| value.to_str().ok())
        .and_then(http_date)
    else {
        return Check::new(
            Status::Skip,
            name,
            "the issuer sent no Date header to compare with",
        );
    };
    let skew = (time::OffsetDateTime::now_utc() - theirs).whole_seconds();
    if skew.abs() > MAX_CLOCK_SKEW_SECONDS {
        Check::new(
            Status::Fail,
            name,
            format!(
                "{} s {} the issuer's: tokens are refused as expired or not yet valid (sync the \
                 clock with NTP)",
                skew.abs(),
                if skew > 0 { "ahead of" } else { "behind" }
            ),
        )
    } else {
        Check::new(
            Status::Pass,
            name,
            format!("within {} s of the issuer's", skew.abs().max(1)),
        )
    }
}

/// An HTTP date (`Sun, 06 Nov 1994 08:49:37 GMT`, RFC 9110's IMF-fixdate).
fn http_date(value: &str) -> Option<time::OffsetDateTime> {
    let mut parts = value.split_whitespace().skip(1);
    let day: u8 = parts.next()?.parse().ok()?;
    let month = match parts.next()? {
        "Jan" => time::Month::January,
        "Feb" => time::Month::February,
        "Mar" => time::Month::March,
        "Apr" => time::Month::April,
        "May" => time::Month::May,
        "Jun" => time::Month::June,
        "Jul" => time::Month::July,
        "Aug" => time::Month::August,
        "Sep" => time::Month::September,
        "Oct" => time::Month::October,
        "Nov" => time::Month::November,
        "Dec" => time::Month::December,
        _ => return None,
    };
    let year: i32 = parts.next()?.parse().ok()?;
    let mut clock = parts.next()?.split(':').map(str::parse::<u8>);
    let (hour, minute, second) = (
        clock.next()?.ok()?,
        clock.next()?.ok()?,
        clock.next()?.ok()?,
    );
    if parts.next()? != "GMT" {
        return None;
    }
    let date = time::Date::from_calendar_date(year, month, day).ok()?;
    let time = time::Time::from_hms(hour, minute, second).ok()?;
    Some(time::PrimitiveDateTime::new(date, time).assume_utc())
}

async fn system_mail(config: &Config) -> Check {
    let name = "system mail";
    let Some(url) = &config.infra.smtp_url else {
        return Check::new(
            Status::Warn,
            name,
            "SMTP_URL is not set: no invitations, sign-in codes or notifications are sent",
        );
    };
    let smtp = match weldsuite_adapters_oss::SmtpMail::from_url(url) {
        Ok(smtp) => smtp,
        Err(error) => return Check::new(Status::Fail, name, format!("SMTP_URL: {error}")),
    };
    match tokio::time::timeout(TIMEOUT, smtp.test_connection()).await {
        Ok(Ok(true)) => Check::new(Status::Pass, name, "the relay answers"),
        Ok(Ok(false)) => Check::new(Status::Fail, name, "the relay refused the connection"),
        Ok(Err(error)) => Check::new(
            Status::Fail,
            name,
            format!("{error} (check SMTP_URL, its port and TLS)"),
        ),
        Err(_) => Check::new(
            Status::Fail,
            name,
            format!(
                "no answer in {} s (an outgoing port the network blocks?)",
                TIMEOUT.as_secs()
            ),
        ),
    }
}

/// The install's own address, from inside: a warning only, since a network
/// may not route a pod back to its own public address.
async fn public_url(http: &reqwest::Client) -> Check {
    let name = "public url";
    let Some(url) = ["PUBLIC_URL", "PUBLIC_APP_URL"]
        .iter()
        .find_map(|name| crate::config::env_value(name))
    else {
        return Check::new(Status::Skip, name, "PUBLIC_URL is not set");
    };
    let health = format!("{}/health", url.trim_end_matches('/'));
    match http.get(&health).send().await {
        Ok(response) if response.status().is_success() => {
            Check::new(Status::Pass, name, format!("{url} answers"))
        }
        Ok(response) => Check::new(
            Status::Warn,
            name,
            format!(
                "{health} answers {}: does the ingress route it here?",
                response.status()
            ),
        ),
        Err(error) => Check::new(
            Status::Warn,
            name,
            format!(
                "{url} doesn't answer from inside the cluster: {} (its DNS record, the ingress or \
                 its certificate)",
                without_url(&error)
            ),
        ),
    }
}

/// A response's body as JSON (this build's reqwest has no `json` feature).
async fn json_body(response: reqwest::Response) -> Result<Value, String> {
    let bytes = response
        .bytes()
        .await
        .map_err(|error| without_url(&error))?;
    serde_json::from_slice(&bytes).map_err(|error| error.to_string())
}

/// reqwest's error without the URL it carries, which may hold a password.
fn without_url(error: &reqwest::Error) -> String {
    let mut error = error.to_string();
    if let Some(start) = error.find(" for url (")
        && let Some(end) = error[start..].find(')')
    {
        error.replace_range(start..=start + end, "");
    }
    error
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_http_dates() {
        let date = http_date("Sun, 06 Nov 1994 08:49:37 GMT").expect("date");
        assert_eq!(date.unix_timestamp(), 784_111_777);
        assert_eq!(http_date("Sunday, 06-Nov-94 08:49:37 GMT"), None);
        assert_eq!(http_date("Sun, 06 Nov 1994 08:49:37 CET"), None);
        assert_eq!(http_date(""), None);
    }

    #[test]
    fn a_clock_far_off_the_issuers_fails() {
        let now = time::OffsetDateTime::now_utc();
        let header = |offset: time::Duration| {
            let at = now + offset;
            let text = format!(
                "Mon, {:02} {} {} {:02}:{:02}:{:02} GMT",
                at.day(),
                &format!("{:?}", at.month())[..3],
                at.year(),
                at.hour(),
                at.minute(),
                at.second()
            );
            reqwest::header::HeaderValue::from_str(&text).expect("header")
        };
        assert_eq!(
            clock_check(Some(&header(time::Duration::ZERO))).status,
            Status::Pass
        );
        assert_eq!(
            clock_check(Some(&header(time::Duration::minutes(5)))).status,
            Status::Fail
        );
        assert_eq!(clock_check(None).status, Status::Skip);
    }
}
