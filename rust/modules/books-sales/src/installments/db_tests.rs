//! Installments against a database (`WELDSUITE_TEST_TENANT_URL`; each test
//! returns early without it).

#![allow(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    clippy::too_many_lines,
    reason = "test fixtures are written in SQL; each test is one scenario read top to bottom"
)]

use axum::extract::{Path, State};
use serde_json::{Value, json};
use sqlx::PgPool;
use time::Date;
use time::macros::date;
use weldsuite_books_domain::http::Caller;
use weldsuite_legal_entities::EntityScopeCondition;

use super::{
    Blocked, Input, InstallmentDrafts, NotDrafted, SYSTEM_USER, add, change, draft,
    draft_due_installments, rows, schedule, write_price,
};
use crate::body::{InvoiceInput, LineInput};
use crate::invoices::write::{remove, update_with_links};
use crate::test_support::{WORKSPACE, World, answer, answer_of, customer, entity, fresh};

/// Runs of the daily sweep see every installment in the shared database, so
/// the tests that run it take turns.
static SWEEP: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

const TODAY: Date = date!(2026 - 12 - 27);

struct Fixture {
    world: World,
    entity: String,
    project: String,
    manager: String,
}

impl Fixture {
    async fn new(with_customer: bool) -> Option<Self> {
        let world = World::new()?;
        let entity = entity(&world.db, "Acme B.V.", "nl-NL", None).await;
        let party = match with_customer {
            true => Some(customer(&world.db, "Alfa BV", false).await),
            false => None,
        };
        let project = fresh("prj");
        let manager = fresh("user");
        sqlx::query(
            r#"insert into projects (id, created_at, updated_at, name, counterparty_id, project_manager_id, settings)
               values ($1, now(), now(), 'Website', $2, $3, '{"finance": {"kept": true}}')"#,
        )
        .bind(&project)
        .bind(party)
        .bind(&manager)
        .execute(&world.db)
        .await
        .unwrap();
        Some(Self {
            world,
            entity,
            project,
            manager,
        })
    }

    fn caller(&self) -> Caller {
        self.world.caller(&self.entity)
    }

    fn system(&self) -> Caller {
        Caller::in_process(
            self.world.db.clone(),
            WORKSPACE,
            WORKSPACE,
            SYSTEM_USER,
            "",
            None,
        )
    }

    async fn add(&self, input: Input) -> rows::Model {
        add(&self.caller(), &self.world.state, &self.project, input)
            .await
            .unwrap()
    }

    async fn sweep(&self, milestone: Option<&str>) -> InstallmentDrafts {
        draft_due_installments(&self.system(), &self.world.state, TODAY, milestone)
            .await
            .unwrap()
    }

    async fn schedule(&self) -> Value {
        let scope = EntityScopeCondition::In {
            ids: vec![self.entity.clone()],
            include_unassigned: false,
        };
        let (status, body) = answer(schedule(&self.caller(), &scope, &self.project).await).await;
        assert_eq!(status, 200);
        body["data"].clone()
    }

    async fn milestone(&self, status: &str) -> String {
        let id = fresh("ms");
        sqlx::query(
            "insert into milestones (id, project_id, name, due_date, status) values ($1, $2, 'Launch', '2027-03-01', $3)",
        )
        .bind(&id)
        .bind(&self.project)
        .bind(status)
        .execute(&self.world.db)
        .await
        .unwrap();
        id
    }

    async fn notices(&self) -> Vec<(String, String)> {
        sqlx::query_as(
            "select notification_type, title from notifications where user_id = $1 order by created_at",
        )
        .bind(&self.manager)
        .fetch_all(&self.world.db)
        .await
        .unwrap()
    }

    /// The database is shared: other tests clear `projects`, and a later
    /// sweep would find what this one left.
    async fn clean(&self) {
        for sql in [
            "delete from project_installments where project_id = $1",
            "delete from milestones where project_id = $1",
        ] {
            sqlx::query(sql)
                .bind(&self.project)
                .execute(&self.world.db)
                .await
                .unwrap();
        }
    }
}

