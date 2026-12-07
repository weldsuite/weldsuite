//! `/api/bound/settings` and `/api/bound/topics`: the sender, the footer, the
//! double opt-in and tracking defaults, and the topics people subscribe to.
//! A read creates the settings row and the default topic "Newsletter".

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, put};
use http::HeaderMap;
use sea_orm::ActiveValue::{NotSet, Set};
use sea_orm::sea_query::Expr;
use sea_orm::{ActiveModelTrait, ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_bound_domain::consent::{self, SUBSCRIBED};
use weldsuite_catalogs::entity_events::{
    BOUND_SETTINGS_UPDATED, BOUND_TOPIC_CREATED, BOUND_TOPIC_DELETED, BOUND_TOPIC_UPDATED,
};
use weldsuite_catalogs::permission_keys as perm;
use weldsuite_db::orm;
use weldsuite_kit::validation::{Field, Format, Presence, Text};
use weldsuite_kit::{ApiError, Created, Data, NoContent, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{bound_settings, bound_subscriptions, bound_topics};

use crate::contacts::shared::{to_json, topic_json};
use crate::{BoundState, Caller, Refusal, answer, validate};

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<BoundState>
where
    Q: PermissionQueries + 'static,
{
    let read = || gate.require([perm::BOUND_SETTINGS_READ]);
    let create = || gate.require([perm::BOUND_SETTINGS_CREATE]);
    let update = || gate.require([perm::BOUND_SETTINGS_UPDATE]);
    let delete = || gate.require([perm::BOUND_SETTINGS_DELETE]);
    Router::new()
        .route(
            "/settings",
            get(read_settings)
                .route_layer(read())
                .merge(put(update_settings).route_layer(update())),
        )
        .route(
            "/topics",
            get(list_topics)
                .route_layer(read())
                .merge(axum::routing::post(create_topic).route_layer(create())),
        )
        .route(
            "/topics/{id}",
            patch(update_topic)
                .route_layer(update())
                .merge(axum::routing::delete(delete_topic).route_layer(delete())),
        )
}

// ── settings ────────────────────────────────────────────────────────────────

async fn read_settings(caller: Caller) -> Response {
    answer(
        async {
            let (settings, _) = consent::ensure_defaults(&caller.db).await?;
            Ok(Data(to_json(&settings)).into_response())
        }
        .await,
    )
}

/// `#rrggbb`.
fn is_hex_colour(text: &str) -> bool {
    text.len() == 7
        && text.starts_with('#')
        && text[1..].bytes().all(|byte| byte.is_ascii_hexdigit())
}

/// `en`, `nl`, `pt-BR`.
fn is_locale(text: &str) -> bool {
    (2..=10).contains(&text.len())
        && text.starts_with(|c: char| c.is_ascii_alphabetic())
        && text
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

/// A nullable text field of the update: absent leaves the column, `null` or
/// an empty text clears it.
fn clearable(field: Field<String>) -> sea_orm::ActiveValue<Option<String>> {
    match field {
        Field::Absent => NotSet,
        Field::Null => Set(None),
        Field::Set(text) if text.is_empty() => Set(None),
        Field::Set(text) => Set(Some(text)),
    }
}

async fn update_settings(
    State(state): State<BoundState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            caller.writable()?;
            let change = validate(&headers, &body, |issues, body| {
                let email = Text {
                    trim: true,
                    lowercase: false,
                    format: Some(Format::Email),
                    min: None,
                    max: Some(255),
                };
                let long_text = |max| Text::trimmed(None, Some(max));
                let mut change = bound_settings::ActiveModel {
                    from_name: clearable(issues.text_with(
                        body,
                        "fromName",
                        Presence::Nullish,
                        long_text(255),
                    )),
                    from_email: clearable(issues.text_with(
                        body,
                        "fromEmail",
                        Presence::Nullish,
                        email,
                    )),
                    reply_to: clearable(issues.text_with(
                        body,
                        "replyTo",
                        Presence::Nullish,
                        email,
                    )),
                    postal_address: clearable(issues.text_with(
                        body,
                        "postalAddress",
                        Presence::Nullish,
                        long_text(1000),
                    )),
                    footer_text: clearable(issues.text_with(
                        body,
                        "footerText",
                        Presence::Nullish,
                        long_text(2000),
                    )),
                    brand_logo_url: clearable(issues.text_with(
                        body,
                        "brandLogoUrl",
                        Presence::Nullish,
                        Text {
                            trim: true,
                            lowercase: false,
                            format: Some(Format::Url),
                            min: None,
                            max: Some(2048),
                        },
                    )),
                    brand_color: clearable(issues.pattern_with(
                        body,
                        "brandColor",
                        Presence::Nullish,
                        Text::trimmed(None, Some(7)),
                        |text| text.is_empty() || is_hex_colour(text),
                        "Use a colour like #1a2b3c",
                    )),
                    locale: clearable(issues.pattern_with(
                        body,
                        "locale",
                        Presence::Nullish,
                        Text::trimmed(None, Some(10)),
                        |text| text.is_empty() || is_locale(text),
                        "Invalid locale",
                    )),
                    ..Default::default()
                };
                for (key, slot) in [
                    ("doubleOptIn", &mut change.double_opt_in),
                    ("trackOpens", &mut change.track_opens),
                    ("trackClicks", &mut change.track_clicks),
                ] {
                    if let Field::Set(flag) = issues.boolean(body, key, Presence::Optional) {
                        *slot = Set(flag);
                    }
                }
                change
            })?;
            // The logo must be a web address a mail client can fetch.
            if let Set(Some(url)) = &change.brand_logo_url
                && !(url.starts_with("https://") || url.starts_with("http://"))
            {
                return Err(
                    ApiError::bad_request("The logo must be an http or https address").into(),
                );
            }
            let (current, _) = consent::ensure_defaults(&caller.db).await?;
            let mut change = change;
            change.id = sea_orm::ActiveValue::Unchanged(current.id.clone());
            change.updated_at = Set(OffsetDateTime::now_utc());
            let updated = change.update(&orm(&caller.db)).await?;
            let data = to_json(&updated);
            caller.publish(&state, BOUND_SETTINGS_UPDATED, &updated.id, &data);
            Ok(Data(data).into_response())
        }
        .await,
    )
}

// ── topics ──────────────────────────────────────────────────────────────────

/// The subscribed rows per topic.
async fn subscriber_counts(caller: &Caller) -> Result<HashMap<String, i64>, sea_orm::DbErr> {
    let rows: Vec<(String, i64)> = bound_subscriptions::Entity::find()
        .select_only()
        .column(bound_subscriptions::Column::TopicId)
        .expr(Expr::cust("count(*)"))
        .filter(bound_subscriptions::Column::Status.eq(SUBSCRIBED))
        .group_by(bound_subscriptions::Column::TopicId)
        .into_tuple()
        .all(&orm(&caller.db))
        .await?;
    Ok(rows.into_iter().collect())
}

async fn list_topics(caller: Caller) -> Response {
    answer(
        async {
            consent::ensure_defaults(&caller.db).await?;
            let topics = bound_topics::Entity::find()
                .filter(bound_topics::Column::ArchivedAt.is_null())
                .order_by_asc(bound_topics::Column::Position)
                .order_by_asc(bound_topics::Column::CreatedAt)
                .order_by_asc(bound_topics::Column::Id)
                .all(&orm(&caller.db))
                .await?;
            let counts = subscriber_counts(&caller).await?;
            let data: Vec<Value> = topics
                .iter()
                .map(|topic| topic_json(topic, Some(counts.get(&topic.id).copied().unwrap_or(0))))
                .collect();
            Ok(Data(data).into_response())
        }
        .await,
    )
}

struct TopicInput {
    name: Option<String>,
    description: Field<String>,
    visible: Option<bool>,
    position: Option<i32>,
}

fn read_topic(
    issues: &mut weldsuite_kit::validation::Issues,
    body: &serde_json::Map<String, Value>,
    presence: Presence,
) -> TopicInput {
    TopicInput {
        name: issues
            .text_with(body, "name", presence, Text::trimmed(Some(1), Some(255)))
            .into_option(),
        description: issues.text_with(
            body,
            "description",
            Presence::Nullish,
            Text::trimmed(None, Some(1000)),
        ),
        visible: issues
            .boolean(body, "visible", Presence::Optional)
            .into_option(),
        position: issues
            .integer(body, "position", Presence::Optional, Some(0))
            .into_option()
            .map(|position| i32::try_from(position).unwrap_or(i32::MAX)),
    }
}

async fn create_topic(
    State(state): State<BoundState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            caller.writable()?;
            let input = validate(&headers, &body, |issues, body| {
                read_topic(issues, body, Presence::Required)
            })?;
            let db = orm(&caller.db);
            let position = if let Some(position) = input.position {
                position
            } else {
                let last: Option<Option<i32>> = bound_topics::Entity::find()
                    .select_only()
                    .expr(Expr::cust("max(position)"))
                    .into_tuple()
                    .one(&db)
                    .await?;
                last.flatten().map_or(0, |last| last.saturating_add(1))
            };
            let now = OffsetDateTime::now_utc();
            let topic = bound_topics::ActiveModel {
                id: Set(generate_id("btop")),
                name: Set(input.name.unwrap_or_default()),
                description: Set(input.description.into_option().filter(|d| !d.is_empty())),
                is_default: Set(false),
                visible: Set(input.visible.unwrap_or(true)),
                position: Set(position),
                archived_at: Set(None),
                created_at: Set(now),
                updated_at: Set(now),
            }
            .insert(&db)
            .await?;
            caller.publish(&state, BOUND_TOPIC_CREATED, &topic.id, &to_json(&topic));
            Ok(Created(topic_json(&topic, Some(0))).into_response())
        }
        .await,
    )
}

