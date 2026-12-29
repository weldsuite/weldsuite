//! A campaign from schedule to report on real databases, with a stand-in for
//! the MTA: who is mailed, what is counted on the `campaign_emails` meter,
//! and what happens at the daily limit, at the plan's allowance and with an
//! empty wallet.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` and `WELDSUITE_TEST_MASTER_URL` are
//! set; otherwise it returns early. One test, because a tick sends every due
//! campaign of the tenant.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Value, json};
use sqlx::PgPool;
use time::OffsetDateTime;
use weldsuite_bound_domain::checks::CheckContext;
use weldsuite_bound_domain::config::BoundConfig;
use weldsuite_bound_domain::delivery::{self, DeliveryEvent, DeliveryKind};
use weldsuite_bound_domain::send::{self, StateError, Tick, TickDeps};
use weldsuite_bound_domain::submit::{
    MarketingTransport, OutgoingMessage, SubmitError, SubmitFuture,
};
use weldsuite_bound_domain::{policy, quota};
use weldsuite_db::{due_index, master_pool};
use weldsuite_events::{EventContext, EventSource};
use weldsuite_testkit::Events;

const WS: &str = "ws_boundsend";
const TOPIC: &str = "btop_boundsend";

/// Takes the messages instead of the MTA. An address that starts with
/// `refused` is rejected for good; `down` answers nobody.
#[derive(Default)]
struct FakeMta {
    taken: Mutex<Vec<OutgoingMessage>>,
    down: Mutex<bool>,
}

impl MarketingTransport for FakeMta {
    fn submit<'a>(&'a self, message: &'a OutgoingMessage) -> SubmitFuture<'a> {
        let answer = if *self.down.lock().expect("lock") {
            Err(SubmitError::Unavailable("connection refused".to_owned()))
        } else if message.to.starts_with("refused") {
            Err(SubmitError::Rejected("550 no such user".to_owned()))
        } else {
            let mut taken = self.taken.lock().expect("lock");
            taken.push(message.clone());
            Ok(Some(format!("m{}", taken.len())))
        };
        Box::pin(std::future::ready(answer))
    }
}

struct World {
    tenant: PgPool,
    master: PgPool,
    mta: Arc<FakeMta>,
    config: BoundConfig,
    events: Events,
}

impl World {
    async fn tenant_sql(&self, sql: &'static str) {
        sqlx::raw_sql(sql)
            .execute(&self.tenant)
            .await
            .expect("tenant sql");
    }

    async fn master_sql(&self, sql: &'static str) {
        sqlx::raw_sql(sql)
            .execute(&self.master)
            .await
            .expect("master sql");
    }

    async fn clean(&self) {
        self.tenant_sql(
            "delete from bound_links where campaign_id like 'bcmp_bs%';
             delete from bound_sends where campaign_id like 'bcmp_bs%';
             delete from bound_campaigns where id like 'bcmp_bs%';
             delete from bound_consent_events where person_id like 'per_bs%';
             delete from bound_subscriptions where topic_id = 'btop_boundsend';
             delete from bound_topics where id = 'btop_boundsend';
             delete from bound_settings where id = 'bset_boundsend';
             delete from people where id like 'per_bs%';
             delete from mail_domains where id = 'mdom_boundsend';",
        )
        .await;
        self.master_sql(
            "delete from credit_transactions where workspace_id = 'ws_boundsend';
             delete from workspace_credits where workspace_id = 'ws_boundsend';
             delete from usage_meters where workspace_id = 'ws_boundsend';
             delete from bound_sending_policies where workspace_id = 'ws_boundsend';
             delete from workspace_due_index where workspace_id = 'ws_boundsend';
             delete from workspaces where id = 'ws_boundsend';
             delete from plans where id = 'plan_boundsend';",
        )
        .await;
    }

