//! `/api/bound/contacts`: subscribers, their subscriptions, consent log and
//! recent sends; manual add; erase. A contact is a `WeldCRM` person with at
//! least one subscription (`in_crm = false` for people only `WeldBound` knows).

pub(crate) mod shared;

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use http::{HeaderMap, StatusCode};
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, DatabaseConnection, DbErr, EntityTrait, JoinType, QueryFilter, QueryOrder,
    QuerySelect, Select,
};
use serde_json::{Value, json};
use weldsuite_bound_domain::consent::{
    self, SubscribeOutcome, SubscribeRequest, UNSUBSCRIBED, subscription_event_data,
};
use weldsuite_bound_domain::email::is_plausible_email;
use weldsuite_bound_domain::signup::{self, SignupError, SignupInput};
use weldsuite_catalogs::entity_events::{
    BOUND_SUBSCRIPTION_SUBSCRIBED, BOUND_SUBSCRIPTION_UNSUBSCRIBED,
};
use weldsuite_catalogs::permission_keys as perm;
use weldsuite_db::orm;
use weldsuite_kit::validation::{Format, Presence, Text};
use weldsuite_kit::{ApiError, Created, Data, NoContent, escape_like};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{
    bound_campaigns, bound_consent_events, bound_sends, bound_subscriptions, bound_topics, people,
};

use self::shared::{Window, consent_event_json, member_evidence, subscription_json, to_json};
use crate::{BoundState, Caller, Refusal, answer, validate, validate_query};

const STATUSES: &[&str] = &[
    consent::PENDING,
    consent::SUBSCRIBED,
    consent::UNSUBSCRIBED,
    consent::CLEANED,
    consent::COMPLAINED,
];

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<BoundState>
where
    Q: PermissionQueries + 'static,
{
    let read = || gate.require([perm::BOUND_CONTACTS_READ]);
    let create = || gate.require([perm::BOUND_CONTACTS_CREATE]);
    let update = || gate.require([perm::BOUND_CONTACTS_UPDATE]);
    Router::new()
        .route(
            "/contacts",
            get(list)
                .route_layer(read())
                .merge(post(add).route_layer(create())),
        )
        .route("/contacts/{person_id}", get(read_one).route_layer(read()))
        .route(
            "/contacts/{person_id}/subscriptions",
            post(subscribe).route_layer(update()),
        )
        .route(
            "/contacts/{person_id}/subscriptions/{topic_id}",
            delete(unsubscribe).route_layer(update()),
        )
        .route(
            "/contacts/{person_id}/erase",
            post(erase).route_layer(gate.require([perm::BOUND_CONTACTS_DELETE])),
        )
}

/// `people`: id, first name, last name, display name, email, in the CRM.
type PersonRow = (
    String,
    Option<String>,
    Option<String>,
    String,
    Option<String>,
    bool,
);

fn person_rows() -> Select<people::Entity> {
    people::Entity::find()
        .select_only()
        .column(people::Column::Id)
        .column(people::Column::FirstName)
        .column(people::Column::LastName)
        .column(people::Column::DisplayName)
        .column(people::Column::Email)
        .column(people::Column::InCrm)
        .filter(people::Column::DeletedAt.is_null())
}

async fn person(db: &DatabaseConnection, id: &str) -> Result<Option<PersonRow>, DbErr> {
    person_rows()
        .filter(people::Column::Id.eq(id))
        .into_tuple()
        .one(db)
        .await
}

/// The subscriptions of `person_ids`, oldest first.
async fn subscriptions_of(
    db: &DatabaseConnection,
    person_ids: &[String],
) -> Result<HashMap<String, Vec<bound_subscriptions::Model>>, DbErr> {
    let rows = bound_subscriptions::Entity::find()
        .filter(bound_subscriptions::Column::PersonId.is_in(person_ids.iter().map(String::as_str)))
        .order_by_asc(bound_subscriptions::Column::CreatedAt)
        .order_by_asc(bound_subscriptions::Column::Id)
        .all(db)
        .await?;
    let mut by_person: HashMap<String, Vec<bound_subscriptions::Model>> = HashMap::new();
    for row in rows {
        by_person
            .entry(row.person_id.clone())
            .or_default()
            .push(row);
    }
    Ok(by_person)
}

