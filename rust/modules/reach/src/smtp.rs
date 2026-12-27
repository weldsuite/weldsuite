//! Customer-mailbox SMTP on the Kubernetes editions: `@weldsuite/smtp`'s
//! `sendMail` (implicit TLS on 465, STARTTLS otherwise, AUTH PLAIN/LOGIN)
//! with lettre, which pods can do directly (Workers needed
//! `cloudflare:sockets`). lettre does not say which command a server refused,
//! so the stage is read from the reply: an auth code (530/534/535) is `auth`,
//! a `5.1.x` or `5.2.1` status is the recipient (`rcpt`), a connection or TLS
//! failure is `connect`, a timeout leaves the delivery uncertain (never
//! retried), anything else is `data`.
//!
//! A workspace names the server itself, so only public addresses are
//! connected to, as the pod sits next to the cluster's own services: the
//! name is resolved once, and the connection goes to the address that was
//! checked (its certificate still has to carry the name).

use std::time::Duration;

use lettre::address::Envelope;
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::client::{Tls, TlsParameters};
use lettre::{Address, AsyncSmtpTransport, AsyncTransport, Tokio1Executor};
use weldsuite_ports::{BoxFuture, is_public_ip};
use weldsuite_reach_domain::smtp::{SmtpConfig, SmtpEnvelope, SmtpSendResult, SmtpTransport};

/// `commandTimeoutMs`'s default.
const TIMEOUT: Duration = Duration::from_secs(30);

/// lettre as the reach SMTP transport.
#[derive(Debug, Default, Clone, Copy)]
pub struct LettreSmtp;

fn failure(stage: &str, response: String, permanent: bool) -> SmtpSendResult {
    SmtpSendResult {
        ok: false,
        response,
        stage: stage.to_owned(),
        permanent,
        recipient_rejected: stage == "rcpt",
        auth_failed: stage == "auth",
        delivery_uncertain: stage == "timeout",
    }
}

/// The stage and permanence of a server's refusal (module docs).
fn classify(error: &lettre::transport::smtp::Error) -> SmtpSendResult {
    let text = error.to_string();
    if error.is_timeout() {
        return failure("timeout", text, true);
    }
    let Some(code) = error.status() else {
        return failure("connect", text, false);
    };
    let code: u16 = code.into();
    let lower = text.to_lowercase();
    if matches!(code, 530 | 534 | 535) {
        return failure("auth", text, true);
    }
    let permanent = (500..600).contains(&code);
    if permanent && (lower.contains("5.1.") || lower.contains("5.2.1")) {
        return failure("rcpt", text, true);
    }
    failure("data", text, permanent)
}

/// The server's public address, IPv4 first (not every cluster routes IPv6).
async fn public_address(host: &str, port: u16) -> Result<String, String> {
    let resolved = tokio::time::timeout(TIMEOUT, tokio::net::lookup_host((host, port)))
        .await
        .map_err(|_| format!("{host} was not resolved in time"))?
        .map_err(|error| error.to_string())?;
    let mut public: Vec<std::net::IpAddr> = resolved
        .map(|at| at.ip())
        .filter(|ip| is_public_ip(*ip))
        .collect();
    public.sort_by_key(std::net::IpAddr::is_ipv6);
    public
        .first()
        .map(ToString::to_string)
        .ok_or_else(|| format!("{host} has no public address"))
}

/// A connection to the server with its login: implicit TLS on 465, STARTTLS
/// (required) otherwise.
async fn transport_to(config: &SmtpConfig) -> Result<AsyncSmtpTransport<Tokio1Executor>, String> {
    let tls = TlsParameters::new(config.host.clone()).map_err(|error| error.to_string())?;
    let address = public_address(&config.host, config.port).await?;
    Ok(
        AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(address)
            .tls(if config.secure {
                Tls::Wrapper(tls)
            } else {
                Tls::Required(tls)
            })
            .port(config.port)
            .credentials(Credentials::new(
                config.username.clone(),
                config.password.clone(),
            ))
            .timeout(Some(TIMEOUT))
            .build(),
    )
}

fn success(response: String) -> SmtpSendResult {
    SmtpSendResult {
        ok: true,
        response,
        stage: String::new(),
        permanent: false,
        recipient_rejected: false,
        auth_failed: false,
        delivery_uncertain: false,
    }
}

impl SmtpTransport for LettreSmtp {
    fn send(
        &self,
        config: SmtpConfig,
        envelope: SmtpEnvelope,
        raw: String,
    ) -> BoxFuture<'_, Result<SmtpSendResult, String>> {
        Box::pin(async move {
            let transport = match transport_to(&config).await {
                Ok(transport) => transport,
                Err(error) => return Ok(failure("connect", error, false)),
            };
            let from: Option<Address> = envelope.from.parse().ok();
            let to: Vec<Address> = envelope.to.iter().filter_map(|t| t.parse().ok()).collect();
            let lettre_envelope = match Envelope::new(from, to) {
                Ok(envelope) => envelope,
                Err(error) => return Ok(failure("mail", error.to_string(), true)),
            };
            match transport.send_raw(&lettre_envelope, raw.as_bytes()).await {
                Ok(response) => Ok(success(format!(
                    "{} {}",
                    u16::from(response.code()),
                    response.message().collect::<Vec<_>>().join(" ")
                ))),
                Err(error) => Ok(classify(&error)),
            }
        })
    }

    fn verify(&self, config: SmtpConfig) -> BoxFuture<'_, Result<SmtpSendResult, String>> {
        Box::pin(async move {
            let transport = match transport_to(&config).await {
                Ok(transport) => transport,
                Err(error) => return Ok(failure("connect", error, false)),
            };
            Ok(match transport.test_connection().await {
                Ok(true) => success(String::new()),
                Ok(false) => failure(
                    "connect",
                    "the server closed the connection".to_owned(),
                    false,
                ),
                Err(error) => classify(&error),
            })
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn an_internal_server_is_refused() {
        for host in ["127.0.0.1", "169.254.169.254", "localhost"] {
            let result = LettreSmtp
                .verify(SmtpConfig {
                    host: host.to_owned(),
                    port: 465,
                    secure: true,
                    username: "u".to_owned(),
                    password: "p".to_owned(),
                })
                .await
                .expect("answered");
            assert!(!result.ok);
            assert_eq!(result.stage, "connect");
            assert!(
                result.response.contains("no public address"),
                "{}",
                result.response
            );
        }
    }
}
