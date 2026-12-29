//! The storage limit against the real master and tenant schemas (built from
//! the journaled migrations by `scripts/rust-test-db.ts`): what counts, that
//! the plan row decides the limit, and that uploads side by side, cancelled
//! or finished ones leave the count right.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` are
//! set; otherwise it returns early. A count covers a whole tenant database,
//! which the other tests write to as well, so each test here has copies of
//! the tables in a schema of its own.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::fmt::Write as _;
use std::sync::Arc;
use std::time::Duration;

use weldsuite_core_domain::storage_notice::LOOK_KIND;
use weldsuite_core_domain::storage_quota::{
    NewUpload, StorageContext, StorageFull, planned_storage_limit, release, reserve, settle,
    storage_limit, storage_usage, stored_kinds,
};
use weldsuite_db::due_index::read_due;
use weldsuite_db::{PgPool, master_pool};
use weldsuite_ports::{DynCache, MemoryCache};

const GB: i64 = 1024 * 1024 * 1024;

struct Workspace {
    id: String,
    master: PgPool,
    tenant: PgPool,
    cache: Arc<dyn DynCache>,
}

async fn exec(db: &PgPool, sql: &str) {
    sqlx::raw_sql(sqlx::AssertSqlSafe(sql))
        .execute(db)
        .await
        .unwrap_or_else(|error| panic!("{error}: {sql}"));
}

/// A workspace on a plan with these `limits`; `None` without test databases.
async fn workspace(
    name: &str,
    slug: &str,
    price: u32,
    seats: u32,
    limits: &str,
) -> Option<Workspace> {
    let (Ok(master_url), Ok(tenant_url)) = (
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
    ) else {
        eprintln!("WELDSUITE_TEST_MASTER_URL / _TENANT_URL not set; skipping");
        return None;
    };
    let master = master_pool(&master_url, 4).expect("master pool");
    let id = format!("ws_sq_{name}");
    exec(
        &master,
        &format!(
            r#"delete from user_workspaces where workspace_id = '{id}';
               delete from workspaces where id = '{id}';
               delete from plans where slug = '{slug}';
               insert into plans (id, name, slug, price_monthly, currency, sort_order, features)
                 values ('plan_sq_{name}', 'Quota', '{slug}', {price}, 'EUR', 90,
                         '{{"limits": {limits}}}');
               insert into workspaces (id, clerk_org_id, name, slug, plan_id, purchased_seats)
                 values ('{id}', 'org_sq_{name}', 'Quota', 'sq-{name}', 'plan_sq_{name}', {seats});"#
        ),
    )
    .await;

    let shared = master_pool(&tenant_url, 1).expect("tenant pool");
    let schema = format!("storage_quota_{name}");
    let mut ddl = format!("drop schema if exists {schema} cascade; create schema {schema};");
    for table in [
        "files",
        "project_files",
        "mail_messages",
        "mail_attachments",
        "chat_messages",
        "helpdesk_conversation_messages",
        "voip_calls",
        "documents",
        "hr_declarations",
        "social_media",
        "sign_documents",
        "form_response_files",
        "storefront_deployments",
        "pending_uploads",
    ] {
        write!(
            ddl,
            "create table {schema}.{table} (like public.{table} including all);"
        )
        .expect("text");
    }
    exec(&shared, &ddl).await;
    let join = if tenant_url.contains('?') { '&' } else { '?' };
    let own = format!("{tenant_url}{join}options=-csearch_path%3D{schema}%2Cpublic");
    Some(Workspace {
        id,
        master,
        tenant: master_pool(&own, 8).expect("tenant pool"),
        cache: Arc::new(MemoryCache::new()),
    })
}