/// The latest of a timestamp column over the subscriptions, as the row's JSON
/// shows it.
fn latest(
    subscriptions: &[bound_subscriptions::Model],
    at: impl Fn(&bound_subscriptions::Model) -> Option<time::OffsetDateTime>,
    key: &str,
) -> Value {
    subscriptions
        .iter()
        .filter_map(|row| at(row).map(|at| (at, row)))
        .max_by_key(|(at, _)| *at)
        .map_or(Value::Null, |(_, row)| {
            to_json(row).get(key).cloned().unwrap_or(Value::Null)
        })
}

/// `Contact`.
fn contact_json(person: &PersonRow, subscriptions: &[bound_subscriptions::Model]) -> Value {
    let (id, first, last, name, email, in_crm) = person;
    json!({
        "personId": id,
        "name": name,
        "firstName": first,
        "lastName": last,
        "email": email,
        "inCrm": in_crm,
        "subscriptions": subscriptions.iter().map(subscription_json).collect::<Vec<_>>(),
        "lastOpenedAt": latest(subscriptions, |row| row.last_opened_at, "lastOpenedAt"),
        "lastClickedAt": latest(subscriptions, |row| row.last_clicked_at, "lastClickedAt"),
    })
}

/// The contacts for `ids`, in that order.
async fn contacts_of(db: &DatabaseConnection, ids: &[String]) -> Result<Vec<Value>, DbErr> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let found: Vec<PersonRow> = person_rows()
        .filter(people::Column::Id.is_in(ids.iter().map(String::as_str)))
        .into_tuple()
        .all(db)
        .await?;
    let subscriptions = subscriptions_of(db, ids).await?;
    let mut by_id: HashMap<&str, &PersonRow> =
        found.iter().map(|row| (row.0.as_str(), row)).collect();
    Ok(ids
        .iter()
        .filter_map(|id| {
            let person = by_id.remove(id.as_str())?;
            let own = subscriptions.get(id).map_or(&[][..], Vec::as_slice);
            Some(contact_json(person, own))
        })
        .collect())
}

// ── GET /contacts ───────────────────────────────────────────────────────────

struct ContactQuery {
    search: Option<String>,
    topic_id: Option<String>,
    status: Option<String>,
    window: Window,
}

/// `bound_subscriptions.person_id = people.id`.
fn subscription_person() -> sea_orm::RelationDef {
    bound_subscriptions::Entity::belongs_to(people::Entity)
        .from(bound_subscriptions::Column::PersonId)
        .to(people::Column::Id)
        .into()
}

/// The subscriptions (of live people) that match the filters.
fn matching(query: &ContactQuery) -> Select<bound_subscriptions::Entity> {
    let mut select = bound_subscriptions::Entity::find()
        .join(JoinType::InnerJoin, subscription_person())
        .filter(people::Column::DeletedAt.is_null());
    if let Some(topic_id) = &query.topic_id {
        select = select.filter(bound_subscriptions::Column::TopicId.eq(topic_id.as_str()));
    }
    if let Some(status) = &query.status {
        select = select.filter(bound_subscriptions::Column::Status.eq(status.as_str()));
    }
    if let Some(term) = &query.search {
        let pattern = format!("%{}%", escape_like(term));
        select = select.filter(
            sea_orm::Condition::any()
                .add(people::Column::Email.ilike(pattern.as_str()))
                .add(people::Column::DisplayName.ilike(pattern.as_str()))
                .add(bound_subscriptions::Column::Email.ilike(pattern)),
        );
    }
    select
}

async fn list(caller: Caller, RawQuery(raw): RawQuery) -> Response {
    answer(
        async {
            let query = validate_query(raw.as_deref(), |issues, query| ContactQuery {
                search: issues
                    .text_with(
                        query,
                        "search",
                        Presence::Optional,
                        Text::trimmed(None, Some(255)),
                    )
                    .into_option()
                    .filter(|search| !search.is_empty()),
                topic_id: issues
                    .text(query, "topicId", Presence::Optional, Some(1), Some(30))
                    .into_option(),
                status: issues
                    .choice(query, "status", Presence::Optional, STATUSES)
                    .into_option(),
                window: Window::read(issues, query),
            })?;
            let db = orm(&caller.db);
            let total: Option<i64> = matching(&query)
                .select_only()
                .expr(Expr::cust(
                    "count(distinct \"bound_subscriptions\".\"person_id\")",
                ))
                .into_tuple()
                .one(&db)
                .await?;
            let ids: Vec<String> = matching(&query)
                .select_only()
                .column(bound_subscriptions::Column::PersonId)
                .group_by(bound_subscriptions::Column::PersonId)
                .order_by_desc(bound_subscriptions::Column::CreatedAt.max())
                .order_by_asc(bound_subscriptions::Column::PersonId)
                .offset(query.window.offset)
                .limit(query.window.probe())
                .into_tuple()
                .all(&db)
                .await?;
            let limit = usize::try_from(query.window.limit).unwrap_or(usize::MAX);
            let page: Vec<String> = ids.iter().take(limit).cloned().collect();
            let mut contacts = contacts_of(&db, &page).await?;
            // A person deleted between the two statements shortens the page;
            // the probe row keeps `has_more` honest.
            if ids.len() > page.len() {
                contacts.resize(limit + 1, Value::Null);
            }
            Ok(query
                .window
                .respond(contacts, u64::try_from(total.unwrap_or(0)).unwrap_or(0)))
        }
        .await,
    )
}

