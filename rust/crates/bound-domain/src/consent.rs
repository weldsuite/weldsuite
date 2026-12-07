//! Subscriptions per person and topic with their proof log: subscribe,
//! confirm (double opt-in), unsubscribe, cleaned and complained, erase, and
//! the suppression list.
//!
//! Every change of a subscription writes a `bound_consent_events` row: who
//! did it, how, when, and (only there) from which address and browser. The
//! log keeps the email as a hash. Rows that change together change in one
//! transaction, and one person's changes are serialised by an advisory lock.
//! Nothing here publishes an event: the caller publishes
//! `bound_subscription.*` for the rows these functions return (the payload
//! comes from [`subscription_event_data`], which never carries the consent
//! address or browser).

use std::collections::BTreeSet;

use sea_orm::ActiveValue::{NotSet, Set, Unchanged};
use sea_orm::sea_query::OnConflict;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde_json::{Map, Value, json};
use sqlx::PgConnection;
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use weldsuite_db::{OrmConn, PgPool, orm, orm_error};
use weldsuite_kit::generate_id;
use weldsuite_schema::tenant::{
    bound_consent_events, bound_events, bound_sends, bound_settings, bound_subscriptions,
    bound_suppressions, bound_topics, people,
};

use crate::email::{email_hash, normalize_email};
use crate::people::advisory_lock;
use crate::tokens::{CONFIRM_VALID_DAYS, confirm_token, hash_confirm_token, parse_confirm_token};

/// A subscription's statuses.
pub const PENDING: &str = "pending";
pub const SUBSCRIBED: &str = "subscribed";
pub const UNSUBSCRIBED: &str = "unsubscribed";
pub const CLEANED: &str = "cleaned";
pub const COMPLAINED: &str = "complained";

/// How the person came to subscribe.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    Form,
    Api,
    Import,
    Checkout,
    Manual,
    PreferenceCentre,
    Connect,
}

impl Source {
    /// The stored word: `form`, `api`, `import`, `checkout`, `manual`,
    /// `preference_centre` or `connect`.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Form => "form",
            Self::Api => "api",
            Self::Import => "import",
            Self::Checkout => "checkout",
            Self::Manual => "manual",
            Self::PreferenceCentre => "preference_centre",
            Self::Connect => "connect",
        }
    }
}

/// Who made the change.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Actor {
    /// The subscriber themselves (a form, a link).
    Contact,
    /// A workspace member, by user id.
    Member(String),
    /// The system (a bounce, a complaint, an import's rule).
    System,
}

impl Actor {
    /// `actor_type` and `actor_id` as stored.
    fn parts(&self) -> (&'static str, Option<&str>) {
        match self {
            Self::Contact => ("contact", None),
            Self::Member(id) => ("member", Some(id.as_str())),
            Self::System => ("system", None),
        }
    }
}

/// The proof of a consent act. The address and the browser go on the
/// subscription and the consent log only, never into an entity event.
#[derive(Debug, Clone)]
pub struct Evidence {
    pub source: Source,
    pub source_id: Option<String>,
    pub consent_text: Option<String>,
    pub ip: Option<String>,
    pub user_agent: Option<String>,
    pub actor: Actor,
    /// How consent was given, in the actor's words (kept in the log's detail).
    pub note: Option<String>,
}

/// One person, one topic.
#[derive(Debug, Clone, Copy)]
pub struct SubscribeRequest<'a> {
    pub workspace_id: &'a str,
    pub person_id: &'a str,
    pub email: &'a str,
    pub topic_id: &'a str,
    pub double_opt_in: bool,
    pub evidence: &'a Evidence,
    /// A confirmation token (`<workspace id>.<32 random>`) to reuse, so one
    /// mail confirms several topics; a new one is made when `None`.
    pub confirm_token: Option<&'a str>,
}

/// What [`subscribe`] did.
#[derive(Debug, Clone)]
pub enum SubscribeOutcome {
    /// New or re-subscribed, confirmed now.
    Subscribed(bound_subscriptions::Model),
    /// Waiting for the confirmation; the caller sends the mail.
    Pending {
        subscription: bound_subscriptions::Model,
        confirm_token: String,
    },
    /// Subscribed and confirmed already: nothing written.
    AlreadySubscribed(bound_subscriptions::Model),
    /// The address is on the suppression list: nothing written.
    Suppressed,
}

