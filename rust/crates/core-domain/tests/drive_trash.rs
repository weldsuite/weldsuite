//! WeldDrive's timed purge against the real tenant schema (built from the
//! journaled migrations by `scripts/rust-test-db.ts`): a file trashed with
//! its folder goes with its objects once its term is over, and nothing that
//! is live, too young, WeldFlow's, or still referenced does.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use time::macros::datetime;
use weldsuite_core_domain::drive_trash::{next_due_at, purge_trash};
use weldsuite_core_domain::retention::{PurgeMode, PurgeOptions, TrashWindow, due_at};
use weldsuite_db::{PgPool, master_pool};
use weldsuite_ports::{DynFileStore, FileStore as _, MemoryFileStore, PutOptions};

/// Years nothing else in the test database is dated in.
const WINDOW: TrashWindow = TrashWindow {
    from: datetime!(2031-01-01 00:00),
    until: datetime!(2031-02-01 00:00),
};

fn options(mode: PurgeMode) -> PurgeOptions {
    PurgeOptions {
        window: WINDOW,
        mode,
        max_batches: 10,
    }
}

async fn seed(db: &PgPool) {
    sqlx::raw_sql(
        r"delete from files where id like 'file_dt_%';
          update folders set parent_id = null where id like 'fold_dt_%';
          delete from folders where id like 'fold_dt_%';
          insert into folders (id, name, parent_id, deleted_at) values
            ('fold_dt_top', 'Top', null, '2031-01-10'),
            ('fold_dt_sub', 'Sub', 'fold_dt_top', '2031-01-10'),
            ('fold_dt_kept', 'Holds a live file', null, '2031-01-10'),
            ('fold_dt_young', 'Young', null, '2031-02-10');
          insert into files (id, file_name, mime_type, file_size, storage_path, folder_id, entity_type, deleted_at) values
            ('file_dt_sub', 'a.pdf', 'application/pdf', 1, 'workspaces/ws_dt/drive/sub.pdf', 'fold_dt_sub', null, '2031-01-10'),
            ('file_dt_twin', 'b.pdf', 'application/pdf', 1, 'workspaces/ws_dt/drive/shared.pdf', 'fold_dt_top', null, '2031-01-10'),
            ('file_dt_live', 'c.pdf', 'application/pdf', 1, 'workspaces/ws_dt/drive/shared.pdf', 'fold_dt_kept', null, null),
            ('file_dt_young', 'd.pdf', 'application/pdf', 1, 'workspaces/ws_dt/drive/young.pdf', null, null, '2031-02-10'),
            ('file_dt_task', 'e.pdf', 'application/pdf', 1, 'workspaces/ws_dt/drive/task.pdf', null, 'task', '2031-01-10');",
    )
    .execute(db)
    .await
    .expect("seed");
}

async fn ids(db: &PgPool, sql: &'static str) -> Vec<String> {
    sqlx::query_scalar(sql).fetch_all(db).await.expect("ids")
}

#[tokio::test]
async fn a_file_trashed_with_its_folder_goes_when_its_term_is_over() {
    let Ok(tenant_url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = master_pool(&tenant_url, 2).expect("tenant pool");
    seed(&db).await;
    let (private, public) = (
        Arc::new(MemoryFileStore::default()),
        Arc::new(MemoryFileStore::default()),
    );
    for name in ["sub", "shared", "young", "task"] {
        let key = format!("workspaces/ws_dt/drive/{name}.pdf");
        private
            .put(&key, b"pdf".to_vec(), &PutOptions::default())
            .await
            .expect("put");
    }
    // One from before the private bucket.
    public
        .put(
            "workspaces/ws_dt/drive/sub.pdf",
            b"old!".to_vec(),
            &PutOptions::default(),
        )
        .await
        .expect("put");
    let stores: Vec<Arc<dyn DynFileStore>> = vec![private.clone(), public.clone()];

    // Counting says what goes, and touches nothing.
    let counted = purge_trash(&db, None, &stores, options(PurgeMode::Count))
        .await
        .expect("counted");
    assert_eq!((counted.files, counted.objects, counted.bytes), (2, 2, 7));
    assert_eq!(private.keys().len(), 4);
    assert_eq!(
        ids(&db, "select id from files where id like 'file_dt_%'")
            .await
            .len(),
        5
    );

    let purged = purge_trash(&db, None, &stores, options(PurgeMode::Delete))
        .await
        .expect("purged");
    assert_eq!((purged.files, purged.folders), (2, 2));
    // The live file's object stays, though a purged row named it too.
    assert_eq!(
        private.keys(),
        [
            "workspaces/ws_dt/drive/shared.pdf",
            "workspaces/ws_dt/drive/task.pdf",
            "workspaces/ws_dt/drive/young.pdf"
        ]
    );
    assert_eq!(public.keys(), Vec::<String>::new());
    assert_eq!(
        ids(
            &db,
            "select id from files where id like 'file_dt_%' order by id"
        )
        .await,
        ["file_dt_live", "file_dt_task", "file_dt_young"]
    );
    // The folder with the live file in it stays, in the trash.
    assert_eq!(
        ids(
            &db,
            "select id from folders where id like 'fold_dt_%' order by id"
        )
        .await,
        ["fold_dt_kept", "fold_dt_young"]
    );

    let next = next_due_at(&db)
        .await
        .expect("due")
        .expect("something left");
    assert!(next <= due_at(datetime!(2031-02-10 00:00)));
}
