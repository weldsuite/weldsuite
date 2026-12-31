//! Rules a workspace writes itself for the `WeldCRM` Inbox (ADR CRM-012):
//! what to look for ([`Trigger`]), after how many days, and the step to
//! suggest. They are stored in the Inbox's settings, next to the kinds that
//! are on.
//!
//! Nothing happens when a customer stays quiet or a deal stands still, so no
//! event can raise these. [`check`] looks once a day, in the workspaces the
//! [`DUE_KIND`] due index lists (only those with a rule that is on), and right
//! after a rule is saved. [`recheck`] closes a signal as soon as an event says
//! its record changed.

use sea_orm::sea_query::{Expr, SelectStatement, Value as Bound};
use sea_orm::{
    ColumnTrait, Condition, EntityTrait, Order, PaginatorTrait, QueryFilter, QueryOrder,
    QuerySelect, QueryTrait,
};
use serde_json::{Map, Value, json};
use time::{Duration, OffsetDateTime, PrimitiveDateTime};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::crm_signals::{self, Column as C};
use weldsuite_schema::tenant::{
    companies, crm_opportunities, crm_quotes, custom_field_definitions, parties, people,
};

use super::sources::{company_in_crm, company_of, person_in_crm};
use super::store::{ACTED, About, Change, DISMISSED, OPEN, close, raise_for_rule};
use super::{Action, Kind, QUIET, load_settings};
use crate::DomainResult;

/// The due index kind of [`check`].
pub const DUE_KIND: &str = "crm_inbox_rules";
/// Most rules a workspace can have.
pub const MAX_RULES: usize = 20;
/// The longest period a rule can look at.
pub const MAX_DAYS: i64 = 365;
/// Most signals of one rule that wait in the Inbox at a time: a rule that
/// matches every customer must not bury the rest. The next ones follow as
/// these are handled.
pub const MAX_WAITING: u64 = 50;
/// How many matches one check looks at to fill those places; some can be
/// about nobody in the CRM.
const CANDIDATES: u64 = 500;
/// How long after its day a won deal is still worth a signal.
const WON_WINDOW: Duration = Duration::days(14);

/// What a rule looks for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Trigger {
    /// Nobody was in touch with a company or person for `days`.
    NoContact,
    /// An open deal has been on the same stage for `days`.
    DealStuck,
    /// An open deal should close within `days`.
    DealClosing,
    /// An open deal's expected close date passed `days` ago.
    DealOverdue,
    /// A deal was won `days` ago.
    DealWon,
    /// A quote was sent `days` ago and has no answer.
    QuoteWaiting,
    /// A quote without an answer expires within `days`.
    QuoteExpiring,
    /// A date the workspace keeps itself (a custom field, such as the end of
    /// a contract) is within `days`.
    DateNear,
}

impl Trigger {
    pub const ALL: [Self; 8] = [
        Self::NoContact,
        Self::DealStuck,
        Self::DealClosing,
        Self::DealOverdue,
        Self::DealWon,
        Self::QuoteWaiting,
        Self::QuoteExpiring,
        Self::DateNear,
    ];
    /// Their names, for a request's validation.
    pub const NAMES: &'static [&'static str] = &[
        "no_contact",
        "deal_stuck",
        "deal_closing",
        "deal_overdue",
        "deal_won",
        "quote_waiting",
        "quote_expiring",
        "date_near",
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::NoContact => "no_contact",
            Self::DealStuck => "deal_stuck",
            Self::DealClosing => "deal_closing",
            Self::DealOverdue => "deal_overdue",
            Self::DealWon => "deal_won",
            Self::QuoteWaiting => "quote_waiting",
            Self::QuoteExpiring => "quote_expiring",
            Self::DateNear => "date_near",
        }
    }

    pub fn parse(name: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|trigger| trigger.as_str() == name)
    }

    fn is_deal(self) -> bool {
        matches!(
            self,
            Self::DealStuck | Self::DealClosing | Self::DealOverdue | Self::DealWon
        )
    }

    fn is_quote(self) -> bool {
        matches!(self, Self::QuoteWaiting | Self::QuoteExpiring)
    }
}

/// The kind of record a rule goes through: `crm_signals.source_type`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Record {
    Company,
    Person,
    Deal,
    Quote,
}

