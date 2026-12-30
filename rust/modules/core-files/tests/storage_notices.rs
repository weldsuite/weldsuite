//! The storage job against the real schemas: who is told what and when, on a
//! plan for private people and on one for work, and that new mail waits only
//! while there is no space.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` are
//! set; otherwise it returns early. The sizes cover a whole tenant database,
//! so each test has copies of the tables in a schema of its own.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use time::{Duration, OffsetDateTime};
use tokio::sync::{Mutex, MutexGuard};
use weldsuite_core_domain::storage_quota::{NewUpload, StorageContext, reserve};
use weldsuite_core_files::{StorageNotices, mail_deferred};
use weldsuite_db::due_index::read_due;
use weldsuite_db::{PgPool, master_pool};
use weldsuite_notifications::Notifier;
use weldsuite_ports::{DynCache, DynSystemMail, MemoryCache, RecordingSystemMail};

const GB: i64 = 1024 * 1024 * 1024;

async fn exec(db: &PgPool, sql: &str) {
    sqlx::raw_sql(sqlx::AssertSqlSafe(sql))
        .execute(db)
        .await
        .unwrap_or_else(|error| panic!("{error}: {sql}"));
}

/// A run looks at every workspace that is due, the other tests' too, so one
/// test runs at a time.
static ONE_AT_A_TIME: Mutex<()> = Mutex::const_new(());

struct Setup {
    _turn: MutexGuard<'static, ()>,
    id: String,
    master: PgPool,
    tenant: PgPool,
    mail: Arc<RecordingSystemMail>,
    now: OffsetDateTime,
}

/// A workspace with 10 GB on a plan for `audience`, with a Dutch owner and an
/// English member; `None` without test databases.
async fn setup(name: &str, audience: &str, mail: RecordingSystemMail) -> Option<Setup> {
    let (Ok(master_url), Ok(tenant_url)) = (
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
    ) else {
        eprintln!("WELDSUITE_TEST_MASTER_URL / _TENANT_URL not set; skipping");
        return None;
    };
    let turn = ONE_AT_A_TIME.lock().await;
    let master = master_pool(&master_url, 2).expect("master pool");
    let id = format!("ws_sn_{name}");
    exec(
        &master,
        &format!(
            r#"delete from workspace_due_index where workspace_id = '{id}';
               delete from workspaces where id = '{id}';
               delete from plans where id = 'plan_sn_{name}';
               insert into plans (id, name, slug, price_monthly, currency, sort_order, features)
                 values ('plan_sn_{name}', 'Notices', 'sn-{name}', 5, 'EUR', 90,
                         '{{"audience": "{audience}", "flatPrice": true,
                            "limits": {{"fileStorageGbPerSeat": 10}}}}');
               insert into workspaces (id, clerk_org_id, name, slug, plan_id, purchased_seats)
                 values ('{id}', 'org_sn_{name}', 'De Vries', 'sn-{name}', 'plan_sn_{name}', 1);"#
        ),
    )
    .await;
    let shared = master_pool(&tenant_url, 1).expect("tenant pool");
    let schema = format!("storage_notices_{name}");
    exec(
        &shared,
        &format!(
            r"drop schema if exists {schema} cascade;
              create schema {schema};
              do $$ declare t text; begin
                foreach t in array array['files', 'project_files', 'mail_messages',
                    'mail_attachments', 'chat_messages', 'helpdesk_conversation_messages', 'voip_calls',
                    'documents', 'hr_declarations', 'social_media', 'sign_documents',
                    'form_response_files', 'storefront_deployments', 'pending_uploads', 'workspace_members',
                    'workspace_settings', 'user_preferences', 'notifications',
                    'notification_preferences'] loop
                  execute format('create table {schema}.%I (like public.%I including all)', t, t);
                end loop;
              end $$;
              insert into {schema}.workspace_members (id, user_id, email, name, role, status) values
                ('wm_1', 'u_1', 'sanne@example.com', 'Sanne', 'OWNER', 'ACTIVE'),
                ('wm_2', 'u_2', 'tom@example.com', 'Tom', 'MEMBER', 'ACTIVE'),
                ('wm_3', 'u_3', 'gone@example.com', 'Gone', 'MEMBER', 'INACTIVE');
              insert into {schema}.user_preferences (id, user_id, language)
                values ('up_1', 'u_1', 'nl'), ('up_2', 'u_2', 'en');"
        ),
    )
    .await;
    let join = if tenant_url.contains('?') { '&' } else { '?' };
    let own = format!("{tenant_url}{join}options=-csearch_path%3D{schema}%2Cpublic");
    Some(Setup {
        _turn: turn,
        id,
        master,
        tenant: master_pool(&own, 4).expect("tenant pool"),
        mail: Arc::new(mail),
        now: OffsetDateTime::now_utc(),
    })
}