/// A topic that is not archived.
async fn live_topic(caller: &Caller, id: &str) -> Result<bound_topics::Model, Refusal> {
    bound_topics::Entity::find_by_id(id)
        .filter(bound_topics::Column::ArchivedAt.is_null())
        .one(&orm(&caller.db))
        .await?
        .ok_or_else(|| Refusal::not_found("Topic", id))
}

async fn update_topic(
    State(state): State<BoundState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            caller.writable()?;
            let input = validate(&headers, &body, |issues, body| {
                read_topic(issues, body, Presence::Optional)
            })?;
            let current = live_topic(&caller, &id).await?;
            let mut change = bound_topics::ActiveModel {
                id: sea_orm::ActiveValue::Unchanged(current.id.clone()),
                updated_at: Set(OffsetDateTime::now_utc()),
                ..Default::default()
            };
            let mut changes = serde_json::Map::new();
            if let Some(name) = input.name
                && name != current.name
            {
                changes.insert(
                    "name".to_owned(),
                    json!({ "from": current.name, "to": name }),
                );
                change.name = Set(name);
            }
            match input.description {
                Field::Absent => {}
                field => {
                    let description = field.into_option().filter(|d| !d.is_empty());
                    if description != current.description {
                        changes.insert(
                            "description".to_owned(),
                            json!({ "from": current.description, "to": description }),
                        );
                        change.description = Set(description);
                    }
                }
            }
            if let Some(visible) = input.visible
                && visible != current.visible
            {
                changes.insert(
                    "visible".to_owned(),
                    json!({ "from": current.visible, "to": visible }),
                );
                change.visible = Set(visible);
            }
            if let Some(position) = input.position
                && position != current.position
            {
                changes.insert(
                    "position".to_owned(),
                    json!({ "from": current.position, "to": position }),
                );
                change.position = Set(position);
            }
            let topic = change.update(&orm(&caller.db)).await?;
            let counts = subscriber_counts(&caller).await?;
            if !changes.is_empty() {
                caller.publish_changes(
                    &state,
                    BOUND_TOPIC_UPDATED,
                    &topic.id,
                    &to_json(&topic),
                    changes,
                );
            }
            Ok(Data(topic_json(
                &topic,
                Some(counts.get(&topic.id).copied().unwrap_or(0)),
            ))
            .into_response())
        }
        .await,
    )
}

