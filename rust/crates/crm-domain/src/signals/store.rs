//! The rows of `crm_signals` and the ways they change: [`raise`] and
//! [`close`] for what happened, [`handle`], [`snooze`] and [`reopen`] for a
//! member's click, [`sweep`] for time passing. The caller publishes the
//! [`Change`]s it gets back.

use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::{Value, json};
use time::{Duration, OffsetDateTime};
use weldsuite_catalogs::entity_events::{CRM_SIGNAL_CREATED, CRM_SIGNAL_UPDATED, EventName};
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::generate_id;
use weldsuite_schema::tenant::crm_signals::{self, Column as C, Model};

use super::rules::Rule;
use super::{Action, KEEP_HANDLED, Kind, QUIET};
use crate::DomainResult;

pub const OPEN: &str = "open";
pub(super) const ACTED: &str = "acted";
pub(super) const DISMISSED: &str = "dismissed";
/// "Don't signal about this person": it keeps them out of the usage check
/// until someone puts it back (ADR CRM-010).
pub(super) const MUTED: &str = "muted";
const CLOSED: &str = "closed";
const EXPIRED: &str = "expired";

/// The due index kind of [`sweep`].
pub const DUE_KIND: &str = "crm_signals";
/// A signal a member puts back, or that comes back from a snooze, stays at
/// least this long.
const GRACE: Duration = Duration::days(14);

/// The company and the person a signal is about; one of them is set.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct About {
    pub company_id: Option<String>,
    pub person_id: Option<String>,
}

impl About {
    pub fn is_nobody(&self) -> bool {
        self.company_id.is_none() && self.person_id.is_none()
    }
}

/// A row that was written, for its event.
#[derive(Debug, Clone, PartialEq)]
pub struct Change {
    pub row: Model,
    pub created: bool,
}

impl Change {
    fn updated(row: Model) -> Self {
        Self {
            row,
            created: false,
        }
    }

    pub fn event(&self) -> EventName {
        if self.created {
            CRM_SIGNAL_CREATED
        } else {
            CRM_SIGNAL_UPDATED
        }
    }

    /// Ids, kind and status: what the signal says stays off the bus.
    pub fn event_data(&self) -> Value {
        json!({
            "id": self.row.id,
            "kind": self.row.kind,
            "status": self.row.status,
            "companyId": self.row.company_id,
            "personId": self.row.person_id,
        })
    }
}

/// One open signal per kind and source, and for usage per customer too.
fn dedupe_key(kind: Kind, source_id: &str, about: &About) -> String {
    let key = format!("{}:{source_id}", kind.as_str());
    let customer = about.person_id.as_ref().or(about.company_id.as_ref());
    match customer.filter(|_| kind.is_usage()) {
        Some(customer) => format!("{key}:{customer}"),
        None => key,
    }
}

async fn open_row(db: &PgPool, key: &str) -> DomainResult<Option<Model>> {
    Ok(crm_signals::Entity::find()
        .filter(C::DedupeKey.eq(key))
        .filter(C::Status.eq(OPEN))
        .one(&orm(db))
        .await?)
}

/// Whether a member handled the same thing recently.
async fn is_quiet(db: &PgPool, key: &str, now: OffsetDateTime) -> DomainResult<bool> {
    Ok(crm_signals::Entity::find()
        .select_only()
        .column(C::Id)
        .filter(C::DedupeKey.eq(key))
        .filter(C::Status.is_in([ACTED, DISMISSED]))
        .filter(C::HandledAt.gt(now - QUIET))
        .into_tuple::<String>()
        .one(&orm(db))
        .await?
        .is_some())
}

/// Writes one open signal for `source_id`, or brings the open one up to
/// date. `None` when nothing changed: it says the same already, or a member
/// handled it less than [`QUIET`] ago.
///
/// # Errors
///
/// The tenant database's.
pub async fn raise(
    db: &PgPool,
    kind: Kind,
    source_id: &str,
    about: &About,
    facts: Value,
    now: OffsetDateTime,
) -> DomainResult<Option<Change>> {
    let seen = Seen {
        kind,
        source_type: kind.source_type(),
        source_id,
        key: dedupe_key(kind, source_id, about),
    };
    write(db, seen, about, facts, now).await
}

/// [`raise`] for a rule's match: one open signal per rule and record.
pub(super) async fn raise_for_rule(
    db: &PgPool,
    rule: &Rule,
    source_id: &str,
    about: &About,
    facts: Value,
    now: OffsetDateTime,
) -> DomainResult<Option<Change>> {
    let seen = Seen {
        kind: Kind::Rule,
        source_type: rule.record.as_str(),
        source_id,
        key: format!("{}:{}:{source_id}", Kind::Rule.as_str(), rule.id),
    };
    write(db, seen, about, facts, now).await
}

/// What was seen, in which record.
struct Seen<'a> {
    kind: Kind,
    source_type: &'static str,
    source_id: &'a str,
    key: String,
}