/// What [`confirm`] did.
#[derive(Debug, Clone)]
pub enum ConfirmOutcome {
    /// The rows confirmed now. Empty when the link was used before (the rows
    /// are subscribed already).
    Confirmed(Vec<bound_subscriptions::Model>),
    /// The link is older than [`CONFIRM_VALID_DAYS`] days.
    Expired,
    /// No such token, or nothing left to confirm.
    Invalid,
}

/// A hard bounce or a complaint.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mark {
    Cleaned,
    Complained,
}

impl Mark {
    const fn status(self) -> &'static str {
        match self {
            Self::Cleaned => CLEANED,
            Self::Complained => COMPLAINED,
        }
    }

    /// The statuses this mark overrides: a complaint beats everything, a
    /// bounce does not undo an unsubscribe or a complaint.
    const fn overrides(self) -> &'static [&'static str] {
        match self {
            Self::Cleaned => &[SUBSCRIBED, PENDING],
            Self::Complained => &[SUBSCRIBED, PENDING, UNSUBSCRIBED, CLEANED],
        }
    }
}

/// The `bound_subscription` entity event payload (no ip, no user agent).
#[must_use]
pub fn subscription_event_data(row: &bound_subscriptions::Model) -> Value {
    let at = |value: Option<OffsetDateTime>| {
        value
            .and_then(|at| at.format(&Rfc3339).ok())
            .map(Value::String)
    };
    json!({
        "id": row.id,
        "personId": row.person_id,
        "topicId": row.topic_id,
        "email": row.email,
        "status": row.status,
        "source": row.source,
        "sourceId": row.source_id,
        "requestedAt": at(Some(row.requested_at)),
        "confirmedAt": at(row.confirmed_at),
        "unsubscribedAt": at(row.unsubscribed_at),
        "unsubscribeReason": row.unsubscribe_reason,
    })
}

/// The token's hash for a row that cannot hold the plain one: the plain hash
/// is unique, and the first row of a shared token holds it. [`confirm`]
/// finds the others by this hash, for the person the first row belongs to.
fn derived_hash(token: &str, topic_id: &str) -> String {
    hash_confirm_token(&format!("{token}|{topic_id}"))
}

/// An error from a statement on a transaction `begin` or `commit`.
fn tx_error(error: sqlx::Error) -> DbErr {
    orm_error(error)
}

// ── the log ─────────────────────────────────────────────────────────────────

struct Entry<'a> {
    person_id: &'a str,
    topic_id: Option<&'a str>,
    subscription_id: Option<&'a str>,
    email_hash: &'a str,
    action: &'a str,
    evidence: &'a Evidence,
    extra: Vec<(&'static str, Value)>,
}

/// Write one consent event.
async fn log<C: ConnectionTrait>(conn: &C, entry: Entry<'_>) -> Result<(), DbErr> {
    let evidence = entry.evidence;
    let (actor_type, actor_id) = evidence.actor.parts();
    let mut detail = Map::new();
    if let Some(note) = &evidence.note {
        detail.insert("note".to_owned(), Value::String(note.clone()));
    }
    for (key, value) in entry.extra {
        if !value.is_null() {
            detail.insert(key.to_owned(), value);
        }
    }
    bound_consent_events::Entity::insert(bound_consent_events::ActiveModel {
        id: Set(generate_id("bcev")),
        person_id: Set(entry.person_id.to_owned()),
        topic_id: Set(entry.topic_id.map(str::to_owned)),
        subscription_id: Set(entry.subscription_id.map(str::to_owned)),
        email_hash: Set(entry.email_hash.to_owned()),
        action: Set(entry.action.to_owned()),
        source: Set(evidence.source.as_str().to_owned()),
        actor_type: Set(actor_type.to_owned()),
        actor_id: Set(actor_id.map(str::to_owned)),
        ip: Set(evidence.ip.clone()),
        user_agent: Set(evidence.user_agent.clone()),
        detail: Set((!detail.is_empty()).then_some(Value::Object(detail))),
        created_at: Set(OffsetDateTime::now_utc()),
    })
    .exec_without_returning(conn)
    .await?;
    Ok(())
}

async fn suppressed<C: ConnectionTrait>(conn: &C, hash: &str) -> Result<bool, DbErr> {
    Ok(bound_suppressions::Entity::find()
        .filter(bound_suppressions::Column::EmailHash.eq(hash))
        .one(conn)
        .await?
        .is_some())
}