impl Record {
    pub const ALL: [Self; 4] = [Self::Company, Self::Person, Self::Deal, Self::Quote];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Company => "company",
            Self::Person => "person",
            Self::Deal => "opportunity",
            Self::Quote => "quote",
        }
    }

    pub fn parse(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|record| record.as_str() == name)
    }
}

/// One rule. Only what its trigger uses is set ([`Rule::normalized`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rule {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub trigger: Trigger,
    pub days: i64,
    /// Companies or people for [`Trigger::NoContact`]; what the field belongs
    /// to for [`Trigger::DateNear`]; fixed for the others.
    pub record: Record,
    /// The custom field of [`Trigger::DateNear`].
    pub field_id: Option<String>,
    /// Only companies with this status (a slug).
    pub company_status: Option<String>,
    /// Only deals in this pipeline.
    pub pipeline_id: Option<String>,
    /// Only deals and quotes worth at least this, in their own currency.
    pub min_amount: Option<i64>,
    /// The step it suggests: an email, a task or a call.
    pub action: Action,
    /// The email's subject, or the task's title; the app's own without one.
    pub subject: Option<String>,
    /// The email's text.
    pub body: Option<String>,
}

fn text(stored: &Value, key: &str) -> Option<String> {
    stored
        .get(key)
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

impl Rule {
    /// The rule without the options its trigger doesn't use.
    #[must_use]
    pub fn normalized(mut self) -> Self {
        let trigger = self.trigger;
        if trigger.is_deal() {
            self.record = Record::Deal;
        } else if trigger.is_quote() {
            self.record = Record::Quote;
        } else if trigger == Trigger::NoContact && self.record != Record::Person {
            self.record = Record::Company;
        }
        if trigger != Trigger::DateNear {
            self.field_id = None;
        }
        if self.record != Record::Company {
            self.company_status = None;
        }
        if self.record != Record::Deal {
            self.pipeline_id = None;
        }
        if !matches!(self.record, Record::Deal | Record::Quote) {
            self.min_amount = None;
        }
        if self.action != Action::Email {
            self.body = None;
        }
        if self.action == Action::Call {
            self.subject = None;
        }
        self
    }

    /// The stored and the API's shape.
    pub fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "name": self.name,
            "enabled": self.enabled,
            "trigger": self.trigger.as_str(),
            "days": self.days,
            "record": self.record.as_str(),
            "fieldId": self.field_id,
            "companyStatus": self.company_status,
            "pipelineId": self.pipeline_id,
            "minAmount": self.min_amount,
            "action": self.action.as_str(),
            "subject": self.subject,
            "body": self.body,
        })
    }

    /// A stored rule; `None` when this version can't read it.
    pub fn from_stored(stored: &Value) -> Option<Self> {
        let rule = Self {
            id: text(stored, "id")?,
            name: text(stored, "name")?,
            enabled: stored.get("enabled") == Some(&Value::Bool(true)),
            trigger: Trigger::parse(stored.get("trigger")?.as_str()?)?,
            days: stored.get("days")?.as_i64()?.clamp(1, MAX_DAYS),
            record: Record::parse(stored.get("record")?.as_str()?)?,
            field_id: text(stored, "fieldId"),
            company_status: text(stored, "companyStatus"),
            pipeline_id: text(stored, "pipelineId"),
            min_amount: stored.get("minAmount").and_then(Value::as_i64),
            action: Action::parse(stored.get("action")?.as_str()?)?,
            subject: text(stored, "subject"),
            body: text(stored, "body"),
        };
        Some(rule.normalized())
    }

    /// Whether `other` looks for the same thing in the same records, so the
    /// signals of one still say what the other means.
    #[must_use]
    pub fn watches_like(&self, other: &Self) -> bool {
        self.trigger == other.trigger
            && self.record == other.record
            && self.field_id == other.field_id
    }

    /// What a signal keeps of its rule, so it still reads well once the rule
    /// is gone.
    fn facts(&self) -> Value {
        let mut facts = Map::new();
        facts.insert("ruleId".into(), json!(self.id));
        facts.insert("trigger".into(), json!(self.trigger.as_str()));
        facts.insert("days".into(), json!(self.days));
        if let Some(field) = &self.field_id {
            facts.insert("fieldId".into(), json!(field));
        }
        Value::Object(facts)
    }

    /// The ids of the records the rule is about now, the most pressing first.
    fn matches(&self, now: OffsetDateTime) -> SelectStatement {
        match self.record {
            Record::Company => self.companies(now),
            Record::Person => self.people(now),
            Record::Deal => self.deals(now),
            Record::Quote => self.quotes(now),
        }
    }

    fn companies(&self, now: OffsetDateTime) -> SelectStatement {
        use companies::Column as Co;
        let mut which = Condition::all()
            .add(Co::DeletedAt.is_null())
            .add(Co::ArchivedAt.is_null())
            .add(Co::InCrm.eq(true));
        if let Some(status) = &self.company_status {
            which = which.add(Co::Status.eq(status.as_str()));
        }
        let query = companies::Entity::find().select_only().column(Co::Id);
        if let Some(field) = self.date_field() {
            return QueryTrait::into_query(
                query
                    .filter(which.add(date_near(COMPANY_DATE, field, self.days, now)))
                    .order_by(date_of(COMPANY_DATE_VALUE, field), Order::Asc)
                    .order_by_asc(Co::Id),
            );
        }
        let since = naive(now) - Duration::days(self.days);
        QueryTrait::into_query(
            query
                .filter(which.add(Co::CreatedAt.lte(since)))
                .filter(Expr::cust_with_values(
                    format!("\"companies\".\"id\" NOT IN ({TOUCHED_COMPANIES})"),
                    [since],
                ))
                .order_by_desc(Co::UpdatedAt)
                .order_by_asc(Co::Id),
        )
    }

    fn people(&self, now: OffsetDateTime) -> SelectStatement {
        use people::Column as P;
        let which = Condition::all()
            .add(P::DeletedAt.is_null())
            .add(P::ArchivedAt.is_null())
            .add(P::InCrm.eq(true));
        let query = people::Entity::find().select_only().column(P::Id);
        if let Some(field) = self.date_field() {
            return QueryTrait::into_query(
                query
                    .filter(which.add(date_near(PERSON_DATE, field, self.days, now)))
                    .order_by(date_of(PERSON_DATE_VALUE, field), Order::Asc)
                    .order_by_asc(P::Id),
            );
        }
        let since = naive(now) - Duration::days(self.days);
        QueryTrait::into_query(
            query
                .filter(which.add(P::CreatedAt.lte(since)))
                .filter(Expr::cust_with_values(
                    format!("\"people\".\"id\" NOT IN ({TOUCHED_PEOPLE})"),
                    [since],
                ))
                .order_by_desc(P::UpdatedAt)
                .order_by_asc(P::Id),
        )
    }

    fn deals(&self, now: OffsetDateTime) -> SelectStatement {
        use crm_opportunities::Column as O;
        let (today, days) = (midnight(now), Duration::days(self.days));
        let mut which = Condition::all().add(O::DeletedAt.is_null());
        if let Some(pipeline) = &self.pipeline_id {
            which = which.add(O::Pipeline.eq(pipeline.as_str()));
        }
        if let Some(least) = self.min_amount {
            which = which.add(O::Amount.gte(least));
        }
        let open = || O::Status.is_not_in(["won", "lost"]);
        which = match self.trigger {
            Trigger::DealStuck => {
                let since = naive(now) - days;
                which
                    .add(open())
                    .add(O::CreatedAt.lte(since))
                    .add(Expr::cust_with_values(MOVED_SINCE, [since]))
            }
            Trigger::DealClosing => which
                .add(open())
                .add(O::CloseDate.gte(today))
                .add(O::CloseDate.lt(today + days + Duration::DAY)),
            Trigger::DealOverdue => which
                .add(open())
                .add(O::CloseDate.lt(today - days + Duration::DAY)),
            Trigger::DealWon => {
                let day = naive(now) - days;
                which
                    .add(O::Status.eq("won"))
                    .add(O::ActualCloseDate.lte(day))
                    .add(O::ActualCloseDate.gt(day - WON_WINDOW))
            }
            _ => match self.date_field() {
                Some(field) => which.add(date_near(DEAL_DATE, field, self.days, now)),
                None => which.add(Expr::cust("false")),
            },
        };
        QueryTrait::into_query(
            crm_opportunities::Entity::find()
                .select_only()
                .column(O::Id)
                .filter(which)
                .order_by_desc(O::Amount)
                .order_by_asc(O::Id),
        )
    }

    fn quotes(&self, now: OffsetDateTime) -> SelectStatement {
        use crm_quotes::Column as Q;
        let (today, days) = (midnight(now), Duration::days(self.days));
        let mut which = is_unanswered(now);
        if let Some(least) = self.min_amount {
            which = which.add(Q::Total.gte(least));
        }
        which = if self.trigger == Trigger::QuoteWaiting {
            which.add(Q::SentAt.lte(naive(now) - days))
        } else {
            which.add(Q::ValidUntil.lt(today + days + Duration::DAY))
        };
        QueryTrait::into_query(
            crm_quotes::Entity::find()
                .select_only()
                .column(Q::Id)
                .filter(which)
                .order_by_desc(Q::Total)
                .order_by_asc(Q::Id),
        )
    }

    fn date_field(&self) -> Option<&str> {
        self.field_id
            .as_deref()
            .filter(|_| self.trigger == Trigger::DateNear)
    }

    /// The signals this rule raised.
    fn raised(&self) -> Condition {
        Condition::all()
            .add(C::Kind.eq(Kind::Rule.as_str()))
            .add(raised_by([self.id.as_str()]))
    }
}