    async fn seed(&self) {
        self.master_sql(
            "insert into plans (id, name, slug, price_monthly, price_yearly, currency, features)
               values ('plan_boundsend', 'Bound', 'boundsend', 5, 50, 'EUR', '{}');
             insert into workspaces (id, name, slug, clerk_org_id, plan_id)
               values ('ws_boundsend', 'Acme', 'boundsend', 'org_boundsend', 'plan_boundsend');",
        )
        .await;
        self.tenant_sql(
            r#"insert into bound_settings (id, postal_address)
                 select 'bset_boundsend', 'Main Street 1, Utrecht'
                 where not exists (select 1 from bound_settings);
               insert into bound_topics (id, name) values ('btop_boundsend', 'News');
               insert into mail_domains (id, domain_name, is_active, dns_status, spf_verified,
                                         dkim_verified, dmarc_verified, metadata)
                 values ('mdom_boundsend', 'boundsend.test', true, 'verified', true, true, true,
                         '{"boundMarketing": {}}');"#,
        )
        .await;
    }

    /// The plan's meter; `audience` "personal" is always enforced, "business"
    /// as the install says (which here is: a plan that stops, stops).
    async fn plan(&self, audience: &str, past: &str, allowance: i64) {
        sqlx::query("update plans set features = $1 where id = 'plan_boundsend'")
            .bind(json!({
                "audience": audience,
                "limits": { "pastAllowance": past, "meters": { "campaign_emails": {
                    "perWorkspace": allowance, "block": 1, "tokensPerBlock": 100
                } } },
            }))
            .execute(&self.master)
            .await
            .expect("plan");
    }

    async fn person(&self, name: &str, status: &str) {
        sqlx::query(
            "insert into people (id, first_name, display_name, email) values ($1, $2, $2, $3)",
        )
        .bind(format!("per_bs_{name}"))
        .bind(name)
        .bind(format!("{name}@boundsend.test"))
        .execute(&self.tenant)
        .await
        .expect("person");
        sqlx::query(
            "insert into bound_subscriptions (id, person_id, topic_id, email, status, source)
             values ($1, $2, $3, $4, $5, 'manual')",
        )
        .bind(format!("bsub_bs_{name}"))
        .bind(format!("per_bs_{name}"))
        .bind(TOPIC)
        .bind(format!("{name}@boundsend.test"))
        .bind(status)
        .execute(&self.tenant)
        .await
        .expect("subscription");
    }

    async fn draft(&self, id: &str) {
        sqlx::query(
            "insert into bound_campaigns (id, name, topic_id, subject, from_name, from_email, document)
             values ($1, $1, $2, 'Hello {{ contact.first_name }}', 'Acme', 'news@boundsend.test', $3)",
        )
        .bind(id)
        .bind(TOPIC)
        .bind(json!({
            "version": 1,
            "blocks": [
                { "id": "b1", "type": "text", "props": {
                    "html": "<p>Read <a href=\"https://acme.test/new\">what is new</a></p>",
                    "align": "left"
                } },
                { "id": "b2", "type": "footer", "props": { "align": "center" } },
            ],
        }))
        .execute(&self.tenant)
        .await
        .expect("campaign");
    }

    async fn schedule(&self, id: &str, at: Option<OffsetDateTime>) -> Result<(), StateError> {
        let ctx = CheckContext {
            tenant: &self.tenant,
            master: &self.master,
            workspace_id: WS,
            workspace_name: "Acme",
            config: &self.config,
            sending_enabled: true,
            now: OffsetDateTime::now_utc(),
        };
        send::schedule(&ctx, id, at).await.map(|_| ())
    }

    /// The keys of the checks that refused `id`.
    async fn refused(&self, id: &str) -> Vec<(&'static str, String)> {
        match self.schedule(id, None).await {
            Err(StateError::ChecksFailed(report)) => report
                .failed()
                .map(|check| (check.key, check.message.clone()))
                .collect(),
            other => panic!("the checks refuse {id}: {other:?}"),
        }
    }

