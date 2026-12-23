//! The feed trigger's checks against the real table: what the first check of
//! a feed does, then a new item, a changed one, "nothing changed", a feed
//! that fails and a trigger that is gone.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set (`scripts/rust-test-db.ts`),
//! on copies of the tables in a throwaway schema.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::str::FromStr;
use std::sync::{Arc, Mutex};

use serde_json::{Value, json};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use weldsuite_db::{Keyring, PgPool};
use weldsuite_integrations::workflow_events::ExecuteWorkflowRuns;
use weldsuite_integrations::workflow_polls::{PollDeps, poll_workspace};
use weldsuite_ports::{
    BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, OutboundHttp, PortError,
};

const TABLES: [&str; 4] = [
    "workflows",
    "workflow_trigger_index",
    "workflow_integrations",
    "workflow_feeds",
];

const URL: &str = "https://status.example.com/history.rss";

/// A site that answers what it was last told to.
#[derive(Default)]
struct Site {
    answer: Mutex<(u16, String)>,
    asked: Mutex<usize>,
}

impl Site {
    fn says(&self, status: u16, body: &str) {
        *self.answer.lock().expect("answer") = (status, body.to_owned());
    }

    fn has(&self, items: &[(&str, &str)]) {
        let items: Vec<String> = items
            .iter()
            .map(|(id, text)| {
                format!("<item><guid>{id}</guid><title>Item {id}</title><description>{text}</description></item>")
            })
            .collect();
        let items = items.concat();
        self.says(
            200,
            &format!("<rss version=\"2.0\"><channel><title>Status</title>{items}</channel></rss>"),
        );
    }

    fn asked(&self) -> usize {
        *self.asked.lock().expect("asked")
    }
}

impl DynOutboundHttp for Site {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        assert_eq!(request.url, URL);
        *self.asked.lock().expect("asked") += 1;
        let (status, body) = self.answer.lock().expect("answer").clone();
        Box::pin(std::future::ready(Ok(HttpResponse::new(
            status,
            body.into_bytes(),
        ))))
    }
}

/// The runs that were started (id and params), or refused.
#[derive(Default)]
struct Runs {
    started: Mutex<Vec<(String, Value)>>,
    refuse: Mutex<bool>,
}

impl Runs {
    /// `(item, change)` of the runs since the last call.
    fn take(&self) -> Vec<(String, String)> {
        std::mem::take(&mut *self.started.lock().expect("runs"))
            .iter()
            .map(|(_, params)| {
                let data = &params["triggerData"];
                (
                    data["itemId"].as_str().unwrap_or_default().to_owned(),
                    data["change"].as_str().unwrap_or_default().to_owned(),
                )
            })
            .collect()
    }
}

impl ExecuteWorkflowRuns for Runs {
    fn create<'a>(&'a self, _params: &'a Value) -> BoxFuture<'a, Result<(), String>> {
        panic!("a feed's run has an id of its own")
    }

    fn start<'a>(&'a self, id: &'a str, params: &'a Value) -> BoxFuture<'a, Result<(), String>> {
        let refuse = *self.refuse.lock().expect("refuse");
        if !refuse {
            self.started
                .lock()
                .expect("runs")
                .push((id.to_owned(), params.clone()));
        }
        Box::pin(std::future::ready(if refuse {
            Err("the queue is down".to_owned())
        } else {
            Ok(())
        }))
    }
}

struct World {
    db: PgPool,
    site: Arc<Site>,
    http: OutboundHttp,
    runs: Runs,
    keyring: Keyring,
}

impl World {
    async fn poll(&self) -> (usize, bool) {
        let deps = PollDeps {
            db: &self.db,
            http: None,
            feed_http: Some(&self.http),
            runs: Some(&self.runs),
            keyring: &self.keyring,
            google_client: None,
            workspace: "ws_feeds",
        };
        poll_workspace(&deps).await.expect("poll")
    }

    async fn sql(&self, statement: &'static str) {
        sqlx::raw_sql(statement)
            .execute(&self.db)
            .await
            .expect("statement");
    }

    async fn set_trigger(&self, trigger: Value) {
        sqlx::query("update workflows set triggers = $1")
            .bind(json!([trigger]))
            .execute(&self.db)
            .await
            .expect("trigger");
    }

    async fn rows(&self) -> Vec<Value> {
        sqlx::query_scalar("select to_jsonb(f) from workflow_feeds f")
            .fetch_all(&self.db)
            .await
            .expect("rows")
    }
}

fn pairs(expected: &[(&str, &str)]) -> Vec<(String, String)> {
    expected
        .iter()
        .map(|(id, change)| ((*id).to_owned(), (*change).to_owned()))
        .collect()
}

fn trigger(items: &str) -> Value {
    json!({ "id": "t1", "type": "feed", "isEnabled": true, "feedUrl": URL, "feedItems": items })
}

