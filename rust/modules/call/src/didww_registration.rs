//! The registration a regulated number needs (ADR CALL-012): identities,
//! addresses and their documents, kept at DIDWW with only what the screens
//! list kept here, and the dry run that says what is still missing.
//!
//! Documents are encrypted in the browser with the keys of
//! `GET /encryption-keys`: the server only passes the encrypted bytes on and
//! never sees the clear file.

// Handlers here fail with the response they answer, as the call module does.
#![allow(clippy::result_large_err)]

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Multipart, Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use sea_orm::{
    ActiveModelTrait, ActiveValue::Set, ColumnTrait, EntityTrait, QueryFilter, QueryOrder,
};
use serde_json::{Map, Value, json};
use time::Date;
use weldsuite_catalogs::entity_events::{
    VOIP_REGISTRATION_CREATED, VOIP_REGISTRATION_DELETED, VOIP_REGISTRATION_UPDATED,
};
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_didww::{
    Address, Didww, IdentityInput, NewAddress, ProofEntity, Validation, fingerprint,
};
use weldsuite_kit::validation::{Issues, Presence, Text, query_values};
use weldsuite_kit::{ApiError, Created, Data, NoContent, generate_id};
use weldsuite_schema::tenant::{
    voip_registration_addresses as addresses, voip_registration_documents as documents,
    voip_registration_identities as identities,
};

use crate::calls::query_param;
use crate::didww_search::is_didww_id;
use crate::didww_support::{
    PROVIDER, client, failed, internal_failure, iso_json, parse_moment, problems_json,
};
use crate::{CallState, Caller, validate};

/// The largest encrypted file taken (20 MB).
const MAX_FILE_BYTES: usize = 20 * 1024 * 1024;
/// How long a one-time form's encrypted file counts: DIDWW deletes the file
/// 24 hours after the upload, and the hour less leaves room for the review
/// to start.
const ONETIME_FILE_LIFETIME: time::Duration = time::Duration::hours(23);

/// A local row of the workspace, or the 404 for it.
type Found<T> = Result<T, Response>;

fn not_found(what: &str, id: &str) -> Response {
    ApiError::not_found(what, Some(id)).into_response()
}

// ── identities ──────────────────────────────────────────────────────────────

fn identity_json(row: &identities::Model) -> Value {
    json!({
        "id": row.id,
        "identityType": row.identity_type,
        "firstName": row.first_name,
        "lastName": row.last_name,
        "companyName": row.company_name,
        "countryCode": row.country_code,
        "createdAt": iso_json(Some(row.created_at)),
    })
}