/// The signals raised by any of these rules.
pub(super) fn raised_by<'a>(rules: impl IntoIterator<Item = &'a str>) -> Condition {
    let rule = Expr::cust("\"crm_signals\".\"facts\"->>'ruleId'");
    Condition::all().add(sea_orm::ExprTrait::is_in(
        rule,
        rules.into_iter().map(str::to_owned),
    ))
}

fn naive(at: OffsetDateTime) -> PrimitiveDateTime {
    PrimitiveDateTime::new(at.date(), at.time())
}

fn midnight(at: OffsetDateTime) -> PrimitiveDateTime {
    PrimitiveDateTime::new(at.date(), time::Time::MIDNIGHT)
}

/// A quote the customer has and can still accept: it is valid through the end
/// of its last day.
pub(super) fn is_unanswered(now: OffsetDateTime) -> Condition {
    use crm_quotes::Column as Q;
    Condition::all()
        .add(Q::DeletedAt.is_null())
        .add(Q::Status.is_in(["sent", "viewed"]))
        .add(Q::SentAt.is_not_null())
        .add(Q::SignedAt.is_null())
        .add(Q::ValidUntil.gte(midnight(now)))
}

// ── What the entities can't say ──────────────────────────────────────────────

/// The deal never moved to another stage since `$1`; the audit log keeps
/// every move, as the board's "time in stage" reads it.
const MOVED_SINCE: &str = "NOT EXISTS (SELECT 1 FROM \"audit_logs\" l \
     WHERE l.\"entity_type\" = 'opportunity' AND l.\"entity_id\" = \"crm_opportunities\".\"id\" \
     AND l.\"action\" = 'stage_changed' AND l.\"created_at\" > $1)";

