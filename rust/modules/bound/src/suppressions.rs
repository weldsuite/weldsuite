//! `/api/bound/suppressions`: addresses nothing is sent to and nobody can
//! subscribe: the ones a member blocked (`manual`) and the ones erased from
//! `WeldBound` (`erased`). The list stores only the address's hash.
//!
//! `emailHint`: the address is not recoverable from its hash, and the table
//! has no column for a hint. A manual entry keeps the masked address
//! (`j***@example.com`) as the first line of `note`, made when the entry is
//! added; the list reads it back as `emailHint` and the rest as `note`. An
//! erased entry keeps nothing: its `emailHint` and `note` are null. The mask
//! shows the first letter and the domain only.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get};
use http::HeaderMap;
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::OnConflict;
use sea_orm::{ColumnTrait, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_bound_domain::consent::{self, PENDING, SUBSCRIBED, subscription_event_data};
use weldsuite_bound_domain::email::{email_hash, mask_email, normalize_email};
use weldsuite_catalogs::entity_events::{
    BOUND_SUBSCRIPTION_UNSUBSCRIBED, BOUND_SUPPRESSION_CREATED, BOUND_SUPPRESSION_DELETED,
};
use weldsuite_catalogs::permission_keys as perm;
use weldsuite_db::orm;
use weldsuite_kit::validation::{Format, Presence, Text};
use weldsuite_kit::{ApiError, Created, NoContent, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{bound_subscriptions, bound_suppressions};

use crate::contacts::shared::{Window, member_evidence, to_json};
use crate::{BoundState, Caller, Refusal, answer, validate, validate_query};

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<BoundState>
where
    Q: PermissionQueries + 'static,
{
    let read = || gate.require([perm::BOUND_CONTACTS_READ]);
    Router::new()
        .route(
            "/suppressions",
            get(list).route_layer(read()).merge(
                axum::routing::post(add).route_layer(gate.require([perm::BOUND_CONTACTS_CREATE])),
            ),
        )
        .route(
            "/suppressions/{id}",
            delete(remove).route_layer(gate.require([perm::BOUND_CONTACTS_DELETE])),
        )
}

/// What a manual entry's `note` column holds: the masked address, then the
/// member's note on the next line.
fn stored_note(email: &str, note: Option<&str>) -> String {
    let hint = mask_email(email);
    match note.map(str::trim).filter(|note| !note.is_empty()) {
        Some(note) => format!("{hint}\n{note}"),
        None => hint,
    }
}

/// The hint and the member's note out of a manual entry's `note` column.
fn split_note(stored: Option<&str>) -> (Option<String>, Option<String>) {
    let Some(stored) = stored else {
        return (None, None);
    };
    let (first, rest) = match stored.split_once('\n') {
        Some((first, rest)) => (first, Some(rest)),
        None => (stored, None),
    };
    if first.contains("***") && !first.contains(char::is_whitespace) {
        (
            Some(first.to_owned()),
            rest.map(str::to_owned).filter(|rest| !rest.is_empty()),
        )
    } else {
        (None, Some(stored.to_owned()))
    }
}

/// The list's item.
fn item(row: &bound_suppressions::Model) -> Value {
    let (hint, note) = if row.reason == "manual" {
        split_note(row.note.as_deref())
    } else {
        (None, None)
    };
    json!({
        "id": row.id,
        "emailHint": hint,
        "reason": row.reason,
        "note": note,
        "createdBy": row.created_by,
        "createdAt": to_json(row).get("createdAt").cloned().unwrap_or(Value::Null),
    })
}

async fn list(caller: Caller, RawQuery(raw): RawQuery) -> Response {
    answer(
        async {
            let window = validate_query(raw.as_deref(), Window::read)?;
            let db = orm(&caller.db);
            let total = bound_suppressions::Entity::find().count(&db).await?;
            let rows = bound_suppressions::Entity::find()
                .order_by_desc(bound_suppressions::Column::CreatedAt)
                .order_by_desc(bound_suppressions::Column::Id)
                .offset(window.offset)
                .limit(window.probe())
                .all(&db)
                .await?;
            Ok(window.respond(rows.iter().map(item).collect::<Vec<_>>(), total))
        }
        .await,
    )
}

struct NewSuppression {
    email: String,
    note: Option<String>,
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
            let input = validate(&headers, &body, |issues, body| NewSuppression {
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
                note: issues
                    .text_with(
                        body,
                        "note",
                        Presence::Nullish,
                        Text::trimmed(None, Some(1000)),
                    )
                    .into_option()
                    .filter(|note| !note.is_empty()),
            })?;
            let email = normalize_email(&input.email);
            let db = orm(&caller.db);
            let created = bound_suppressions::Entity::insert(bound_suppressions::ActiveModel {
                id: Set(generate_id("bsup")),
                email_hash: Set(email_hash(&email)),
                reason: Set("manual".to_owned()),
                note: Set(Some(stored_note(&email, input.note.as_deref()))),
                created_by: Set(Some(caller.user_id.clone())),
                created_at: Set(OffsetDateTime::now_utc()),
            })
            .on_conflict(
                OnConflict::column(bound_suppressions::Column::EmailHash)
                    .do_nothing()
                    .to_owned(),
            )
            .exec_without_returning(&db)
            .await?;
            if created == 0 {
                return Err(
                    ApiError::conflict("This address is already on the suppression list").into(),
                );
            }
            // Whoever has this address stops being a subscriber.
            let mut people: Vec<String> = bound_subscriptions::Entity::find()
                .select_only()
                .column(bound_subscriptions::Column::PersonId)
                .filter(bound_subscriptions::Column::Email.eq(email.as_str()))
                .filter(bound_subscriptions::Column::Status.is_in([SUBSCRIBED, PENDING]))
                .into_tuple()
                .all(&db)
                .await?;
            people.sort();
            people.dedup();
            let evidence = member_evidence(
                &caller,
                consent::Source::Manual,
                None,
                None,
                Some("Added to the suppression list".to_owned()),
            );
            for person_id in &people {
                let changed = consent::unsubscribe(
                    &caller.db,
                    person_id,
                    None,
                    Some("Added to the suppression list"),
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
            }
            let row = bound_suppressions::Entity::find()
                .filter(bound_suppressions::Column::EmailHash.eq(email_hash(&email)))
                .one(&db)
                .await?
                .ok_or_else(|| Refusal::not_found("Suppression", &email_hash(&email)))?;
            caller.publish(
                &state,
                BOUND_SUPPRESSION_CREATED,
                &row.id,
                &suppression_event_data(&row),
            );
            Ok(Created(item(&row)).into_response())
        }
        .await,
    )
}

/// An event's data: the row's id and reason, never the address or its hint.
fn suppression_event_data(row: &bound_suppressions::Model) -> Value {
    json!({ "id": row.id, "reason": row.reason })
}

async fn remove(
    State(state): State<BoundState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            caller.writable()?;
            let db = orm(&caller.db);
            let Some(row) = bound_suppressions::Entity::find_by_id(id.as_str())
                .one(&db)
                .await?
            else {
                return Err(Refusal::not_found("Suppression", &id));
            };
            if row.reason == "erased" {
                return Err(
                    ApiError::conflict("An erased contact stays on the suppression list").into(),
                );
            }
            bound_suppressions::Entity::delete_by_id(id.as_str())
                .exec(&db)
                .await?;
            caller.publish(
                &state,
                BOUND_SUPPRESSION_DELETED,
                &row.id,
                &suppression_event_data(&row),
            );
            Ok(NoContent.into_response())
        }
        .await,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_manual_note_keeps_the_masked_address_first() {
        assert_eq!(stored_note("jane@example.eu", None), "j***@example.eu");
        assert_eq!(
            stored_note("jane@example.eu", Some("  asked by phone ")),
            "j***@example.eu\nasked by phone"
        );
        assert_eq!(
            stored_note("jane@example.eu", Some("   ")),
            "j***@example.eu"
        );
    }

    #[test]
    fn the_hint_and_note_come_back_apart() {
        assert_eq!(
            split_note(Some("j***@example.eu\nasked by phone")),
            (
                Some("j***@example.eu".to_owned()),
                Some("asked by phone".to_owned())
            )
        );
        assert_eq!(
            split_note(Some("j***@example.eu")),
            (Some("j***@example.eu".to_owned()), None)
        );
        assert_eq!(split_note(None), (None, None));
    }

    #[test]
    fn a_note_without_a_hint_is_just_a_note() {
        assert_eq!(
            split_note(Some("written by hand")),
            (None, Some("written by hand".to_owned()))
        );
    }
}