pub(crate) async fn identity_row(db: &PgPool, id: &str) -> Found<identities::Model> {
    identities::Entity::find()
        .filter(identities::Column::Id.eq(id))
        .filter(identities::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await
        .map_err(|error| internal_failure(&error, "Failed to read the identity"))?
        .ok_or_else(|| not_found("Identity", id))
}

pub(crate) async fn address_row(db: &PgPool, id: &str) -> Found<addresses::Model> {
    addresses::Entity::find()
        .filter(addresses::Column::Id.eq(id))
        .filter(addresses::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await
        .map_err(|error| internal_failure(&error, "Failed to read the address"))?
        .ok_or_else(|| not_found("Address", id))
}

/// A text field of an identity: trimmed, never empty when sent.
fn field(
    issues: &mut Issues,
    fields: &Map<String, Value>,
    key: &str,
    max: usize,
) -> Option<String> {
    issues
        .text_with(
            fields,
            key,
            Presence::Optional,
            Text::trimmed(Some(1), Some(max)),
        )
        .into_option()
}

fn required(
    issues: &mut Issues,
    fields: &Map<String, Value>,
    key: &str,
    max: usize,
) -> Option<String> {
    issues
        .text_with(
            fields,
            key,
            Presence::Required,
            Text::trimmed(Some(1), Some(max)),
        )
        .into_option()
}

/// `YYYY-MM-DD`, a date that exists.
fn is_iso_date(text: &str) -> bool {
    let mut parts = text.split('-');
    let (Some(year), Some(month), Some(day), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return false;
    };
    if year.len() != 4 || month.len() != 2 || day.len() != 2 {
        return false;
    }
    let (Ok(year), Ok(month), Ok(day)) =
        (year.parse::<i32>(), month.parse::<u8>(), day.parse::<u8>())
    else {
        return false;
    };
    time::Month::try_from(month)
        .is_ok_and(|month| Date::from_calendar_date(year, month, day).is_ok())
}

/// What an identity form sends: `create` makes the type, the names and the
/// phone number required (a change sends only what changed).
struct IdentityForm {
    input: IdentityInput,
    country_code: Option<String>,
}

fn read_identity(issues: &mut Issues, fields: &Map<String, Value>, create: bool) -> IdentityForm {
    let identity_type = if create {
        issues
            .choice(
                fields,
                "identityType",
                Presence::Required,
                &["personal", "business"],
            )
            .into_option()
    } else {
        None
    };
    let pick = |issues: &mut Issues, key: &str, max: usize| {
        if create && matches!(key, "firstName" | "lastName" | "phoneNumber") {
            required(issues, fields, key, max)
        } else {
            field(issues, fields, key, max)
        }
    };
    let first_name = pick(issues, "firstName", 100);
    let last_name = pick(issues, "lastName", 100);
    let phone_number = pick(issues, "phoneNumber", 32)
        // DIDWW wants digits only.
        .map(|phone| {
            phone
                .chars()
                .filter(char::is_ascii_digit)
                .collect::<String>()
        });
    if phone_number.as_deref() == Some("") {
        issues.custom("phoneNumber", "Enter a phone number");
    }
    let birth_date = field(issues, fields, "birthDate", 10);
    if birth_date.as_deref().is_some_and(|date| !is_iso_date(date)) {
        issues.custom("birthDate", "Enter a date as YYYY-MM-DD");
    }
    let country_code =
        field(issues, fields, "countryCode", 2).map(|code| code.to_ascii_uppercase());
    if country_code
        .as_deref()
        .is_some_and(|code| code.len() != 2 || !code.bytes().all(|b| b.is_ascii_uppercase()))
    {
        issues.custom("countryCode", "Enter a two-letter country code");
    }
    IdentityForm {
        input: IdentityInput {
            identity_type,
            first_name,
            last_name,
            phone_number,
            contact_email: field(issues, fields, "contactEmail", 255),
            company_name: field(issues, fields, "companyName", 255),
            company_website: field(issues, fields, "companyWebsite", 255),
            company_reg_number: field(issues, fields, "companyRegNumber", 100),
            vat_id: field(issues, fields, "vatId", 100),
            id_number: field(issues, fields, "idNumber", 100),
            personal_tax_id: field(issues, fields, "personalTaxId", 100),
            birth_date,
            description: field(issues, fields, "description", 255),
            external_reference_id: None,
            country_id: None,
            birth_country_id: None,
        },
        country_code,
    }
}

/// `GET /api/telephony/identities`.
pub(crate) async fn list_identities(caller: Caller) -> Response {
    let found = identities::Entity::find()
        .filter(identities::Column::DeletedAt.is_null())
        .order_by_desc(identities::Column::CreatedAt)
        .all(&orm(&caller.db))
        .await;
    match found {
        Ok(rows) => {
            Data(json!({ "identities": rows.iter().map(identity_json).collect::<Vec<_>>() }))
                .into_response()
        }
        Err(error) => internal_failure(&error, "Failed to list identities"),
    }
}

/// DIDWW's id of a country, for a relationship; `None` when it has none.
async fn country_id(didww: &Didww, code: Option<&str>) -> Result<Option<String>, Response> {
    let Some(code) = code else {
        return Ok(None);
    };
    match didww.country(code).await {
        Ok(Some(country)) => Ok(Some(country.id)),
        Ok(None) => Err(ApiError::bad_request("This country is not available").into_response()),
        Err(error) => Err(failed(&error, "Failed to read a country")),
    }
}

/// `POST /api/telephony/identities`.
pub(crate) async fn create_identity(
    State(state): State<CallState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let form = match validate(&headers, &body, |issues, fields| {
        read_identity(issues, fields, true)
    }) {
        Ok(form) => form,
        Err(response) => return *response,
    };
    let result = async {
        let didww = client(&state).map_err(|response| *response)?;
        let mut input = form.input;
        input.external_reference_id = Some(caller.workspace_id.clone());
        input.country_id = country_id(&didww, form.country_code.as_deref()).await?;
        let made = didww
            .create_identity(&input)
            .await
            .map_err(|error| failed(&error, "Failed to create an identity"))?;
        let now = utc_now();
        let row = identities::Model {
            id: generate_id("vrid"),
            provider: PROVIDER.to_owned(),
            provider_identity_id: made.id,
            identity_type: input.identity_type.unwrap_or_default(),
            first_name: input.first_name,
            last_name: input.last_name,
            company_name: input.company_name,
            country_code: form.country_code,
            created_by_user_id: caller.user_id.clone(),
            created_at: now,
            updated_at: now,
            deleted_at: None,
        };
        identities::Entity::insert(identities::ActiveModel::from(row.clone()).reset_all())
            .exec_without_returning(&orm(&caller.db))
            .await
            .map_err(|error| internal_failure(&error, "Failed to save the identity"))?;
        caller.publish(
            &state,
            VOIP_REGISTRATION_CREATED,
            &row.id,
            &json!({ "id": row.id, "kind": "identity" }),
        );
        Ok::<_, Response>(Created(json!({ "identity": identity_json(&row) })).into_response())
    }
    .await;
    result.unwrap_or_else(|response| response)
}

/// What DIDWW holds of an identity, as the form reads it.
fn identity_detail(row: &identities::Model, held: &IdentityInput) -> Value {
    let mut value = identity_json(row);
    if let Some(object) = value.as_object_mut() {
        let text = |option: &Option<String>| option.as_ref().map_or(Value::Null, |v| json!(v));
        object.insert("phoneNumber".to_owned(), text(&held.phone_number));
        object.insert("contactEmail".to_owned(), text(&held.contact_email));
        object.insert("companyWebsite".to_owned(), text(&held.company_website));
        object.insert(
            "companyRegNumber".to_owned(),
            text(&held.company_reg_number),
        );
        object.insert("vatId".to_owned(), text(&held.vat_id));
        object.insert("idNumber".to_owned(), text(&held.id_number));
        object.insert("personalTaxId".to_owned(), text(&held.personal_tax_id));
        object.insert("birthDate".to_owned(), text(&held.birth_date));
        object.insert("description".to_owned(), text(&held.description));
    }
    value
}

/// `GET /api/telephony/identities/:id`: the form's fields, read from DIDWW.
pub(crate) async fn identity(
    State(state): State<CallState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let result = async {
        let row = identity_row(&caller.db, &id).await?;
        let didww = client(&state).map_err(|response| *response)?;
        let held = didww
            .identity(&row.provider_identity_id)
            .await
            .map_err(|error| failed(&error, "Failed to read an identity"))?;
        Ok::<_, Response>(
            Data(json!({ "identity": identity_detail(&row, &held.data) })).into_response(),
        )
    }
    .await;
    result.unwrap_or_else(|response| response)
}

/// `PATCH /api/telephony/identities/:id`: only what is sent changes.
pub(crate) async fn update_identity(
    State(state): State<CallState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let form = match validate(&headers, &body, |issues, fields| {
        read_identity(issues, fields, false)
    }) {
        Ok(form) => form,
        Err(response) => return *response,
    };
    let result = async {
        let row = identity_row(&caller.db, &id).await?;
        let didww = client(&state).map_err(|response| *response)?;
        let mut input = form.input;
        input.country_id = country_id(&didww, form.country_code.as_deref()).await?;
        didww
            .update_identity(&row.provider_identity_id, &input)
            .await
            .map_err(|error| failed(&error, "Failed to update an identity"))?;
        let mut set = identities::ActiveModel {
            updated_at: Set(utc_now()),
            ..Default::default()
        };
        if input.first_name.is_some() {
            set.first_name = Set(input.first_name);
        }
        if input.last_name.is_some() {
            set.last_name = Set(input.last_name);
        }
        if input.company_name.is_some() {
            set.company_name = Set(input.company_name);
        }
        if form.country_code.is_some() {
            set.country_code = Set(form.country_code);
        }
        identities::Entity::update_many()
            .set(set)
            .filter(identities::Column::Id.eq(&id))
            .exec(&orm(&caller.db))
            .await
            .map_err(|error| internal_failure(&error, "Failed to save the identity"))?;
        caller.publish(
            &state,
            VOIP_REGISTRATION_UPDATED,
            &id,
            &json!({ "id": id, "kind": "identity" }),
        );
        let row = identity_row(&caller.db, &id).await?;
        Ok::<_, Response>(Data(json!({ "identity": identity_json(&row) })).into_response())
    }
    .await;
    result.unwrap_or_else(|response| response)
}

// ── addresses ───────────────────────────────────────────────────────────────

fn address_json(row: &addresses::Model) -> Value {
    json!({
        "id": row.id,
        "identityId": row.identity_id,
        "countryCode": row.country_code,
        "address": row.address,
        "cityName": row.city_name,
        "postalCode": row.postal_code,
        "cityId": row.provider_city_id,
        "areaId": row.provider_area_id,
        "createdAt": iso_json(Some(row.created_at)),
    })
}

/// `GET /api/telephony/addresses?identityId=`.
pub(crate) async fn list_addresses(caller: Caller, RawQuery(query): RawQuery) -> Response {
    let query = query_values(query.as_deref());
    let mut found = addresses::Entity::find().filter(addresses::Column::DeletedAt.is_null());
    if let Some(identity) = query_param(&query, "identityId").filter(|id| !id.is_empty()) {
        found = found.filter(addresses::Column::IdentityId.eq(identity));
    }
    match found
        .order_by_desc(addresses::Column::CreatedAt)
        .all(&orm(&caller.db))
        .await
    {
        Ok(rows) => Data(json!({ "addresses": rows.iter().map(address_json).collect::<Vec<_>>() }))
            .into_response(),
        Err(error) => internal_failure(&error, "Failed to list addresses"),
    }
}

/// `POST /api/telephony/addresses`: an address of an identity.
pub(crate) async fn create_address(
    State(state): State<CallState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let form = match validate(&headers, &body, |issues, fields| {
        (
            required(issues, fields, "identityId", 64),
            issues
                .text(fields, "countryCode", Presence::Required, Some(2), Some(2))
                .into_option(),
            required(issues, fields, "address", 200),
            required(issues, fields, "cityName", 100),
            required(issues, fields, "postalCode", 20),
            field(issues, fields, "cityId", 64),
            field(issues, fields, "areaId", 64),
        )
    }) {
        Ok(form) => form,
        Err(response) => return *response,
    };
    let (
        Some(identity_id),
        Some(country),
        Some(street),
        Some(city),
        Some(postal),
        city_id,
        area_id,
    ) = form
    else {
        return ApiError::internal().into_response();
    };
    let result = async {
        let identity = identity_row(&caller.db, &identity_id).await?;
        let didww = client(&state).map_err(|response| *response)?;
        let country = country.to_ascii_uppercase();
        let Some(country_ref) = country_id(&didww, Some(&country)).await? else {
            return Err(ApiError::bad_request("This country is not available").into_response());
        };
        let made = didww
            .create_address(&NewAddress {
                identity_id: identity.provider_identity_id.clone(),
                country_id: country_ref,
                address: street.clone(),
                city_name: city.clone(),
                postal_code: postal.clone(),
                external_reference_id: Some(caller.workspace_id.clone()),
            })
            .await
            .map_err(|error| failed(&error, "Failed to create an address"))?;
        let now = utc_now();
        let row = addresses::Model {
            id: generate_id("vrad"),
            identity_id: identity.id,
            provider: PROVIDER.to_owned(),
            provider_address_id: made.id,
            country_code: country,
            address: street,
            city_name: city,
            postal_code: postal,
            provider_city_id: city_id.or(made.city_id),
            provider_area_id: area_id.or(made.area_id),
            created_by_user_id: caller.user_id.clone(),
            created_at: now,
            updated_at: now,
            deleted_at: None,
        };
        addresses::Entity::insert(addresses::ActiveModel::from(row.clone()).reset_all())
            .exec_without_returning(&orm(&caller.db))
            .await
            .map_err(|error| internal_failure(&error, "Failed to save the address"))?;
        caller.publish(
            &state,
            VOIP_REGISTRATION_CREATED,
            &row.id,
            &json!({ "id": row.id, "kind": "address", "identityId": row.identity_id }),
        );
        Ok::<_, Response>(Created(json!({ "address": address_json(&row) })).into_response())
    }
    .await;
    result.unwrap_or_else(|response| response)
}

/// `PATCH /api/telephony/addresses/:id`: the street, city and postal code
/// (the identity and the country can't change).
pub(crate) async fn update_address(
    State(state): State<CallState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let (street, city, postal, city_id, area_id) =
        match validate(&headers, &body, |issues, fields| {
            (
                field(issues, fields, "address", 200),
                field(issues, fields, "cityName", 100),
                field(issues, fields, "postalCode", 20),
                field(issues, fields, "cityId", 64),
                field(issues, fields, "areaId", 64),
            )
        }) {
            Ok(form) => form,
            Err(response) => return *response,
        };
    let result = async {
        let row = address_row(&caller.db, &id).await?;
        let didww = client(&state).map_err(|response| *response)?;
        let held: Address = didww
            .update_address(
                &row.provider_address_id,
                street.as_deref(),
                city.as_deref(),
                postal.as_deref(),
            )
            .await
            .map_err(|error| failed(&error, "Failed to update an address"))?;
        let mut set = addresses::ActiveModel {
            updated_at: Set(utc_now()),
            ..Default::default()
        };
        if let Some(street) = street {
            set.address = Set(street);
        }
        if let Some(city) = city {
            set.city_name = Set(city);
        }
        if let Some(postal) = postal {
            set.postal_code = Set(postal);
        }
        if let Some(city_id) = city_id.or(held.city_id) {
            set.provider_city_id = Set(Some(city_id));
        }
        if let Some(area_id) = area_id.or(held.area_id) {
            set.provider_area_id = Set(Some(area_id));
        }
        addresses::Entity::update_many()
            .set(set)
            .filter(addresses::Column::Id.eq(&id))
            .exec(&orm(&caller.db))
            .await
            .map_err(|error| internal_failure(&error, "Failed to save the address"))?;
        caller.publish(
            &state,
            VOIP_REGISTRATION_UPDATED,
            &id,
            &json!({ "id": id, "kind": "address", "identityId": row.identity_id }),
        );
        let row = address_row(&caller.db, &id).await?;
        Ok::<_, Response>(Data(json!({ "address": address_json(&row) })).into_response())
    }
    .await;
    result.unwrap_or_else(|response| response)
}

// ── documents ───────────────────────────────────────────────────────────────

/// `GET /api/telephony/encryption-keys`: the two public keys documents are
/// encrypted with, in DIDWW's order, and the fingerprint the upload names.
pub(crate) async fn encryption_keys(State(state): State<CallState>, _caller: Caller) -> Response {
    let didww = match client(&state) {
        Ok(didww) => didww,
        Err(response) => return *response,
    };
    let keys = match didww.public_keys().await {
        Ok(keys) => keys,
        Err(error) => return failed(&error, "Failed to read the encryption keys"),
    };
    let pems: Vec<String> = keys.iter().map(|key| key.key.clone()).collect();
    match fingerprint(&pems) {
        Ok(fingerprint) => Data(json!({
            "keys": keys.iter().map(|key| json!({ "id": key.id, "key": key.key })).collect::<Vec<_>>(),
            "fingerprint": fingerprint,
        }))
        .into_response(),
        Err(error) => failed(&error, "Failed to read the encryption keys"),
    }
}

fn document_json(row: &documents::Model) -> Value {
    json!({
        "id": row.id,
        "kind": row.kind,
        "identityId": row.identity_id,
        "addressId": row.address_id,
        "documentTypeId": row.document_type_id,
        "documentTypeName": row.document_type_name,
        "fileName": row.file_name.as_deref().unwrap_or_default(),
        "expiresAt": iso_json(row.expires_at),
        "createdAt": iso_json(Some(row.created_at)),
    })
}

/// The fields of the upload form.
#[derive(Default)]
struct Upload {
    file: Option<Vec<u8>>,
    file_name: Option<String>,
    kind: Option<String>,
    document_type_id: Option<String>,
    document_type_name: Option<String>,
    identity_id: Option<String>,
    address_id: Option<String>,
    /// The form is signed once per order and never kept as a permanent
    /// document.
    onetime: bool,
}

async fn read_upload(mut form: Multipart) -> Result<Upload, Response> {
    let mut upload = Upload::default();
    let unreadable = || ApiError::bad_request("The upload could not be read").into_response();
    while let Some(part) = form.next_field().await.map_err(|_| unreadable())? {
        let Some(name) = part.name().map(str::to_owned) else {
            continue;
        };
        if name == "file" {
            let sent_name = part.file_name().map(str::to_owned);
            let bytes = part.bytes().await.map_err(|_| unreadable())?;
            if bytes.len() > MAX_FILE_BYTES {
                return Err(
                    ApiError::bad_request("The file is too large (20 MB at most)").into_response(),
                );
            }
            upload.file = Some(bytes.to_vec());
            upload.file_name = upload.file_name.or(sent_name);
            continue;
        }
        let text = part.text().await.map_err(|_| unreadable())?;
        let text = text.trim().to_owned();
        if text.is_empty() {
            continue;
        }
        match name.as_str() {
            "fileName" => upload.file_name = Some(text),
            "kind" => upload.kind = Some(text),
            "documentTypeId" => upload.document_type_id = Some(text),
            "documentTypeName" => upload.document_type_name = Some(text),
            "identityId" => upload.identity_id = Some(text),
            "addressId" => upload.address_id = Some(text),
            "onetime" => upload.onetime = text == "true",
            _ => {}
        }
    }
    Ok(upload)
}

fn invalid(message: &str) -> Response {
    ApiError::bad_request(message.to_owned()).into_response()
}

/// Uploads up to 32 MiB reach the handler, which refuses a file that is too
/// large itself (413).
pub(crate) fn upload_limit() -> DefaultBodyLimit {
    DefaultBodyLimit::max(32 * 1024 * 1024)
}

/// `POST /api/telephony/documents` (multipart): an encrypted file for an
/// identity or an address. A proof goes with either; a supporting document
/// is a signed form and always goes with an identity.
#[allow(clippy::too_many_lines)] // the upload, step by step
pub(crate) async fn upload_document(
    State(state): State<CallState>,
    caller: Caller,
    form: Multipart,
) -> Response {
    let result = async {
        let upload = read_upload(form).await?;
        let Some(bytes) = upload.file.filter(|bytes| !bytes.is_empty()) else {
            return Err(invalid("Choose a file to upload"));
        };
        let kind = match upload.kind.as_deref() {
            Some(kind @ ("proof" | "supporting_document")) => kind.to_owned(),
            _ => return Err(invalid("The document kind is not valid")),
        };
        let Some(type_id) = upload.document_type_id.filter(|id| is_didww_id(id)) else {
            return Err(invalid("The document type is not valid"));
        };
        let file_name = upload.file_name.map_or_else(
            || "document".to_owned(),
            |name| name.chars().take(255).collect::<String>(),
        );
        let (identity, address) = match (&upload.identity_id, &upload.address_id) {
            (Some(identity), None) => (Some(identity_row(&caller.db, identity).await?), None),
            (None, Some(address)) if kind == "proof" => {
                (None, Some(address_row(&caller.db, address).await?))
            }
            _ => {
                return Err(invalid(
                    "Name the identity or the address the document is for",
                ));
            }
        };
        let didww = client(&state).map_err(|response| *response)?;
        let keys = didww
            .public_keys()
            .await
            .map_err(|error| failed(&error, "Failed to read the encryption keys"))?;
        let pems: Vec<String> = keys.iter().map(|key| key.key.clone()).collect();
        let print = fingerprint(&pems)
            .map_err(|error| failed(&error, "Failed to read the encryption keys"))?;
        let file = didww
            .upload_encrypted_file(&file_name, &bytes, &print)
            .await
            .map_err(|error| failed(&error, "Failed to upload a document"))?;
        let (provider_id, expires_at) = if kind == "proof" {
            let entity = match (&identity, &address) {
                (Some(identity), _) => ProofEntity::Identity(&identity.provider_identity_id),
                (None, Some(address)) => ProofEntity::Address(&address.provider_address_id),
                (None, None) => return Err(ApiError::internal().into_response()),
            };
            let (id, expires_at) = didww
                .create_proof(&type_id, entity, &file.id)
                .await
                .map_err(|error| failed(&error, "Failed to add a proof"))?;
            (id, expires_at.as_deref().and_then(parse_moment))
        } else {
            let Some(identity) = &identity else {
                return Err(ApiError::internal().into_response());
            };
            // A form DIDWW takes only once per order has no permanent
            // document: the encrypted file stands for it, and the order's
            // verification names the file.
            let made = if upload.onetime {
                None
            } else {
                match didww
                    .create_permanent_supporting_document(
                        &type_id,
                        &identity.provider_identity_id,
                        &file.id,
                    )
                    .await
                {
                    Ok(made) => Some(made),
                    Err(error) if error.is_status(400) || error.is_status(422) => None,
                    Err(error) => return Err(failed(&error, "Failed to add a document")),
                }
            };
            match made {
                Some(made) => (made, None),
                // DIDWW deletes an encrypted file 24 hours after the upload,
                // so a one-time form counts for less than that.
                None => (file.id.clone(), Some(utc_now() + ONETIME_FILE_LIFETIME)),
            }
        };
        let row = documents::Model {
            id: generate_id("vrdoc"),
            identity_id: identity.map(|identity| identity.id),
            address_id: address.map(|address| address.id),
            kind,
            provider: PROVIDER.to_owned(),
            provider_document_id: provider_id,
            provider_file_id: Some(file.id),
            document_type_id: type_id,
            document_type_name: upload.document_type_name,
            file_name: Some(file_name),
            expires_at,
            created_by_user_id: caller.user_id.clone(),
            created_at: utc_now(),
            deleted_at: None,
        };
        documents::Entity::insert(documents::ActiveModel::from(row.clone()).reset_all())
            .exec_without_returning(&orm(&caller.db))
            .await
            .map_err(|error| internal_failure(&error, "Failed to save the document"))?;
        caller.publish(
            &state,
            VOIP_REGISTRATION_CREATED,
            &row.id,
            &json!({ "id": row.id, "kind": "document", "identityId": row.identity_id }),
        );
        Ok::<_, Response>(Created(json!({ "document": document_json(&row) })).into_response())
    }
    .await;
    result.unwrap_or_else(|response| response)
}

/// `GET /api/telephony/documents?identityId=&addressId=`.
pub(crate) async fn list_documents(caller: Caller, RawQuery(query): RawQuery) -> Response {
    let query = query_values(query.as_deref());
    let mut found = documents::Entity::find().filter(documents::Column::DeletedAt.is_null());
    if let Some(identity) = query_param(&query, "identityId").filter(|id| !id.is_empty()) {
        found = found.filter(documents::Column::IdentityId.eq(identity));
    }
    if let Some(address) = query_param(&query, "addressId").filter(|id| !id.is_empty()) {
        found = found.filter(documents::Column::AddressId.eq(address));
    }
    match found
        .order_by_desc(documents::Column::CreatedAt)
        .all(&orm(&caller.db))
        .await
    {
        Ok(rows) => {
            Data(json!({ "documents": rows.iter().map(document_json).collect::<Vec<_>>() }))
                .into_response()
        }
        Err(error) => internal_failure(&error, "Failed to list documents"),
    }
}

/// `DELETE /api/telephony/documents/:id`: removed at DIDWW where it lets go
/// (a document a verification holds may stay there), and from the list.
pub(crate) async fn delete_document(
    State(state): State<CallState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let result = async {
        let row = documents::Entity::find()
            .filter(documents::Column::Id.eq(&id))
            .filter(documents::Column::DeletedAt.is_null())
            .one(&orm(&caller.db))
            .await
            .map_err(|error| internal_failure(&error, "Failed to read the document"))?
            .ok_or_else(|| not_found("Document", &id))?;
        if let Ok(didww) = client(&state) {
            let gone = if row.kind == "proof" {
                didww.delete_proof(&row.provider_document_id).await
            } else {
                didww
                    .delete_permanent_supporting_document(&row.provider_document_id)
                    .await
            };
            if let Err(error) = gone
                && !error.is_status(404)
            {
                tracing::warn!(%error, "[call] a document stays at DIDWW");
            }
        }
        documents::Entity::update_many()
            .set(documents::ActiveModel {
                deleted_at: Set(Some(utc_now())),
                ..Default::default()
            })
            .filter(documents::Column::Id.eq(&id))
            .exec(&orm(&caller.db))
            .await
            .map_err(|error| internal_failure(&error, "Failed to delete the document"))?;
        caller.publish(
            &state,
            VOIP_REGISTRATION_DELETED,
            &id,
            &json!({ "id": id, "kind": "document", "identityId": row.identity_id }),
        );
        Ok::<_, Response>(NoContent.into_response())
    }
    .await;
    result.unwrap_or_else(|response| response)
}

// ── the dry run ─────────────────────────────────────────────────────────────

/// The identity and the address a registration names, from the workspace.
pub(crate) struct Registration {
    pub(crate) identity: Option<identities::Model>,
    pub(crate) address: Option<addresses::Model>,
}

/// The rows of a registration: an address brings its identity along, and an
/// address of another identity is refused.
pub(crate) async fn load_registration(
    db: &PgPool,
    identity_id: Option<&str>,
    address_id: Option<&str>,
) -> Found<Registration> {
    let address = match address_id {
        Some(id) => Some(address_row(db, id).await?),
        None => None,
    };
    let identity = match (identity_id, &address) {
        (Some(id), _) => Some(identity_row(db, id).await?),
        (None, Some(address)) => Some(identity_row(db, &address.identity_id).await?),
        (None, None) => None,
    };
    if let (Some(identity), Some(address)) = (&identity, &address)
        && address.identity_id != identity.id
    {
        return Err(invalid("The address does not belong to the identity"));
    }
    Ok(Registration { identity, address })
}

/// DIDWW's dry run of a registration for a requirement.
pub(crate) async fn dry_run(
    didww: &Didww,
    requirement_id: &str,
    registration: &Registration,
) -> Result<Validation, Response> {
    didww
        .validate(
            requirement_id,
            registration
                .identity
                .as_ref()
                .map(|identity| identity.provider_identity_id.as_str()),
            registration
                .address
                .as_ref()
                .map(|address| address.provider_address_id.as_str()),
        )
        .await
        .map_err(|error| failed(&error, "Failed to check the registration"))
}

/// `POST /api/telephony/registration/check { requirementId, identityId,
/// addressId }`: `ok`, or what is missing. DIDWW's 422 is the answer here,
/// not an error. Nothing is written.
pub(crate) async fn check(
    State(state): State<CallState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let (requirement_id, identity_id, address_id) =
        match validate(&headers, &body, |issues, fields| {
            (
                required(issues, fields, "requirementId", 64),
                field(issues, fields, "identityId", 64),
                field(issues, fields, "addressId", 64),
            )
        }) {
            Ok(form) => form,
            Err(response) => return *response,
        };
    let Some(requirement_id) = requirement_id.filter(|id| is_didww_id(id)) else {
        return invalid("The requirement is not valid");
    };
    if identity_id.is_none() && address_id.is_none() {
        return invalid("Name the identity or the address to check");
    }
    let result = async {
        let didww = client(&state).map_err(|response| *response)?;
        let registration =
            load_registration(&caller.db, identity_id.as_deref(), address_id.as_deref()).await?;
        match dry_run(&didww, &requirement_id, &registration).await? {
            Validation::Ok => Ok(Data(json!({ "ok": true })).into_response()),
            Validation::Problems(problems) => Ok::<_, Response>(
                Data(json!({ "ok": false, "problems": problems_json(&problems) })).into_response(),
            ),
        }
    }
    .await;
    result.unwrap_or_else(|response| response)
}