macro_rules! date_sql {
    ($table:literal, $entity:literal) => {
        concat!(
            "EXISTS (SELECT 1 FROM \"custom_field_values\" v \
             JOIN \"custom_field_definitions\" d ON d.\"id\" = v.\"field_id\" AND d.\"deleted_at\" IS NULL \
             WHERE v.\"field_id\" = $1 AND v.\"entity_type\" = '",
            $entity,
            "' AND v.\"entity_id\" = \"",
            $table,
            "\".\"id\" AND v.\"value_date\" >= $2 AND v.\"value_date\" < $3)"
        )
    };
}
const COMPANY_DATE: &str = date_sql!("companies", "company");
const PERSON_DATE: &str = date_sql!("people", "person");
const DEAL_DATE: &str = date_sql!("crm_opportunities", "opportunity");

const COMPANY_DATE_VALUE: &str = "(SELECT min(v.\"value_date\") FROM \"custom_field_values\" v \
     WHERE v.\"field_id\" = $1 AND v.\"entity_id\" = \"companies\".\"id\")";
const PERSON_DATE_VALUE: &str = "(SELECT min(v.\"value_date\") FROM \"custom_field_values\" v \
     WHERE v.\"field_id\" = $1 AND v.\"entity_id\" = \"people\".\"id\")";

