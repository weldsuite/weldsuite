//! `/api/bound/imports`: importing contacts the workspace already has consent
//! for. The browser parses the CSV and sends the rows in batches of up to
//! 1000. An import records the member's attestation, and every row subscribes
//! the person to the import's topics with it as the consent text.
//!
//! An import never brings back someone who opted out: a row whose
//! subscription to a topic is unsubscribed, cleaned or complained is skipped
//! for that topic (they must sign up again themselves). Suppressed addresses
//! are skipped.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::HeaderMap;
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::{Expr, ExprTrait, OnConflict};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, DbErr, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde_json::{Value, json};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use weldsuite_bound_domain::consent::{
    self, Evidence, SubscribeOutcome, SubscribeRequest, subscription_event_data,
};
use weldsuite_bound_domain::email::{is_plausible_email, normalize_email};
use weldsuite_bound_domain::people::{PersonInput, find_or_create_person};
use weldsuite_catalogs::entity_events::{BOUND_IMPORT_COMPLETED, BOUND_SUBSCRIPTION_SUBSCRIBED};
use weldsuite_catalogs::permission_keys as perm;
use weldsuite_db::{OrmConn, orm, utc_now};
use weldsuite_kit::validation::{Field, Format, Presence, Text};
use weldsuite_kit::{ApiError, Created, Data, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{
    bound_imports, bound_subscriptions, bound_topics, list_members, lists, people,
};

use crate::contacts::shared::{Window, member_evidence, to_json};
use crate::{BoundState, Caller, Refusal, answer, validate, validate_query};

/// Rows per batch.
const MAX_ROWS: usize = 1000;
/// Row errors kept on the import.
const MAX_STORED_ERRORS: usize = 1000;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<BoundState>
where
    Q: PermissionQueries + 'static,
{
    let read = || gate.require([perm::BOUND_CONTACTS_READ]);
    let create = || gate.require([perm::BOUND_CONTACTS_CREATE]);
    Router::new()
        .route(
            "/imports",
            get(list)
                .route_layer(read())
                .merge(post(start).route_layer(create())),
        )
        .route("/imports/{id}", get(read_one).route_layer(read()))
        .route("/imports/{id}/rows", post(rows).route_layer(create()))
        .route(
            "/imports/{id}/complete",
            post(complete).route_layer(create()),
        )
}

// ── reads ───────────────────────────────────────────────────────────────────

async fn list(caller: Caller, RawQuery(raw): RawQuery) -> Response {
    answer(
        async {
            let window = validate_query(raw.as_deref(), Window::read)?;
            let db = orm(&caller.db);
            let total = bound_imports::Entity::find().count(&db).await?;
            let rows = bound_imports::Entity::find()
                .order_by_desc(bound_imports::Column::CreatedAt)
                .order_by_desc(bound_imports::Column::Id)
                .offset(window.offset)
                .limit(window.probe())
                .all(&db)
                .await?;
            Ok(window.respond(rows.iter().map(to_json).collect::<Vec<_>>(), total))
        }
        .await,
    )
}

async fn find(caller: &Caller, id: &str) -> Result<bound_imports::Model, Refusal> {
    bound_imports::Entity::find_by_id(id)
        .one(&orm(&caller.db))
        .await?
        .ok_or_else(|| Refusal::not_found("Import", id))
}

async fn read_one(caller: Caller, Path(id): Path<String>) -> Response {
    answer(
        async {
            let import = find(&caller, &id).await?;
            Ok(Data(to_json(&import)).into_response())
        }
        .await,
    )
}

// ── POST /imports ───────────────────────────────────────────────────────────

struct NewImport {
    file_name: String,
    topic_ids: Vec<String>,
    list_id: Option<String>,
    attestation: String,
    consent_collected_at: Field<String>,
}

async fn start(caller: Caller, headers: HeaderMap, body: Bytes) -> Response {
    answer(
        async {
            caller.writable()?;
            let input = validate(&headers, &body, |issues, body| NewImport {
                file_name: issues
                    .text_with(
                        body,
                        "fileName",
                        Presence::Required,
                        Text::trimmed(Some(1), Some(255)),
                    )
                    .into_option()
                    .unwrap_or_default(),
                topic_ids: issues
                    .list(
                        body,
                        "topicIds",
                        Presence::Required,
                        Some(1),
                        Some(50),
                        |issues, item| issues.item_text(item, Text::length(Some(1), Some(30))),
                    )
                    .into_option()
                    .unwrap_or_default(),
                list_id: issues
                    .text(body, "listId", Presence::Nullish, Some(1), Some(30))
                    .into_option(),
                attestation: issues
                    .text_with(
                        body,
                        "attestation",
                        Presence::Required,
                        Text::trimmed(Some(10), Some(2000)),
                    )
                    .into_option()
                    .unwrap_or_default(),
                consent_collected_at: issues.text_with(
                    body,
                    "consentCollectedAt",
                    Presence::Nullish,
                    Text {
                        trim: true,
                        lowercase: false,
                        format: Some(Format::DatetimeOffset),
                        min: None,
                        max: Some(64),
                    },
                ),
            })?;
            let collected = match input.consent_collected_at.into_option() {
                Some(text) => Some(OffsetDateTime::parse(&text, &Rfc3339).map_err(|_| {
                    ApiError::bad_request("Invalid date for when consent was collected")
                })?),
                None => None,
            };
            let mut topic_ids = input.topic_ids;
            topic_ids.sort();
            topic_ids.dedup();
            let db = orm(&caller.db);
            let found = bound_topics::Entity::find()
                .filter(bound_topics::Column::Id.is_in(topic_ids.iter().map(String::as_str)))
                .filter(bound_topics::Column::ArchivedAt.is_null())
                .count(&db)
                .await?;
            if found != topic_ids.len() as u64 {
                return Err(ApiError::bad_request("Unknown or archived topic").into());
            }
            if let Some(list_id) = &input.list_id {
                let list = lists::Entity::find_by_id(list_id.as_str())
                    .filter(lists::Column::DeletedAt.is_null())
                    .one(&db)
                    .await?;
                if !list
                    .as_ref()
                    .is_some_and(|list| list.kind == "person" && list.type_ == "static")
                {
                    return Err(
                        ApiError::bad_request("The list must be a static list of people").into(),
                    );
                }
            }
            let import = bound_imports::ActiveModel {
                id: Set(generate_id("bimp")),
                file_name: Set(input.file_name),
                status: Set("open".to_owned()),
                topic_ids: Set(json!(topic_ids)),
                list_id: Set(input.list_id),
                attestation: Set(input.attestation),
                consent_collected_at: Set(collected),
                total_rows: Set(0),
                created_count: Set(0),
                updated_count: Set(0),
                skipped_count: Set(0),
                error_count: Set(0),
                errors: Set(None),
                created_by: Set(caller.user_id.clone()),
                created_at: Set(OffsetDateTime::now_utc()),
                completed_at: Set(None),
            }
            .insert(&db)
            .await?;
            Ok(Created(to_json(&import)).into_response())
        }
        .await,
    )
}

// ── POST /imports/{id}/rows ─────────────────────────────────────────────────

#[derive(Debug, Default)]
struct ImportRow {
    email: Option<String>,
    first_name: Option<String>,
    last_name: Option<String>,
    tags: Vec<String>,
}

/// A name as stored: trimmed, at most 255 characters, `None` when empty.
fn name_of(field: Field<String>) -> Option<String> {
    field
        .into_option()
        .map(|name| name.trim().chars().take(255).collect::<String>())
        .filter(|name| !name.is_empty())
}

enum Outcome {
    Created,
    Updated,
    Skipped,
    /// Every topic was skipped because the person opted out of it.
    OptedOut,
    Invalid(&'static str),
}

/// The row error for a person an import must not bring back.
const OPTED_OUT: &str = "Unsubscribed earlier; not re-subscribed by an import";

/// A status an import never overrides: the person subscribed already, or
/// opted out (unsubscribed, cleaned, complained).
fn import_skips(status: Option<&str>) -> bool {
    matches!(
        status,
        Some(consent::SUBSCRIBED | consent::UNSUBSCRIBED | consent::CLEANED | consent::COMPLAINED)
    )
}

/// An explicit opt-out.
fn is_opt_out(status: Option<&str>) -> bool {
    matches!(
        status,
        Some(consent::UNSUBSCRIBED | consent::CLEANED | consent::COMPLAINED)
    )
}

/// One row, in its own transactions. Returns what happened and the
/// subscriptions it made (for their events).
async fn import_row(
    caller: &Caller,
    import: &bound_imports::Model,
    topic_ids: &[String],
    evidence: &Evidence,
    row: &ImportRow,
) -> Result<(Outcome, Vec<bound_subscriptions::Model>), DbErr> {
    let Some(email) = row
        .email
        .as_deref()
        .map(normalize_email)
        .filter(|email| is_plausible_email(email))
    else {
        return Ok((Outcome::Invalid("Not a valid email address"), Vec::new()));
    };
    if consent::is_suppressed(&caller.db, &email).await? {
        return Ok((Outcome::Skipped, Vec::new()));
    }
    let person_id = find_or_create_person(
        &caller.db,
        PersonInput {
            email: &email,
            first_name: row.first_name.as_deref(),
            last_name: row.last_name.as_deref(),
        },
    )
    .await?;
    let db = orm(&caller.db);
    let existing = bound_subscriptions::Entity::find()
        .filter(bound_subscriptions::Column::PersonId.eq(person_id.as_str()))
        .all(&db)
        .await?;
    let mut made = Vec::new();
    let mut opted_out = false;
    for topic_id in topic_ids {
        let status = existing
            .iter()
            .find(|sub| &sub.topic_id == topic_id)
            .map(|sub| sub.status.as_str());
        if import_skips(status) {
            opted_out |= is_opt_out(status);
            continue;
        }
        let outcome = consent::subscribe(
            &caller.db,
            SubscribeRequest {
                workspace_id: &caller.workspace_id,
                person_id: &person_id,
                email: &email,
                topic_id,
                double_opt_in: false,
                evidence,
                confirm_token: None,
            },
        )
        .await?;
        if let SubscribeOutcome::Subscribed(sub) = outcome {
            made.push(sub);
        }
    }
    if !row.tags.is_empty() {
        add_tags(caller, &person_id, &row.tags).await?;
    }
    if let Some(list_id) = &import.list_id {
        list_members::Entity::insert(list_members::ActiveModel {
            id: Set(generate_id("lm")),
            added_at: Set(utc_now()),
            added_by: Set(Some(caller.user_id.clone())),
            list_id: Set(list_id.clone()),
            entity_id: Set(person_id.clone()),
        })
        .on_conflict(
            OnConflict::columns([list_members::Column::ListId, list_members::Column::EntityId])
                .do_nothing()
                .to_owned(),
        )
        .exec_without_returning(&db)
        .await?;
    }
    let outcome = if made.is_empty() {
        if opted_out {
            Outcome::OptedOut
        } else {
            Outcome::Skipped
        }
    } else if existing.is_empty() {
        Outcome::Created
    } else {
        Outcome::Updated
    };
    Ok((outcome, made))
}

/// The person's tags plus `tags` (a union; none removed).
async fn add_tags(caller: &Caller, person_id: &str, tags: &[String]) -> Result<(), DbErr> {
    let db = orm(&caller.db);
    let current: Option<Option<Value>> = people::Entity::find()
        .select_only()
        .column(people::Column::Tags)
        .filter(people::Column::Id.eq(person_id))
        .into_tuple()
        .one(&db)
        .await?;
    let mut all: Vec<String> = current
        .flatten()
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default();
    let before = all.len();
    for tag in tags {
        if !all
            .iter()
            .any(|existing| existing.eq_ignore_ascii_case(tag))
        {
            all.push(tag.clone());
        }
    }
    if all.len() == before {
        return Ok(());
    }
    people::Entity::update_many()
        .set(people::ActiveModel {
            tags: Set(Some(json!(all))),
            updated_at: Set(utc_now()),
            ..Default::default()
        })
        .filter(people::Column::Id.eq(person_id))
        .exec(&db)
        .await?;
    Ok(())
}

async fn rows(
    State(state): State<BoundState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            caller.writable()?;
            let batch = validate(&headers, &body, |issues, body| {
                issues
                    .list(
                        body,
                        "rows",
                        Presence::Required,
                        Some(1),
                        Some(MAX_ROWS),
                        |issues, item| {
                            let fields = issues.object(item)?;
                            Some(ImportRow {
                                email: issues
                                    .text_with(
                                        fields,
                                        "email",
                                        Presence::Nullish,
                                        Text::trimmed(None, None),
                                    )
                                    .into_option(),
                                first_name: name_of(issues.text_with(
                                    fields,
                                    "firstName",
                                    Presence::Nullish,
                                    Text::length(None, None),
                                )),
                                last_name: name_of(issues.text_with(
                                    fields,
                                    "lastName",
                                    Presence::Nullish,
                                    Text::length(None, None),
                                )),
                                tags: issues
                                    .list(
                                        fields,
                                        "tags",
                                        Presence::Nullish,
                                        None,
                                        Some(50),
                                        |issues, tag| {
                                            issues.item_text(tag, Text::trimmed(None, Some(100)))
                                        },
                                    )
                                    .into_option()
                                    .unwrap_or_default()
                                    .into_iter()
                                    .filter(|tag| !tag.is_empty())
                                    .collect(),
                            })
                        },
                    )
                    .into_option()
                    .unwrap_or_default()
            })?;
            let import = find(&caller, &id).await?;
            if import.status != "open" {
                return Err(ApiError::conflict("This import is already finished").into());
            }
            let topic_ids: Vec<String> =
                serde_json::from_value(import.topic_ids.clone()).unwrap_or_default();
            let evidence = member_evidence(
                &caller,
                consent::Source::Import,
                Some(import.id.clone()),
                Some(import.attestation.clone()),
                Some(format!("Imported from {}", import.file_name)),
            );
            let (mut created, mut updated, mut skipped) = (0_i32, 0_i32, 0_i32);
            let mut errors: Vec<(usize, String)> = Vec::new();
            for (index, row) in batch.iter().enumerate() {
                let number = index + 1;
                match import_row(&caller, &import, &topic_ids, &evidence, row).await {
                    Ok((outcome, made)) => {
                        match outcome {
                            Outcome::Created => created += 1,
                            Outcome::Updated => updated += 1,
                            Outcome::Skipped => skipped += 1,
                            Outcome::OptedOut => {
                                skipped += 1;
                                errors.push((number, OPTED_OUT.to_owned()));
                            }
                            Outcome::Invalid(message) => {
                                errors.push((number, message.to_owned()));
                            }
                        }
                        for sub in &made {
                            caller.publish(
                                &state,
                                BOUND_SUBSCRIPTION_SUBSCRIBED,
                                &sub.id,
                                &subscription_event_data(sub),
                            );
                        }
                    }
                    Err(error) => {
                        tracing::warn!(%error, import = %import.id, row = number, "[bound-api] an import row failed");
                        errors.push((number, "This row could not be saved".to_owned()));
                    }
                }
            }
            record_batch(&caller, &import, batch.len(), (created, updated, skipped), &errors)
                .await?;
            let errors_json: Vec<Value> = errors
                .iter()
                .map(|(row, message)| json!({ "row": row, "message": message }))
                .collect();
            Ok(Data(json!({
                "created": created,
                "updated": updated,
                "skipped": skipped,
                "errors": errors_json,
            }))
            .into_response())
        }
        .await,
    )
}

