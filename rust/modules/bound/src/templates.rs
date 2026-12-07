//! /templates, /templates/starters, /render (preview) and /assets (template
//! images on the link domain).

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Multipart, Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::{HeaderMap, StatusCode};
use sea_orm::ActiveValue::{Set, Unchanged};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, Condition, DbErr, EntityTrait, PaginatorTrait, QueryFilter,
    QueryOrder, QuerySelect,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use weldsuite_bound_domain::campaigns::{self as draft, DraftError};
use weldsuite_bound_domain::document::Document;
use weldsuite_bound_domain::merge::{CampaignVars, ContactVars, MergeContext, WorkspaceVars};
use weldsuite_bound_domain::personalize::{Personalizer, RecipientLinks, untracked_clicks};
use weldsuite_bound_domain::render::{Brand, Footer, RenderError, RenderInput, render};
use weldsuite_bound_domain::starters::starters;
use weldsuite_bound_domain::tokens::Urls;
use weldsuite_catalogs::entity_events::{
    BOUND_TEMPLATE_CREATED, BOUND_TEMPLATE_DELETED, BOUND_TEMPLATE_UPDATED,
};
use weldsuite_catalogs::permission_keys as perm;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::cursor::{decode_json_cursor, encode_json_cursor};
use weldsuite_kit::like::escape_like;
use weldsuite_kit::pagination::{DEFAULT_LIMIT, MAX_LIMIT};
use weldsuite_kit::validation::{Field, Issues, Number, Presence, Text};
use weldsuite_kit::{ApiError, Created, Data, List, NoContent, Pagination, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries, Permissions};
use weldsuite_ports::PutOptions;
use weldsuite_schema::master::workspaces;
use weldsuite_schema::tenant::{
    bound_settings, bound_templates, companies, people, person_companies,
};

use crate::{BoundState, Caller, Refusal, answer, validate as validate_body, validate_query};

/// The largest uploaded image.
const MAX_IMAGE_BYTES: usize = 5 * 1024 * 1024;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<BoundState>
where
    Q: PermissionQueries + 'static,
{
    let read = || gate.require([perm::BOUND_TEMPLATES_READ]);
    Router::new()
        .route(
            "/templates",
            get(list)
                .route_layer(read())
                .merge(post(create).route_layer(gate.require([perm::BOUND_TEMPLATES_CREATE]))),
        )
        .route(
            "/templates/starters",
            get(list_starters).route_layer(read()),
        )
        .route(
            "/templates/{id}",
            get(read_one)
                .route_layer(read())
                .merge(
                    axum::routing::patch(update)
                        .route_layer(gate.require([perm::BOUND_TEMPLATES_UPDATE])),
                )
                .merge(
                    axum::routing::delete(delete)
                        .route_layer(gate.require([perm::BOUND_TEMPLATES_DELETE])),
                ),
        )
        .route("/render", post(preview).route_layer(read()))
        .route(
            "/assets",
            post(upload)
                .route_layer(gate.require([perm::BOUND_TEMPLATES_CREATE]))
                // The route's own 413 for an image over the limit, up to here.
                .layer(DefaultBodyLimit::max(MAX_IMAGE_BYTES + 1024 * 1024)),
        )
}

// ── shared with campaigns ────────────────────────────────────────────────

/// A draft's refusal (`weldsuite_bound_domain::campaigns`) as the route's answer:
/// 400 for a bad topic, template or document (`VALIDATION_ERROR` with the
/// issues for the latter), 404 for the campaign `id`, 409 for a status that
/// takes no change.
pub(crate) fn refuse_draft(error: DraftError, id: &str) -> Refusal {
    match error {
        DraftError::Refused(error) => error.into(),
        DraftError::InvalidDocument(details) => ApiError::new(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            draft::INVALID_DOCUMENT,
        )
        .with_details(details)
        .into(),
        DraftError::NotFound => Refusal::not_found("Campaign", id),
        DraftError::Db(error) => Refusal::Database(error),
    }
}

/// Parses, sanitises and validates a document sent by a client: the stored
/// JSON and the typed document. A problem is a 400 `VALIDATION_ERROR` with
/// the issues (path and message) as details.
pub(crate) fn prepare_document(value: &Value) -> Result<(Document, Value), Refusal> {
    draft::prepare_document(value).map_err(|error| refuse_draft(error, ""))
}