fn date_near(sql: &'static str, field: &str, days: i64, now: OffsetDateTime) -> Expr {
    let today = midnight(now);
    let until = today + Duration::days(days + 1);
    Expr::cust_with_values(
        sql,
        [
            Bound::from(field.to_owned()),
            Bound::from(today),
            Bound::from(until),
        ],
    )
}

fn date_of(sql: &'static str, field: &str) -> Expr {
    Expr::cust_with_values(sql, [field.to_owned()])
}

/// The people someone was in touch with since `$1`, or has something planned
/// with: a call, email or meeting on their record, an email from or to their
/// address in any of the workspace's mailboxes, a phone call or a support
/// conversation. Only whether there was contact leaves this query, never
/// with whom or about what.
macro_rules! touched_people {
    () => {
        "SELECT p.\"id\" FROM \"people\" p WHERE lower(p.\"email\") IN (\
             SELECT lower(m.\"from\"->>'email') FROM \"mail_messages\" m \
             WHERE m.\"sent_date\" >= $1 AND NOT coalesce(m.\"is_draft\", false) \
               AND NOT coalesce(m.\"is_spam\", false) AND m.\"from\"->>'email' IS NOT NULL \
             UNION SELECT lower(r.\"line\"->>'email') FROM \"mail_messages\" m, \
               jsonb_array_elements(\
                 CASE WHEN jsonb_typeof(m.\"to\") = 'array' THEN m.\"to\" ELSE '[]'::jsonb END || \
                 CASE WHEN jsonb_typeof(m.\"cc\") = 'array' THEN m.\"cc\" ELSE '[]'::jsonb END) AS r(\"line\") \
             WHERE m.\"sent_date\" >= $1 AND NOT coalesce(m.\"is_draft\", false) \
               AND NOT coalesce(m.\"is_spam\", false) AND r.\"line\"->>'email' IS NOT NULL \
             UNION SELECT lower(d.\"email\") FROM \"desk_conversations\" d \
             WHERE d.\"last_message_at\" >= $1 AND d.\"email\" IS NOT NULL) \
         UNION SELECT unnest(ARRAY[a.\"person_id\", a.\"contact_id\"]) FROM \"crm_activities\" a \
         WHERE a.\"deleted_at\" IS NULL AND a.\"status\" <> 'cancelled' \
           AND a.\"type\" IN ('call', 'email', 'meeting', 'sms', 'linkedin', 'demo', 'presentation') \
           AND coalesce(a.\"start_time\", a.\"due_date\", a.\"created_at\") >= $1 \
         UNION SELECT d.\"contact_id\" FROM \"desk_conversations\" d WHERE d.\"last_message_at\" >= $1 \
         UNION SELECT v.\"contact_id\" FROM \"voip_calls\" v WHERE v.\"initiated_at\" >= $1"
    };
}

const TOUCHED_PEOPLE: &str = concat!(
    "SELECT t.\"id\" FROM (",
    touched_people!(),
    ") t WHERE t.\"id\" IS NOT NULL"
);