impl Workspace {
    fn context(&self) -> StorageContext<'_> {
        StorageContext {
            master: &self.master,
            tenant: &self.tenant,
            cache: Some(&self.cache),
            workspace_id: &self.id,
        }
    }

    async fn upload(&self, key: &str, bytes: i64) -> Result<Option<String>, StorageFull> {
        let upload = NewUpload {
            key,
            file_name: "film.mp4",
            content_type: "video/mp4",
            user_id: "u_1",
            bytes: u64::try_from(bytes).expect("a size"),
            valid_for: Duration::from_hours(1),
        };
        reserve(self.context(), upload).await
    }

    /// The row a finished upload gets, `bytes` large.
    async fn file(&self, key: &str, bytes: i64) {
        exec(
            &self.tenant,
            &format!(
                "insert into files (id, file_name, mime_type, file_size, size_bytes, storage_path, file_key)
                 values ('fil_{key}', '{key}', 'video/mp4', {}, {}, '{key}', '{key}')",
                bytes.min(i64::from(i32::MAX)),
                if bytes > i64::from(i32::MAX) { bytes.to_string() } else { "null".to_owned() },
            ),
        )
        .await;
    }

    async fn message(&self, id: &str, body: &str, deleted: bool) {
        exec(
            &self.tenant,
            &format!(
                r#"insert into mail_messages (id, account_id, message_id, "from", "to", text_body, sent_date, deleted_at)
                   values ('{id}', 'acc_1', '<{id}>', '{{}}', '[]', '{body}', now(), {})"#,
                if deleted { "now()" } else { "null" },
            ),
        )
        .await;
    }

    async fn attachment(&self, id: &str, message: &str, key: &str, bytes: i64) {
        exec(
            &self.tenant,
            &format!(
                "insert into mail_attachments (id, message_id, file_name, size, storage_path)
                 values ('{id}', '{message}', 'a.pdf', {bytes}, '{key}')"
            ),
        )
        .await;
    }
}

#[tokio::test]
async fn mail_and_files_count_together_and_each_object_once() {
    let Some(ws) = workspace(
        "count",
        "sq-count",
        9,
        1,
        r#"{"fileStorageGbPerSeat": 100}"#,
    )
    .await
    else {
        return;
    };
    assert_eq!(
        storage_usage(ws.context())
            .await
            .expect("usage")
            .stored
            .total(),
        0
    );
    ws.file("small", 1_000).await;
    // Over what `file_size` holds: its exact size counts.
    ws.file("large", 5 * GB).await;
    // In the trash it is still stored.
    ws.file("trashed", 200).await;
    exec(
        &ws.tenant,
        "update files set deleted_at = now() where id = 'fil_trashed'",
    )
    .await;
    // The same object in a project, and one of the project's own.
    exec(
        &ws.tenant,
        "insert into project_files (id, project_id, file_name, original_name, mime_type, file_size, storage_path, file_key)
         values ('pf_1', 'p', 'a', 'a', 'x', 1000, 'small', 'small'),
                ('pf_2', 'p', 'b', 'b', 'x', 30, 'project', 'project')",
    )
    .await;
    exec(
        &ws.tenant,
        r#"insert into chat_messages (id, channel_id, author_id, author_name, content, has_attachments, attachments)
           values ('cm_1', 'c', 'u', 'U', '', true, '[{"url": "https://x/1", "fileSize": 4}, {"url": "https://x/2", "fileSize": "?"}]'),
                  ('cm_2', 'c', 'u', 'U', 'forwarded', true, '[{"url": "https://x/1", "fileSize": 4}]')"#,
    )
    .await;
    let usage = storage_usage(ws.context()).await.expect("usage");
    assert_eq!(usage.stored.files, 1_000 + 5 * GB + 200 + 30 + 4);
    assert_eq!(usage.stored.mail, 0);
    assert_eq!(usage.limit, Some(100 * GB));

    ws.message("m_1", "hello", false).await;
    let text = storage_usage(ws.context())
        .await
        .expect("usage")
        .stored
        .mail;
    assert!((5..100).contains(&text), "{text}");
    ws.attachment("a_1", "m_1", "pdf", 7_000).await;
    // Sent on with the same object, and mail that was deleted for good.
    ws.message("m_2", "", false).await;
    ws.attachment("a_2", "m_2", "pdf", 7_000).await;
    ws.message("m_3", "gone", true).await;
    ws.attachment("a_3", "m_3", "gone", 9_000_000).await;
    let mail = storage_usage(ws.context())
        .await
        .expect("usage")
        .stored
        .mail;
    assert!((7_000 + text..7_200).contains(&mail), "{mail}");
}