/// Add the batch to the import's counters (atomically) and its errors, whose
/// row numbers become the import's own (the batch's offset added).
async fn record_batch(
    caller: &Caller,
    import: &bound_imports::Model,
    rows: usize,
    (created, updated, skipped): (i32, i32, i32),
    errors: &[(usize, String)],
) -> Result<(), DbErr> {
    let mut tx = caller.db.begin().await.map_err(weldsuite_db::orm_error)?;
    {
        let conn = OrmConn::new(&mut tx);
        let offset = i64::from(import.total_rows);
        let fresh = bound_imports::Entity::find_by_id(import.id.as_str())
            .one(&conn)
            .await?;
        let mut stored: Vec<Value> = fresh
            .as_ref()
            .and_then(|row| row.errors.clone())
            .and_then(|value| serde_json::from_value(value).ok())
            .unwrap_or_default();
        let base = fresh
            .as_ref()
            .map_or(offset, |row| i64::from(row.total_rows));
        for (row, message) in errors {
            if stored.len() >= MAX_STORED_ERRORS {
                break;
            }
            stored.push(json!({ "row": base + *row as i64, "message": message }));
        }
        let add = |column: bound_imports::Column, by: i64| (column, Expr::col(column).add(by));
        let mut update = bound_imports::Entity::update_many();
        for (column, expr) in [
            add(bound_imports::Column::TotalRows, rows as i64),
            add(bound_imports::Column::CreatedCount, i64::from(created)),
            add(bound_imports::Column::UpdatedCount, i64::from(updated)),
            add(bound_imports::Column::SkippedCount, i64::from(skipped)),
            add(bound_imports::Column::ErrorCount, errors.len() as i64),
        ] {
            update = update.col_expr(column, expr);
        }
        update
            .col_expr(bound_imports::Column::Errors, Expr::value(json!(stored)))
            .filter(bound_imports::Column::Id.eq(import.id.as_str()))
            .exec(&conn)
            .await?;
    }
    tx.commit().await.map_err(weldsuite_db::orm_error)?;
    Ok(())
}