    async fn tick(&self, now: OffsetDateTime) -> Tick {
        let event_ctx = EventContext::new("org_boundsend", "system", EventSource::System);
        send::run_workspace(&TickDeps {
            tenant: &self.tenant,
            master: &self.master,
            workspace_id: WS,
            config: &self.config,
            sending_enabled: true,
            events: &self.events.publisher(),
            event_ctx: &event_ctx,
            now,
            budget: Duration::from_secs(30),
        })
        .await
        .expect("tick")
    }

    /// `(status, pause reason, recipients, submitted, failed)`.
    async fn campaign(&self, id: &str) -> (String, Option<String>, i32, i32, i32) {
        sqlx::query_as(
            "select status, pause_reason, recipients_total, submitted_count, failed_count
             from bound_campaigns where id = $1",
        )
        .bind(id)
        .fetch_one(&self.tenant)
        .await
        .expect("campaign")
    }

    async fn status(&self, id: &str) -> (String, Option<String>) {
        let row = self.campaign(id).await;
        (row.0, row.1)
    }

    async fn used(&self) -> i64 {
        quota::quota(&self.master, WS, OffsetDateTime::now_utc())
            .await
            .expect("quota")
            .used
    }

    async fn resume(&self, id: &str) {
        send::resume(&self.tenant, &self.master, WS, id, false)
            .await
            .expect("resume");
    }

    /// Who was mailed since the last call, sorted.
    fn mailed(&self) -> Vec<String> {
        let mut to: Vec<String> = self
            .mta
            .taken
            .lock()
            .expect("lock")
            .drain(..)
            .map(|message| message.to.replace("@boundsend.test", ""))
            .collect();
        to.sort();
        to
    }

    /// The entity events since the last call.
    async fn event_names(&self) -> Vec<String> {
        self.events
            .take()
            .await
            .iter()
            .map(|event| {
                let text = |key: &str| event.get(key).and_then(Value::as_str).unwrap_or_default();
                format!("{}.{}", text("entityType"), text("action"))
            })
            .collect()
    }
}

fn paused(reason: &str) -> (String, Option<String>) {
    ("paused".to_owned(), Some(reason.to_owned()))
}

fn sent() -> (String, Option<String>) {
    ("sent".to_owned(), None)
}

#[tokio::test]
async fn a_campaign_from_schedule_to_report() {
    let (Ok(tenant), Ok(master)) = (
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
    ) else {
        eprintln!("WELDSUITE_TEST_TENANT_URL / WELDSUITE_TEST_MASTER_URL not set; skipping");
        return;
    };
    let mta = Arc::new(FakeMta::default());
    let world = World {
        tenant: master_pool(&tenant, 4).expect("tenant pool"),
        master: master_pool(&master, 4).expect("master pool"),
        config: BoundConfig {
            link_domain: Some("links.boundsend.test".to_owned()),
            link_key: Some("a-key-only-this-test-uses".to_owned()),
            transport: Some(Arc::clone(&mta) as Arc<dyn MarketingTransport>),
        },
        mta,
        events: Events::new(),
    };
    world.clean().await;
    world.seed().await;

    scheduled_for_later(&world).await;
    a_bounce_ends_the_subscription(&world).await;
    the_day_and_the_mta_can_stop_it(&world).await;
    a_plan_that_stops(&world).await;
    a_plan_that_spends(&world).await;

    world.clean().await;
}