/// The companies of those people, and the ones contacted directly.
const TOUCHED_COMPANIES: &str = concat!(
    "SELECT t.\"id\" FROM (SELECT pc.\"company_id\" AS \"id\" FROM \"person_companies\" pc \
     WHERE pc.\"ended_at\" IS NULL AND pc.\"person_id\" IN (",
    touched_people!(),
    ") UNION SELECT unnest(ARRAY[a.\"customer_id\", a.\"counterparty_id\", y.\"company_id\"]) \
     FROM \"crm_activities\" a LEFT JOIN \"parties\" y ON y.\"id\" = a.\"counterparty_id\" \
     WHERE a.\"deleted_at\" IS NULL AND a.\"status\" <> 'cancelled' \
       AND a.\"type\" IN ('call', 'email', 'meeting', 'sms', 'linkedin', 'demo', 'presentation') \
       AND coalesce(a.\"start_time\", a.\"due_date\", a.\"created_at\") >= $1 \
     UNION SELECT v.\"customer_id\" FROM \"voip_calls\" v WHERE v.\"initiated_at\" >= $1 \
     UNION SELECT c.\"id\" FROM \"companies\" c JOIN \"mail_messages\" m ON m.\"sent_date\" >= $1 \
       AND NOT coalesce(m.\"is_draft\", false) AND NOT coalesce(m.\"is_spam\", false) \
       AND lower(m.\"from\"->>'email') = lower(c.\"email\") \
     UNION SELECT c.\"id\" FROM \"mail_messages\" m, jsonb_array_elements(\
         CASE WHEN jsonb_typeof(m.\"to\") = 'array' THEN m.\"to\" ELSE '[]'::jsonb END || \
         CASE WHEN jsonb_typeof(m.\"cc\") = 'array' THEN m.\"cc\" ELSE '[]'::jsonb END) AS r(\"line\") \
       JOIN \"companies\" c ON lower(c.\"email\") = lower(r.\"line\"->>'email') \
       WHERE m.\"sent_date\" >= $1 AND NOT coalesce(m.\"is_draft\", false) \
         AND NOT coalesce(m.\"is_spam\", false)\
     ) t WHERE t.\"id\" IS NOT NULL"
);

// ── Checking ─────────────────────────────────────────────────────────────────

/// How many records a rule is about now.
///
/// # Errors
///
/// The tenant database's.
pub async fn count(db: &PgPool, rule: &Rule, now: OffsetDateTime) -> DomainResult<u64> {
    let conn = &orm(db);
    let ids = rule.matches(now);
    Ok(match rule.record {
        Record::Company => {
            companies::Entity::find()
                .filter(companies::Column::Id.in_subquery(ids))
                .count(conn)
                .await?
        }
        Record::Person => {
            people::Entity::find()
                .filter(people::Column::Id.in_subquery(ids))
                .count(conn)
                .await?
        }
        Record::Deal => {
            crm_opportunities::Entity::find()
                .filter(crm_opportunities::Column::Id.in_subquery(ids))
                .count(conn)
                .await?
        }
        Record::Quote => {
            crm_quotes::Entity::find()
                .filter(crm_quotes::Column::Id.in_subquery(ids))
                .count(conn)
                .await?
        }
    })
}

/// Runs one rule: closes its signals that are over (all of them when the
/// rule is off) and fills its places in the Inbox.
///
/// # Errors
///
/// The tenant database's.
pub async fn check_one(db: &PgPool, rule: &Rule, now: OffsetDateTime) -> DomainResult<Vec<Change>> {
    if !rule.enabled {
        return stop(db, &rule.id, now).await;
    }
    let over = rule
        .raised()
        .add(C::SourceId.not_in_subquery(rule.matches(now)));
    let mut changes = close(db, Kind::Rule, over, now).await?;

    let conn = &orm(db);
    // Snoozed ones wait for their day, not for a place.
    let waiting = crm_signals::Entity::find()
        .filter(rule.raised())
        .filter(C::Status.eq(OPEN))
        .filter(
            Condition::any()
                .add(C::SnoozedUntil.is_null())
                .add(C::SnoozedUntil.lte(now)),
        )
        .count(conn)
        .await?;
    let mut places = MAX_WAITING.saturating_sub(waiting);
    if places == 0 {
        return Ok(changes);
    }
    // Already in the Inbox, or handled a short while ago.
    let known = crm_signals::Entity::find()
        .select_only()
        .column(C::SourceId)
        .filter(rule.raised())
        .filter(
            Condition::any().add(C::Status.eq(OPEN)).add(
                Condition::all()
                    .add(C::Status.is_in([ACTED, DISMISSED]))
                    .add(C::HandledAt.gt(now - QUIET)),
            ),
        );
    for id in candidates(db, rule, QueryTrait::into_query(known), now).await? {
        if places == 0 {
            break;
        }
        let about = about(db, rule.record, &id).await?;
        let raised = raise_for_rule(db, rule, &id, &about, rule.facts(), now).await?;
        if let Some(change) = raised {
            places -= 1;
            changes.push(change);
        }
    }
    Ok(changes)
}