/// Whether this address is on the suppression list (erased or blocked by a
/// member): nothing is sent to it and nobody can subscribe it.
///
/// # Errors
/// A failed statement.
pub async fn is_suppressed(db: &PgPool, email: &str) -> Result<bool, DbErr> {
    suppressed(&orm(db), &email_hash(email)).await
}

// ── defaults ────────────────────────────────────────────────────────────────

const SETTINGS_ID: &str = "bset_default";
const DEFAULT_TOPIC_ID: &str = "btop_default";

/// The workspace's settings row and its default topic ("Newsletter"), made
/// when missing. Safe under concurrency: both rows have a fixed id, so two
/// first reads make one of each. Signups without a topic use the default
/// topic.
///
/// # Errors
/// A failed statement.
pub async fn ensure_defaults(
    db: &PgPool,
) -> Result<(bound_settings::Model, bound_topics::Model), DbErr> {
    let orm = orm(db);
    let settings = bound_settings::Entity::find()
        .order_by_asc(bound_settings::Column::CreatedAt)
        .one(&orm)
        .await?;
    let topic = bound_topics::Entity::find()
        .filter(bound_topics::Column::IsDefault.eq(true))
        .one(&orm)
        .await?;
    if let (Some(settings), Some(topic)) = (&settings, &topic) {
        return Ok((settings.clone(), topic.clone()));
    }
    let now = OffsetDateTime::now_utc();
    if settings.is_none() {
        bound_settings::Entity::insert(bound_settings::ActiveModel {
            id: Set(SETTINGS_ID.to_owned()),
            from_name: Set(None),
            from_email: Set(None),
            reply_to: Set(None),
            postal_address: Set(None),
            footer_text: Set(None),
            double_opt_in: Set(true),
            track_opens: Set(true),
            track_clicks: Set(true),
            brand_logo_url: Set(None),
            brand_color: Set(None),
            locale: Set(None),
            created_at: Set(now),
            updated_at: Set(now),
        })
        .on_conflict(
            OnConflict::column(bound_settings::Column::Id)
                .do_nothing()
                .to_owned(),
        )
        .exec_without_returning(&orm)
        .await?;
    }
    if topic.is_none() {
        bound_topics::Entity::insert(bound_topics::ActiveModel {
            id: Set(DEFAULT_TOPIC_ID.to_owned()),
            name: Set("Newsletter".to_owned()),
            description: Set(None),
            is_default: Set(true),
            visible: Set(true),
            position: Set(0),
            archived_at: Set(None),
            created_at: Set(now),
            updated_at: Set(now),
        })
        .on_conflict(
            OnConflict::column(bound_topics::Column::Id)
                .do_nothing()
                .to_owned(),
        )
        .exec_without_returning(&orm)
        .await?;
    }
    let settings = bound_settings::Entity::find()
        .order_by_asc(bound_settings::Column::CreatedAt)
        .one(&orm)
        .await?
        .ok_or_else(|| DbErr::RecordNotFound("bound_settings".to_owned()))?;
    let topic = bound_topics::Entity::find()
        .filter(bound_topics::Column::IsDefault.eq(true))
        .one(&orm)
        .await?
        .ok_or_else(|| DbErr::RecordNotFound("bound_topics".to_owned()))?;
    Ok((settings, topic))
}

/// Whether subscribing a row that was `previous` needs a fresh double
/// opt-in, whatever the request says: after a complaint always, after an
/// unsubscribe or a hard bounce unless the person asks on their own
/// preference page (its signed link shows the mailbox is theirs).
#[must_use]
pub fn needs_reconfirmation(previous: Option<&str>, source: Source) -> bool {
    match previous {
        Some(COMPLAINED) => true,
        Some(UNSUBSCRIBED | CLEANED) => source != Source::PreferenceCentre,
        _ => false,
    }
}

// ── subscribe ───────────────────────────────────────────────────────────────

/// Subscribe a person to a topic, with the proof of how they agreed.
///
/// A new row is `subscribed`, or `pending` with a confirmation token when
/// `double_opt_in`. A row that was unsubscribed, cleaned or complained needs
/// double opt-in again whatever the request says ([`needs_reconfirmation`]),
/// so a workflow, an API sync or a member cannot put someone who opted out
/// back in the audience; only the person, on their own preference page, may
/// subscribe again without it (unless they complained). A subscribed row is
/// left alone; a pending one gets a new token (the link is sent again) or,
/// without double opt-in, is confirmed. An address on the suppression list
/// writes nothing.
///
/// # Errors
/// A failed statement.
pub async fn subscribe(
    db: &PgPool,
    request: SubscribeRequest<'_>,
) -> Result<SubscribeOutcome, DbErr> {
    let mut tx = db.begin().await.map_err(tx_error)?;
    let outcome = subscribe_on(&mut tx, &request).await?;
    tx.commit().await.map_err(tx_error)?;
    Ok(outcome)
}