async fn write(
    db: &PgPool,
    seen: Seen<'_>,
    about: &About,
    facts: Value,
    now: OffsetDateTime,
) -> DomainResult<Option<Change>> {
    if about.is_nobody() {
        return Ok(None);
    }
    let Seen {
        kind,
        source_type,
        source_id,
        key,
    } = seen;
    let before = open_row(db, &key).await?;
    if let Some(row) = &before {
        let same = row.facts == facts
            && row.company_id == about.company_id
            && row.person_id == about.person_id;
        if same {
            return Ok(None);
        }
    } else if is_quiet(db, &key, now).await? {
        return Ok(None);
    }
    let row = crm_signals::ActiveModel {
        id: Set(generate_id("csig")),
        kind: Set(kind.as_str().to_owned()),
        company_id: Set(about.company_id.clone()),
        person_id: Set(about.person_id.clone()),
        source_type: Set(source_type.to_owned()),
        source_id: Set(source_id.to_owned()),
        dedupe_key: Set(key),
        facts: Set(facts),
        status: Set(OPEN.to_owned()),
        raised_at: Set(now),
        expires_at: Set(now + kind.lasts()),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    };
    // Two deliveries of one event may race: the second updates the first's row.
    let row = crm_signals::Entity::insert(row)
        .on_conflict(
            OnConflict::column(C::DedupeKey)
                // Written out: Postgres can't match a bound value to the
                // partial index's predicate.
                .target_and_where(Expr::cust("\"status\" = 'open'"))
                .update_columns([C::CompanyId, C::PersonId, C::Facts, C::UpdatedAt])
                .to_owned(),
        )
        .exec_with_returning(&orm(db))
        .await?;
    Ok(Some(Change {
        row,
        created: before.is_none(),
    }))
}

/// Closes the open signals `which` names, because what they were about is
/// over.
///
/// # Errors
///
/// The tenant database's.
pub async fn close(
    db: &PgPool,
    kind: Kind,
    which: Condition,
    now: OffsetDateTime,
) -> DomainResult<Vec<Change>> {
    let rows = crm_signals::Entity::update_many()
        .col_expr(C::Status, Expr::value(CLOSED))
        .col_expr(C::HandledAt, Expr::value(now))
        .col_expr(C::UpdatedAt, Expr::value(now))
        .filter(C::Status.eq(OPEN))
        .filter(C::Kind.eq(kind.as_str()))
        .filter(which)
        .exec_with_returning(&orm(db))
        .await?;
    Ok(rows.into_iter().map(Change::updated).collect())
}

/// A deleted company's or person's signals go with it.
///
/// # Errors
///
/// The tenant database's.
pub async fn forget_record(db: &PgPool, record_id: &str) -> DomainResult<()> {
    // One about both keeps the other record.
    for (gone, other) in [(C::CompanyId, C::PersonId), (C::PersonId, C::CompanyId)] {
        crm_signals::Entity::delete_many()
            .filter(gone.eq(record_id))
            .filter(other.is_null())
            .exec(&orm(db))
            .await?;
        crm_signals::Entity::update_many()
            .col_expr(gone, Expr::value(Option::<String>::None))
            .filter(gone.eq(record_id))
            .exec(&orm(db))
            .await?;
    }
    Ok(())
}

/// What a member did with an open signal.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Handling {
    Acted(Action),
    Dismissed,
}

/// Marks an open signal handled by `user_id`. `None` when it wasn't open any
/// more (a colleague was first).
///
/// # Errors
///
/// The tenant database's.
pub async fn handle(
    db: &PgPool,
    id: &str,
    handling: Handling,
    user_id: &str,
    now: OffsetDateTime,
) -> DomainResult<Option<Change>> {
    let (status, action) = match handling {
        Handling::Acted(action) => (ACTED, Some(action.as_str())),
        Handling::Dismissed => (DISMISSED, None),
    };
    let rows = crm_signals::Entity::update_many()
        .col_expr(C::Status, Expr::value(status))
        .col_expr(C::Action, Expr::value(action))
        .col_expr(C::HandledBy, Expr::value(user_id))
        .col_expr(C::HandledAt, Expr::value(now))
        .col_expr(C::SnoozedUntil, Expr::value(Option::<OffsetDateTime>::None))
        .col_expr(C::UpdatedAt, Expr::value(now))
        .filter(C::Id.eq(id))
        .filter(C::Status.eq(OPEN))
        .exec_with_returning(&orm(db))
        .await?;
    Ok(rows.into_iter().next().map(Change::updated))
}