/// Goes out at its time, only to who is subscribed, and counts who the MTA
/// took. The plan is past its allowance of 2, which only a log line notes: it
/// spends, and the meter isn't enforced.
async fn scheduled_for_later(world: &World) {
    world.plan("business", "spend", 2).await;
    for (name, status) in [
        ("anna", "subscribed"),
        ("bram", "subscribed"),
        ("carla", "subscribed"),
        ("refused", "subscribed"),
        ("gone", "unsubscribed"),
        ("maybe", "pending"),
    ] {
        world.person(name, status).await;
    }
    world.draft("bcmp_bs1").await;
    let at = OffsetDateTime::now_utc() + time::Duration::hours(2);
    world
        .schedule("bcmp_bs1", Some(at))
        .await
        .expect("schedule");
    let due = due_index::read_due(&world.master, send::DUE_KIND, WS)
        .await
        .expect("due index");
    assert!(due.is_some(), "the sweep finds it without opening a tenant");

    let early = world.tick(OffsetDateTime::now_utc()).await;
    assert_eq!(early.submitted, 0);
    assert_eq!(
        early.next_due.map(OffsetDateTime::unix_timestamp),
        Some(at.unix_timestamp())
    );
    assert_eq!(world.status("bcmp_bs1").await.0, "scheduled");

    let tick = world.tick(at).await;
    assert_eq!((tick.submitted, tick.finished, tick.next_due), (3, 1, None));
    assert_eq!(
        world.campaign("bcmp_bs1").await,
        ("sent".to_owned(), None, 4, 3, 1)
    );
    {
        let taken = world.mta.taken.lock().expect("lock");
        let anna = taken
            .iter()
            .find(|message| message.to.starts_with("anna"))
            .expect("anna's message");
        assert_eq!(anna.subject, "Hello anna");
        assert!(anna.html.contains("links.boundsend.test"), "links tracked");
        assert!(anna.headers.iter().any(|(name, value)| {
            name == "List-Unsubscribe-Post" && value == "List-Unsubscribe=One-Click"
        }));
    }
    assert_eq!(world.mailed(), ["anna", "bram", "carla"]);
    assert_eq!(world.used().await, 3, "the refused address isn't counted");
    assert_eq!(world.event_names().await, ["bound_campaign.sent"]);
    // Nothing goes twice.
    assert_eq!(world.tick(at).await.submitted, 0);
    assert_eq!(world.used().await, 3);
}

/// A hard bounce reported by the MTA cleans the address: the next campaign
/// leaves it out.
async fn a_bounce_ends_the_subscription(world: &World) {
    let send_id: String = sqlx::query_scalar(
        "select id from bound_sends where campaign_id = 'bcmp_bs1' and person_id = 'per_bs_carla'",
    )
    .fetch_one(&world.tenant)
    .await
    .expect("carla's send");
    let event = DeliveryEvent {
        kind: DeliveryKind::HardBounce,
        recipient: "carla@boundsend.test".to_owned(),
        at: OffsetDateTime::now_utc(),
        detail: Some("550 no such user".to_owned()),
    };
    let applied = delivery::apply(&world.tenant, &world.master, WS, &send_id, &event)
        .await
        .expect("bounce");
    assert_eq!(applied.cleaned.len(), 1);
    // The address the MTA refused is out of the way for the next parts.
    sqlx::query("update bound_subscriptions set status = 'unsubscribed' where person_id = $1")
        .bind("per_bs_refused")
        .execute(&world.tenant)
        .await
        .expect("unsubscribe");
}

/// While the MTA is down nothing is counted; at the daily limit the rest
/// waits for tomorrow.
async fn the_day_and_the_mta_can_stop_it(world: &World) {
    world.draft("bcmp_bs2").await;
    world.schedule("bcmp_bs2", None).await.expect("schedule");
    *world.mta.down.lock().expect("lock") = true;
    let now = OffsetDateTime::now_utc();
    let tick = world.tick(now).await;
    assert_eq!(tick.submitted, 0);
    assert!(tick.next_due.is_some_and(|at| at > now), "tries again");
    assert_eq!(world.used().await, 3, "what didn't go is given back");
    *world.mta.down.lock().expect("lock") = false;

    // Three went today; room for one more.
    world
        .master_sql(
            "update bound_sending_policies set daily_limit_override = 4
             where workspace_id = 'ws_boundsend'",
        )
        .await;
    let tick = world.tick(now).await;
    assert_eq!((tick.submitted, tick.finished), (1, 0));
    assert_eq!(tick.next_due, Some(send::tomorrow(now)));
    assert_eq!(world.status("bcmp_bs2").await.0, "sending");
    assert_eq!(world.used().await, 4);

    world
        .master_sql(
            "update bound_sending_policies set daily_limit_override = null
             where workspace_id = 'ws_boundsend'",
        )
        .await;
    assert_eq!(world.tick(now).await.finished, 1);
    assert_eq!(world.mailed(), ["anna", "bram"], "carla bounced");
    assert_eq!(world.used().await, 5);
    assert_eq!(world.event_names().await, ["bound_campaign.sent"]);
}