#[allow(
    clippy::too_many_lines,
    reason = "one transaction: the checks, the row write and its log entry"
)]
async fn subscribe_on(
    conn: &mut PgConnection,
    request: &SubscribeRequest<'_>,
) -> Result<SubscribeOutcome, DbErr> {
    let email = normalize_email(request.email);
    let hash = email_hash(&email);
    advisory_lock(conn, &format!("bound:person:{}", request.person_id)).await?;
    let orm = OrmConn::new(conn);
    if suppressed(&orm, &hash).await? {
        return Ok(SubscribeOutcome::Suppressed);
    }
    let existing = bound_subscriptions::Entity::find()
        .filter(bound_subscriptions::Column::PersonId.eq(request.person_id))
        .filter(bound_subscriptions::Column::TopicId.eq(request.topic_id))
        .one(&orm)
        .await?;
    if let Some(row) = &existing
        && row.status == SUBSCRIBED
    {
        return Ok(SubscribeOutcome::AlreadySubscribed(row.clone()));
    }
    let previous = existing.as_ref().map(|row| row.status.clone());
    let evidence = request.evidence;
    let double =
        request.double_opt_in || needs_reconfirmation(previous.as_deref(), evidence.source);
    let now = OffsetDateTime::now_utc();

    let token = if double {
        let (token, hash) = match request.confirm_token {
            Some(token) => {
                let plain = hash_confirm_token(token);
                let mut held = bound_subscriptions::Entity::find()
                    .filter(bound_subscriptions::Column::ConfirmTokenHash.eq(plain.as_str()));
                if let Some(row) = &existing {
                    held = held.filter(bound_subscriptions::Column::Id.ne(row.id.as_str()));
                }
                let hash = if held.one(&orm).await?.is_some() {
                    derived_hash(token, request.topic_id)
                } else {
                    plain
                };
                (token.to_owned(), hash)
            }
            None => confirm_token(request.workspace_id),
        };
        Some((token, hash))
    } else {
        None
    };
    let (status, confirmed_at) = if token.is_some() {
        (PENDING, None)
    } else {
        (SUBSCRIBED, Some(now))
    };
    let expires = now + time::Duration::days(CONFIRM_VALID_DAYS);

    let row = if let Some(row) = &existing {
        bound_subscriptions::ActiveModel {
            id: Unchanged(row.id.clone()),
            email: Set(email.clone()),
            status: Set(status.to_owned()),
            source: Set(evidence.source.as_str().to_owned()),
            source_id: Set(evidence.source_id.clone()),
            consent_text: Set(evidence.consent_text.clone()),
            ip: Set(evidence.ip.clone()),
            user_agent: Set(evidence.user_agent.clone()),
            requested_at: Set(now),
            confirmed_at: Set(confirmed_at),
            unsubscribed_at: Set(None),
            unsubscribe_reason: Set(None),
            confirm_token_hash: token
                .as_ref()
                .map_or(NotSet, |(_, hash)| Set(Some(hash.clone()))),
            confirm_expires_at: if token.is_some() {
                Set(Some(expires))
            } else {
                NotSet
            },
            updated_at: Set(now),
            ..Default::default()
        }
        .update(&orm)
        .await?
    } else {
        bound_subscriptions::ActiveModel {
            id: Set(generate_id("bsub")),
            person_id: Set(request.person_id.to_owned()),
            topic_id: Set(request.topic_id.to_owned()),
            email: Set(email.clone()),
            status: Set(status.to_owned()),
            source: Set(evidence.source.as_str().to_owned()),
            source_id: Set(evidence.source_id.clone()),
            consent_text: Set(evidence.consent_text.clone()),
            ip: Set(evidence.ip.clone()),
            user_agent: Set(evidence.user_agent.clone()),
            requested_at: Set(now),
            confirmed_at: Set(confirmed_at),
            unsubscribed_at: Set(None),
            unsubscribe_reason: Set(None),
            confirm_token_hash: Set(token.as_ref().map(|(_, hash)| hash.clone())),
            confirm_expires_at: Set(token.is_some().then_some(expires)),
            last_sent_at: Set(None),
            last_opened_at: Set(None),
            last_clicked_at: Set(None),
            created_at: Set(now),
            updated_at: Set(now),
        }
        .insert(&orm)
        .await?
    };
    log(
        &orm,
        Entry {
            person_id: request.person_id,
            topic_id: Some(request.topic_id),
            subscription_id: Some(&row.id),
            email_hash: &hash,
            action: if double { "requested" } else { "subscribed" },
            evidence,
            extra: vec![
                ("doubleOptIn", json!(double)),
                ("previousStatus", json!(previous)),
                ("consentText", json!(evidence.consent_text)),
                ("sourceId", json!(evidence.source_id)),
            ],
        },
    )
    .await?;
    Ok(match token {
        Some((confirm_token, _)) => SubscribeOutcome::Pending {
            subscription: row,
            confirm_token,
        },
        None => SubscribeOutcome::Subscribed(row),
    })
}

