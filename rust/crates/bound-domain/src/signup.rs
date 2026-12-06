//! One signup (the forms step, the public signup endpoint, the public API,
//! a manual add): the person, a subscription per topic, and one double
//! opt-in mail for the ones that are pending.

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{bound_subscriptions, bound_topics};

use crate::config::BoundConfig;
use crate::consent::{self, Evidence, SubscribeOutcome, SubscribeRequest};
use crate::doi;
use crate::email::{is_plausible_email, normalize_email};
use crate::people::{self, PersonInput};
use crate::tokens;

/// What a signup asks for.
pub struct SignupInput<'a> {
    pub email: &'a str,
    pub first_name: Option<&'a str>,
    pub last_name: Option<&'a str>,
    /// Empty = the workspace's default topic.
    pub topic_ids: &'a [String],
    pub double_opt_in: bool,
    pub evidence: &'a Evidence,
}

/// What a signup did.
#[derive(Debug, Clone, Default)]
pub struct SignupResult {
    /// Empty when the address is suppressed (nothing was written).
    pub person_id: String,
    /// Subscribed now (no double opt-in): publish `bound_subscription.subscribed`.
    pub subscribed: Vec<bound_subscriptions::Model>,
    /// Waiting for the confirmation: no event until it is confirmed.
    pub pending: Vec<bound_subscriptions::Model>,
    pub already: Vec<bound_subscriptions::Model>,
    pub suppressed: bool,
    pub confirmation_sent: bool,
}

/// Why a signup was refused.
#[derive(Debug)]
pub enum SignupError {
    /// A bad address, or an unknown or archived topic; the message is
    /// English and fit to show.
    Invalid(String),
    Db(DbErr),
}

impl From<DbErr> for SignupError {
    fn from(error: DbErr) -> Self {
        Self::Db(error)
    }
}

impl std::fmt::Display for SignupError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Invalid(message) => f.write_str(message),
            Self::Db(error) => write!(f, "database error: {error}"),
        }
    }
}

impl std::error::Error for SignupError {}

/// The topics a signup is for: the ones asked for, each existing and live,
/// else the default one.
async fn resolve_topics(
    db: &PgPool,
    requested: &[String],
) -> Result<Vec<bound_topics::Model>, SignupError> {
    let conn = orm(db);
    if requested.is_empty() {
        let live = bound_topics::Entity::find()
            .filter(bound_topics::Column::ArchivedAt.is_null())
            .order_by_desc(bound_topics::Column::IsDefault)
            .order_by_asc(bound_topics::Column::Position)
            .one(&conn)
            .await?;
        if let Some(topic) = live {
            return Ok(vec![topic]);
        }
        // A workspace that never opened WeldBound's settings has no topic
        // yet: make the default one, as reading the settings would.
        let (_, topic) = consent::ensure_defaults(db).await?;
        if topic.archived_at.is_some() {
            return Err(SignupError::Invalid(
                "This workspace has no topic to subscribe to".to_owned(),
            ));
        }
        return Ok(vec![topic]);
    }
    let mut unique: Vec<&String> = Vec::new();
    for id in requested {
        if !unique.contains(&id) {
            unique.push(id);
        }
    }
    let found = bound_topics::Entity::find()
        .filter(bound_topics::Column::Id.is_in(unique.iter().map(|id| (*id).clone())))
        .filter(bound_topics::Column::ArchivedAt.is_null())
        .order_by_asc(bound_topics::Column::Position)
        .all(&conn)
        .await?;
    if found.len() != unique.len() {
        return Err(SignupError::Invalid("Unknown topic".to_owned()));
    }
    Ok(found)
}

/// Validates the email and topics, finds or creates the person, subscribes
/// per topic (one confirm token shared by every pending row of this signup)
/// and sends one confirmation mail for the pending ones.
///
/// # Errors
/// [`SignupError::Invalid`] for a bad address or topic, [`SignupError::Db`]
/// on a database error.
pub async fn signup(
    db: &PgPool,
    config: &BoundConfig,
    workspace_id: &str,
    input: SignupInput<'_>,
) -> Result<SignupResult, SignupError> {
    let email = normalize_email(input.email);
    if !is_plausible_email(&email) {
        return Err(SignupError::Invalid(
            "Enter a valid email address".to_owned(),
        ));
    }
    let topics = resolve_topics(db, input.topic_ids).await?;
    if consent::is_suppressed(db, &email).await? {
        return Ok(SignupResult {
            suppressed: true,
            ..SignupResult::default()
        });
    }
    let person_id = people::find_or_create_person(
        db,
        PersonInput {
            email: &email,
            first_name: input.first_name,
            last_name: input.last_name,
        },
    )
    .await?;

    let (token, _) = tokens::confirm_token(workspace_id);
    let mut result = SignupResult {
        person_id: person_id.clone(),
        ..SignupResult::default()
    };
    for topic in &topics {
        let outcome = consent::subscribe(
            db,
            SubscribeRequest {
                workspace_id,
                person_id: &person_id,
                email: &email,
                topic_id: &topic.id,
                double_opt_in: input.double_opt_in,
                evidence: input.evidence,
                confirm_token: Some(&token),
            },
        )
        .await?;
        match outcome {
            SubscribeOutcome::Subscribed(row) => result.subscribed.push(row),
            SubscribeOutcome::Pending { subscription, .. } => result.pending.push(subscription),
            SubscribeOutcome::AlreadySubscribed(row) => result.already.push(row),
            SubscribeOutcome::Suppressed => {
                return Ok(SignupResult {
                    suppressed: true,
                    ..SignupResult::default()
                });
            }
        }
    }
    if !result.pending.is_empty() {
        let pending_topics: Vec<String> = result
            .pending
            .iter()
            .map(|row| row.topic_id.clone())
            .collect();
        result.confirmation_sent =
            doi::send_confirmation(db, config, workspace_id, &email, &token, &pending_topics)
                .await?;
    }
    Ok(result)
}