#[tokio::test]
async fn the_other_apps_files_count_too() {
    let Some(ws) = workspace("apps", "sq-apps", 9, 1, r#"{"fileStorageGbPerSeat": 1}"#).await
    else {
        return;
    };
    // Each app has a size of its own, so a sum shows which are in it. What was
    // deleted, and what another service keeps, doesn't count.
    for sql in [
        "insert into voip_calls (id, user_id, provider, direction, from_number, to_number, recording_storage_key, recording_file_size)
         values ('vc_1', 'u', 'p', 'inbound', '1', '2', 'rec', 1), ('vc_2', 'u', 'p', 'inbound', '1', '2', null, 5000)",
        r#"insert into helpdesk_conversation_messages (id, conversation_id, author_name, author_type, content, attachments, deleted_at)
           values ('hm_1', 'c', 'U', 'customer', '', '[{"url": "https://files.example.com/desk/ws/a", "contentType": "image/png", "filesize": 10},
                                                       {"url": "https://files.example.com/workspaces/org/helpdesk/b", "fileSize": 100},
                                                       {"url": "https://files.slack.com/c", "filesize": 5000}]', null),
                  ('hm_2', 'c', 'U', 'agent', 'the same file', '[{"url": "https://files.example.com/desk/ws/a", "filesize": 10}]', null),
                  ('hm_3', 'c', 'U', 'agent', '', '[{"url": "https://files.example.com/desk/ws/d", "filesize": 5000}]', now())"#,
        "insert into documents (id, type, file_name, file_key, file_size, deleted_at)
         values ('d_1', 'receipt', 'a', 'doc', 1000, null), ('d_2', 'receipt', 'b', 'doc2', 5000, now())",
        "insert into hr_declarations (id, employee_id, expense_date, category, description, amount, receipt_file_key, receipt_size)
         values ('dec_1', 'e', now(), 'travel', '', 1, 'receipt', 10000)",
        "insert into social_media (id, file_name, mime_type, file_size, media_type, storage_path, uploaded_by_user_id, deleted_at)
         values ('sm_1', 'a', 'video/mp4', 100000, 'video', 'social', 'u', null), ('sm_2', 'b', 'video/mp4', 5000, 'video', 'social2', 'u', now())",
        "insert into form_response_files (id, response_id, form_id, block_id, kind, storage_key, name, content_type, size_bytes)
         values ('ffl_1', 'r', 'f', 'b', 'upload', 'form', 'a', 'x', 1000000)",
        "insert into sign_documents (id, envelope_id, name, storage_key, size_bytes, page_count, page_sizes, sha256)
         values ('sd_1', 'e', 'a', 'sign', 10000000, 1, '[]', 'x')",
        "insert into storefront_deployments (id, site_id, channel_id, total_bytes, deleted_at)
         values ('sfd_1', 's', 'c', 100000000, null), ('sfd_2', 's', 'c', 5000, now())",
    ] {
        exec(&ws.tenant, sql).await;
    }
    let mut conn = ws.tenant.acquire().await.expect("connection");
    let kinds = stored_kinds(&mut conn).await.expect("kinds");
    assert_eq!(kinds.photos, 10);
    assert_eq!(kinds.videos, 100_000);
    assert_eq!(kinds.other, 111_011_101);
    assert_eq!(kinds.mail, 0);
}

#[tokio::test]
async fn an_upload_that_fills_a_workspace_up_has_it_looked_at() {
    let Some(ws) = workspace("look", "sq-look", 9, 1, r#"{"fileStorageGbPerSeat": 10}"#).await
    else {
        return;
    };
    exec(
        &ws.master,
        "delete from workspace_due_index where workspace_id = 'ws_sq_look'",
    )
    .await;
    let look = || read_due(&ws.master, LOOK_KIND, &ws.id);
    ws.upload("small", 7 * GB).await.expect("fits");
    assert_eq!(look().await.expect("reads"), None);
    ws.upload("large", 2 * GB).await.expect("fits");
    let row = look().await.expect("reads").expect("is looked at");
    ws.upload("last", 1).await.expect("fits");
    assert_eq!(look().await.expect("reads"), Some(row), "due already");
}

#[tokio::test]
async fn the_plan_row_decides_the_limit() {
    let Some(ws) = workspace("plan", "sq-plan", 24, 3, r#"{"fileStorageGbPerSeat": 2}"#).await
    else {
        return;
    };
    let limit = async || storage_limit(&ws.master, &ws.id).await.expect("limit");
    assert_eq!(limit().await, Some(6 * GB));
    let state = async |limits: &str| {
        let sql = format!(
            r#"update plans set features = '{{"limits": {limits}}}' where id = 'plan_sq_plan'"#
        );
        exec(&ws.master, &sql).await;
    };
    // A bigger plan works at once, without waiting for a cache.
    assert!(ws.upload("a", 7 * GB).await.is_err());
    state(r#"{"fileStorageGbPerSeat": 3}"#).await;
    assert!(ws.upload("a", 7 * GB).await.is_ok());
    // No limit stated, or `null`: nothing is refused, or even counted.
    for limits in ["{}", r#"{"fileStorageGbPerSeat": null}"#] {
        state(limits).await;
        assert_eq!(limit().await, None);
        assert_eq!(ws.upload("b", 9_000 * GB).await, Ok(None));
    }
}

#[tokio::test]
async fn a_planned_limit_counts_as_if_the_row_stated_it() {
    let Some(ws) = workspace("planned", "sq-planned", 9, 3, "{}").await else {
        return;
    };
    let limit = async |slug: &str| {
        let planned = [(slug.to_owned(), 250)].into();
        planned_storage_limit(&ws.master, &ws.id, &planned)
            .await
            .expect("limit")
    };
    let plan = Some("sq-planned".to_owned());
    assert_eq!(limit("sq-planned").await, (plan.clone(), Some(750 * GB)));
    // Another plan's number says nothing about this workspace.
    assert_eq!(limit("sq-other").await, (plan, None));
    assert_eq!(
        storage_limit(&ws.master, &ws.id).await.expect("limit"),
        None
    );
}

#[tokio::test]
async fn the_free_plan_for_private_people_is_for_one_person() {
    let Some(ws) = workspace(
        "free",
        "personal-free",
        0,
        6,
        r#"{"fileStorageGbPerSeat": 5}"#,
    )
    .await
    else {
        return;
    };
    for nr in 1..=6 {
        exec(
            &ws.master,
            &format!(
                "insert into users (id, email) values ('u_sq_{nr}', 'sq{nr}@example.com')
                   on conflict do nothing;
                 insert into user_workspaces (id, workspace_id, user_id)
                   values ('uw_sq_{nr}', '{}', 'u_sq_{nr}')",
                ws.id
            ),
        )
        .await;
    }
    let limit = storage_limit(&ws.master, &ws.id).await.expect("limit");
    assert_eq!(limit, Some(5 * GB));
}

#[tokio::test]
async fn a_trial_gets_the_plans_trial_storage_until_the_first_payment() {
    let limits = r#"{"fileStorageGbPerSeat": 125, "trialFileStorageGb": 50}"#;
    let Some(ws) = workspace("trial", "sq-trial", 1500, 2, limits).await else {
        return;
    };
    let id = &ws.id;
    let limit = async || storage_limit(&ws.master, id).await.expect("a limit");
    let status = async |status: &str| {
        exec(
            &ws.master,
            &format!("update workspaces set subscription_status = '{status}' where id = '{id}'"),
        )
        .await;
    };
    let payment = async |kind: &str, status: &str| {
        exec(
            &ws.master,
            &format!(
                "insert into billing_payments (id, workspace_id, provider, kind, amount, currency, status)
                 values ('bp_sq_{kind}', '{id}', 'mollie', '{kind}', 1500, 'EUR', '{status}')"
            ),
        )
        .await;
    };
    exec(
        &ws.master,
        &format!("delete from billing_payments where workspace_id = '{id}'"),
    )
    .await;

    // 50 GB for the workspace, not for each of its two seats.
    status("trialing").await;
    assert_eq!(limit().await, Some(50 * GB));
    ws.file("half", 50 * GB).await;
    let full = ws.upload("more", 1).await.expect_err("the trial is full");
    assert_eq!((full.used, full.limit), (50 * GB, 50 * GB));

    // The first charge failed: the plan runs on, still unpaid.
    payment("trial", "succeeded").await;
    payment("renewal", "failed").await;
    status("past_due").await;
    assert_eq!(limit().await, Some(50 * GB));

    // Paid: all of it, also when a later charge fails.
    payment("pay_link", "succeeded").await;
    assert_eq!(limit().await, Some(250 * GB));
    status("active").await;
    assert_eq!(limit().await, Some(250 * GB));
    ws.upload("more", 1).await.expect("room after the payment");

    // A plan that states no trial storage gives a trial all of it.
    let row = |limits: &str| {
        format!(
            r#"update plans set features = '{{"limits": {limits}}}' where id = 'plan_sq_trial'"#
        )
    };
    status("trialing").await;
    exec(&ws.master, &row(r#"{"fileStorageGbPerSeat": 125}"#)).await;
    assert_eq!(limit().await, Some(250 * GB));
    // Also under a plan without a limit, and never more than the plan has.
    exec(&ws.master, &row(r#"{"trialFileStorageGb": 50}"#)).await;
    assert_eq!(limit().await, Some(50 * GB));
    exec(
        &ws.master,
        &row(r#"{"fileStorageGbPerSeat": 10, "trialFileStorageGb": 50}"#),
    )
    .await;
    assert_eq!(limit().await, Some(20 * GB));
}

#[tokio::test]
async fn an_upload_is_refused_at_the_limit_and_fits_again_after_a_delete() {
    let Some(ws) = workspace("full", "sq-full", 9, 1, r#"{"fileStorageGbPerSeat": 1}"#).await
    else {
        return;
    };
    ws.file("old", GB - 100).await;
    // Mail fills the same storage.
    ws.message("m_1", "", false).await;
    ws.attachment("a_1", "m_1", "pdf", 40).await;
    let mail = storage_usage(ws.context())
        .await
        .expect("usage")
        .stored
        .mail;
    let left = 100 - mail;
    let full = ws.upload("one", left + 1).await.expect_err("full");
    assert_eq!(
        full,
        StorageFull {
            used: GB - left,
            limit: GB,
            upload: left + 1
        }
    );
    assert_eq!(full.details()["limitBytes"], GB);
    // Exactly full is allowed; then not one byte more.
    assert!(ws.upload("one", left).await.is_ok());
    assert!(ws.upload("two", 1).await.is_err());
    // Nothing was deleted to make room.
    let files: i64 = sqlx::query_scalar("select count(*) from files")
        .fetch_one(&ws.tenant)
        .await
        .expect("count");
    assert_eq!(files, 1);
    // A delete makes room at once, whatever was cached.
    exec(&ws.tenant, "delete from files").await;
    assert!(ws.upload("two", GB / 2).await.is_ok());
}

#[tokio::test]
async fn uploads_side_by_side_dont_pass_the_limit_together() {
    let Some(ws) = workspace("race", "sq-race", 9, 1, r#"{"fileStorageGbPerSeat": 1}"#).await
    else {
        return;
    };
    let ws = Arc::new(ws);
    let uploads: Vec<_> = (0..12)
        .map(|nr| {
            let ws = Arc::clone(&ws);
            tokio::spawn(async move { ws.upload(&format!("f{nr}"), GB / 4).await.is_ok() })
        })
        .collect();
    let mut fitted = 0;
    for upload in uploads {
        fitted += usize::from(upload.await.expect("upload"));
    }
    assert_eq!(fitted, 4);
}

#[tokio::test]
async fn a_reservation_ends_with_its_upload() {
    let Some(ws) = workspace("ends", "sq-ends", 9, 1, r#"{"fileStorageGbPerSeat": 1}"#).await
    else {
        return;
    };
    // Cancelled: its room is back.
    let first = ws.upload("one", GB).await.expect("fits").expect("reserved");
    assert!(ws.upload("two", 1).await.is_err());
    release(Some(&ws.cache), &first).await;
    let second = ws.upload("two", GB).await.expect("fits").expect("reserved");

    // Arrived: held until the file's row is there, then counted once.
    settle(&ws.tenant, &second).await;
    assert!(ws.upload("three", 1).await.is_err());
    ws.file("two", GB - 10).await;
    assert!(ws.upload("three", 11).await.is_err());
    assert!(ws.upload("three", 10).await.is_ok());

    // Sent in a chat message: counted with the message, not twice.
    exec(&ws.tenant, "delete from files; delete from pending_uploads").await;
    ws.upload("chat", GB / 2).await.expect("fits");
    exec(
        &ws.tenant,
        &format!(
            r#"insert into chat_messages (id, channel_id, author_id, author_name, content, has_attachments, attachments)
               values ('cm_e', 'c', 'u', 'U', '', true, '[{{"fileKey": "chat", "fileSize": {}}}]')"#,
            GB / 2
        ),
    )
    .await;
    assert!(ws.upload("beside", GB / 2).await.is_ok());
    exec(&ws.tenant, "delete from chat_messages").await;

    // Never finished: gone when its time is over.
    exec(&ws.tenant, "delete from files; update pending_uploads set expires_at = now() at time zone 'utc' - interval '1 second'").await;
    assert!(ws.upload("four", GB).await.is_ok());
}

/// Without the plan nothing can be decided, and an upload isn't lost to that.
#[tokio::test]
async fn an_unreadable_plan_refuses_nothing() {
    let Some(ws) = workspace("open", "sq-open", 9, 1, r#"{"fileStorageGbPerSeat": 0}"#).await
    else {
        return;
    };
    assert!(ws.upload("one", 1).await.is_err());
    ws.master.close().await;
    assert_eq!(ws.upload("one", 1).await, Ok(None));
}
