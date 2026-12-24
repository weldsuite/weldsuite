//! What an audit log stream sends about `WeldDrive` files, from a Duo or
//! Family and from a business workspace: a collector gets no name of a
//! family member's private file.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.
//! Every row here has an `_asp_` id and is removed before and after.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::{Arc, Mutex, PoisonError};

use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use time::OffsetDateTime;
use weldsuite_db::{Keyring, PERSONAL_APPLICATION_NAME, PgPool};
use weldsuite_ports::BoxFuture;
use weldsuite_subscribers::audit_streams::{
    AuditStreamSender, FlushOptions, StreamAnswer, StreamCall, StreamFailure, StreamTransport,
    flush_audit_log_streams,
};

const URL: &str = "https://asp.example.com/collect";

const CLEANUP: &str = "
    delete from audit_log_streams where id like 'als\\_asp\\_%';
    delete from audit_logs where id like 'al\\_asp\\_%';
    delete from files where id like 'fil\\_asp\\_%';
";

/// A stream that starts in a year no other test writes in.
const SEED: &str = r#"
    insert into files (id, file_name, mime_type, file_size, storage_path, uploaded_by_id, general_access) values
        ('fil_asp_private', 'zebra.txt', 'text/plain', 1, 'x', 'u_asp_kim', 'restricted'),
        ('fil_asp_open', 'giraffe.txt', 'text/plain', 1, 'x', 'u_asp_kim', 'workspace_view');
    insert into audit_logs
        (id, created_at, entity_type, entity_id, action, description, changes, performed_by, performed_by_name) values
        ('al_asp_1', '2091-01-01 10:00:00', 'file', 'fil_asp_private', 'created', '''zebra.txt'' was created by Kim', '{"fileName":{"to":"zebra"}}', 'u_asp_kim', 'Kim'),
        ('al_asp_2', '2091-01-01 10:00:01', 'file', 'fil_asp_open', 'created', '''giraffe.txt'' was created by Kim', null, 'u_asp_kim', 'Kim');
    insert into audit_log_streams (id, name, type, url, cursor_created_at) values
        ('als_asp_1', 'SIEM', 'http', 'https://asp.example.com/collect', '2091-01-01 00:00:00');
"#;

#[derive(Default)]
struct Recorded(Mutex<String>);

impl StreamTransport for Recorded {
    fn post<'a>(
        &'a self,
        call: StreamCall<'a>,
    ) -> BoxFuture<'a, Result<StreamAnswer, StreamFailure>> {
        // The test database may hold other streams.
        if call.url == URL {
            self.0
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .push_str(call.body);
        }
        Box::pin(std::future::ready(Ok(StreamAnswer {
            status: 200,
            text: String::new(),
        })))
    }
}

/// What the stream sends from `db`.
async fn sent(db: &PgPool) -> String {
    sqlx::raw_sql(CLEANUP).execute(db).await.expect("cleanup");
    sqlx::raw_sql(SEED).execute(db).await.expect("seed");
    let transport = Arc::new(Recorded::default());
    let sender = AuditStreamSender::with_transport(transport.clone(), false);
    let keyring = Keyring { v1: None, v2: None };
    let options = FlushOptions {
        keyring: &keyring,
        workspace_id: Some("ws_asp"),
        // 2091-01-01 11:00 UTC
        now: OffsetDateTime::from_unix_timestamp(3_818_487_600).expect("an instant"),
    };
    flush_audit_log_streams(db, &sender, &options).await;
    sqlx::raw_sql(CLEANUP).execute(db).await.expect("cleanup");
    let body = transport.0.lock().unwrap_or_else(PoisonError::into_inner);
    body.clone()
}

#[tokio::test]
async fn a_collector_gets_no_private_file_names_from_a_family() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return;
    };
    let options: PgConnectOptions = url.parse().expect("url");
    let pool = |options| {
        PgPoolOptions::new()
            .max_connections(2)
            .connect_lazy_with(options)
    };
    let family = sent(&pool(
        options.clone().application_name(PERSONAL_APPLICATION_NAME),
    ))
    .await;
    assert!(family.contains("File was created by Kim"), "{family}");
    assert!(!family.contains("zebra"), "{family}");
    assert!(family.contains("giraffe.txt"), "{family}");

    let business = sent(&pool(options)).await;
    assert!(business.contains("'zebra.txt' was created"), "{business}");
    assert!(business.contains("fileName"), "{business}");
}
