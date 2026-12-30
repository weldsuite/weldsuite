//! The emails the native WeldMeet apps show on a contact's page
//! (`listMailMessages` in `apps/mobile-shared/openapi/weldmeet.yaml`: the
//! caller's messages that mention the contact's email; a row opens the
//! message, `getMailMessage`), through the mail
//! routes as the server mounts them, on the real tenant schema
//! (`weldsuite_kit::openapi_contract`). The same operation for WeldCRM is
//! checked in `weldcrm_openapi_contract.rs`.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early.
//! The test's mailbox and messages have ids of their own, replaced at its
//! start and removed at its end.

use std::sync::Arc;

use axum::Router;
use serde_json::Value;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::MESSAGES_READ;
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::openapi_contract::Contract;
use weldsuite_mail::MailState;
use weldsuite_mail_domain::outbound::OutboundBindings;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};

const USER: &str = "user_openapi_contract_meet_mail";
const ORG: &str = "org_openapi_contract_meet_mail";

const CLEAN: &str = "
delete from mail_messages where account_id = 'macc_contract_meet_mail';
delete from mail_accounts where id = 'macc_contract_meet_mail';
";

/// The salesperson's mailbox, a message from the customer (unread, with an
/// attachment and a name) and the reply to them (read, without a received
/// date or a sender name), and one about something else.
const FIXTURES: &str = r#"
insert into mail_accounts (id, name, email, assigned_user_ids) values
    ('macc_contract_meet_mail', 'Meet Contract sales', 'sales@meet-mail-own.native-contract.test',
     '["user_openapi_contract_meet_mail"]'::jsonb);
insert into mail_messages (id, account_id, message_id, thread_id, "from", "to", subject, preview,
    text_body, sent_date, received_date, is_read, has_attachments, labels, source, created_at, updated_at)
values
    ('msg_contract_meet_mail_a', 'macc_contract_meet_mail', '<a@meet-mail.native-contract.test>', 'thr_contract_meet_mail',
     '{"email": "grace@meet-mail.native-contract.test", "name": "Grace Customer"}'::jsonb,
     '[{"email": "sales@meet-mail-own.native-contract.test", "name": null}]'::jsonb,
     'The renewal', 'Here is the signed offer', 'Here is the signed offer.',
     now() - interval '2 hours', now() - interval '2 hours', false, true, '["INBOX"]'::jsonb, 'inbound', now(), now()),
    ('msg_contract_meet_mail_b', 'macc_contract_meet_mail', '<b@meet-mail-own.native-contract.test>', 'thr_contract_meet_mail',
     '{"email": "sales@meet-mail-own.native-contract.test", "name": null}'::jsonb,
     '[{"email": "grace@meet-mail.native-contract.test", "name": "Grace Customer"}]'::jsonb,
     'Re: The renewal', null, 'Thanks!',
     now() - interval '1 hour', null, true, false, '["SENT"]'::jsonb, 'sent', now(), now()),
    ('msg_contract_meet_mail_c', 'macc_contract_meet_mail', '<c@elsewhere.native-contract.test>', 'thr_contract_meet_mail_c',
     '{"email": "news@elsewhere.native-contract.test", "name": "News"}'::jsonb,
     '[{"email": "sales@meet-mail-own.native-contract.test", "name": null}]'::jsonb,
     'This week', 'Nothing about the customer', 'Nothing about the customer.',
     now() - interval '3 hours', now() - interval '3 hours', true, false, '["INBOX"]'::jsonb, 'inbound', now(), now());
"#;

struct NoQueries;

impl PermissionQueries for NoQueries {
    type Error = String;

    fn get_member(
        &self,
        _user_id: &str,
    ) -> impl Future<Output = Result<Option<MemberRow>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_role_permissions(
        &self,
        _role_id: &str,
    ) -> impl Future<Output = Result<Option<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_team_permissions(
        &self,
        _member_id: &str,
    ) -> impl Future<Output = Result<Vec<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(Vec::new()))
    }
}

/// `/api` with the mail routes behind the session, tenant and permission
/// layers, for a salesperson who reads the mail of their own mailbox.
fn app(tenant: &PgPool) -> Router {
    let state = MailState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        master: None,
        cache: None,
        outbound: OutboundBindings::default(),
        files: None,
        jobs: None,
        system_mail: None,
        http: None,
        doh: None,
        domains: None,
        workspace_tenants: None,
        ai: None,
        outlook: None,
        env: Arc::default(),
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: vec![MESSAGES_READ.to_owned(), "companies:read".to_owned()],
        ..ResolvedPermissions::default()
    };
    let db = tenant.clone();
    let api: Router = Router::new().merge(weldsuite_mail::router(state, &gate));
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some(ORG.to_owned()),
                    session_id: "sess_openapi_contract_meet_mail".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_openapi_contract_meet_mail".to_owned(),
                    clerk_org_id: Some(ORG.to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                request.extensions_mut().insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    USER.to_owned(),
                ));
                next.run(request)
            },
        ))
}

fn ids(list: &Value) -> Vec<&str> {
    list["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|row| row["id"].as_str())
        .collect()
}

/// The messages that mention the customer's domain (both directions), the
/// next page of them, and a search that finds nothing.
#[tokio::test]
async fn record_emails_are_what_the_weldmeet_apps_read() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let tenant = master_pool(&url, 2).expect("tenant pool");
    sqlx::raw_sql(CLEAN).execute(&tenant).await.expect("clean");
    sqlx::raw_sql(FIXTURES)
        .execute(&tenant)
        .await
        .expect("fixtures");
    let app = app(&tenant);
    let contract = Contract::load("weldmeet");

    let customer = contract
        .success(
            &app,
            "listMailMessages",
            &[],
            &[
                ("search", "meet-mail.native-contract.test"),
                ("limit", "50"),
            ],
            None,
        )
        .await;
    let found = ids(&customer);
    assert!(found.contains(&"msg_contract_meet_mail_a"), "{customer}");
    assert!(!found.contains(&"msg_contract_meet_mail_c"), "{customer}");

    let first = contract
        .success(
            &app,
            "listMailMessages",
            &[],
            &[("search", "renewal"), ("limit", "1")],
            None,
        )
        .await;
    assert_eq!(first["pagination"]["hasMore"], true, "{first}");
    if let Some(cursor) = first["pagination"]["cursor"].as_str() {
        contract
            .success(
                &app,
                "listMailMessages",
                &[],
                &[("search", "renewal"), ("cursor", cursor), ("limit", "1")],
                None,
            )
            .await;
    }

    let none = contract
        .success(
            &app,
            "listMailMessages",
            &[],
            &[("search", "nobody.native-contract.test")],
            None,
        )
        .await;
    assert_eq!(ids(&none), Vec::<&str>::new(), "{none}");

    // A row opens the message.
    for id in ["msg_contract_meet_mail_a", "msg_contract_meet_mail_b"] {
        let message = contract
            .success(&app, "getMailMessage", &[("messageId", id)], &[], None)
            .await;
        assert_eq!(message["data"]["id"], id, "{message}");
    }

    sqlx::raw_sql(CLEAN).execute(&tenant).await.expect("clean");
    contract.finish_only(&["listMailMessages", "getMailMessage"]);
}
