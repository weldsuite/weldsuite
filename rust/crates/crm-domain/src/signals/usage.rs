//! Signals about how much a customer uses the workspace's own product
//! (ADR CRM-010). `WeldPanel` counts and finds the customer; this decides
//! what becomes a signal, and keeps when each project is checked in the
//! master `panel_schedule_registry` (ADR PANEL-010), so no tenant database
//! is opened to find out whether there is anything to check (ADR DATA-008).

use sea_orm::sea_query::{Expr, OnConflict, Query, SelectStatement};
use sea_orm::{ColumnTrait, Condition, EntityTrait, QueryFilter, QuerySelect};
use serde_json::json;
use time::OffsetDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::generate_id;
use weldsuite_schema::master::{
    panel_project_registry as projects, panel_schedule_registry as registry,
};
use weldsuite_schema::tenant::crm_signals::{self, Column as C};

use super::sources::{company_in_crm, person_in_crm};
use super::store::{About, Change, MUTED, close, raise};
use super::{Kind, Settings};
use crate::DomainResult;

/// The registry's kind of a project's daily check; `object_id` is the project.
pub const SCHEDULE_KIND: &str = "crm_signals";
/// Most usage signals one check raises or updates, the largest change first:
/// a change in the site's own tracking moves everybody at once.
const MAX_SIGNALS: usize = 50;
/// Projects put in the registry at a time.
const SEED_BATCH: u64 = 200;

/// The `WeldCRM` record a usage change is about.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum Customer {
    Company(String),
    Person(String),
}

/// A customer whose last week was out of their usual range.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Moved {
    pub customer: Customer,
    /// Percent from the usual week: 42 is up 42%, -30 down 30%.
    pub percent: i64,
}

/// What one check of a project found.
#[derive(Debug, Clone, Default)]
pub struct Found {
    pub moved: Vec<Moved>,
    /// Every company that is down was looked at, so a signal about any other
    /// one is over.
    pub complete: bool,
}

/// Raises the signals of one check, and closes those about companies whose
/// usage is back.
///
/// # Errors
///
/// The tenant database's.
pub async fn record(
    db: &PgPool,
    project_id: &str,
    settings: &Settings,
    found: Found,
    now: OffsetDateTime,
) -> DomainResult<Vec<Change>> {
    let mut moved = found.moved;
    moved.sort_by_key(|m| std::cmp::Reverse(m.percent.abs()));
    let still_down: Vec<String> = moved
        .iter()
        .filter(|m| m.percent < 0)
        .filter_map(|m| match &m.customer {
            Customer::Company(id) => Some(id.clone()),
            Customer::Person(_) => None,
        })
        .collect();

    let mut changes = Vec::new();
    if found.complete {
        let back = Condition::all()
            .add(C::SourceId.eq(project_id))
            .add(C::CompanyId.is_not_in(still_down));
        changes.extend(close(db, Kind::UsageDown, back, now).await?);
    }

    let mut seen: Vec<Customer> = Vec::new();
    let mut said = 0;
    for Moved { customer, percent } in moved {
        if said == MAX_SIGNALS {
            break;
        }
        // Two groups can be one company: its largest change counts.
        if seen.contains(&customer) {
            continue;
        }
        seen.push(customer.clone());
        let kind = if percent > 0 {
            Kind::UsageUp
        } else {
            Kind::UsageDown
        };
        if !settings.shows(kind) {
            continue;
        }
        let about = match customer {
            Customer::Company(id) => About {
                company_id: company_in_crm(db, &id).await?,
                person_id: None,
            },
            // Someone who left and someone who withdrew consent look the
            // same, so less usage says nothing about a person.
            Customer::Person(_) if percent < 0 || !settings.usage_people => continue,
            // Without their company: who may open that may not open them.
            Customer::Person(id) if !is_muted(db, &id).await? => About {
                company_id: None,
                person_id: person_in_crm(db, Some(&id), None).await?,
            },
            Customer::Person(_) => continue,
        };
        if about.is_nobody() {
            continue;
        }
        said += 1;
        if let (Kind::UsageDown, Some(company)) = (kind, &about.company_id) {
            let up = Condition::all()
                .add(C::SourceId.eq(project_id))
                .add(C::CompanyId.eq(company.as_str()));
            changes.extend(close(db, Kind::UsageUp, up, now).await?);
        }
        let facts = json!({ "change": percent.abs() });
        changes.extend(raise(db, kind, project_id, &about, facts, now).await?);
    }
    Ok(changes)
}