/// Free stops at its allowance without `METERS_ENFORCE`, as before the meter.
async fn a_plan_that_stops(world: &World) {
    world.draft("bcmp_bs3").await;
    world.draft("bcmp_bs4").await;
    world.plan("business", "stop", 7).await;
    world.schedule("bcmp_bs3", None).await.expect("two fit");
    // The plan changed after the checks: one left for two recipients.
    world.plan("business", "stop", 6).await;
    let refused = world.refused("bcmp_bs4").await;
    assert_eq!(
        refused,
        [(
            "quota",
            "This month's allowance has 1 emails left, fewer than the audience".to_owned()
        )]
    );
    let tick = world.tick(OffsetDateTime::now_utc()).await;
    assert_eq!((tick.submitted, tick.next_due), (1, None));
    assert_eq!(world.status("bcmp_bs3").await, paused(policy::QUOTA_PAUSE));
    assert_eq!(world.used().await, 6);
    assert_eq!(world.event_names().await, ["bound_campaign.paused"]);

    world.plan("business", "stop", 7).await;
    world.resume("bcmp_bs3").await;
    assert_eq!(world.tick(OffsetDateTime::now_utc()).await.finished, 1);
    assert_eq!(world.status("bcmp_bs3").await, sent());
    assert_eq!(world.mailed(), ["anna", "bram"], "each of them once");
    assert_eq!(world.used().await, 7);
    world.event_names().await;
}

/// An enforced plan that spends pays each block before it goes, as far as the
/// wallet reaches.
async fn a_plan_that_spends(world: &World) {
    world.plan("personal", "spend", 9).await;
    world.schedule("bcmp_bs4", None).await.expect("two fit");
    world.plan("personal", "spend", 7).await;
    world.draft("bcmp_bs5").await;
    let refused = world.refused("bcmp_bs5").await;
    assert_eq!(refused.len(), 1);
    assert_eq!(refused[0].0, "quota");
    assert!(refused[0].1.contains("top up"), "{refused:?}");

    let tick = world.tick(OffsetDateTime::now_utc()).await;
    assert_eq!((tick.submitted, tick.next_due), (0, None));
    assert_eq!(
        world.status("bcmp_bs4").await,
        paused(policy::CREDITS_PAUSE)
    );
    assert_eq!(world.used().await, 7);

    // Credits for one block of the two.
    set_balance(world, 150).await;
    world.resume("bcmp_bs4").await;
    assert_eq!(world.tick(OffsetDateTime::now_utc()).await.submitted, 1);
    assert_eq!(
        world.status("bcmp_bs4").await,
        paused(policy::CREDITS_PAUSE)
    );
    assert_eq!(balance(world).await, 50);

    set_balance(world, 100).await;
    world.resume("bcmp_bs4").await;
    assert_eq!(world.tick(OffsetDateTime::now_utc()).await.finished, 1);
    assert_eq!(world.status("bcmp_bs4").await, sent());
    assert_eq!(balance(world).await, 0);
    assert_eq!(world.mailed(), ["anna", "bram"]);
    assert_eq!(world.used().await, 9);
}

async fn set_balance(world: &World, tokens: i32) {
    let changed =
        sqlx::query("update workspace_credits set current_balance = $2 where workspace_id = $1")
            .bind(WS)
            .bind(tokens)
            .execute(&world.master)
            .await
            .expect("balance");
    assert_eq!(changed.rows_affected(), 1, "the check opened the wallet");
}

async fn balance(world: &World) -> i32 {
    sqlx::query_scalar("select current_balance from workspace_credits where workspace_id = $1")
        .bind(WS)
        .fetch_one(&world.master)
        .await
        .expect("balance")
}