// ── POST /imports/{id}/complete ─────────────────────────────────────────────

async fn complete(
    State(state): State<BoundState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(
        async {
            caller.writable()?;
            let import = find(&caller, &id).await?;
            if import.status != "open" {
                return Err(ApiError::conflict("This import is already finished").into());
            }
            let done = bound_imports::ActiveModel {
                id: sea_orm::ActiveValue::Unchanged(import.id),
                status: Set("completed".to_owned()),
                completed_at: Set(Some(OffsetDateTime::now_utc())),
                ..Default::default()
            }
            .update(&orm(&caller.db))
            .await?;
            caller.publish(
                &state,
                BOUND_IMPORT_COMPLETED,
                &done.id,
                &json!({
                    "id": done.id,
                    "fileName": done.file_name,
                    "topicIds": done.topic_ids,
                    "listId": done.list_id,
                    "totalRows": done.total_rows,
                    "createdCount": done.created_count,
                    "updatedCount": done.updated_count,
                    "skippedCount": done.skipped_count,
                    "errorCount": done.error_count,
                }),
            );
            Ok(Data(to_json(&done)).into_response())
        }
        .await,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_import_never_overrides_an_opt_out() {
        for status in ["unsubscribed", "cleaned", "complained"] {
            assert!(import_skips(Some(status)));
            assert!(is_opt_out(Some(status)));
        }
        assert!(import_skips(Some("subscribed")));
        assert!(!is_opt_out(Some("subscribed")));
        assert!(!import_skips(Some("pending")));
        assert!(!import_skips(None));
    }

    #[test]
    fn names_are_trimmed_cut_and_blank_is_none() {
        assert_eq!(
            name_of(Field::Set("  Ann ".to_owned())),
            Some("Ann".to_owned())
        );
        assert_eq!(name_of(Field::Set("   ".to_owned())), None);
        assert_eq!(name_of(Field::Null), None);
        assert_eq!(name_of(Field::Absent), None);
        let long = "é".repeat(300);
        assert_eq!(
            name_of(Field::Set(long)).map(|n| n.chars().count()),
            Some(255)
        );
    }
}