impl Setup {
    /// Puts photos and other files in use, in tenths of a GB.
    async fn store(&self, photos: i64, other: i64) {
        exec(
            &self.tenant,
            &format!(
                "delete from files;
                 insert into files (id, file_name, mime_type, file_size, size_bytes, storage_path)
                   values ('f_1', 'a.jpg', 'image/jpeg', 0, {photos}, 'a'),
                          ('f_2', 'b.pdf', 'application/pdf', 0, {other}, 'b');",
                photos = photos * GB / 10 + 1,
                other = other * GB / 10 + 1,
            ),
        )
        .await;
    }

    /// Runs the job `after` from the start, with this workspace's look due.
    async fn run(&mut self, after: Duration) {
        exec(
            &self.master,
            &format!(
                "update workspace_due_index set next_due_at = 'epoch'
                  where kind = 'storage_look' and workspace_id = '{}'",
                self.id
            ),
        )
        .await;
        let (own, tenant) = (self.id.clone(), self.tenant.clone());
        let job = StorageNotices {
            master: self.master.clone(),
            // The other tests' workspaces share the master database.
            tenants: Arc::new(move |id: String| {
                let found = (id == own).then(|| tenant.clone());
                Box::pin(async move { found.ok_or_else(|| "another test's".to_owned()) })
            }),
            notifier: Notifier::default(),
            mail: Some(Arc::clone(&self.mail) as Arc<dyn DynSystemMail>),
            app_url: Some("https://app.example.com".to_owned()),
        };
        job.run(self.now + after).await.expect("runs");
    }

    /// The subjects sent since the last call.
    fn subjects(&self) -> Vec<String> {
        let mut subjects: Vec<String> = self
            .mail
            .sent()
            .iter()
            .map(|mail| mail.subject.clone())
            .collect();
        subjects.sort();
        self.mail.clear();
        subjects
    }

    /// The notification titles of `user`, the oldest first.
    async fn told(&self, user: &str) -> Vec<String> {
        sqlx::query_scalar("select title from notifications where user_id = $1 order by created_at")
            .bind(user)
            .fetch_all(&self.tenant)
            .await
            .expect("notifications")
    }

    async fn deferred(&self, cache: Option<&Arc<dyn DynCache>>) -> bool {
        let tenant = self.tenant.clone();
        mail_deferred(&self.master, cache, &self.id, || async move { Ok(tenant) })
            .await
            .expect("tells")
    }
}

#[tokio::test]
async fn members_are_told_once_at_80_and_once_at_95_percent() {
    let Some(mut ws) = setup("told", "personal", RecordingSystemMail::new()).await else {
        return;
    };
    ws.store(50, 10).await;
    ws.run(Duration::ZERO).await;
    assert_eq!(ws.subjects(), Vec::<String>::new());

    ws.store(70, 11).await;
    ws.run(Duration::hours(1)).await;
    assert_eq!(
        ws.subjects(),
        [
            "Je opslag raakt vol: 8,1 GB van 10 GB gebruikt",
            "Your storage is filling up: 8.1 GB of 10 GB used",
        ]
    );
    ws.run(Duration::hours(2)).await;
    assert_eq!(ws.subjects(), Vec::<String>::new());

    ws.store(75, 21).await;
    ws.run(Duration::hours(3)).await;
    let sent = ws.mail.sent();
    let english = sent
        .iter()
        .find(|mail| mail.subject == "Your storage is almost full: 9.6 GB of 10 GB used")
        .expect("the second email");
    let text = english.text.clone();
    let photos = text.find("7.5 GB").expect("photos");
    assert!(photos < text.find("2.1 GB").expect("other files"), "{text}");
    assert!(
        text.contains("https://app.example.com/w/org_sn_told/welddrive"),
        "{text}"
    );
    assert_eq!(ws.subjects().len(), 2);
    ws.run(Duration::hours(4)).await;
    assert_eq!(ws.subjects(), Vec::<String>::new());

    assert_eq!(
        ws.told("u_1").await,
        ["Je opslag raakt vol", "Je opslag is bijna vol"]
    );
    assert_eq!(ws.told("u_3").await, Vec::<String>::new());
    assert!(!ws.deferred(None).await);
}

#[tokio::test]
async fn an_email_that_could_not_be_sent_is_tried_again() {
    let Some(mut ws) = setup("again", "personal", RecordingSystemMail::failing()).await else {
        return;
    };
    ws.store(80, 5).await;
    ws.run(Duration::ZERO).await;
    assert_eq!(ws.told("u_1").await, Vec::<String>::new());

    ws.mail = Arc::new(RecordingSystemMail::new());
    ws.run(Duration::hours(1)).await;
    assert_eq!(ws.subjects().len(), 2);
    assert_eq!(ws.told("u_1").await.len(), 1);
}