async fn is_muted(db: &PgPool, person_id: &str) -> DomainResult<bool> {
    Ok(crm_signals::Entity::find()
        .select_only()
        .column(C::Id)
        .filter(C::PersonId.eq(person_id))
        .filter(C::Status.eq(MUTED))
        .into_tuple::<String>()
        .one(&orm(db))
        .await?
        .is_some())
}

/// A tracked user was erased: what their usage said about the person goes
/// too. Their objection stays; it says nothing about usage.
///
/// # Errors
///
/// The tenant database's.
pub async fn forget_person(db: &PgPool, project_id: &str, person_id: &str) -> DomainResult<()> {
    crm_signals::Entity::delete_many()
        .filter(C::Kind.eq(Kind::UsageUp.as_str()))
        .filter(C::SourceId.eq(project_id))
        .filter(C::PersonId.eq(person_id))
        .filter(C::Status.ne(MUTED))
        .exec(&orm(db))
        .await?;
    Ok(())
}

// ── When a project is checked ────────────────────────────────────────────────

fn live_projects() -> SelectStatement {
    Query::select()
        .column(projects::Column::ProjectId)
        .from(projects::Entity)
        .cond_where(projects::Column::DeletedAt.is_null())
        .to_owned()
}

/// Puts projects without a row in the registry, spread over the next day.
/// Their first check decides whether there is anything to watch; the check
/// of a project without parks its row until [`wake`].
///
/// # Errors
///
/// The master database's.
pub async fn seed(master: &PgPool, now: OffsetDateTime) -> DomainResult<u64> {
    let conn = &orm(master);
    let known = Query::select()
        .column(registry::Column::ObjectId)
        .from(registry::Entity)
        .cond_where(registry::Column::Kind.eq(SCHEDULE_KIND))
        .to_owned();
    let missing: Vec<(String, String)> = projects::Entity::find()
        .select_only()
        .column(projects::Column::ProjectId)
        .column(projects::Column::WorkspaceId)
        .filter(projects::Column::ProjectId.in_subquery(live_projects()))
        .filter(projects::Column::ProjectId.not_in_subquery(known))
        .limit(SEED_BATCH)
        .into_tuple()
        .all(conn)
        .await?;
    if missing.is_empty() {
        return Ok(0);
    }
    let count = i32::try_from(missing.len()).unwrap_or(i32::MAX);
    let rows = missing
        .into_iter()
        .zip(0..)
        .map(|((project, workspace), nth)| registry::ActiveModel {
            id: sea_orm::ActiveValue::Set(generate_id("pnsr")),
            workspace_id: sea_orm::ActiveValue::Set(workspace),
            kind: sea_orm::ActiveValue::Set(SCHEDULE_KIND.to_owned()),
            object_id: sea_orm::ActiveValue::Set(project),
            next_run_at: sea_orm::ActiveValue::Set(now + time::Duration::DAY * nth / count),
            ..Default::default()
        });
    Ok(registry::Entity::insert_many(rows)
        .on_conflict(
            OnConflict::columns([registry::Column::Kind, registry::Column::ObjectId])
                .do_nothing()
                .to_owned(),
        )
        .exec_without_returning(conn)
        .await?)
}

/// What a wake is for.
#[derive(Debug, Clone, Copy)]
pub enum Wake<'a> {
    Project(&'a str),
    /// Every project of a workspace.
    Workspace(&'a str),
}

/// There is something to watch now: a parked check runs with the next cron.
/// One that is due within a day keeps its time. Best effort, like the due
/// index: a failure is logged.
pub async fn wake(master: &PgPool, which: Wake<'_>, now: OffsetDateTime) {
    let which = match which {
        Wake::Project(id) => registry::Column::ObjectId.eq(id),
        Wake::Workspace(id) => registry::Column::WorkspaceId.eq(id),
    };
    let woken = registry::Entity::update_many()
        .col_expr(registry::Column::NextRunAt, Expr::value(now))
        .col_expr(registry::Column::UpdatedAt, Expr::value(now))
        .filter(registry::Column::Kind.eq(SCHEDULE_KIND))
        .filter(registry::Column::NextRunAt.gt(now + time::Duration::DAY))
        .filter(which)
        .exec(&orm(master))
        .await;
    if let Err(error) = woken {
        tracing::warn!(%error, "[CrmSignals] a usage check could not be woken");
    }
}
