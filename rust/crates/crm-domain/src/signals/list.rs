//! What one member sees of the signals: only those about a company or person
//! they may open, from a source they may read (ADR CRM-010). What the source
//! says (an invoice's number, a request's title) is read here and never kept
//! on the signal, so it is current and disappears with their access.

use std::collections::HashMap;

use sea_orm::sea_query::{Expr, Query, SelectStatement};
use sea_orm::{
    ColumnTrait, Condition, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::{Value, json};
use time::format_description::well_known::Rfc3339;
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_db::{PgPool, orm};
use weldsuite_events::iso_timestamp;
use weldsuite_kit::cursor::{decode_json_cursor, encode_json_cursor};
use weldsuite_schema::tenant::crm_signals::{self, Column as C, Model};
use weldsuite_schema::tenant::{
    companies, crm_opportunities, crm_pipeline_stages, crm_quotes, custom_field_definitions,
    custom_field_values, desk_conversations, invoices, panel_projects, people, reach_messages,
    sign_envelopes,
};

use super::rules::{Record, raised_by};
use super::sources::{is_late, is_owed, is_unhappy, is_waiting};
use super::store::{ACTED, DISMISSED, MUTED, OPEN};
use super::{Action, Kind, Settings, load_settings};
use crate::DomainResult;

/// How much of an object a member may read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Access {
    None,
    /// Their own: the records they own, the requests they sent.
    Own,
    All,
}

impl Access {
    /// All of it, or nothing: an object without owners.
    pub fn when(allowed: bool) -> Self {
        if allowed { Self::All } else { Self::None }
    }

    fn is_any(self) -> bool {
        self != Self::None
    }
}

/// Who is looking, with what their role allows.
#[derive(Debug, Clone)]
pub struct Viewer {
    pub user_id: String,
    pub companies: Access,
    pub people: Access,
    pub may_update_companies: bool,
    pub may_update_people: bool,
    pub invoices: Access,
    pub envelopes: Access,
    pub replies: Access,
    pub conversations: Access,
    pub usage: Access,
    pub deals: Access,
}

/// The lists the Inbox has.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum View {
    #[default]
    Open,
    Snoozed,
    Done,
}