// ── confirm ─────────────────────────────────────────────────────────────────

/// Confirm the pending rows a double opt-in link stands for.
///
/// `token` is the whole `<workspace id>.<32 random>` of the link. Every
/// pending, unexpired row of the mail's topics is confirmed; one whose
/// address went on the suppression list since is left pending. A row asked
/// for again since holds the newer mail's token and is confirmed by that
/// link; this one still confirms the mail's other rows. Following the link
/// again after it worked is `Confirmed` with no rows.
///
/// # Errors
/// A failed statement.
pub async fn confirm(
    db: &PgPool,
    token: &str,
    evidence: &Evidence,
) -> Result<ConfirmOutcome, DbErr> {
    let Some((_, hash)) = parse_confirm_token(token) else {
        return Ok(ConfirmOutcome::Invalid);
    };
    let mut tx = db.begin().await.map_err(tx_error)?;
    let outcome = confirm_on(&mut tx, token, &hash, evidence).await?;
    tx.commit().await.map_err(tx_error)?;
    Ok(outcome)
}

async fn confirm_on(
    conn: &mut PgConnection,
    token: &str,
    hash: &str,
    evidence: &Evidence,
) -> Result<ConfirmOutcome, DbErr> {
    let lookup = OrmConn::new(&mut *conn);
    let mut primary = bound_subscriptions::Entity::find()
        .filter(bound_subscriptions::Column::ConfirmTokenHash.eq(hash))
        .one(&lookup)
        .await?;
    if primary.is_none() {
        // A later request for one of this mail's topics replaced the row
        // that held the token's own hash (it now holds the newer mail's).
        // The mail's other topics still hold `derived_hash(token, topic)`.
        let topic_ids: Vec<String> = bound_topics::Entity::find()
            .select_only()
            .column(bound_topics::Column::Id)
            .into_tuple()
            .all(&lookup)
            .await?;
        let derived: Vec<String> = topic_ids
            .iter()
            .map(|topic_id| derived_hash(token, topic_id))
            .collect();
        if !derived.is_empty() {
            primary = bound_subscriptions::Entity::find()
                .filter(bound_subscriptions::Column::ConfirmTokenHash.is_in(derived))
                .one(&lookup)
                .await?;
        }
    }
    let Some(primary) = primary else {
        return Ok(ConfirmOutcome::Invalid);
    };
    let person_id = primary.person_id.clone();
    advisory_lock(conn, &format!("bound:person:{person_id}")).await?;
    let orm = OrmConn::new(conn);
    let pending: Vec<bound_subscriptions::Model> = bound_subscriptions::Entity::find()
        .filter(bound_subscriptions::Column::PersonId.eq(person_id.as_str()))
        .filter(bound_subscriptions::Column::Status.eq(PENDING))
        .order_by_asc(bound_subscriptions::Column::CreatedAt)
        .all(&orm)
        .await?
        .into_iter()
        .filter(|row| {
            row.confirm_token_hash.as_deref() == Some(hash)
                || row.confirm_token_hash.as_deref()
                    == Some(derived_hash(token, &row.topic_id).as_str())
        })
        .collect();
    if pending.is_empty() {
        // The link worked before, or its rows moved on since.
        return Ok(if primary.status == SUBSCRIBED {
            ConfirmOutcome::Confirmed(Vec::new())
        } else {
            ConfirmOutcome::Invalid
        });
    }
    let now = OffsetDateTime::now_utc();
    let (live, expired): (Vec<_>, Vec<_>) = pending
        .into_iter()
        .partition(|row| row.confirm_expires_at.is_none_or(|at| at > now));
    if live.is_empty() && !expired.is_empty() {
        return Ok(ConfirmOutcome::Expired);
    }
    let mut confirmed = Vec::new();
    for row in live {
        let hash_of_email = email_hash(&row.email);
        if suppressed(&orm, &hash_of_email).await? {
            continue;
        }
        let updated = bound_subscriptions::ActiveModel {
            id: Unchanged(row.id.clone()),
            status: Set(SUBSCRIBED.to_owned()),
            confirmed_at: Set(Some(now)),
            updated_at: Set(now),
            ..Default::default()
        }
        .update(&orm)
        .await?;
        log(
            &orm,
            Entry {
                person_id: &updated.person_id,
                topic_id: Some(&updated.topic_id),
                subscription_id: Some(&updated.id),
                email_hash: &hash_of_email,
                action: "confirmed",
                evidence,
                extra: Vec::new(),
            },
        )
        .await?;
        confirmed.push(updated);
    }
    if confirmed.is_empty() {
        return Ok(ConfirmOutcome::Invalid);
    }
    Ok(ConfirmOutcome::Confirmed(confirmed))
}