#[tokio::test]
async fn new_mail_waits_past_110_percent_until_there_is_space() {
    let Some(mut ws) = setup("over", "personal", RecordingSystemMail::new()).await else {
        return;
    };
    ws.store(100, 9).await;
    ws.run(Duration::ZERO).await;
    assert!(!ws.deferred(None).await);

    ws.store(100, 10).await;
    ws.run(Duration::hours(1)).await;
    let cache: Arc<dyn DynCache> = Arc::new(MemoryCache::new());
    assert!(ws.deferred(Some(&cache)).await);
    assert_eq!(
        ws.told("u_2").await,
        ["Your storage is almost full", "New mail is on hold"]
    );

    ws.store(90, 5).await;
    assert!(!ws.deferred(None).await, "there is space again");
    let row = read_due(&ws.master, "storage_mail_deferred", &ws.id)
        .await
        .expect("reads");
    assert_eq!(row, None);
}

#[tokio::test]
async fn new_mail_waits_after_thirty_full_days() {
    let Some(mut ws) = setup("days", "personal", RecordingSystemMail::new()).await else {
        return;
    };
    ws.store(100, 1).await;
    ws.run(Duration::ZERO).await;
    ws.run(Duration::days(29)).await;
    assert!(!ws.deferred(None).await);
    ws.run(Duration::days(30)).await;
    assert!(ws.deferred(None).await);

    // On a plan for work now: mail arrives, and with space nothing is left.
    exec(
        &ws.master,
        "update plans set features = '{\"limits\": {\"fileStorageGbPerSeat\": 10}}'
          where id = 'plan_sn_days'",
    )
    .await;
    ws.run(Duration::days(31)).await;
    assert!(!ws.deferred(None).await);
    ws.store(50, 1).await;
    ws.run(Duration::days(32)).await;
    let left: i64 =
        sqlx::query_scalar("select count(*) from workspace_due_index where workspace_id = $1")
            .bind(&ws.id)
            .fetch_one(&ws.master)
            .await
            .expect("counts");
    assert_eq!(left, 0);
}

#[tokio::test]
async fn the_owner_of_a_workspace_for_work_is_told_and_its_mail_arrives() {
    let Some(mut ws) = setup("work", "business", RecordingSystemMail::new()).await else {
        return;
    };
    // Nobody looks at it until an upload fills it up.
    ws.store(80, 5).await;
    ws.run(Duration::ZERO).await;
    assert_eq!(ws.subjects(), Vec::<String>::new());

    let look = || read_due(&ws.master, "storage_look", &ws.id);
    assert_eq!(look().await.expect("reads"), None);
    let upload = NewUpload {
        key: "c",
        file_name: "c.pdf",
        content_type: "application/pdf",
        user_id: "u_2",
        bytes: 1,
        valid_for: std::time::Duration::from_mins(1),
    };
    let context = StorageContext {
        master: &ws.master,
        tenant: &ws.tenant,
        cache: None,
        workspace_id: &ws.id,
    };
    reserve(context, upload).await.expect("fits");
    ws.run(Duration::hours(1)).await;
    let sent = ws.mail.sent();
    let [mail] = sent.as_slice() else {
        panic!("only the owner: {sent:?}");
    };
    assert_eq!(
        mail.subject,
        "Je opslag raakt vol: 8,5 GB van 10 GB gebruikt"
    );
    assert!(
        mail.text
            .contains("https://app.example.com/w/org_sn_work/settings/billing"),
        "{}",
        mail.text
    );
    ws.mail.clear();
    assert_eq!(ws.told("u_1").await, ["Je opslag raakt vol"]);
    assert_eq!(ws.told("u_2").await, Vec::<String>::new());

    ws.store(100, 50).await;
    ws.run(Duration::hours(2)).await;
    assert_eq!(ws.subjects().len(), 1);
    ws.run(Duration::days(40)).await;
    assert_eq!(ws.subjects(), Vec::<String>::new());
    assert!(!ws.deferred(None).await);

    // With space again it is let go.
    ws.store(50, 1).await;
    ws.run(Duration::days(41)).await;
    let look = read_due(&ws.master, "storage_look", &ws.id).await;
    assert_eq!(look.expect("reads"), None);
}

#[tokio::test]
async fn work_is_told_of_an_upload_that_takes_longer_than_a_run() {
    let Some(mut ws) = setup("slow", "business", RecordingSystemMail::new()).await else {
        return;
    };
    ws.store(70, 1).await;
    let context = StorageContext {
        master: &ws.master,
        tenant: &ws.tenant,
        cache: None,
        workspace_id: &ws.id,
    };
    let upload = NewUpload {
        key: "b",
        file_name: "b.pdf",
        content_type: "application/pdf",
        user_id: "u_2",
        bytes: u64::try_from(GB * 3 / 2).expect("a size"),
        valid_for: std::time::Duration::from_hours(24),
    };
    reserve(context, upload).await.expect("fits");
    ws.run(Duration::hours(1)).await;
    assert_eq!(ws.subjects(), Vec::<String>::new(), "still arriving");

    ws.store(70, 15).await;
    ws.run(Duration::hours(2)).await;
    assert_eq!(ws.subjects().len(), 1);
}