/// Archives the topic; its subscriptions stay as they are.
async fn delete_topic(
    State(state): State<BoundState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            caller.writable()?;
            let current = live_topic(&caller, &id).await?;
            if current.is_default {
                return Err(ApiError::conflict("The default topic cannot be deleted").into());
            }
            let now = OffsetDateTime::now_utc();
            let topic = bound_topics::ActiveModel {
                id: sea_orm::ActiveValue::Unchanged(current.id),
                archived_at: Set(Some(now)),
                updated_at: Set(now),
                ..Default::default()
            }
            .update(&orm(&caller.db))
            .await?;
            caller.publish(&state, BOUND_TOPIC_DELETED, &topic.id, &to_json(&topic));
            Ok(NoContent.into_response())
        }
        .await,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colours_are_seven_character_hex() {
        assert!(is_hex_colour("#1a2B3c"));
        assert!(!is_hex_colour("1a2b3c"));
        assert!(!is_hex_colour("#1a2b3"));
        assert!(!is_hex_colour("#1a2b3g"));
        assert!(!is_hex_colour("#ñ234567"));
    }

    #[test]
    fn locales_are_short_language_tags() {
        assert!(is_locale("nl"));
        assert!(is_locale("pt-BR"));
        assert!(!is_locale("n"));
        assert!(!is_locale("1nl"));
        assert!(!is_locale("nl_NL"));
    }

    #[test]
    fn a_cleared_field_is_null_and_an_absent_one_is_left() {
        assert!(matches!(clearable(Field::Absent), NotSet));
        assert!(matches!(clearable(Field::Null), Set(None)));
        assert!(matches!(clearable(Field::Set(String::new())), Set(None)));
        assert!(matches!(clearable(Field::Set("a".into())), Set(Some(_))));
    }
}