#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn a_feed_starts_a_run_per_piece_of_news() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let admin = PgPoolOptions::new()
        .max_connections(1)
        .connect(&url)
        .await
        .expect("tenant database");
    let schema = format!(
        "feeds_{}",
        weldsuite_kit::random_string(10, "abcdefghijklmnopqrstuvwxyz")
    );
    sqlx::query(sqlx::AssertSqlSafe(format!("create schema {schema}")))
        .execute(&admin)
        .await
        .expect("schema");
    for table in TABLES {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "create table {schema}.{table} (like public.{table} including all)"
        )))
        .execute(&admin)
        .await
        .expect("table");
    }
    let options = PgConnectOptions::from_str(&url)
        .expect("url")
        .options([("search_path", format!("{schema},public"))]);
    let db = PgPoolOptions::new()
        .max_connections(2)
        .connect_with(options)
        .await
        .expect("scoped pool");
    let site = Arc::new(Site::default());
    let world = World {
        db,
        http: OutboundHttp(Arc::clone(&site) as Arc<dyn DynOutboundHttp>),
        site,
        runs: Runs::default(),
        keyring: Keyring::default(),
    };
    world
        .sql(
            "insert into workflows (id, name, status, triggers, steps) \
             values ('wf_1', 'Suppliers', 'active', '[]', '[]')",
        )
        .await;
    world.set_trigger(trigger("new")).await;

    // The first check records what is there and starts nothing.
    world.site.has(&[("b", "two"), ("a", "one")]);
    assert_eq!(world.poll().await, (0, true));
    assert_eq!(world.runs.take(), []);
    let row = world.rows().await.remove(0);
    assert_eq!(row["seen"].as_object().expect("seen").len(), 2);
    assert_eq!(row["last_error"], Value::Null);

    // New items start a run each, oldest first; a changed one doesn't.
    world.site.has(&[
        ("d", "four"),
        ("c", "three"),
        ("b", "changed"),
        ("a", "one"),
    ]);
    assert_eq!(world.poll().await, (2, true));
    assert_eq!(world.runs.take(), pairs(&[("c", "new"), ("d", "new")]));
    assert_eq!(world.poll().await, (0, true));

    // Asked for changes too, a change starts one, once.
    world.set_trigger(trigger("new_and_updated")).await;
    assert_eq!(world.poll().await, (0, true));
    world.site.has(&[
        ("d", "resolved"),
        ("c", "three"),
        ("b", "changed"),
        ("a", "one"),
    ]);
    assert_eq!(world.poll().await, (1, true));
    assert_eq!(world.runs.take(), pairs(&[("d", "updated")]));
    assert_eq!(world.poll().await, (0, true));

    // A run that could not be started is tried again.
    world.site.has(&[("e", "five"), ("d", "resolved")]);
    *world.runs.refuse.lock().expect("refuse") = true;
    assert_eq!(world.poll().await, (0, true));
    *world.runs.refuse.lock().expect("refuse") = false;
    assert_eq!(world.poll().await, (1, true));
    assert_eq!(world.runs.take(), pairs(&[("e", "new")]));

    // "Nothing changed" is a good check.
    world.site.says(304, "");
    assert_eq!(world.poll().await, (0, true));
    assert_eq!(world.rows().await[0]["last_error"], Value::Null);

    // A site that is down keeps what was seen, and is left alone after a
    // second failure until its time has come.
    world.site.says(503, "");
    world.poll().await;
    world.poll().await;
    let row = world.rows().await.remove(0);
    assert_eq!(row["last_error"], "http_status:503");
    assert_eq!(row["failure_count"], 2);
    let asked = world.site.asked();
    world.poll().await;
    assert_eq!(world.site.asked(), asked);
    world
        .sql("update workflow_feeds set last_checked_at = last_checked_at - interval '1 day'")
        .await;
    world.site.has(&[("f", "six"), ("e", "five")]);
    assert_eq!(world.poll().await, (1, true));
    assert_eq!(world.runs.take(), pairs(&[("f", "new")]));
    assert_eq!(world.rows().await[0]["failure_count"], 0);

    // The row goes with its trigger; the next one starts from what is there.
    let mut other = trigger("new");
    other["id"] = json!("t2");
    world.set_trigger(other).await;
    assert_eq!(world.poll().await, (0, true));
    let rows = world.rows().await;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["trigger_id"], "t2");

    // A workspace without a feed isn't come back for.
    world
        .set_trigger(json!({ "id": "t2", "type": "manual", "isEnabled": true }))
        .await;
    assert_eq!(world.poll().await, (0, false));

    sqlx::query(sqlx::AssertSqlSafe(format!("drop schema {schema} cascade")))
        .execute(&admin)
        .await
        .expect("drop schema");
}