fn on(name: &str, amount: Option<i64>, percentage: Option<i64>, day: Date) -> Input {
    Input {
        name: name.to_owned(),
        amount,
        percentage,
        due_on: Some(day),
        milestone_id: None,
    }
}

fn at(name: &str, amount: i64, milestone: &str) -> Input {
    Input {
        name: name.to_owned(),
        amount: Some(amount),
        percentage: None,
        due_on: None,
        milestone_id: Some(milestone.to_owned()),
    }
}

async fn line_total(db: &PgPool, invoice: &str) -> Vec<(String, String, Option<String>)> {
    sqlx::query_as(
        "select description, line_total::text, project_id from invoice_items where invoice_id = $1 and deleted_at is null",
    )
    .bind(invoice)
    .fetch_all(db)
    .await
    .unwrap()
}

#[tokio::test]
async fn a_due_installment_becomes_one_draft_and_its_manager_hears_of_it() {
    let Some(f) = Fixture::new(true).await else {
        return;
    };
    let _turn = SWEEP.lock().await;
    write_price(&f.caller(), &f.world.state, &f.project, Some(1_000_000))
        .await
        .unwrap();
    let start = f.add(on("Start", None, Some(3_000), TODAY)).await;
    f.add(on("End", None, Some(7_000), date!(2027 - 06 - 01)))
        .await;

    assert_eq!(f.sweep(None).await.failed, 0);
    let listed = f.schedule().await;
    assert_eq!(listed["price"], "10000.00");
    let [first, second] = listed["installments"].as_array().unwrap().as_slice() else {
        panic!("{listed}");
    };
    assert_eq!(first["status"], "invoiced");
    assert_eq!(first["total"], "3000.00");
    assert_eq!(first["invoice"]["status"], "draft");
    assert_eq!(second["status"], "planned");
    assert_eq!(second["total"], "7000.00");
    let invoice = first["invoice"]["id"].as_str().unwrap().to_owned();
    assert_eq!(
        line_total(&f.world.db, &invoice).await,
        [(
            "Website · Start".to_owned(),
            "3000.00".to_owned(),
            Some(f.project.clone())
        )]
    );
    let notices = f.notices().await;
    assert_eq!(notices.len(), 1);
    assert_eq!(notices[0].0, "installment_ready");

    // The price's write kept the project's other settings.
    let settings: Value = sqlx::query_scalar("select settings from projects where id = $1")
        .bind(&f.project)
        .fetch_one(&f.world.db)
        .await
        .unwrap();
    assert_eq!(settings["finance"]["kept"], true);

    // It can't be drafted again or changed while it is on an invoice.
    f.sweep(None).await;
    assert_eq!(f.notices().await.len(), 1);
    let stored = |id: String| {
        let db = f.world.db.clone();
        async move {
            use sea_orm::EntityTrait;
            rows::Entity::find_by_id(id)
                .one(&weldsuite_db::orm(&db))
                .await
                .unwrap()
                .unwrap()
        }
    };
    let row = stored(start.id.clone()).await;
    let refused = change(
        &f.caller(),
        &f.world.state,
        row,
        on("Start", Some(1), None, TODAY),
    )
    .await;
    assert_eq!(refused.unwrap_err().respond("").status(), 409);

    // Two requests that both read it as open: the second one gets nothing.
    let stale = draft(&f.caller(), &f.world.state, &start).await;
    let Err(NotDrafted::Failed(error)) = stale else {
        panic!("a second invoice was made");
    };
    assert_eq!(
        weldsuite_books_domain::http::Refusal::from(error)
            .respond("")
            .status(),
        409
    );

    // An edited line keeps it; deleting the draft frees it, for a person only.
    let line: String = sqlx::query_scalar(
        "select id from invoice_items where invoice_id = $1 and deleted_at is null",
    )
    .bind(&invoice)
    .fetch_one(&f.world.db)
    .await
    .unwrap();
    update_with_links(
        &f.caller(),
        &f.world.state,
        &invoice,
        InvoiceInput {
            items: Some(vec![LineInput {
                id: Some(line),
                description: "First installment".to_owned(),
                quantity: "1".to_owned(),
                unit_price: "2900.00".to_owned(),
                discount_percent: "0".to_owned(),
                ..LineInput::default()
            }]),
            ..InvoiceInput::default()
        },
        None,
    )
    .await
    .unwrap();
    let row = stored(start.id.clone()).await;
    assert_eq!(row.invoice_id.as_deref(), Some(invoice.as_str()));
    let gone = remove(
        f.caller(),
        State(f.world.state.clone()),
        Path(invoice.clone()),
    )
    .await;
    assert_eq!(answer_of(gone).await.0, 200);
    f.sweep(None).await;
    let row = stored(start.id.clone()).await;
    assert_eq!(row.invoice_id, None);
    assert_eq!(f.schedule().await["installments"][0]["status"], "due");
    let again = draft(&f.caller(), &f.world.state, &row).await.unwrap();
    assert_ne!(again["id"], json!(invoice));
    f.clean().await;
}

