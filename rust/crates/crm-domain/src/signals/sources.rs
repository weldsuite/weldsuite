//! From an entity event to signals: [`apply`] reads the record the event
//! names, as it is now, and raises or closes its signal. An event only says
//! where to look, so a late or repeated one does no harm.

use sea_orm::sea_query::{Expr, ExprTrait, Func, Query, SelectStatement};
use sea_orm::{ColumnTrait, Condition, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::json;
use time::OffsetDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{
    companies, crm_signals, desk_conversations, invoices, parties, people, person_companies,
    reach_messages, reach_prospects, sign_envelopes, sign_recipients,
};

use super::rules::{Record, recheck};
use super::store::{About, Change, close, forget_record, raise};
use super::{Kind, Settings, load_settings};
use crate::DomainResult;

/// The events that can raise or close a signal.
pub const TOPICS: &[&str] = &[
    "invoice:overdue",
    "invoice:paid",
    "invoice:updated",
    "invoice:deleted",
    "payment:created",
    "payment:updated",
    "sign_envelope:declined",
    "sign_envelope:expired",
    "sign_envelope:completed",
    "reach_reply:classified",
    "desk_conversation:updated",
    "desk_conversation:state_changed",
    "desk_conversation:sla_breached",
    "company:deleted",
    "person:deleted",
    // Only to close what a rule raised ([`rules::recheck`]).
    "company:updated",
    "person:updated",
    "opportunity:updated",
    "opportunity:stage_changed",
    "opportunity:won",
    "opportunity:lost",
    "opportunity:deleted",
    "quote:updated",
    "quote:accepted",
    "quote:deleted",
];

/// The reply labels that ask for an answer from sales.
const INTERESTED: [&str; 2] = ["interested", "meeting_request"];
/// The highest rating that counts as unhappy.
const UNHAPPY: i32 = 2;

/// Raises or closes the signals this event is about.
///
/// # Errors
///
/// The tenant database's; the event can be tried again.
pub async fn apply(
    db: &PgPool,
    event_type: &str,
    entity_id: &str,
    now: OffsetDateTime,
) -> DomainResult<Vec<Change>> {
    match event_type {
        "invoice:overdue" => invoice_overdue(db, entity_id, now).await,
        "invoice:paid" | "invoice:updated" | "invoice:deleted" | "payment:created"
        | "payment:updated" => settle_invoices(db, now).await,
        "sign_envelope:declined" => sign_stalled(db, entity_id, "declined", now).await,
        "sign_envelope:expired" => sign_stalled(db, entity_id, "expired", now).await,
        "sign_envelope:completed" => signed(db, entity_id, now).await,
        "reach_reply:classified" => reply(db, entity_id, now).await,
        "desk_conversation:updated"
        | "desk_conversation:state_changed"
        | "desk_conversation:sla_breached" => conversation(db, entity_id, event_type, now).await,
        "company:deleted" | "person:deleted" => {
            forget_record(db, entity_id).await?;
            Ok(Vec::new())
        }
        "company:updated" => recheck(db, Record::Company, entity_id, now).await,
        "person:updated" => recheck(db, Record::Person, entity_id, now).await,
        "opportunity:updated"
        | "opportunity:stage_changed"
        | "opportunity:won"
        | "opportunity:lost"
        | "opportunity:deleted" => recheck(db, Record::Deal, entity_id, now).await,
        "quote:updated" | "quote:accepted" | "quote:deleted" => {
            recheck(db, Record::Quote, entity_id, now).await
        }
        _ => Ok(Vec::new()),
    }
}

fn source_is(id: &str) -> Condition {
    Condition::all().add(crm_signals::Column::SourceId.eq(id))
}

async fn is_on(db: &PgPool, kind: Kind) -> DomainResult<bool> {
    let settings: Settings = load_settings(db).await?;
    Ok(settings.shows(kind))
}

// ── Who it is about ──────────────────────────────────────────────────────────

/// The person in WeldCRM with this id, or else this address: not deleted,
/// archived or still hidden from the CRM.
pub(super) async fn person_in_crm(
    db: &PgPool,
    id: Option<&str>,
    email: Option<&str>,
) -> DomainResult<Option<String>> {
    use people::Column as P;
    let email = email
        .map(|e| e.trim().to_lowercase())
        .filter(|e| !e.is_empty());
    let by_id = id.map(|id| Condition::all().add(P::Id.eq(id)));
    let by_email =
        email.map(|email| Condition::all().add(Func::lower(Expr::col(P::Email)).eq(email)));
    for which in [by_id, by_email].into_iter().flatten() {
        let found = people::Entity::find()
            .select_only()
            .column(P::Id)
            .filter(which)
            .filter(P::InCrm.eq(true))
            .filter(P::DeletedAt.is_null())
            .filter(P::ArchivedAt.is_null())
            .order_by_asc(P::CreatedAt)
            .into_tuple::<String>()
            .one(&orm(db))
            .await?;
        if found.is_some() {
            return Ok(found);
        }
    }
    Ok(None)
}

pub(super) async fn company_in_crm(db: &PgPool, id: &str) -> DomainResult<Option<String>> {
    use companies::Column as Co;
    Ok(companies::Entity::find()
        .select_only()
        .column(Co::Id)
        .filter(Co::Id.eq(id))
        .filter(Co::InCrm.eq(true))
        .filter(Co::DeletedAt.is_null())
        .filter(Co::ArchivedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await?)
}

/// The company the person works at now, the primary one first.
pub(super) async fn company_of(db: &PgPool, person_id: &str) -> DomainResult<Option<String>> {
    use person_companies::Column as Pc;
    let found: Option<String> = person_companies::Entity::find()
        .select_only()
        .column(Pc::CompanyId)
        .filter(Pc::PersonId.eq(person_id))
        .filter(Pc::EndedAt.is_null())
        .order_by_desc(Pc::IsPrimary)
        .order_by_asc(Pc::CreatedAt)
        .into_tuple()
        .one(&orm(db))
        .await?;
    match found {
        Some(id) => company_in_crm(db, &id).await,
        None => Ok(None),
    }
}

/// A person, and where they work.
async fn about_person(db: &PgPool, id: Option<&str>, email: Option<&str>) -> DomainResult<About> {
    let Some(person_id) = person_in_crm(db, id, email).await? else {
        return Ok(About::default());
    };
    Ok(About {
        company_id: company_of(db, &person_id).await?,
        person_id: Some(person_id),
    })
}

// ── Invoices ─────────────────────────────────────────────────────────────────

/// An invoice that is still owed past its due date.
pub(super) fn is_owed(now: OffsetDateTime) -> Condition {
    use invoices::Column as I;
    let today = time::PrimitiveDateTime::new(now.date(), now.time());
    Condition::all()
        .add(I::DeletedAt.is_null())
        .add(I::Status.is_in(["overdue", "partial", "sent", "finalized"]))
        .add(I::BalanceDue.gt(0))
        .add(I::DueDate.lt(today))
}

/// The invoice's customer: its contact is a WeldBooks party, which wraps a
/// company or a person.
async fn about_customer(db: &PgPool, invoice: &invoices::Model) -> DomainResult<About> {
    let party_id = invoice
        .counterparty_id
        .as_deref()
        .unwrap_or(&invoice.contact_id);
    let party: Option<(Option<String>, Option<String>)> = parties::Entity::find()
        .select_only()
        .column(parties::Column::CompanyId)
        .column(parties::Column::PersonId)
        .filter(parties::Column::Id.eq(party_id))
        .into_tuple()
        .one(&orm(db))
        .await?;
    let (company, person) = party.unwrap_or_default();
    // The person on the invoice is who it was sent to.
    let person = invoice.person_id.clone().or(person);
    let company_id = match company {
        Some(id) => company_in_crm(db, &id).await?,
        None => None,
    };
    let person_id = match person {
        Some(id) => person_in_crm(db, Some(&id), None).await?,
        None => None,
    };
    Ok(About {
        company_id,
        person_id,
    })
}

async fn invoice_overdue(db: &PgPool, id: &str, now: OffsetDateTime) -> DomainResult<Vec<Change>> {
    if !is_on(db, Kind::InvoiceOverdue).await? {
        return Ok(Vec::new());
    }
    let Some(invoice) = invoices::Entity::find_by_id(id.to_owned())
        .filter(is_owed(now))
        .one(&orm(db))
        .await?
    else {
        return Ok(Vec::new());
    };
    let about = about_customer(db, &invoice).await?;
    let raised = raise(db, Kind::InvoiceOverdue, id, &about, json!({}), now).await?;
    Ok(raised.into_iter().collect())
}

/// Closes the open signals whose invoice is no longer owed. A payment made
/// by hand or matched from the bank names no invoice, so this looks at every
/// invoice with an open signal.
async fn settle_invoices(db: &PgPool, now: OffsetDateTime) -> DomainResult<Vec<Change>> {
    close(
        db,
        Kind::InvoiceOverdue,
        Condition::all().add(crm_signals::Column::SourceId.not_in_subquery(owed_ids(now))),
        now,
    )
    .await
}

fn owed_ids(now: OffsetDateTime) -> SelectStatement {
    Query::select()
        .column(invoices::Column::Id)
        .from(invoices::Entity)
        .cond_where(is_owed(now))
        .to_owned()
}

// ── Signature requests ───────────────────────────────────────────────────────

/// The signers of a request, in signing order.
async fn signers(db: &PgPool, envelope_id: &str) -> DomainResult<Vec<sign_recipients::Model>> {
    Ok(sign_recipients::Entity::find()
        .filter(sign_recipients::Column::EnvelopeId.eq(envelope_id))
        .filter(sign_recipients::Column::Role.eq("signer"))
        .order_by_asc(sign_recipients::Column::RoutingOrder)
        .order_by_asc(sign_recipients::Column::CreatedAt)
        .all(&orm(db))
        .await?)
}

async fn sign_stalled(
    db: &PgPool,
    id: &str,
    outcome: &str,
    now: OffsetDateTime,
) -> DomainResult<Vec<Change>> {
    if !is_on(db, Kind::SignStalled).await? {
        return Ok(Vec::new());
    }
    let live = sign_envelopes::Entity::find_by_id(id.to_owned())
        .select_only()
        .column(sign_envelopes::Column::Id)
        .filter(sign_envelopes::Column::Kind.eq("envelope"))
        .filter(sign_envelopes::Column::DeletedAt.is_null())
        .into_tuple::<String>()
        .one(&orm(db))
        .await?;
    if live.is_none() {
        return Ok(Vec::new());
    }
    // Whoever declined, else whoever didn't sign in time.
    for signer in signers(db, id).await? {
        let held_up = if outcome == "declined" {
            signer.status == "declined"
        } else {
            signer.status != "signed"
        };
        if !held_up {
            continue;
        }
        let about = about_person(db, signer.person_id.as_deref(), signer.email.as_deref()).await?;
        if !about.is_nobody() {
            let facts = json!({ "outcome": outcome });
            let raised = raise(db, Kind::SignStalled, id, &about, facts, now).await?;
            return Ok(raised.into_iter().collect());
        }
    }
    Ok(Vec::new())
}

/// A completed request ends what was stalled with the people who signed it.
async fn signed(db: &PgPool, id: &str, now: OffsetDateTime) -> DomainResult<Vec<Change>> {
    let mut changes = Vec::new();
    for signer in signers(db, id).await? {
        let person =
            person_in_crm(db, signer.person_id.as_deref(), signer.email.as_deref()).await?;
        if let Some(person) = person {
            let theirs = Condition::all().add(crm_signals::Column::PersonId.eq(person));
            changes.extend(close(db, Kind::SignStalled, theirs, now).await?);
        }
    }
    Ok(changes)
}

// ── Outreach replies ─────────────────────────────────────────────────────────

/// A reply that asks for an answer and hasn't had one.
pub(super) fn is_waiting() -> Condition {
    use reach_messages::Column as M;
    Condition::all()
        .add(M::Direction.eq("in"))
        .add(M::HandledAt.is_null())
        .add(M::Label.is_in(INTERESTED))
}

async fn reply(db: &PgPool, id: &str, now: OffsetDateTime) -> DomainResult<Vec<Change>> {
    let waiting = reach_messages::Entity::find_by_id(id.to_owned())
        .filter(is_waiting())
        .one(&orm(db))
        .await?;
    let Some(message) = waiting else {
        // Labelled something else, or answered.
        return close(db, Kind::ReplyInterested, source_is(id), now).await;
    };
    if !is_on(db, Kind::ReplyInterested).await? {
        return Ok(Vec::new());
    }
    let person_id: Option<String> = match &message.prospect_id {
        Some(prospect) => reach_prospects::Entity::find_by_id(prospect.clone())
            .select_only()
            .column(reach_prospects::Column::PersonId)
            .into_tuple::<Option<String>>()
            .one(&orm(db))
            .await?
            .flatten(),
        None => None,
    };
    let about = about_person(db, person_id.as_deref(), Some(&message.from_email)).await?;
    let Some(person_id) = &about.person_id else {
        return Ok(Vec::new());
    };
    // Their latest reply is the one to answer.
    let earlier = Condition::all()
        .add(crm_signals::Column::PersonId.eq(person_id.as_str()))
        .add(crm_signals::Column::SourceId.ne(id));
    let mut changes = close(db, Kind::ReplyInterested, earlier, now).await?;
    let facts = json!({ "label": message.label });
    changes.extend(raise(db, Kind::ReplyInterested, id, &about, facts, now).await?);
    Ok(changes)
}

// ── Support conversations ────────────────────────────────────────────────────

/// A conversation still past its SLA.
pub(super) fn is_late() -> Condition {
    use desk_conversations::Column as D;
    Condition::all()
        .add(D::State.eq("open"))
        .add(D::SlaStatus.eq("breached"))
}

/// A conversation the customer rated 1 or 2.
pub(super) fn is_unhappy() -> Condition {
    Condition::all().add(desk_conversations::Column::Rating.lte(UNHAPPY))
}

async fn conversation(
    db: &PgPool,
    id: &str,
    event_type: &str,
    now: OffsetDateTime,
) -> DomainResult<Vec<Change>> {
    let find = |which: Condition| {
        let query = desk_conversations::Entity::find_by_id(id.to_owned()).filter(which);
        async move { query.one(&orm(db)).await }
    };
    let mut changes = Vec::new();
    for (kind, which) in [
        (Kind::SupportLate, is_late()),
        (Kind::SupportUnhappy, is_unhappy()),
    ] {
        let Some(row) = find(which).await? else {
            changes.extend(close(db, kind, source_is(id), now).await?);
            continue;
        };
        // Late is news only when it happens: any other change to a late
        // conversation must not bring back what a member handled.
        // A rating never changes, so an old one is no news either.
        let news = match kind {
            Kind::SupportLate => event_type == "desk_conversation:sla_breached",
            _ => row
                .rated_at
                .is_some_and(|at| at.assume_utc() > now - kind.lasts()),
        };
        if !news || !is_on(db, kind).await? {
            continue;
        }
        let about = about_person(db, row.contact_id.as_deref(), row.email.as_deref()).await?;
        let facts = match kind {
            Kind::SupportUnhappy => json!({ "rating": row.rating }),
            _ => json!({}),
        };
        changes.extend(raise(db, kind, id, &about, facts, now).await?);
    }
    Ok(changes)
}
