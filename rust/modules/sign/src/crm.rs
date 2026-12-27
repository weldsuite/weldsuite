//! WeldCRM's auto-add for signing requests ([`weldsuite_crm_domain::auto_add`]):
//! a signer a member asks to sign is someone the workspace deals with, so
//! with the workspace's setting on they go into the CRM once their request
//! is emailed, the request's sender owning them when nobody does. With a
//! signing order that is when their turn comes. Copy recipients add nobody.

use serde_json::Value;
use weldsuite_crm_domain::auto_add::{self, Candidate, Source};
use weldsuite_crm_domain::events::OrderedEvents;
use weldsuite_events::{EventContext, EventSource};

use crate::{SendContext, text};

/// The signers among `recipients` whose mail went out.
fn signers(recipients: &[Value], sent: &[String]) -> Vec<Candidate> {
    recipients
        .iter()
        .filter(|r| r["role"] == "signer")
        .filter(|r| sent.iter().any(|address| address == text(r, "email")))
        .map(|r| Candidate::new(text(r, "email"), r["name"].as_str()))
        .collect()
}

/// Adds the signers a request was just emailed to. Never fails the send.
pub(crate) async fn auto_add_signers(
    ctx: &SendContext,
    envelope: &Value,
    recipients: &[Value],
    sent: &[String],
) {
    let candidates = signers(recipients, sent);
    if candidates.is_empty() {
        return;
    }
    let events = OrderedEvents::new(
        ctx.services.events.clone(),
        EventContext::new(&ctx.clerk_org_id, "system", EventSource::System),
    );
    auto_add::add_logged(
        &ctx.db,
        &events,
        Source::Signatures,
        &candidates,
        envelope["senderUserId"].as_str(),
    )
    .await;
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn only_signers_whose_mail_went_out() {
        let recipients = [
            json!({ "role": "signer", "email": "jan@acme.com", "name": "Jan" }),
            json!({ "role": "signer", "email": "bounced@acme.com", "name": "Bo" }),
            json!({ "role": "cc", "email": "copy@acme.com", "name": "Cas" }),
        ];
        let sent = ["jan@acme.com".to_owned(), "copy@acme.com".to_owned()];
        assert_eq!(
            signers(&recipients, &sent),
            vec![Candidate::new("jan@acme.com", Some("Jan"))]
        );
    }

    /// A request emailed adds its signers, a reminder nobody. Runs when
    /// `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` are set.
    #[tokio::test]
    #[allow(clippy::disallowed_methods, reason = "fixtures are SQL")]
    async fn emailing_a_request_adds_its_signers() {
        use std::sync::Arc;

        use crate::sending::{Mailed, mail_new_links};

        let (Ok(master), Ok(tenant)) = (
            std::env::var("WELDSUITE_TEST_MASTER_URL"),
            std::env::var("WELDSUITE_TEST_TENANT_URL"),
        ) else {
            eprintln!("WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL not set; skipping");
            return;
        };
        let id = weldsuite_kit::generate_id("t").to_lowercase();
        let tag = format!("sa{}", &id[id.len().saturating_sub(10)..]);
        let ctx = SendContext {
            db: weldsuite_db::master_pool(&tenant, 2).expect("tenant pool"),
            master: weldsuite_db::master_pool(&master, 2).expect("master pool"),
            clerk_org_id: format!("org_{tag}"),
            workspace_id: format!("ws_{tag}"),
            services: crate::Services {
                events: weldsuite_events::EntityEventPublisher::new(
                    None,
                    weldsuite_events::TaskTracker::new(),
                ),
                files: None,
                mail: Some(Arc::new(weldsuite_ports::RecordingSystemMail::new())),
                cache: None,
                flags: Arc::new(weldsuite_ports::DefaultFlags),
                portal_url: Some("https://sign.test".to_owned()),
                environment: None,
                app_url: None,
                eidas: crate::Eidas::default(),
            },
        };
        let envelope = json!({
            "id": format!("sev_{tag}"), "title": "Contract", "senderUserId": "user_nobody",
            "senderName": "Gert", "senderEmail": "gert@example.com",
        });
        let signer = |who: &str| {
            vec![json!({
                "id": format!("srp_{who}"), "role": "signer", "locale": "en",
                "email": format!("{who}@{tag}.test"), "name": "Jan Jansen",
            })]
        };
        for (who, reminder) in [("first", false), ("reminded", true)] {
            let mailed = mail_new_links(&ctx, &envelope, &signer(who), reminder)
                .await
                .expect("mailed");
            assert!(matches!(mailed, Mailed::Sent { sent, .. } if sent.len() == 1));
        }
        let like = format!("%{tag}%");
        let added: Vec<(String, bool, Option<String>)> =
            sqlx::query_as("select email, in_crm, source from people where email like $1")
                .bind(&like)
                .fetch_all(&ctx.db)
                .await
                .expect("people");
        assert_eq!(
            added,
            vec![(
                format!("first@{tag}.test"),
                true,
                Some("weldsign".to_owned())
            )]
        );
        for statement in [
            "delete from parties where person_id in (select id from people where email like $1)",
            "delete from people where email like $1",
        ] {
            sqlx::query(statement)
                .bind(&like)
                .execute(&ctx.db)
                .await
                .expect(statement);
        }
        sqlx::query("delete from sign_link_registry where workspace_id = $1")
            .bind(&ctx.workspace_id)
            .execute(&ctx.master)
            .await
            .expect("links");
    }
}