/// The rule's matches that aren't `known`, the most pressing first.
async fn candidates(
    db: &PgPool,
    rule: &Rule,
    known: SelectStatement,
    now: OffsetDateTime,
) -> DomainResult<Vec<String>> {
    let mut query = rule.matches(now);
    let id = match rule.record {
        Record::Company => companies::Column::Id.not_in_subquery(known),
        Record::Person => people::Column::Id.not_in_subquery(known),
        Record::Deal => crm_opportunities::Column::Id.not_in_subquery(known),
        Record::Quote => crm_quotes::Column::Id.not_in_subquery(known),
    };
    query.and_where(id).limit(CANDIDATES);
    let rows = sea_orm::ConnectionTrait::query_all(&orm(db), &query).await?;
    let mut ids = Vec::with_capacity(rows.len());
    for row in rows {
        ids.push(row.try_get_by_index::<String>(0)?);
    }
    Ok(ids)
}

/// Runs every rule of the workspace. `None` when none is on, so there is
/// nothing to come back for.
///
/// # Errors
///
/// The tenant database's.
pub async fn check(db: &PgPool, now: OffsetDateTime) -> DomainResult<Option<Vec<Change>>> {
    let rules = load_settings(db).await?.rules;
    if !rules.iter().any(|rule| rule.enabled) {
        return Ok(None);
    }
    let mut changes = Vec::new();
    for rule in rules.iter().filter(|rule| rule.enabled) {
        changes.extend(check_one(db, rule, now).await?);
    }
    Ok(Some(changes))
}

/// Closes every open signal of a rule that was switched off or deleted.
///
/// # Errors
///
/// The tenant database's.
pub async fn stop(db: &PgPool, rule_id: &str, now: OffsetDateTime) -> DomainResult<Vec<Change>> {
    close(db, Kind::Rule, raised_by([rule_id]), now).await
}

/// A record changed: closes the open rule signals about it that no longer
/// hold. It raises none; that waits for the daily check.
pub(super) async fn recheck(
    db: &PgPool,
    record: Record,
    id: &str,
    now: OffsetDateTime,
) -> DomainResult<Vec<Change>> {
    let about_it = || {
        Condition::all()
            .add(C::SourceType.eq(record.as_str()))
            .add(C::SourceId.eq(id))
    };
    let open = crm_signals::Entity::find()
        .filter(C::Kind.eq(Kind::Rule.as_str()))
        .filter(C::Status.eq(OPEN))
        .filter(about_it())
        .count(&orm(db))
        .await?;
    if open == 0 {
        return Ok(Vec::new());
    }
    let rules = load_settings(db).await?.rules;
    let mut changes = Vec::new();
    for rule in rules.iter().filter(|rule| rule.record == record) {
        let over = about_it()
            .add(rule.raised())
            .add(C::SourceId.not_in_subquery(rule.matches(now)));
        changes.extend(close(db, Kind::Rule, over, now).await?);
    }
    Ok(changes)
}

/// Whose record this is: who the signal is about.
async fn about(db: &PgPool, record: Record, id: &str) -> DomainResult<About> {
    match record {
        Record::Company => Ok(About {
            company_id: company_in_crm(db, id).await?,
            person_id: None,
        }),
        Record::Person => {
            let person_id = person_in_crm(db, Some(id), None).await?;
            let company_id = match &person_id {
                Some(person) => company_of(db, person).await?,
                None => None,
            };
            Ok(About {
                company_id,
                person_id,
            })
        }
        Record::Deal => {
            use crm_opportunities::Column as O;
            let found: Option<(String, Option<String>, Option<String>)> =
                crm_opportunities::Entity::find_by_id(id.to_owned())
                    .select_only()
                    .columns([O::CustomerId, O::CounterpartyId, O::PrimaryPersonId])
                    .into_tuple()
                    .one(&orm(db))
                    .await?;
            let (customer, party, person) = found.unwrap_or_default();
            customer_of(db, &customer, party.as_deref(), person.as_deref()).await
        }
        Record::Quote => {
            use crm_quotes::Column as Q;
            let found: Option<(String, Option<String>, Option<String>)> =
                crm_quotes::Entity::find_by_id(id.to_owned())
                    .select_only()
                    .columns([Q::CustomerId, Q::CounterpartyId, Q::PersonId])
                    .into_tuple()
                    .one(&orm(db))
                    .await?;
            let (customer, party, person) = found.unwrap_or_default();
            customer_of(db, &customer, party.as_deref(), person.as_deref()).await
        }
    }
}