// ── unsubscribe, bounce, complaint ──────────────────────────────────────────

/// Unsubscribe a person from one topic (`Some`) or every topic (`None`).
/// Subscribed and pending rows change; rows that ended already stay as they
/// are. Returns the rows it changed.
///
/// # Errors
/// A failed statement.
pub async fn unsubscribe(
    db: &PgPool,
    person_id: &str,
    topic_id: Option<&str>,
    reason: Option<&str>,
    evidence: &Evidence,
) -> Result<Vec<bound_subscriptions::Model>, DbErr> {
    let reason: Option<String> = reason
        .map(str::trim)
        .filter(|reason| !reason.is_empty())
        .map(|reason| reason.chars().take(255).collect());
    let mut tx = db.begin().await.map_err(tx_error)?;
    advisory_lock(&mut tx, &format!("bound:person:{person_id}")).await?;
    let changed = {
        let orm = OrmConn::new(&mut tx);
        let mut find = bound_subscriptions::Entity::find()
            .filter(bound_subscriptions::Column::PersonId.eq(person_id))
            .filter(bound_subscriptions::Column::Status.is_in([SUBSCRIBED, PENDING]));
        if let Some(topic_id) = topic_id {
            find = find.filter(bound_subscriptions::Column::TopicId.eq(topic_id));
        }
        let rows = find
            .order_by_asc(bound_subscriptions::Column::CreatedAt)
            .all(&orm)
            .await?;
        let now = OffsetDateTime::now_utc();
        let mut changed = Vec::with_capacity(rows.len());
        for row in rows {
            let updated = bound_subscriptions::ActiveModel {
                id: Unchanged(row.id.clone()),
                status: Set(UNSUBSCRIBED.to_owned()),
                unsubscribed_at: Set(Some(now)),
                unsubscribe_reason: Set(reason.clone()),
                updated_at: Set(now),
                ..Default::default()
            }
            .update(&orm)
            .await?;
            log(
                &orm,
                Entry {
                    person_id,
                    topic_id: Some(&updated.topic_id),
                    subscription_id: Some(&updated.id),
                    email_hash: &email_hash(&updated.email),
                    action: "unsubscribed",
                    evidence,
                    extra: vec![
                        ("reason", json!(reason)),
                        ("previousStatus", json!(row.status)),
                    ],
                },
            )
            .await?;
            changed.push(updated);
        }
        changed
    };
    tx.commit().await.map_err(tx_error)?;
    Ok(changed)
}