/// Stops usage signals about the person `row` is about, on their request:
/// this signal is muted, and any other usage signal about them closes.
/// `None` when it wasn't open any more.
///
/// # Errors
///
/// The tenant database's.
pub async fn mute(
    db: &PgPool,
    row: &Model,
    user_id: &str,
    now: OffsetDateTime,
) -> DomainResult<Vec<Change>> {
    let Some(person_id) = row.person_id.as_deref() else {
        return Ok(Vec::new());
    };
    let muted = crm_signals::Entity::update_many()
        .col_expr(C::Status, Expr::value(MUTED))
        .col_expr(C::HandledBy, Expr::value(user_id))
        .col_expr(C::HandledAt, Expr::value(now))
        .col_expr(C::SnoozedUntil, Expr::value(Option::<OffsetDateTime>::None))
        .col_expr(C::UpdatedAt, Expr::value(now))
        .filter(C::Id.eq(row.id.as_str()))
        .filter(C::Status.eq(OPEN))
        .exec_with_returning(&orm(db))
        .await?;
    let mut changes: Vec<Change> = muted.into_iter().map(Change::updated).collect();
    if !changes.is_empty() {
        let theirs = Condition::all().add(C::PersonId.eq(person_id));
        changes.extend(close(db, Kind::UsageUp, theirs, now).await?);
    }
    Ok(changes)
}

/// Hides an open signal until `until`; `None` when it wasn't open any more.
///
/// # Errors
///
/// The tenant database's.
pub async fn snooze(
    db: &PgPool,
    row: &Model,
    until: OffsetDateTime,
    now: OffsetDateTime,
) -> DomainResult<Option<Change>> {
    let rows = crm_signals::Entity::update_many()
        .col_expr(C::SnoozedUntil, Expr::value(until))
        .col_expr(C::ExpiresAt, Expr::value(row.expires_at.max(until + GRACE)))
        .col_expr(C::UpdatedAt, Expr::value(now))
        .filter(C::Id.eq(row.id.as_str()))
        .filter(C::Status.eq(OPEN))
        .exec_with_returning(&orm(db))
        .await?;
    Ok(rows.into_iter().next().map(Change::updated))
}

/// Puts a handled or snoozed signal back in the list. `None` when a newer
/// signal about the same thing is already open.
///
/// # Errors
///
/// The tenant database's.
pub async fn reopen(db: &PgPool, row: &Model, now: OffsetDateTime) -> DomainResult<Option<Change>> {
    if open_row(db, &row.dedupe_key)
        .await?
        .is_some_and(|open| open.id != row.id)
    {
        return Ok(None);
    }
    let rows = crm_signals::Entity::update_many()
        .col_expr(C::Status, Expr::value(OPEN))
        .col_expr(C::Action, Expr::value(Option::<String>::None))
        .col_expr(C::HandledBy, Expr::value(Option::<String>::None))
        .col_expr(C::HandledAt, Expr::value(Option::<OffsetDateTime>::None))
        .col_expr(C::SnoozedUntil, Expr::value(Option::<OffsetDateTime>::None))
        .col_expr(C::ExpiresAt, Expr::value(row.expires_at.max(now + GRACE)))
        .col_expr(C::UpdatedAt, Expr::value(now))
        .filter(C::Id.eq(row.id.as_str()))
        .exec_with_returning(&orm(db))
        .await?;
    Ok(rows.into_iter().next().map(Change::updated))
}

/// What a [`sweep`] did, and when the workspace needs the next one.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Swept {
    pub expired: u64,
    pub deleted: u64,
    pub next: Option<OffsetDateTime>,
}

/// Expires the open signals whose time is over and deletes the handled ones
/// after [`KEEP_HANDLED`]. A muted one stays: it is someone's objection.
///
/// # Errors
///
/// The tenant database's.
pub async fn sweep(db: &PgPool, now: OffsetDateTime) -> DomainResult<Swept> {
    let conn = &orm(db);
    let expired = crm_signals::Entity::update_many()
        .col_expr(C::Status, Expr::value(EXPIRED))
        .col_expr(C::HandledAt, Expr::value(now))
        .col_expr(C::UpdatedAt, Expr::value(now))
        .filter(C::Status.eq(OPEN))
        .filter(C::ExpiresAt.lte(now))
        .exec(conn)
        .await?
        .rows_affected;
    let deleted = crm_signals::Entity::delete_many()
        .filter(C::Status.is_not_in([OPEN, MUTED]))
        .filter(C::HandledAt.lte(now - KEEP_HANDLED))
        .exec(conn)
        .await?
        .rows_affected;
    let first_expiry = crm_signals::Entity::find()
        .select_only()
        .column(C::ExpiresAt)
        .filter(C::Status.eq(OPEN))
        .order_by_asc(C::ExpiresAt)
        .into_tuple::<OffsetDateTime>()
        .one(conn)
        .await?;
    let first_deletion = crm_signals::Entity::find()
        .select_only()
        .column(C::HandledAt)
        .filter(C::Status.is_not_in([OPEN, MUTED]))
        .filter(C::HandledAt.is_not_null())
        .order_by_asc(C::HandledAt)
        .into_tuple::<OffsetDateTime>()
        .one(conn)
        .await?
        .map(|at| at + KEEP_HANDLED);
    Ok(Swept {
        expired,
        deleted,
        next: first_expiry.into_iter().chain(first_deletion).min(),
    })
}