/// A deal and a quote name their customer by the company itself, or by the
/// `parties` row around a company or a person.
async fn customer_of(
    db: &PgPool,
    customer: &str,
    party: Option<&str>,
    person: Option<&str>,
) -> DomainResult<About> {
    let mut about = About::default();
    if let Some(person) = person {
        about.person_id = person_in_crm(db, Some(person), None).await?;
    }
    for id in [party, Some(customer)].into_iter().flatten() {
        if about.company_id.is_some() || id.is_empty() {
            continue;
        }
        about.company_id = company_in_crm(db, id).await?;
        let wrapped: Option<(Option<String>, Option<String>)> =
            parties::Entity::find_by_id(id.to_owned())
                .select_only()
                .columns([parties::Column::CompanyId, parties::Column::PersonId])
                .into_tuple()
                .one(&orm(db))
                .await?;
        let (company, person) = wrapped.unwrap_or_default();
        if let (None, Some(company)) = (&about.company_id, company) {
            about.company_id = company_in_crm(db, &company).await?;
        }
        if let (None, Some(person)) = (&about.person_id, person) {
            about.person_id = person_in_crm(db, Some(&person), None).await?;
        }
    }
    Ok(about)
}

/// What a date field belongs to, when a rule can watch it: a live date field
/// of companies, people or deals.
///
/// # Errors
///
/// The tenant database's.
pub async fn record_of_date_field(db: &PgPool, field_id: &str) -> DomainResult<Option<Record>> {
    use custom_field_definitions::Column as D;
    let entity: Option<String> = custom_field_definitions::Entity::find_by_id(field_id.to_owned())
        .select_only()
        .column(D::EntityType)
        .filter(D::DeletedAt.is_null())
        .filter(D::FieldType.eq("date"))
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(entity
        .and_then(|entity| Record::parse(&entity))
        .filter(|record| *record != Record::Quote))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule(trigger: Trigger) -> Rule {
        Rule {
            id: "crul_1".to_owned(),
            name: "Quiet customers".to_owned(),
            enabled: true,
            trigger,
            days: 30,
            record: Record::Company,
            field_id: Some("cfd_1".to_owned()),
            company_status: Some("active".to_owned()),
            pipeline_id: Some("pip_1".to_owned()),
            min_amount: Some(500),
            action: Action::Email,
            subject: Some("Hello".to_owned()),
            body: Some("How are you?".to_owned()),
        }
        .normalized()
    }

    #[test]
    fn names_and_triggers_agree() {
        let names: Vec<&str> = Trigger::ALL.iter().map(|t| t.as_str()).collect();
        assert_eq!(names, Trigger::NAMES);
        for trigger in Trigger::ALL {
            assert_eq!(Trigger::parse(trigger.as_str()), Some(trigger));
        }
    }

    #[test]
    fn a_rule_reads_back_as_it_was_stored() {
        for trigger in Trigger::ALL {
            let rule = rule(trigger);
            assert_eq!(Rule::from_stored(&rule.to_json()), Some(rule));
        }
        assert_eq!(Rule::from_stored(&json!({ "id": "crul_1" })), None);
    }

    #[test]
    fn a_rule_keeps_only_what_its_trigger_uses() {
        let quiet = rule(Trigger::NoContact);
        assert_eq!(quiet.company_status.as_deref(), Some("active"));
        assert_eq!((quiet.min_amount, &quiet.pipeline_id), (None, &None));
        assert_eq!(quiet.field_id, None);
        let stuck = rule(Trigger::DealStuck);
        assert_eq!(stuck.record, Record::Deal);
        assert_eq!(stuck.min_amount, Some(500));
        assert_eq!(stuck.company_status, None);
        let quote = rule(Trigger::QuoteWaiting);
        assert_eq!((quote.record, quote.pipeline_id), (Record::Quote, None));
        assert_eq!(rule(Trigger::DateNear).field_id.as_deref(), Some("cfd_1"));

        let call = Rule {
            action: Action::Call,
            ..rule(Trigger::DealStuck)
        }
        .normalized();
        assert_eq!((call.subject, call.body), (None, None));
    }
}