/// A page's cursor: the sort moment (microseconds) and the id of the last row.
#[derive(Serialize, Deserialize)]
struct Cursor {
    t: i64,
    i: String,
}

/// The cursor of the page that ends at the row `(at, id)`.
pub(crate) fn encode_cursor(at: OffsetDateTime, id: &str) -> Option<String> {
    let micros = i64::try_from(at.unix_timestamp_nanos() / 1000).ok()?;
    encode_json_cursor(&Cursor {
        t: micros,
        i: id.to_owned(),
    })
}

/// A cursor read back; one that cannot be read starts from the first page.
pub(crate) fn decode_cursor(cursor: &str) -> Option<(OffsetDateTime, String)> {
    let cursor: Cursor = decode_json_cursor(cursor)?;
    let at = OffsetDateTime::from_unix_timestamp_nanos(i128::from(cursor.t) * 1000).ok()?;
    Some((at, cursor.i))
}

/// Rows strictly after `cursor` in `(moment desc, id desc)` order.
pub(crate) fn after_cursor<C: ColumnTrait>(
    moment: C,
    id: C,
    cursor: &(OffsetDateTime, String),
) -> Condition {
    Condition::any().add(moment.lt(cursor.0)).add(
        Condition::all()
            .add(moment.eq(cursor.0))
            .add(id.lt(cursor.1.clone())),
    )
}

/// What every list takes: `search`, `cursor`, `limit`.
pub(crate) struct PageParams {
    pub(crate) search: Option<String>,
    pub(crate) cursor: Option<(OffsetDateTime, String)>,
    pub(crate) limit: u64,
}

pub(crate) fn page_params(issues: &mut Issues, query: &Map<String, Value>) -> PageParams {
    let search = issues
        .text(query, "search", Presence::Optional, None, Some(200))
        .into_option()
        .map(|text| text.trim().to_owned())
        .filter(|text| !text.is_empty());
    let cursor = issues
        .text(query, "cursor", Presence::Optional, None, Some(500))
        .into_option()
        .and_then(|cursor| decode_cursor(&cursor));
    let limit = issues
        .whole_number(
            query,
            "limit",
            Presence::Optional,
            Number {
                coerce: true,
                int: true,
                min: Some(1.0),
                max: Some(f64::from(MAX_LIMIT)),
            },
        )
        .into_option()
        .and_then(|limit| u64::try_from(limit).ok())
        .unwrap_or(u64::from(DEFAULT_LIMIT));
    PageParams {
        search,
        cursor,
        limit,
    }
}

/// `Set` is a new value, `Null` clears, `Absent` leaves it.
pub(crate) fn nullable(field: Field<String>) -> Option<Option<String>> {
    match field {
        Field::Set(value) => Some(Some(value)),
        Field::Null => Some(None),
        Field::Absent => None,
    }
}

// ── templates ────────────────────────────────────────────────────────────

fn template_json(row: &bound_templates::Model) -> Value {
    json!({
        "id": row.id,
        "name": row.name,
        "description": row.description,
        "document": row.document,
        "createdAt": weldsuite_events::iso_timestamp(row.created_at),
        "updatedAt": weldsuite_events::iso_timestamp(row.updated_at),
    })
}

fn template_event(row: &bound_templates::Model) -> Value {
    json!({ "id": row.id, "name": row.name })
}