impl View {
    pub const NAMES: &'static [&'static str] = &["open", "snoozed", "done"];

    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "open" => Some(Self::Open),
            "snoozed" => Some(Self::Snoozed),
            "done" => Some(Self::Done),
            _ => None,
        }
    }

    /// What the list is ordered by, latest first (snoozed: next back first).
    fn sorted_by(self) -> C {
        match self {
            Self::Open => C::RaisedAt,
            Self::Snoozed => C::SnoozedUntil,
            Self::Done => C::HandledAt,
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct Filter {
    pub view: View,
    pub kind: Option<Kind>,
    /// Only the signals of this rule.
    pub rule: Option<String>,
    /// Only signals about records they own.
    pub mine: bool,
}

#[derive(Debug, Clone, Default)]
pub struct Page {
    pub rows: Vec<Value>,
    pub total: u64,
    pub cursor: Option<String>,
}

impl Viewer {
    /// The companies they may open.
    fn companies(&self, mine: bool) -> Option<Condition> {
        use companies::Column as Co;
        let own = match self.companies {
            Access::None => return None,
            Access::Own => true,
            Access::All => mine,
        };
        let mut which = Condition::all()
            .add(Co::DeletedAt.is_null())
            .add(Co::ArchivedAt.is_null())
            .add(Co::InCrm.eq(true));
        if own {
            which = which.add(Co::OwnerId.eq(self.user_id.as_str()));
        }
        Some(which)
    }

    /// The people they may open.
    fn people(&self, mine: bool) -> Option<Condition> {
        use people::Column as P;
        let own = match self.people {
            Access::None => return None,
            Access::Own => true,
            Access::All => mine,
        };
        let mut which = Condition::all()
            .add(P::DeletedAt.is_null())
            .add(P::ArchivedAt.is_null())
            .add(P::InCrm.eq(true));
        if own {
            which = which.add(P::OwnerId.eq(self.user_id.as_str()));
        }
        Some(which)
    }

    /// The signals about a record they may open.
    fn records(&self, mine: bool) -> Condition {
        let mut either = Condition::any();
        if let Some(which) = self.companies(mine) {
            either = either.add(C::CompanyId.in_subquery(ids(
                companies::Entity,
                companies::Column::Id,
                which,
            )));
        }
        if let Some(which) = self.people(mine) {
            either =
                either.add(C::PersonId.in_subquery(ids(people::Entity, people::Column::Id, which)));
        }
        nothing_if_empty(either)
    }

    /// The signals from a source they may read; with `live`, only while the
    /// source still asks for something.
    fn sources(&self, kinds: &[Kind], live: bool, now: OffsetDateTime) -> Condition {
        let mut either = Condition::any();
        for kind in kinds {
            if *kind == Kind::Rule {
                either = either.add(self.rule_sources());
                continue;
            }
            if let Some(source) = self.source(*kind, live, now) {
                either = either.add(
                    Condition::all()
                        .add(C::Kind.eq(kind.as_str()))
                        .add(C::SourceId.in_subquery(source)),
                );
            }
        }
        nothing_if_empty(either)
    }

    fn source(&self, kind: Kind, live: bool, now: OffsetDateTime) -> Option<SelectStatement> {
        let when = |state: Condition| if live { state } else { Condition::all() };
        match kind {
            Kind::InvoiceOverdue => self.invoices.is_any().then(|| {
                ids(
                    invoices::Entity,
                    invoices::Column::Id,
                    when(is_owed(now)).add(invoices::Column::DeletedAt.is_null()),
                )
            }),
            Kind::SignStalled => {
                use sign_envelopes::Column as S;
                let mut which = Condition::all().add(S::DeletedAt.is_null());
                match self.envelopes {
                    Access::None => return None,
                    Access::Own => which = which.add(S::SenderUserId.eq(self.user_id.as_str())),
                    Access::All => {}
                }
                Some(ids(sign_envelopes::Entity, S::Id, which))
            }
            Kind::ReplyInterested => self.replies.is_any().then(|| {
                ids(
                    reach_messages::Entity,
                    reach_messages::Column::Id,
                    when(is_waiting()),
                )
            }),
            Kind::UsageUp | Kind::UsageDown => self.usage.is_any().then(|| {
                ids(
                    panel_projects::Entity,
                    panel_projects::Column::Id,
                    Condition::all().add(panel_projects::Column::DeletedAt.is_null()),
                )
            }),
            Kind::SupportUnhappy | Kind::SupportLate => self.conversations.is_any().then(|| {
                let state = if kind == Kind::SupportLate {
                    is_late()
                } else {
                    is_unhappy()
                };
                ids(
                    desk_conversations::Entity,
                    desk_conversations::Column::Id,
                    when(state),
                )
            }),
            // Four kinds of record: `rule_sources`.
            Kind::Rule => None,
        }
    }

    /// The rule signals from records they may open. A company or a person is
    /// also who the signal is about, so [`Viewer::records`] decides on those.
    fn rule_sources(&self) -> Condition {
        let of = |record: Record| Condition::all().add(C::SourceType.eq(record.as_str()));
        let mut either = Condition::any()
            .add(of(Record::Company))
            .add(of(Record::Person));
        if self.deals.is_any() {
            use crm_opportunities::Column as O;
            let mut which = Condition::all().add(O::DeletedAt.is_null());
            if self.deals == Access::Own {
                which = which.add(O::OwnerId.eq(self.user_id.as_str()));
            }
            let deals = ids(crm_opportunities::Entity, O::Id, which);
            either = either.add(of(Record::Deal).add(C::SourceId.in_subquery(deals)));
        }
        // WeldBooks shows a quote to whoever may read invoices.
        if self.invoices.is_any() {
            use crm_quotes::Column as Q;
            let live = Condition::all().add(Q::DeletedAt.is_null());
            let quotes = ids(crm_quotes::Entity, Q::Id, live);
            either = either.add(of(Record::Quote).add(C::SourceId.in_subquery(quotes)));
        }
        Condition::all()
            .add(C::Kind.eq(Kind::Rule.as_str()))
            .add(either)
    }
}

fn ids<E: EntityTrait>(table: E, id: impl ColumnTrait, which: Condition) -> SelectStatement {
    Query::select()
        .column(id)
        .from(table)
        .cond_where(which)
        .to_owned()
}

/// An empty "any of" is true in SQL builders; here it means no access.
fn nothing_if_empty(either: Condition) -> Condition {
    if either.is_empty() {
        Condition::all().add(Expr::cust("false"))
    } else {
        either
    }
}

fn condition(
    viewer: &Viewer,
    settings: &Settings,
    filter: &Filter,
    now: OffsetDateTime,
) -> Condition {
    let state = match filter.view {
        View::Open => Condition::all()
            .add(C::Status.eq(OPEN))
            .add(C::ExpiresAt.gt(now))
            .add(
                Condition::any()
                    .add(C::SnoozedUntil.is_null())
                    .add(C::SnoozedUntil.lte(now)),
            ),
        View::Snoozed => Condition::all()
            .add(C::Status.eq(OPEN))
            .add(C::SnoozedUntil.gt(now)),
        View::Done => Condition::all()
            .add(C::Status.is_in([ACTED, DISMISSED, MUTED]))
            .add(C::HandledAt.is_not_null()),
    };
    // A kind that was switched off leaves the lists that ask for something.
    let only = filter.kind.or(filter.rule.as_ref().map(|_| Kind::Rule));
    let kinds: Vec<Kind> = Kind::ALL
        .into_iter()
        .chain([Kind::Rule])
        .filter(|kind| filter.view == View::Done || settings.shows(*kind))
        .filter(|kind| only.is_none_or(|only| only == *kind))
        .collect();
    let state = match &filter.rule {
        Some(rule) => state.add(raised_by([rule.as_str()])),
        None => state,
    };
    state.add(viewer.records(filter.mine)).add(viewer.sources(
        &kinds,
        filter.view != View::Done,
        now,
    ))
}

/// How many signals a list holds: the badge.
///
/// # Errors
///
/// The tenant database's.
pub async fn count(
    db: &PgPool,
    viewer: &Viewer,
    settings: &Settings,
    filter: &Filter,
    now: OffsetDateTime,
) -> DomainResult<u64> {
    Ok(crm_signals::Entity::find()
        .filter(condition(viewer, settings, filter, now))
        .count(&orm(db))
        .await?)
}

/// One page of a list. An unreadable cursor gives the first page.
///
/// # Errors
///
/// The tenant database's.
pub async fn list(
    db: &PgPool,
    viewer: &Viewer,
    settings: &Settings,
    filter: &Filter,
    limit: u64,
    cursor: Option<&str>,
    now: OffsetDateTime,
) -> DomainResult<Page> {
    let conn = &orm(db);
    let which = condition(viewer, settings, filter, now);
    let by = filter.view.sorted_by();
    let after = cursor
        .and_then(decode_json_cursor::<(String, String)>)
        .and_then(|(at, id)| Some((OffsetDateTime::parse(&at, &Rfc3339).ok()?, id)));

    let mut query = crm_signals::Entity::find().filter(which.clone());
    query = if filter.view == View::Snoozed {
        query.order_by_asc(by).order_by_asc(C::Id)
    } else {
        query.order_by_desc(by).order_by_desc(C::Id)
    };
    if let Some((at, id)) = after {
        let (past, tie) = if filter.view == View::Snoozed {
            (by.gt(at), C::Id.gt(id))
        } else {
            (by.lt(at), C::Id.lt(id))
        };
        query = query.filter(
            Condition::any()
                .add(past)
                .add(Condition::all().add(by.eq(at)).add(tie)),
        );
    }
    let mut found = query.limit(limit + 1).all(conn).await?;
    let more = u64::try_from(found.len()).unwrap_or(u64::MAX) > limit;
    found.truncate(usize::try_from(limit).unwrap_or(usize::MAX));
    let next = found.last().filter(|_| more).and_then(|row| {
        let at = match filter.view {
            View::Open => Some(row.raised_at),
            View::Snoozed => row.snoozed_until,
            View::Done => row.handled_at,
        }?;
        encode_json_cursor(&(at.format(&Rfc3339).ok()?, &row.id))
    });
    Ok(Page {
        total: crm_signals::Entity::find()
            .filter(which)
            .count(conn)
            .await?,
        rows: describe(db, viewer, found).await?,
        cursor: next,
    })
}

/// The signal, when they may see it, whatever its state.
///
/// # Errors
///
/// The tenant database's.
pub async fn find(
    db: &PgPool,
    viewer: &Viewer,
    id: &str,
    now: OffsetDateTime,
) -> DomainResult<Option<Model>> {
    let every_kind: Vec<Kind> = Kind::ALL.into_iter().chain([Kind::Rule]).collect();
    Ok(crm_signals::Entity::find_by_id(id.to_owned())
        .filter(viewer.records(false))
        .filter(viewer.sources(&every_kind, false, now))
        .one(&orm(db))
        .await?)
}

// ── What a row says ──────────────────────────────────────────────────────────

/// One signal as the API gives it.
///
/// # Errors
///
/// The tenant database's.
pub async fn describe_one(db: &PgPool, viewer: &Viewer, row: Model) -> DomainResult<Value> {
    let mut rows = describe(db, viewer, vec![row]).await?;
    Ok(rows.pop().unwrap_or(Value::Null))
}

async fn describe(db: &PgPool, viewer: &Viewer, rows: Vec<Model>) -> DomainResult<Vec<Value>> {
    let companies = company_cards(db, viewer, &rows).await?;
    let people = person_cards(db, viewer, &rows).await?;
    let mut sources = source_details(db, &rows).await?;
    let of_rules: Vec<&Model> = rows
        .iter()
        .filter(|row| row.kind == Kind::Rule.as_str())
        .collect();
    let rules = if of_rules.is_empty() {
        Vec::new()
    } else {
        sources.extend(rule_details(db, &of_rules).await?);
        load_settings(db).await?.rules
    };
    Ok(rows
        .into_iter()
        .map(|row| {
            let card = |cards: &HashMap<String, Value>, id: Option<&String>| {
                id.and_then(|id| cards.get(id)).cloned()
            };
            let company = card(&companies, row.company_id.as_ref());
            let person = card(&people, row.person_id.as_ref());
            let can_act = (company.is_some() && viewer.may_update_companies)
                || (person.is_some() && viewer.may_update_people);
            let at = |time: Option<OffsetDateTime>| time.map(iso_timestamp);
            // Gone once someone deleted the rule.
            let rule = rules
                .iter()
                .find(|rule| row.facts["ruleId"] == rule.id.as_str());
            let suggested = match (Kind::parse(&row.kind), rule) {
                (Some(Kind::Rule), Some(rule)) => Some(rule.action),
                (kind, _) => kind.map(Kind::suggests),
            };
            json!({
                "id": row.id,
                "kind": row.kind,
                "status": row.status,
                "facts": row.facts,
                "suggestedAction": suggested.map(Action::as_str),
                "rule": rule.map(|rule| json!({
                    "id": rule.id,
                    "name": rule.name,
                    "subject": rule.subject,
                    "body": rule.body,
                })),
                "action": row.action,
                "handledBy": row.handled_by,
                "handledAt": at(row.handled_at),
                "snoozedUntil": at(row.snoozed_until),
                "raisedAt": iso_timestamp(row.raised_at),
                "company": company,
                "person": person,
                "source": {
                    "type": row.source_type,
                    "id": row.source_id,
                    "details": sources.get(&row.id).or_else(|| sources.get(&row.source_id)),
                },
                "canAct": can_act,
            })
        })
        .collect())
}

/// Whether they may handle this signal: they may change a record it is about.
///
/// # Errors
///
/// The tenant database's.
pub async fn may_handle(db: &PgPool, viewer: &Viewer, row: &Model) -> DomainResult<bool> {
    let described = describe_one(db, viewer, row.clone()).await?;
    Ok(described["canAct"] == Value::Bool(true))
}

async fn company_cards(
    db: &PgPool,
    viewer: &Viewer,
    rows: &[Model],
) -> DomainResult<HashMap<String, Value>> {
    let ids: Vec<&str> = rows
        .iter()
        .filter_map(|r| r.company_id.as_deref())
        .collect();
    let Some(which) = viewer.companies(false).filter(|_| !ids.is_empty()) else {
        return Ok(HashMap::new());
    };
    let found = companies::Entity::find()
        .filter(companies::Column::Id.is_in(ids))
        .filter(which)
        .all(&orm(db))
        .await?;
    Ok(found
        .into_iter()
        .map(|c| {
            let card = json!({
                "id": c.id,
                "name": c.display_name,
                "avatarUrl": c.avatar_url,
                "email": c.email,
                "phone": c.phone.filter(|p| !p.is_empty()).or(c.mobile),
                "doNotCall": c.do_not_call.unwrap_or(false),
            });
            (c.id, card)
        })
        .collect())
}

async fn person_cards(
    db: &PgPool,
    viewer: &Viewer,
    rows: &[Model],
) -> DomainResult<HashMap<String, Value>> {
    let ids: Vec<&str> = rows.iter().filter_map(|r| r.person_id.as_deref()).collect();
    let Some(which) = viewer.people(false).filter(|_| !ids.is_empty()) else {
        return Ok(HashMap::new());
    };
    let found = people::Entity::find()
        .filter(people::Column::Id.is_in(ids))
        .filter(which)
        .all(&orm(db))
        .await?;
    Ok(found
        .into_iter()
        .map(|p| {
            let card = json!({
                "id": p.id,
                "name": p.display_name,
                "firstName": p.first_name,
                "avatarUrl": p.avatar_url,
                "email": p.email,
                "phone": p.direct_phone.filter(|n| !n.is_empty()).or(p.mobile_phone),
                "doNotCall": p.do_not_call.unwrap_or(false),
            });
            (p.id, card)
        })
        .collect())
}

/// What the sources of these signals say now, by source id.
async fn source_details(db: &PgPool, rows: &[Model]) -> DomainResult<HashMap<String, Value>> {
    let conn = &orm(db);
    let of = |kinds: &[Kind]| -> Vec<String> {
        rows.iter()
            .filter(|row| kinds.iter().any(|kind| kind.as_str() == row.kind))
            .map(|row| row.source_id.clone())
            .collect()
    };
    let mut details = HashMap::new();
    let wanted = of(&[Kind::InvoiceOverdue]);
    if !wanted.is_empty() {
        for i in invoices::Entity::find()
            .filter(invoices::Column::Id.is_in(wanted))
            .all(conn)
            .await?
        {
            let said = json!({
                "number": i.invoice_number,
                "balanceDue": i.balance_due.map(|due| due.to_string()),
                "currency": i.currency,
                "dueDate": iso_timestamp(i.due_date.assume_utc()),
            });
            details.insert(i.id, said);
        }
    }
    let wanted = of(&[Kind::SignStalled]);
    if !wanted.is_empty() {
        for e in sign_envelopes::Entity::find()
            .filter(sign_envelopes::Column::Id.is_in(wanted))
            .all(conn)
            .await?
        {
            details.insert(e.id, json!({ "title": e.title }));
        }
    }
    let wanted = of(&[Kind::ReplyInterested]);
    if !wanted.is_empty() {
        for m in reach_messages::Entity::find()
            .filter(reach_messages::Column::Id.is_in(wanted))
            .all(conn)
            .await?
        {
            details.insert(
                m.id,
                json!({ "subject": m.subject, "threadKey": m.thread_key }),
            );
        }
    }
    let wanted = of(&[Kind::UsageUp, Kind::UsageDown]);
    if !wanted.is_empty() {
        for p in panel_projects::Entity::find()
            .filter(panel_projects::Column::Id.is_in(wanted))
            .all(conn)
            .await?
        {
            details.insert(p.id, json!({ "title": p.name }));
        }
    }
    let wanted = of(&[Kind::SupportUnhappy, Kind::SupportLate]);
    if !wanted.is_empty() {
        for c in desk_conversations::Entity::find()
            .filter(desk_conversations::Column::Id.is_in(wanted))
            .all(conn)
            .await?
        {
            let said = json!({ "number": c.conversation_number, "title": c.title });
            details.insert(c.id, said);
        }
    }
    Ok(details)
}

/// What the records behind rule signals say now, by the signal's id: two
/// rules can say different things about one company.
async fn rule_details(db: &PgPool, rows: &[&Model]) -> DomainResult<HashMap<String, Value>> {
    let conn = &orm(db);
    let of = |record: Record| -> Vec<String> {
        rows.iter()
            .filter(|row| row.source_type == record.as_str())
            .map(|row| row.source_id.clone())
            .collect()
    };
    let mut by_source: HashMap<String, Value> = HashMap::new();
    let wanted = of(Record::Deal);
    if !wanted.is_empty() {
        let deals = crm_opportunities::Entity::find()
            .filter(crm_opportunities::Column::Id.is_in(wanted))
            .filter(crm_opportunities::Column::DeletedAt.is_null())
            .all(conn)
            .await?;
        let stages: HashMap<String, String> = crm_pipeline_stages::Entity::find()
            .select_only()
            .column(crm_pipeline_stages::Column::Id)
            .column(crm_pipeline_stages::Column::Name)
            .filter(
                crm_pipeline_stages::Column::Id
                    .is_in(deals.iter().filter_map(|deal| deal.stage_id.clone())),
            )
            .into_tuple::<(String, String)>()
            .all(conn)
            .await?
            .into_iter()
            .collect();
        for deal in deals {
            let said = json!({
                "title": deal.name,
                "balanceDue": deal.amount.to_string(),
                "currency": deal.currency,
                "stage": deal.stage_id.as_ref().and_then(|id| stages.get(id)),
                "dueDate": naive(if deal.status == "won" {
                    deal.actual_close_date
                } else {
                    deal.close_date
                }),
            });
            by_source.insert(deal.id, said);
        }
    }
    let wanted = of(Record::Quote);
    if !wanted.is_empty() {
        for quote in crm_quotes::Entity::find()
            .filter(crm_quotes::Column::Id.is_in(wanted))
            .filter(crm_quotes::Column::DeletedAt.is_null())
            .all(conn)
            .await?
        {
            let said = json!({
                "number": quote.quote_number,
                "title": quote.name,
                "balanceDue": quote.total.to_string(),
                "currency": quote.currency,
                "sentAt": naive(quote.sent_at),
                "dueDate": naive(Some(quote.valid_until)),
            });
            by_source.insert(quote.id, said);
        }
    }

    let dates = rule_dates(db, rows).await?;
    Ok(rows
        .iter()
        .map(|row| {
            // A company or a person is opened from its card.
            let mut said = by_source
                .get(&row.source_id)
                .cloned()
                .unwrap_or_else(|| json!({}));
            let gone = matches!(row.source_type.as_str(), "opportunity" | "quote")
                && !by_source.contains_key(&row.source_id);
            if let Some((name, date)) =
                field_of(row).and_then(|field| dates.get(&(field, row.source_id.clone())))
            {
                said["field"] = json!(name);
                said["dueDate"] = json!(date);
            }
            (row.id.clone(), if gone { Value::Null } else { said })
        })
        .collect())
}

/// A stored date, as the API gives it.
fn naive(at: Option<PrimitiveDateTime>) -> Option<String> {
    at.map(|at| iso_timestamp(at.assume_utc()))
}

/// The custom field a signal's rule watches.
fn field_of(row: &Model) -> Option<String> {
    row.facts["fieldId"].as_str().map(str::to_owned)
}

/// By field and record: the field's name, and the date it holds.
type RuleDates = HashMap<(String, String), (String, Option<String>)>;

async fn rule_dates(db: &PgPool, rows: &[&Model]) -> DomainResult<RuleDates> {
    let conn = &orm(db);
    let fields: Vec<String> = rows.iter().filter_map(|row| field_of(row)).collect();
    let mut dates = RuleDates::new();
    if !fields.is_empty() {
        use custom_field_values::Column as V;
        let names: HashMap<String, String> = custom_field_definitions::Entity::find()
            .select_only()
            .column(custom_field_definitions::Column::Id)
            .column(custom_field_definitions::Column::Name)
            .filter(custom_field_definitions::Column::Id.is_in(fields.clone()))
            .into_tuple::<(String, String)>()
            .all(conn)
            .await?
            .into_iter()
            .collect();
        let values: Vec<(String, String, Option<PrimitiveDateTime>)> =
            custom_field_values::Entity::find()
                .select_only()
                .columns([V::FieldId, V::EntityId, V::ValueDate])
                .filter(V::FieldId.is_in(fields))
                .filter(V::EntityId.is_in(rows.iter().map(|row| row.source_id.clone())))
                .into_tuple()
                .all(conn)
                .await?;
        for (field, record, date) in values {
            if let Some(name) = names.get(&field) {
                dates.insert((field, record), (name.clone(), naive(date)));
            }
        }
    }
    Ok(dates)
}