// ── GET /contacts/{personId} ────────────────────────────────────────────────

async fn read_one(caller: Caller, Path(person_id): Path<String>) -> Response {
    answer(
        async {
            let db = orm(&caller.db);
            let Some(found) = person(&db, &person_id).await? else {
                return Err(Refusal::not_found("Contact", &person_id));
            };
            let subscriptions = subscriptions_of(&db, std::slice::from_ref(&person_id)).await?;
            let own = subscriptions.get(&person_id).map_or(&[][..], Vec::as_slice);
            let mut contact = contact_json(&found, own);
            let events = bound_consent_events::Entity::find()
                .filter(bound_consent_events::Column::PersonId.eq(person_id.as_str()))
                .order_by_desc(bound_consent_events::Column::CreatedAt)
                .order_by_desc(bound_consent_events::Column::Id)
                .limit(200)
                .all(&db)
                .await?;
            let sends = bound_sends::Entity::find()
                .filter(bound_sends::Column::PersonId.eq(person_id.as_str()))
                .order_by_desc(bound_sends::Column::CreatedAt)
                .order_by_desc(bound_sends::Column::Id)
                .limit(20)
                .all(&db)
                .await?;
            let campaign_ids: Vec<&str> = sends.iter().map(|s| s.campaign_id.as_str()).collect();
            let names: HashMap<String, String> = if campaign_ids.is_empty() {
                HashMap::new()
            } else {
                bound_campaigns::Entity::find()
                    .select_only()
                    .column(bound_campaigns::Column::Id)
                    .column(bound_campaigns::Column::Name)
                    .filter(bound_campaigns::Column::Id.is_in(campaign_ids))
                    .into_tuple::<(String, String)>()
                    .all(&db)
                    .await?
                    .into_iter()
                    .collect()
            };
            if let Value::Object(fields) = &mut contact {
                fields.insert(
                    "consentEvents".to_owned(),
                    events.iter().map(consent_event_json).collect(),
                );
                fields.insert(
                    "recentSends".to_owned(),
                    sends
                        .iter()
                        .map(|send| {
                            let mut value = to_json(send);
                            if let Value::Object(fields) = &mut value {
                                fields.insert(
                                    "campaignName".to_owned(),
                                    names
                                        .get(&send.campaign_id)
                                        .map_or(Value::Null, |name| Value::String(name.clone())),
                                );
                            }
                            value
                        })
                        .collect(),
                );
            }
            Ok(Data(contact).into_response())
        }
        .await,
    )
}

// ── POST /contacts ──────────────────────────────────────────────────────────

struct NewContact {
    email: String,
    first_name: Option<String>,
    last_name: Option<String>,
    topic_ids: Vec<String>,
    note: String,
    double_opt_in: Option<bool>,
}