/// A hard bounce (`Cleaned`) or a complaint (`Complained`): every
/// subscription of the person the mark overrides, logged. Returns the rows it
/// changed.
///
/// # Errors
/// A failed statement.
pub async fn mark(
    db: &PgPool,
    person_id: &str,
    mark: Mark,
    evidence: &Evidence,
) -> Result<Vec<bound_subscriptions::Model>, DbErr> {
    let mut tx = db.begin().await.map_err(tx_error)?;
    advisory_lock(&mut tx, &format!("bound:person:{person_id}")).await?;
    let changed = {
        let orm = OrmConn::new(&mut tx);
        let rows = bound_subscriptions::Entity::find()
            .filter(bound_subscriptions::Column::PersonId.eq(person_id))
            .filter(bound_subscriptions::Column::Status.is_in(mark.overrides().iter().copied()))
            .order_by_asc(bound_subscriptions::Column::CreatedAt)
            .all(&orm)
            .await?;
        let now = OffsetDateTime::now_utc();
        let mut changed = Vec::with_capacity(rows.len());
        for row in rows {
            let updated = bound_subscriptions::ActiveModel {
                id: Unchanged(row.id.clone()),
                status: Set(mark.status().to_owned()),
                unsubscribed_at: Set(row.unsubscribed_at.or(Some(now))),
                updated_at: Set(now),
                ..Default::default()
            }
            .update(&orm)
            .await?;
            log(
                &orm,
                Entry {
                    person_id,
                    topic_id: Some(&updated.topic_id),
                    subscription_id: Some(&updated.id),
                    email_hash: &email_hash(&updated.email),
                    action: mark.status(),
                    evidence,
                    extra: vec![("previousStatus", json!(row.status))],
                },
            )
            .await?;
            changed.push(updated);
        }
        changed
    };
    tx.commit().await.map_err(tx_error)?;
    Ok(changed)
}

// ── erase ───────────────────────────────────────────────────────────────────