async fn live_template(db: &PgPool, id: &str) -> Result<bound_templates::Model, Refusal> {
    bound_templates::Entity::find_by_id(id)
        .filter(bound_templates::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?
        .ok_or_else(|| Refusal::not_found("Template", id))
}

async fn list(caller: Caller, RawQuery(query): RawQuery) -> Response {
    answer(list_inner(&caller, query.as_deref()).await)
}

async fn list_inner(caller: &Caller, raw: Option<&str>) -> Result<Response, Refusal> {
    use bound_templates::Column as T;
    let params = validate_query(raw, page_params)?;
    let conn = orm(&caller.db);
    let mut filter = Condition::all().add(T::DeletedAt.is_null());
    if let Some(search) = &params.search {
        filter = filter.add(T::Name.ilike(format!("%{}%", escape_like(search))));
    }
    let total = bound_templates::Entity::find()
        .filter(filter.clone())
        .count(&conn)
        .await?;
    let mut query = bound_templates::Entity::find().filter(filter);
    if let Some(cursor) = &params.cursor {
        query = query.filter(after_cursor(T::UpdatedAt, T::Id, cursor));
    }
    let mut rows = query
        .order_by_desc(T::UpdatedAt)
        .order_by_desc(T::Id)
        .limit(params.limit + 1)
        .all(&conn)
        .await?;
    let has_more = rows.len() as u64 > params.limit;
    rows.truncate(usize::try_from(params.limit).unwrap_or(usize::MAX));
    let cursor = if has_more {
        rows.last()
            .and_then(|row| encode_cursor(row.updated_at, &row.id))
    } else {
        None
    };
    let data = rows.iter().map(template_json).collect();
    Ok(List::new(data, Pagination::new(total, has_more, cursor)).into_response())
}

async fn list_starters() -> Response {
    let data: Vec<Value> = starters()
        .into_iter()
        .map(|starter| {
            json!({
                "key": starter.key,
                "name": starter.name,
                "description": starter.description,
                "document": starter.document,
            })
        })
        .collect();
    let total = data.len() as u64;
    List::new(data, Pagination::new(total, false, None)).into_response()
}

async fn read_one(caller: Caller, Path(id): Path<String>) -> Response {
    answer(
        live_template(&caller.db, &id)
            .await
            .map(|row| Data(template_json(&row)).into_response()),
    )
}

/// The fields of a create or update body.
struct TemplateFields {
    name: Option<String>,
    description: Option<Option<String>>,
    document: Option<Value>,
    starter_key: Option<String>,
}

fn template_fields(issues: &mut Issues, body: &Map<String, Value>, create: bool) -> TemplateFields {
    let presence = if create {
        Presence::Required
    } else {
        Presence::Optional
    };
    let name = issues
        .text_with(body, "name", presence, Text::trimmed(Some(1), Some(255)))
        .into_option();
    let description =
        nullable(issues.text(body, "description", Presence::Nullish, None, Some(2000)));
    let document = match body.get("document") {
        Some(value @ Value::Object(_)) => Some(value.clone()),
        Some(Value::Null) | None => None,
        Some(_) => {
            issues.custom("document", "Expected an object");
            None
        }
    };
    let starter_key = if create {
        issues
            .text(body, "starterKey", Presence::Optional, Some(1), Some(100))
            .into_option()
    } else {
        None
    };
    if create && document.is_none() && starter_key.is_none() {
        issues.custom("document", "Send a document or a starterKey");
    }
    TemplateFields {
        name,
        description,
        document,
        starter_key,
    }
}

async fn create(
    State(state): State<BoundState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(create_inner(&state, &caller, &headers, &body).await)
}

async fn create_inner(
    state: &BoundState,
    caller: &Caller,
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<Response, Refusal> {
    caller.writable()?;
    let fields = validate_body(headers, body, |issues, body| {
        template_fields(issues, body, true)
    })?;
    let mut description = fields.description.flatten();
    let document = match (&fields.document, &fields.starter_key) {
        (Some(value), _) => prepare_document(value)?.1,
        (None, Some(key)) => {
            let starter = starters()
                .into_iter()
                .find(|starter| starter.key == key)
                .ok_or_else(|| ApiError::bad_request("Unknown starter template"))?;
            if description.is_none() {
                description = Some(starter.description.to_owned());
            }
            prepare_document(&json!(starter.document))?.1
        }
        (None, None) => return Err(ApiError::internal().into()),
    };
    let now = OffsetDateTime::now_utc();
    let row = bound_templates::Entity::insert(bound_templates::ActiveModel {
        id: Set(generate_id("btpl")),
        name: Set(fields.name.unwrap_or_default()),
        description: Set(description),
        document: Set(document),
        created_by: Set(Some(caller.user_id.clone())),
        created_at: Set(now),
        updated_at: Set(now),
        deleted_at: Set(None),
    })
    .exec_with_returning(&orm(&caller.db))
    .await?;
    caller.publish(
        state,
        BOUND_TEMPLATE_CREATED,
        &row.id,
        &template_event(&row),
    );
    Ok(Created(template_json(&row)).into_response())
}

async fn update(
    State(state): State<BoundState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(update_inner(&state, &caller, &id, &headers, &body).await)
}

async fn update_inner(
    state: &BoundState,
    caller: &Caller,
    id: &str,
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<Response, Refusal> {
    caller.writable()?;
    let fields = validate_body(headers, body, |issues, body| {
        template_fields(issues, body, false)
    })?;
    let current = live_template(&caller.db, id).await?;
    let mut active = bound_templates::ActiveModel {
        id: Unchanged(current.id.clone()),
        updated_at: Set(OffsetDateTime::now_utc()),
        ..Default::default()
    };
    if let Some(name) = fields.name {
        active.name = Set(name);
    }
    if let Some(description) = fields.description {
        active.description = Set(description);
    }
    if let Some(value) = &fields.document {
        active.document = Set(prepare_document(value)?.1);
    }
    let row = active.update(&orm(&caller.db)).await?;
    caller.publish(
        state,
        BOUND_TEMPLATE_UPDATED,
        &row.id,
        &template_event(&row),
    );
    Ok(Data(template_json(&row)).into_response())
}

async fn delete(
    State(state): State<BoundState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(delete_inner(&state, &caller, &id).await)
}

async fn delete_inner(state: &BoundState, caller: &Caller, id: &str) -> Result<Response, Refusal> {
    caller.writable()?;
    let current = live_template(&caller.db, id).await?;
    let now = OffsetDateTime::now_utc();
    bound_templates::ActiveModel {
        id: Unchanged(current.id.clone()),
        deleted_at: Set(Some(now)),
        updated_at: Set(now),
        ..Default::default()
    }
    .update(&orm(&caller.db))
    .await?;
    caller.publish(state, BOUND_TEMPLATE_DELETED, id, &template_event(&current));
    Ok(NoContent.into_response())
}

// ── render (preview) ─────────────────────────────────────────────────────

/// The first and last name, address and company of a person, for a preview.
async fn person_vars(db: &PgPool, person_id: &str) -> Result<Option<ContactVars>, DbErr> {
    let conn = orm(db);
    let Some(person) = people::Entity::find_by_id(person_id)
        .filter(people::Column::DeletedAt.is_null())
        .one(&conn)
        .await?
    else {
        return Ok(None);
    };
    let link = person_companies::Entity::find()
        .filter(person_companies::Column::PersonId.eq(person_id))
        .filter(person_companies::Column::EndedAt.is_null())
        .order_by_desc(person_companies::Column::IsPrimary)
        .one(&conn)
        .await?;
    let company = match link {
        Some(link) => companies::Entity::find_by_id(link.company_id)
            .one(&conn)
            .await?
            .map(|company| company.name),
        None => None,
    };
    Ok(Some(ContactVars {
        first_name: person.first_name.unwrap_or_default(),
        last_name: person.last_name.unwrap_or_default(),
        email: person.email.unwrap_or_default(),
        company: company.unwrap_or_default(),
    }))
}

/// The workspace's name from the master database, else `fallback`.
async fn workspace_name(state: &BoundState, caller: &Caller, fallback: &str) -> String {
    if let Some(master) = caller.master(state) {
        let found = workspaces::Entity::find_by_id(caller.workspace_id.clone())
            .one(&orm(&master))
            .await;
        match found {
            Ok(Some(workspace)) => return workspace.name,
            Ok(None) => {}
            Err(error) => {
                tracing::warn!(%error, "[bound-api] the workspace name could not be read");
            }
        }
    }
    fallback.to_owned()
}

async fn preview(
    State(state): State<BoundState>,
    caller: Caller,
    permissions: Permissions,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    // A preview for a real person shows their name, address and company:
    // that needs the contacts permission, not only the templates one.
    let reads_contacts = permissions.has_any(&[perm::BOUND_CONTACTS_READ]);
    answer(preview_inner(&state, &caller, reads_contacts, &headers, &body).await)
}

struct PreviewBody {
    document: Option<Value>,
    subject: String,
    preheader: Option<String>,
    person_id: Option<String>,
}

async fn preview_inner(
    state: &BoundState,
    caller: &Caller,
    reads_contacts: bool,
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<Response, Refusal> {
    let input = validate_body(headers, body, |issues, body| {
        let document = if let Some(value @ Value::Object(_)) = body.get("document") {
            Some(value.clone())
        } else {
            issues.custom("document", "Expected an object");
            None
        };
        PreviewBody {
            document,
            subject: issues
                .text(body, "subject", Presence::Optional, None, Some(998))
                .into_option()
                .unwrap_or_default(),
            preheader: issues
                .text(body, "preheader", Presence::Optional, None, Some(500))
                .into_option(),
            person_id: issues
                .text(body, "personId", Presence::Optional, Some(1), Some(30))
                .into_option(),
        }
    })?;
    let value = input.document.ok_or_else(ApiError::internal)?;
    let (document, _) = prepare_document(&value)?;

    let settings = bound_settings::Entity::find().one(&orm(&caller.db)).await?;
    let (postal, footer_text, color, logo, locale, from_name) =
        settings.map_or_else(Default::default, |settings| {
            (
                settings.postal_address,
                settings.footer_text,
                settings.brand_color,
                settings.brand_logo_url,
                settings.locale,
                settings.from_name,
            )
        });
    let workspace = workspace_name(
        state,
        caller,
        from_name.as_deref().unwrap_or("Your company"),
    )
    .await;

    let mut render_input = RenderInput::new(&document);
    render_input.subject.clone_from(&input.subject);
    render_input.preheader = input.preheader.filter(|text| !text.trim().is_empty());
    render_input.footer = Footer {
        postal_address: postal.unwrap_or_default(),
        footer_text: footer_text.filter(|text| !text.trim().is_empty()),
        ..Footer::default()
    };
    render_input.brand = Brand {
        logo_url: logo,
        color,
    };
    render_input.web_view_link = true;
    if let Some(locale) = locale.filter(|locale| !locale.is_empty()) {
        render_input.locale = locale;
    }
    let rendered = render(&render_input).map_err(|error| match error {
        RenderError::Invalid(issues) => Refusal::from(
            ApiError::new(
                StatusCode::BAD_REQUEST,
                "VALIDATION_ERROR",
                "The document is not valid",
            )
            .with_details(issues),
        ),
        RenderError::Mjml(message) => Refusal::from(
            ApiError::bad_request("The message could not be rendered").with_details(json!([
                { "path": "document", "message": message }
            ])),
        ),
    })?;

    let mut context = MergeContext::sample(&workspace, &input.subject);
    if let Some(person_id) = &input.person_id {
        if !reads_contacts {
            return Err(ApiError::forbidden().into());
        }
        let contact = person_vars(&caller.db, person_id)
            .await?
            .ok_or_else(|| Refusal::not_found("Person", person_id))?;
        context = MergeContext {
            contact,
            workspace: WorkspaceVars { name: workspace },
            campaign: CampaignVars {
                subject: input.subject.clone(),
            },
        };
    }
    let links = RecipientLinks {
        clicks: untracked_clicks(&rendered.links, None),
        unsubscribe: "#".to_owned(),
        preferences: "#".to_owned(),
        web_view: "#".to_owned(),
        open_pixel: None,
    };
    let merge_error = |error: weldsuite_bound_domain::personalize::PersonalizeError| {
        Refusal::from(
            ApiError::bad_request("A merge tag in the message could not be filled in")
                .with_details(json!([{ "path": "document", "message": error.0 }])),
        )
    };
    let (html, text) = Personalizer::new(&rendered)
        .and_then(|personalizer| personalizer.render(&context, &links))
        .map_err(merge_error)?;
    Ok(Data(json!({
        "html": html,
        "text": text,
        "warnings": rendered.warnings,
    }))
    .into_response())
}

// ── assets ───────────────────────────────────────────────────────────────

/// The extension and content type of an image by its first bytes (PNG, JPEG,
/// GIF and WebP only: an SVG can carry script).
fn sniff_image(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(("png", "image/png"))
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some(("jpg", "image/jpeg"))
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some(("gif", "image/gif"))
    } else if bytes.len() > 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some(("webp", "image/webp"))
    } else {
        None
    }
}

async fn upload(State(state): State<BoundState>, caller: Caller, multipart: Multipart) -> Response {
    answer(upload_inner(&state, &caller, multipart).await)
}

async fn upload_inner(
    state: &BoundState,
    caller: &Caller,
    mut multipart: Multipart,
) -> Result<Response, Refusal> {
    caller.writable()?;
    let unreadable = || ApiError::bad_request("The upload could not be read");
    let mut file: Option<Bytes> = None;
    while let Some(field) = multipart.next_field().await.map_err(|_| unreadable())? {
        if field.name() == Some("file") {
            file = Some(field.bytes().await.map_err(|_| unreadable())?);
            break;
        }
    }
    let bytes = file.ok_or_else(|| ApiError::bad_request("Choose an image to upload"))?;
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "The image is larger than 5 MB",
        )
        .into());
    }
    let (extension, content_type) = sniff_image(&bytes)
        .ok_or_else(|| ApiError::bad_request("Upload a PNG, JPEG, GIF or WebP image"))?;

    let public = caller
        .files(state)
        .and_then(|stores| stores.public)
        .ok_or_else(|| ApiError::unavailable("Image uploads are not set up on this server"))?;
    let id = generate_id("bimg");
    let file_name = format!("{id}.{extension}");
    let key = format!("bound/{}/{file_name}", caller.workspace_id);
    let url = match state.env.link_domain.as_deref().filter(|d| !d.is_empty()) {
        Some(domain) => Urls::new(domain).asset(&caller.workspace_id, &file_name),
        None => std::env::var("R2_PUBLIC_URL")
            .ok()
            .filter(|base| !base.is_empty())
            .map(|base| format!("{}/{key}", base.trim_end_matches('/')))
            .ok_or_else(|| ApiError::unavailable("Image uploads are not set up on this server"))?,
    };
    public
        .put_boxed(
            &key,
            bytes.to_vec(),
            &PutOptions::content_type(content_type),
        )
        .await
        .map_err(|error| {
            tracing::error!(%error, "[bound-api] an image could not be stored");
            ApiError::internal()
        })?;
    Ok(Created(json!({ "id": id, "url": url })).into_response())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;

    #[test]
    fn images_are_told_by_their_first_bytes() {
        assert_eq!(
            sniff_image(b"\x89PNG\r\n\x1a\nrest"),
            Some(("png", "image/png"))
        );
        assert_eq!(sniff_image(&[0xFF, 0xD8, 0xFF, 0xE0]).unwrap().0, "jpg");
        assert_eq!(sniff_image(b"GIF89a...").unwrap().0, "gif");
        assert_eq!(sniff_image(b"RIFF\0\0\0\0WEBPVP8 ").unwrap().0, "webp");
        assert_eq!(sniff_image(b"<svg xmlns=\"\"></svg>"), None);
        assert_eq!(sniff_image(b""), None);
    }

    #[test]
    fn a_cursor_survives_the_round_trip() {
        let at = OffsetDateTime::from_unix_timestamp_nanos(1_760_000_000_123_456_000).unwrap();
        let cursor = encode_cursor(at, "btpl_1").unwrap();
        assert_eq!(decode_cursor(&cursor), Some((at, "btpl_1".to_owned())));
        assert_eq!(decode_cursor("not a cursor"), None);
    }

    #[test]
    fn a_document_with_a_problem_is_refused_with_its_issues() {
        let bad = json!({ "version": 1, "blocks": [{ "id": "b1", "type": "nope", "props": {} }] });
        assert!(prepare_document(&bad).is_err());
        let empty = json!({ "version": 1, "blocks": [] });
        let (document, stored) = prepare_document(&empty).unwrap();
        assert!(document.blocks.is_empty());
        assert_eq!(stored["version"], 1);
    }

    #[test]
    fn nullable_tells_clear_from_leave() {
        assert_eq!(nullable(Field::Absent), None);
        assert_eq!(nullable(Field::Null), Some(None));
        assert_eq!(
            nullable(Field::Set("a".to_owned())),
            Some(Some("a".to_owned()))
        );
    }
}