async fn add(
    State(state): State<BoundState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            caller.writable()?;
            let input = validate(&headers, &body, |issues, body| NewContact {
                email: issues
                    .text_with(
                        body,
                        "email",
                        Presence::Required,
                        Text {
                            trim: true,
                            lowercase: true,
                            format: Some(Format::Email),
                            min: Some(3),
                            max: Some(320),
                        },
                    )
                    .into_option()
                    .unwrap_or_default(),
                first_name: issues
                    .text_with(
                        body,
                        "firstName",
                        Presence::Nullish,
                        Text::trimmed(None, Some(255)),
                    )
                    .into_option()
                    .filter(|name| !name.is_empty()),
                last_name: issues
                    .text_with(
                        body,
                        "lastName",
                        Presence::Nullish,
                        Text::trimmed(None, Some(255)),
                    )
                    .into_option()
                    .filter(|name| !name.is_empty()),
                topic_ids: issues
                    .list(
                        body,
                        "topicIds",
                        Presence::Required,
                        None,
                        Some(50),
                        |issues, item| issues.item_text(item, Text::length(Some(1), Some(30))),
                    )
                    .into_option()
                    .unwrap_or_default(),
                note: issues
                    .text_with(
                        body,
                        "note",
                        Presence::Required,
                        Text::trimmed(Some(1), Some(2000)),
                    )
                    .into_option()
                    .unwrap_or_default(),
                double_opt_in: issues
                    .boolean(body, "doubleOptIn", Presence::Optional)
                    .into_option(),
            })?;
            if !is_plausible_email(&input.email) {
                return Err(ApiError::bad_request("Enter a valid email address").into());
            }
            let (settings, _) = consent::ensure_defaults(&caller.db).await?;
            let evidence = member_evidence(
                &caller,
                consent::Source::Manual,
                None,
                None,
                Some(input.note.clone()),
            );
            let result = signup::signup(
                &caller.db,
                &state.env,
                &caller.workspace_id,
                SignupInput {
                    email: &input.email,
                    first_name: input.first_name.as_deref(),
                    last_name: input.last_name.as_deref(),
                    topic_ids: &input.topic_ids,
                    double_opt_in: input.double_opt_in.unwrap_or(settings.double_opt_in),
                    evidence: &evidence,
                },
            )
            .await
            .map_err(|error| match error {
                SignupError::Invalid(message) => Refusal::from(ApiError::bad_request(message)),
                SignupError::Db(error) => Refusal::from(error),
            })?;
            if result.suppressed {
                return Err(ApiError::conflict(
                    "This address is on the suppression list and cannot be subscribed",
                )
                .into());
            }
            for row in &result.subscribed {
                caller.publish(
                    &state,
                    BOUND_SUBSCRIPTION_SUBSCRIBED,
                    &row.id,
                    &subscription_event_data(row),
                );
            }
            let db = orm(&caller.db);
            let contacts = contacts_of(&db, std::slice::from_ref(&result.person_id)).await?;
            let mut contact = contacts.into_iter().next().unwrap_or(Value::Null);
            if let Value::Object(fields) = &mut contact {
                fields.insert(
                    "confirmationSent".to_owned(),
                    Value::Bool(result.confirmation_sent),
                );
            }
            Ok(Created(contact).into_response())
        }
        .await,
    )
}

// ── POST /contacts/{personId}/subscriptions ─────────────────────────────────

struct NewSubscription {
    topic_id: String,
    note: String,
    double_opt_in: Option<bool>,
}