#[tokio::test]
async fn a_milestone_makes_its_installment_due_only_when_completed() {
    let Some(f) = Fixture::new(true).await else {
        return;
    };
    let _turn = SWEEP.lock().await;
    let milestone = f.milestone("pending").await;
    f.add(at("Launch", 500_000, &milestone)).await;
    assert_eq!(
        f.sweep(Some(&milestone)).await,
        InstallmentDrafts::default()
    );
    f.sweep(None).await;
    let listed = f.schedule().await;
    assert_eq!(listed["installments"][0]["status"], "planned");
    assert_eq!(listed["installments"][0]["milestone"]["name"], "Launch");

    sqlx::query("update milestones set status = 'completed' where id = $1")
        .bind(&milestone)
        .execute(&f.world.db)
        .await
        .unwrap();
    assert_eq!(f.sweep(Some(&milestone)).await.drafted, 1);
    // A redelivered event drafts nothing more.
    assert_eq!(
        f.sweep(Some(&milestone)).await,
        InstallmentDrafts::default()
    );
    assert_eq!(f.schedule().await["installments"][0]["status"], "invoiced");

    // Another project's milestone is refused.
    let Some(other) = Fixture::new(true).await else {
        return;
    };
    let refused = add(
        &other.caller(),
        &other.world.state,
        &other.project,
        at("Launch", 100, &milestone),
    )
    .await;
    assert_eq!(refused.unwrap_err().respond("").status(), 400);
    f.clean().await;
}

#[tokio::test]
async fn an_installment_that_cannot_be_drafted_is_told_once_and_drafted_later() {
    let Some(f) = Fixture::new(false).await else {
        return;
    };
    let _turn = SWEEP.lock().await;
    let row = f.add(on("Start", None, Some(5_000), TODAY)).await;
    let blocked = draft(&f.caller(), &f.world.state, &row).await;
    assert!(matches!(
        blocked,
        Err(NotDrafted::Blocked(Blocked::NoCustomer))
    ));
    f.sweep(None).await;
    f.sweep(None).await;
    assert_eq!(
        f.schedule().await["installments"][0]["blockedReason"],
        "noCustomer"
    );
    assert_eq!(f.notices().await.len(), 1);
    assert_eq!(f.notices().await[0].0, "installment_waiting");

    let party = customer(&f.world.db, "Alfa BV", false).await;
    sqlx::query("update projects set counterparty_id = $2 where id = $1")
        .bind(&f.project)
        .bind(&party)
        .execute(&f.world.db)
        .await
        .unwrap();
    f.sweep(None).await;
    assert_eq!(
        f.schedule().await["installments"][0]["blockedReason"],
        "noPrice"
    );
    write_price(&f.caller(), &f.world.state, &f.project, Some(100_000))
        .await
        .unwrap();
    f.sweep(None).await;
    let listed = f.schedule().await;
    assert_eq!(listed["installments"][0]["status"], "invoiced");
    assert_eq!(listed["installments"][0]["total"], "500.00");
    assert_eq!(listed["installments"][0]["blockedReason"], Value::Null);
    f.clean().await;
}