/// Erase a person from `WeldBound`: their subscriptions, sends and open and
/// click events are deleted; their address stays only as a hash on the
/// suppression list (reason `erased`), so it is not mailed or subscribed
/// again; the consent log keeps what happened and when, as hashes, without
/// address, browser or the member's note. The person row itself is the CRM's
/// and stays.
///
/// # Errors
/// A failed statement.
pub async fn erase(db: &PgPool, person_id: &str, evidence: &Evidence) -> Result<(), DbErr> {
    let mut tx = db.begin().await.map_err(tx_error)?;
    advisory_lock(&mut tx, &format!("bound:person:{person_id}")).await?;
    {
        let orm = OrmConn::new(&mut tx);
        let mut hashes: BTreeSet<String> = BTreeSet::new();
        let emails: Vec<String> = bound_subscriptions::Entity::find()
            .select_only()
            .column(bound_subscriptions::Column::Email)
            .filter(bound_subscriptions::Column::PersonId.eq(person_id))
            .into_tuple()
            .all(&orm)
            .await?;
        let person_email: Option<Option<String>> = people::Entity::find()
            .select_only()
            .column(people::Column::Email)
            .filter(people::Column::Id.eq(person_id))
            .into_tuple()
            .one(&orm)
            .await?;
        for email in emails.into_iter().chain(person_email.flatten()) {
            let email = normalize_email(&email);
            if !email.is_empty() {
                hashes.insert(email_hash(&email));
            }
        }
        let now = OffsetDateTime::now_utc();
        let (_, actor_id) = evidence.actor.parts();
        for hash in &hashes {
            bound_suppressions::Entity::insert(bound_suppressions::ActiveModel {
                id: Set(generate_id("bsup")),
                email_hash: Set(hash.clone()),
                reason: Set("erased".to_owned()),
                note: Set(None),
                created_by: Set(actor_id.map(str::to_owned)),
                created_at: Set(now),
            })
            .on_conflict(
                OnConflict::column(bound_suppressions::Column::EmailHash)
                    .do_nothing()
                    .to_owned(),
            )
            .exec_without_returning(&orm)
            .await?;
        }
        bound_events::Entity::delete_many()
            .filter(bound_events::Column::PersonId.eq(person_id))
            .exec(&orm)
            .await?;
        bound_sends::Entity::delete_many()
            .filter(bound_sends::Column::PersonId.eq(person_id))
            .exec(&orm)
            .await?;
        bound_subscriptions::Entity::delete_many()
            .filter(bound_subscriptions::Column::PersonId.eq(person_id))
            .exec(&orm)
            .await?;
        bound_consent_events::Entity::update_many()
            .set(bound_consent_events::ActiveModel {
                subscription_id: Set(None),
                ip: Set(None),
                user_agent: Set(None),
                actor_id: Set(None),
                detail: Set(None),
                ..Default::default()
            })
            .filter(bound_consent_events::Column::PersonId.eq(person_id))
            .exec(&orm)
            .await?;
        if let Some(hash) = hashes.iter().next() {
            let evidence = Evidence {
                ip: None,
                user_agent: None,
                consent_text: None,
                note: None,
                ..evidence.clone()
            };
            log(
                &orm,
                Entry {
                    person_id,
                    topic_id: None,
                    subscription_id: None,
                    email_hash: hash,
                    action: "erased",
                    evidence: &evidence,
                    extra: Vec::new(),
                },
            )
            .await?;
        }
    }
    tx.commit().await.map_err(tx_error)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_opt_out_is_only_undone_by_a_fresh_confirmation() {
        for source in [Source::Api, Source::Connect, Source::Manual, Source::Form] {
            for previous in [UNSUBSCRIBED, CLEANED, COMPLAINED] {
                assert!(
                    needs_reconfirmation(Some(previous), source),
                    "{previous} {source:?}"
                );
            }
            assert!(!needs_reconfirmation(None, source));
            assert!(!needs_reconfirmation(Some(PENDING), source));
        }
        // The person on their own preference page.
        assert!(!needs_reconfirmation(
            Some(UNSUBSCRIBED),
            Source::PreferenceCentre
        ));
        assert!(!needs_reconfirmation(
            Some(CLEANED),
            Source::PreferenceCentre
        ));
        assert!(needs_reconfirmation(
            Some(COMPLAINED),
            Source::PreferenceCentre
        ));
    }

    fn row() -> bound_subscriptions::Model {
        let at = OffsetDateTime::UNIX_EPOCH;
        bound_subscriptions::Model {
            id: "bsub_1".to_owned(),
            person_id: "per_1".to_owned(),
            topic_id: "btop_1".to_owned(),
            email: "ann@example.eu".to_owned(),
            status: SUBSCRIBED.to_owned(),
            source: "form".to_owned(),
            source_id: Some("form_1".to_owned()),
            consent_text: Some("I agree".to_owned()),
            ip: Some("203.0.113.9".to_owned()),
            user_agent: Some("Mozilla".to_owned()),
            requested_at: at,
            confirmed_at: Some(at),
            unsubscribed_at: None,
            unsubscribe_reason: None,
            confirm_token_hash: Some("hash".to_owned()),
            confirm_expires_at: None,
            last_sent_at: None,
            last_opened_at: None,
            last_clicked_at: None,
            created_at: at,
            updated_at: at,
        }
    }

    #[test]
    fn event_data_carries_no_consent_address_browser_or_token() {
        let data = subscription_event_data(&row());
        let text = data.to_string();
        assert!(!text.contains("203.0.113.9"));
        assert!(!text.contains("Mozilla"));
        assert!(!text.contains("hash"));
        assert!(!text.contains("I agree"));
        assert_eq!(data["status"], "subscribed");
        assert_eq!(data["requestedAt"], "1970-01-01T00:00:00Z");
        assert_eq!(data["unsubscribedAt"], Value::Null);
    }

    #[test]
    fn sources_and_actors_have_their_stored_words() {
        assert_eq!(Source::PreferenceCentre.as_str(), "preference_centre");
        assert_eq!(Source::Import.as_str(), "import");
        assert_eq!(Actor::Contact.parts(), ("contact", None));
        assert_eq!(Actor::System.parts(), ("system", None));
        let member = Actor::Member("usr_1".to_owned());
        assert_eq!(member.parts(), ("member", Some("usr_1")));
    }

    #[test]
    fn a_complaint_overrides_more_than_a_bounce() {
        assert!(!Mark::Cleaned.overrides().contains(&UNSUBSCRIBED));
        assert!(!Mark::Cleaned.overrides().contains(&COMPLAINED));
        assert!(Mark::Complained.overrides().contains(&UNSUBSCRIBED));
        assert!(Mark::Complained.overrides().contains(&CLEANED));
        assert!(!Mark::Complained.overrides().contains(&COMPLAINED));
        assert_eq!(Mark::Cleaned.status(), "cleaned");
        assert_eq!(Mark::Complained.status(), "complained");
    }

    #[test]
    fn the_derived_hash_differs_per_topic_and_from_the_plain_one() {
        let token = "ws_1.abcdefghijklmnopqrstuvwxyz012345";
        let plain = hash_confirm_token(token);
        assert_ne!(derived_hash(token, "btop_a"), plain);
        assert_ne!(derived_hash(token, "btop_a"), derived_hash(token, "btop_b"));
        assert_eq!(derived_hash(token, "btop_a"), derived_hash(token, "btop_a"));
    }
}