async fn subscribe(
    State(state): State<BoundState>,
    caller: Caller,
    Path(person_id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            caller.writable()?;
            let input = validate(&headers, &body, |issues, body| NewSubscription {
                topic_id: issues
                    .text(body, "topicId", Presence::Required, Some(1), Some(30))
                    .into_option()
                    .unwrap_or_default(),
                note: issues
                    .text_with(
                        body,
                        "note",
                        Presence::Required,
                        Text::trimmed(Some(1), Some(2000)),
                    )
                    .into_option()
                    .unwrap_or_default(),
                double_opt_in: issues
                    .boolean(body, "doubleOptIn", Presence::Optional)
                    .into_option(),
            })?;
            let db = orm(&caller.db);
            let Some(found) = person(&db, &person_id).await? else {
                return Err(Refusal::not_found("Contact", &person_id));
            };
            let Some(email) = found.4.as_deref().filter(|email| !email.trim().is_empty()) else {
                return Err(ApiError::bad_request("This contact has no email address").into());
            };
            let topic = bound_topics::Entity::find_by_id(input.topic_id.as_str())
                .filter(bound_topics::Column::ArchivedAt.is_null())
                .one(&db)
                .await?;
            if topic.is_none() {
                return Err(Refusal::not_found("Topic", &input.topic_id));
            }
            let (settings, _) = consent::ensure_defaults(&caller.db).await?;
            let double_opt_in = input.double_opt_in.unwrap_or(settings.double_opt_in);
            let evidence = member_evidence(
                &caller,
                consent::Source::Manual,
                None,
                None,
                Some(input.note),
            );
            let outcome = consent::subscribe(
                &caller.db,
                SubscribeRequest {
                    workspace_id: &caller.workspace_id,
                    person_id: &person_id,
                    email,
                    topic_id: &input.topic_id,
                    double_opt_in,
                    evidence: &evidence,
                    confirm_token: None,
                },
            )
            .await?;
            Ok(match outcome {
                SubscribeOutcome::Subscribed(row) => {
                    caller.publish(
                        &state,
                        BOUND_SUBSCRIPTION_SUBSCRIBED,
                        &row.id,
                        &subscription_event_data(&row),
                    );
                    Created(json!({
                        "subscription": subscription_json(&row),
                        "confirmationSent": false,
                    }))
                    .into_response()
                }
                SubscribeOutcome::Pending {
                    subscription,
                    confirm_token,
                } => {
                    let sent = weldsuite_bound_domain::doi::send_confirmation(
                        &caller.db,
                        &state.env,
                        &caller.workspace_id,
                        email,
                        &confirm_token,
                        std::slice::from_ref(&input.topic_id),
                    )
                    .await?;
                    Created(json!({
                        "subscription": subscription_json(&subscription),
                        "confirmationSent": sent,
                    }))
                    .into_response()
                }
                SubscribeOutcome::AlreadySubscribed(row) => Data(json!({
                    "subscription": subscription_json(&row),
                    "confirmationSent": false,
                }))
                .into_response(),
                SubscribeOutcome::Suppressed => {
                    return Err(ApiError::conflict(
                        "This address is on the suppression list and cannot be subscribed",
                    )
                    .into());
                }
            })
        }
        .await,
    )
}

// ── DELETE /contacts/{personId}/subscriptions/{topicId} ─────────────────────

async fn unsubscribe(
    State(state): State<BoundState>,
    caller: Caller,
    Path((person_id, topic_id)): Path<(String, String)>,
) -> Response {
    answer(
        async {
            caller.writable()?;
            let db = orm(&caller.db);
            let existing = bound_subscriptions::Entity::find()
                .filter(bound_subscriptions::Column::PersonId.eq(person_id.as_str()))
                .filter(bound_subscriptions::Column::TopicId.eq(topic_id.as_str()))
                .one(&db)
                .await?;
            if existing.is_none() {
                return Err(Refusal::not_found("Subscription", &topic_id));
            }
            let evidence = member_evidence(
                &caller,
                consent::Source::Manual,
                None,
                None,
                Some("Unsubscribed by a member".to_owned()),
            );
            let changed = consent::unsubscribe(
                &caller.db,
                &person_id,
                Some(&topic_id),
                Some("Unsubscribed by a member"),
                &evidence,
            )
            .await?;
            for row in &changed {
                caller.publish(
                    &state,
                    BOUND_SUBSCRIPTION_UNSUBSCRIBED,
                    &row.id,
                    &subscription_event_data(row),
                );
            }
            Ok(NoContent.into_response())
        }
        .await,
    )
}

// ── POST /contacts/{personId}/erase ─────────────────────────────────────────

async fn erase(
    State(state): State<BoundState>,
    caller: Caller,
    Path(person_id): Path<String>,
) -> Response {
    answer(
        async {
            caller.writable()?;
            let db = orm(&caller.db);
            let known = person(&db, &person_id).await?.is_some();
            let subscriptions = subscriptions_of(&db, std::slice::from_ref(&person_id)).await?;
            let rows = subscriptions.get(&person_id).cloned().unwrap_or_default();
            if !known && rows.is_empty() {
                return Err(Refusal::not_found("Contact", &person_id));
            }
            let evidence = member_evidence(&caller, consent::Source::Manual, None, None, None);
            consent::erase(&caller.db, &person_id, &evidence).await?;
            // The catalogue has no "erased" event: the subscriptions end, so
            // they are announced as unsubscribed, flagged as erased.
            for row in &rows {
                let mut data = subscription_event_data(row);
                if let Value::Object(fields) = &mut data {
                    fields.insert("status".to_owned(), Value::from(UNSUBSCRIBED));
                    fields.insert("erased".to_owned(), Value::Bool(true));
                }
                caller.publish(&state, BOUND_SUBSCRIPTION_UNSUBSCRIBED, &row.id, &data);
            }
            Ok(StatusCode::NO_CONTENT.into_response())
        }
        .await,
    )
}
