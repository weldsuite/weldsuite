//! Joining and leaving the network, and the entity's choices.
//!
//! Joining is a chain of calls at the access point: the company, its key,
//! the webhook and last the registration itself, after which e-invoices
//! arrive. What each made is stored at once, so a try that broke off goes on
//! where it stopped instead of making the company twice.

use axum::body::Bytes;
use axum::extract::State;
use axum::response::Response;
use http::HeaderMap;
use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{ActiveModelTrait, ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter};
use serde_json::{Map, Value, json};
use time::{Duration, OffsetDateTime};
use weldsuite_books_domain::address::normalize_postal_address;
use weldsuite_books_domain::document_posting::load_entity;
use weldsuite_books_domain::guards::{AuditInput, change, write_accounting_audit};
use weldsuite_books_domain::http::{BooksState, Caller, Refusal, Reply, json_of, ok, reply};
use weldsuite_books_domain::peppol::ParticipantId;
use weldsuite_books_domain::peppol::access_point::{
    AccessPoint, AccessPointError, NewCompany, PROVIDER,
};
use weldsuite_books_domain::peppol::messages::{
    LEFT, Registration, fail_open, registration_of, sync_due,
};
use weldsuite_books_domain::peppol::participant::dutch_participant;
use weldsuite_books_domain::peppol::settings::{KEY, PeppolSettings};
use weldsuite_catalogs::entity_events::{
    ACCOUNTING_SETTINGS_UPDATED, PEPPOL_REGISTRATION_CREATED, PEPPOL_REGISTRATION_DELETED,
};
use weldsuite_db::{PgPool, decrypt_field, encrypt_field, orm};
use weldsuite_kit::generate_id;
use weldsuite_schema::master::peppol_participant_index as index;
use weldsuite_schema::tenant::peppol_registrations as registrations;

use super::entity_of;

/// How long one try to join may take before another may start.
const LEASE: Duration = Duration::minutes(2);

fn filled(row: &Value, key: &str) -> Option<String> {
    row.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_owned)
}

/// The company as it joins, from its legal entity.
struct Company {
    name: Option<String>,
    participant: Option<ParticipantId>,
    registration: Option<String>,
    vat: Option<String>,
    address: Value,
    email: Option<String>,
    dutch: bool,
    settings: Option<Value>,
}

impl Company {
    async fn load(db: &PgPool, entity_id: &str) -> Result<Self, Refusal> {
        let entity = load_entity(db, entity_id)
            .await
            .map_err(|error| Refusal::Internal(error.to_string()))?;
        let numbers = entity.get("taxIdentifiers").cloned().unwrap_or(Value::Null);
        let registration = filled(&numbers, "registrationNumber");
        let vat = filled(&numbers, "vatNumber");
        Ok(Self {
            name: filled(&entity, "legalName").or_else(|| filled(&entity, "name")),
            participant: dutch_participant(registration.as_deref(), vat.as_deref()),
            registration,
            vat,
            address: normalize_postal_address(entity.get("address")).unwrap_or(Value::Null),
            email: entity.get("contact").and_then(|c| filled(c, "email")),
            dutch: entity.get("jurisdictionCode").and_then(Value::as_str) == Some("NL"),
            settings: entity.get("jurisdictionSettings").cloned(),
        })
    }

    /// What has to be filled in on the company first.
    fn missing(&self) -> Vec<&'static str> {
        let address = ["line1", "city", "postalCode"]
            .iter()
            .all(|key| filled(&self.address, key).is_some());
        [
            ("name", self.name.is_some()),
            ("registration_number", self.participant.is_some()),
            ("address", address),
            ("email", self.email.is_some()),
        ]
        .into_iter()
        .filter(|(_, there)| !there)
        .map(|(code, _)| code)
        .collect()
    }
}

/// A registration as the platform shows it: nothing the access point gave.
fn view(row: &Registration) -> Value {
    json!({
        "participantId": row.participant_id,
        "status": row.status,
        "error": row.error,
        "registeredAt": row.registered_at.map(weldsuite_events::iso_timestamp),
        "receivedCheckedAt": row.received_checked_at.map(weldsuite_events::iso_timestamp),
    })
}

async fn answer(caller: &Caller, state: &BooksState, entity_id: &str) -> Reply {
    let company = Company::load(&caller.db, entity_id).await?;
    let access = AccessPoint::from_env(&state.env, caller.http(state));
    let row = registration_of(&caller.db, entity_id).await?;
    Ok(ok(json!({
        "entityId": entity_id,
        "configured": access.is_some(),
        "sandbox": access.is_none_or(|a| a.sandbox),
        // Dutch companies first: the others have rules of their own.
        "available": company.dutch,
        "companyName": company.name,
        "participantId": company.participant.as_ref().map(ToString::to_string),
        "missing": company.missing(),
        "registration": row.as_ref().map(view),
        "settings": PeppolSettings::of(company.settings.as_ref()).to_json(),
    })))
}

pub(super) async fn read(caller: Caller, State(state): State<BooksState>) -> Response {
    let result = async {
        let entity_id = entity_of(&caller).await?;
        answer(&caller, &state, &entity_id).await
    }
    .await;
    reply(result, "Failed to fetch the Peppol registration")
}

// ── Joining ─────────────────────────────────────────────────────────────────

pub(super) async fn register(
    caller: Caller,
    State(state): State<BooksState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let result = async {
        let body = json_of(&headers, &body)?;
        // The person says they may: it changes where the company's
        // e-invoices go.
        if body.get("authorized") != Some(&json!(true)) {
            return Err(Refusal::bad_request(
                "Confirm that you may register this company",
            ));
        }
        join(&caller, &state).await
    }
    .await;
    reply(result, "Failed to register on Peppol")
}

/// The row to go on with: the one of an earlier try, or a new one. One try
/// at a time.
async fn claim(
    caller: &Caller,
    entity_id: &str,
    participant: &ParticipantId,
) -> Result<Registration, Refusal> {
    let db = &caller.db;
    let now = OffsetDateTime::now_utc();
    let busy = || Refusal::conflict("The registration is already being made");
    let Some(row) = registration_of(db, entity_id).await? else {
        let row = registrations::ActiveModel {
            id: Set(generate_id("ppr")),
            created_at: Set(now),
            updated_at: Set(now),
            deleted_at: Set(None),
            entity_id: Set(entity_id.to_owned()),
            participant_id: Set(participant.to_string()),
            provider: Set(PROVIDER.to_owned()),
            provider_ref: Set(None),
            api_key_encrypted: Set(None),
            webhook_id: Set(None),
            webhook_secret_encrypted: Set(None),
            status: Set("pending".to_owned()),
            error: Set(None),
            registered_at: Set(None),
            received_checked_at: Set(None),
            created_by: Set(caller.user().map(str::to_owned)),
        };
        return match row.insert(&orm(db)).await {
            Ok(row) => Ok(row),
            Err(error) if weldsuite_db::is_unique_violation(&error) => Err(busy()),
            Err(error) => Err(error.into()),
        };
    };
    if row.status == "active" {
        return Err(Refusal::conflict(
            "This company is already registered on Peppol",
        ));
    }
    let taken = registrations::Entity::update_many()
        .col_expr(registrations::Column::Status, Expr::value("pending"))
        .col_expr(registrations::Column::Error, Expr::value(None::<String>))
        .col_expr(registrations::Column::UpdatedAt, Expr::value(now))
        .filter(registrations::Column::Id.eq(row.id.as_str()))
        .filter(
            sea_orm::Condition::any()
                .add(registrations::Column::Status.eq("failed"))
                .add(registrations::Column::UpdatedAt.lt(now - LEASE)),
        )
        .exec(&orm(db))
        .await?;
    if taken.rows_affected != 1 {
        return Err(busy());
    }
    Ok(row)
}

/// Keeps the id for this workspace and gives the token the access point
/// calls us with. An id belongs to one company of one workspace.
async fn reserve(master: &PgPool, caller: &Caller, row: &Registration) -> Result<String, Refusal> {
    let now = OffsetDateTime::now_utc();
    index::Entity::insert(index::ActiveModel {
        id: Set(generate_id("ppi")),
        created_at: Set(now),
        updated_at: Set(now),
        provider: Set(PROVIDER.to_owned()),
        participant_id: Set(row.participant_id.clone()),
        workspace_id: Set(caller.workspace_id.clone()),
        entity_id: Set(row.entity_id.clone()),
        registration_id: Set(row.id.clone()),
        provider_ref: Set(None),
    })
    .on_conflict(
        OnConflict::column(index::Column::ParticipantId)
            .do_nothing()
            .to_owned(),
    )
    .exec_without_returning(&orm(master))
    .await?;
    let kept = index::Entity::find()
        .filter(index::Column::ParticipantId.eq(row.participant_id.as_str()))
        .one(&orm(master))
        .await?
        .filter(|kept| kept.registration_id == row.id && kept.workspace_id == caller.workspace_id);
    kept.map(|kept| kept.id).ok_or_else(|| {
        Refusal::conflict("This company is already registered on Peppol in another workspace")
    })
}

async fn release(master: &PgPool, registration_id: &str) -> Result<(), DbErr> {
    index::Entity::delete_many()
        .filter(index::Column::RegistrationId.eq(registration_id))
        .exec(&orm(master))
        .await?;
    Ok(())
}

/// Where the install is reached from outside.
fn public_url(state: &BooksState) -> Option<String> {
    [
        "CONNECTOR_WEBHOOK_BASE_URL",
        "WEBHOOK_BASE_URL",
        "PUBLIC_URL",
    ]
    .into_iter()
    .filter_map(|name| state.env.get(name))
    .map(|url| url.trim().trim_end_matches('/').to_owned())
    .find(|url| url.starts_with("https://"))
}

async fn save(
    db: &PgPool,
    id: &str,
    values: Vec<(registrations::Column, Expr)>,
) -> Result<(), DbErr> {
    let mut update = registrations::Entity::update_many();
    for (column, value) in values {
        update = update.col_expr(column, value);
    }
    update
        .col_expr(
            registrations::Column::UpdatedAt,
            Expr::value(OffsetDateTime::now_utc()),
        )
        .filter(registrations::Column::Id.eq(id))
        .exec(&orm(db))
        .await?;
    Ok(())
}

/// Why a try to join stopped.
enum Stopped {
    /// The access point's reason: the registration has failed with it.
    AccessPoint(AccessPointError),
    Other(Refusal),
}

impl From<AccessPointError> for Stopped {
    fn from(error: AccessPointError) -> Self {
        Self::AccessPoint(error)
    }
}

impl From<Refusal> for Stopped {
    fn from(error: Refusal) -> Self {
        Self::Other(error)
    }
}

impl From<DbErr> for Stopped {
    fn from(error: DbErr) -> Self {
        Self::Other(error.into())
    }
}

async fn join(caller: &Caller, state: &BooksState) -> Reply {
    let entity_id = entity_of(caller).await?;
    let Some(access) = AccessPoint::from_env(&state.env, caller.http(state)) else {
        return Err(Refusal::unavailable("Peppol is not set up on this server"));
    };
    let Some(master) = caller.master(state) else {
        return Err(Refusal::unavailable("Peppol is not set up on this server"));
    };
    // The company's key could not be kept: nothing is made before it can be.
    if caller.keyring(state).is_empty() {
        return Err(Refusal::unavailable("Peppol is not set up on this server"));
    }
    let company = Company::load(&caller.db, &entity_id).await?;
    if !company.dutch {
        return Err(Refusal::bad_request(
            "Peppol is available for Dutch companies for now",
        ));
    }
    let missing = company.missing();
    let (Some(participant), true) = (company.participant.clone(), missing.is_empty()) else {
        return Err(Refusal::bad_request_with(
            "Complete the company's details first",
            json!({ "missing": missing }),
        ));
    };
    let mut row = claim(caller, &entity_id, &participant).await?;
    // The company got another number since the last try: that one starts over.
    if row.participant_id != participant.to_string() {
        end(caller, &access, Some(&master), &row).await?;
        row = claim(caller, &entity_id, &participant).await?;
    }
    let done = chain(
        caller,
        state,
        &access,
        &master,
        &company,
        &participant,
        &row,
    )
    .await;
    match done {
        Ok(()) => {}
        Err(Stopped::Other(refusal)) => {
            fail(caller, &row.id, "interrupted").await?;
            return Err(refusal);
        }
        Err(Stopped::AccessPoint(error)) => {
            tracing::warn!(entity = entity_id, %error, "peppol: a registration failed");
            let reason = match &error {
                AccessPointError::Refused { status: 409, .. } => ELSEWHERE.to_owned(),
                AccessPointError::Refused { message, .. } => message.clone(),
                AccessPointError::Unavailable(_) => "unreachable".into(),
            };
            fail(caller, &row.id, &reason).await?;
            return answer(caller, state, &entity_id).await;
        }
    }
    sync_due(caller, state).await;
    let mut changes = Map::new();
    changes.insert(
        "participantId".into(),
        change(Value::Null, json!(row.participant_id)),
    );
    write_accounting_audit(
        caller,
        &caller.db,
        AuditInput {
            accounting_entity_id: Some(&entity_id),
            entity_type: "peppol_registration",
            entity_id: &row.id,
            action: "created",
            changes: Some(changes),
        },
    )
    .await;
    caller.publish(
        state,
        PEPPOL_REGISTRATION_CREATED,
        &row.id,
        json!({ "id": row.id, "entityId": entity_id, "participantId": row.participant_id, "status": "active" }),
    );
    answer(caller, state, &entity_id).await
}

/// The company receives through another provider: that one goes first.
const ELSEWHERE: &str = "registered_elsewhere";

async fn fail(caller: &Caller, id: &str, reason: &str) -> Result<(), DbErr> {
    save(
        &caller.db,
        id,
        vec![
            (registrations::Column::Status, Expr::value("failed")),
            (registrations::Column::Error, Expr::value(reason)),
        ],
    )
    .await
}

/// The calls, each skipped when an earlier try made it.
async fn chain(
    caller: &Caller,
    state: &BooksState,
    access: &AccessPoint,
    master: &PgPool,
    company: &Company,
    participant: &ParticipantId,
    row: &Registration,
) -> Result<(), Stopped> {
    use registrations::Column as C;
    let db = &caller.db;
    let keyring = caller.keyring(state);
    let seal = |text: &str| {
        encrypt_field(text, &keyring).map_err(|error| Refusal::Internal(error.to_string()))
    };
    let token = reserve(master, caller, row).await?;
    let company_ref = if let Some(id) = &row.provider_ref {
        id.clone()
    } else {
        let line = |key: &str| filled(&company.address, key);
        let id = access
            .create_company(&NewCompany {
                reference: &row.id,
                name: company.name.as_deref().unwrap_or_default(),
                participant,
                registration: company.registration.as_deref(),
                vat: company.vat.as_deref(),
                street: line("line1").as_deref(),
                postal_code: line("postalCode").as_deref(),
                city: line("city").as_deref(),
                country: line("country").as_deref().unwrap_or("NL"),
                email: company.email.as_deref(),
            })
            .await?;
        save(
            db,
            &row.id,
            vec![(C::ProviderRef, Expr::value(id.as_str()))],
        )
        .await?;
        index::Entity::update_many()
            .col_expr(index::Column::ProviderRef, Expr::value(id.as_str()))
            .filter(index::Column::Id.eq(token.as_str()))
            .exec(&orm(master))
            .await?;
        id
    };
    let key = if let Some(sealed) = &row.api_key_encrypted {
        decrypt_field(sealed, &keyring).map_err(|error| Refusal::Internal(error.to_string()))?
    } else {
        let key = access.create_key(&company_ref).await?;
        save(
            db,
            &row.id,
            vec![(C::ApiKeyEncrypted, Expr::value(seal(&key)?))],
        )
        .await?;
        key
    };
    // Without an address to call, the e-invoices are only asked for.
    if row.webhook_id.is_none()
        && let Some(base) = public_url(state)
    {
        let (id, secret) = access
            .create_webhook(&key, &format!("{base}/public/peppol-webhooks/{token}"))
            .await?;
        save(
            db,
            &row.id,
            vec![
                (C::WebhookId, Expr::value(id)),
                (C::WebhookSecretEncrypted, Expr::value(seal(&secret)?)),
            ],
        )
        .await?;
    }
    access.register(&company_ref, participant).await?;
    let now = OffsetDateTime::now_utc();
    save(
        db,
        &row.id,
        vec![
            (C::Status, Expr::value("active")),
            (C::Error, Expr::value(None::<String>)),
            (C::RegisteredAt, Expr::value(now)),
            (C::ReceivedCheckedAt, Expr::value(now)),
        ],
    )
    .await?;
    Ok(())
}

// ── Leaving ─────────────────────────────────────────────────────────────────

/// Off the network first; only then the row goes, so nothing stays
/// registered that we no longer know of.
async fn end(
    caller: &Caller,
    access: &AccessPoint,
    master: Option<&PgPool>,
    row: &Registration,
) -> Result<(), Refusal> {
    use registrations::Column as C;
    if let Some(company) = &row.provider_ref {
        let participant = ParticipantId::parse(&row.participant_id)
            .ok_or_else(|| Refusal::Internal("The registration has no valid id".to_owned()))?;
        access
            .remove_company(company, &participant)
            .await
            .map_err(|error| super::away(&error))?;
    }
    save(
        &caller.db,
        &row.id,
        vec![
            (C::Status, Expr::value("removed")),
            (C::DeletedAt, Expr::value(OffsetDateTime::now_utc())),
            (C::ApiKeyEncrypted, Expr::value(None::<String>)),
            (C::WebhookSecretEncrypted, Expr::value(None::<String>)),
        ],
    )
    .await?;
    if let Some(master) = master {
        release(master, &row.id).await?;
    }
    Ok(())
}

pub(super) async fn leave(caller: Caller, State(state): State<BooksState>) -> Response {
    let result: Reply = async {
        let entity_id = entity_of(&caller).await?;
        let Some(row) = registration_of(&caller.db, &entity_id).await? else {
            return Err(Refusal::bad_request(
                "This company is not registered on Peppol",
            ));
        };
        let Some(access) = AccessPoint::from_env(&state.env, caller.http(&state)) else {
            return Err(Refusal::unavailable("Peppol is not set up on this server"));
        };
        // What the inbox still holds would be gone with the company.
        if let Some(connection) = weldsuite_books_domain::peppol::messages::Connection::of_entity(
            &caller, &state, &entity_id,
        )
        .await?
            && let Err(error) = super::receive::poll(&caller, &state, &connection).await
        {
            tracing::warn!(%error, "peppol: the inbox could not be read before leaving");
            return Err(Refusal::unavailable(
                "The last e-invoices could not be fetched. Try again later.",
            ));
        }
        end(&caller, &access, caller.master(&state).as_ref(), &row).await?;
        fail_open(&caller, &state, &entity_id, LEFT).await?;
        let mut changes = Map::new();
        changes.insert(
            "participantId".into(),
            change(json!(row.participant_id), Value::Null),
        );
        write_accounting_audit(
            &caller,
            &caller.db,
            AuditInput {
                accounting_entity_id: Some(&entity_id),
                entity_type: "peppol_registration",
                entity_id: &row.id,
                action: "deleted",
                changes: Some(changes),
            },
        )
        .await;
        caller.publish(
            &state,
            PEPPOL_REGISTRATION_DELETED,
            &row.id,
            json!({ "id": row.id, "entityId": entity_id, "participantId": row.participant_id }),
        );
        answer(&caller, &state, &entity_id).await
    }
    .await;
    reply(result, "Failed to leave Peppol")
}

// ── The entity's choices ────────────────────────────────────────────────────

/// `{ attachPdf?, draftBills? }`: what is not named stays.
pub(super) async fn update_settings(
    caller: Caller,
    State(state): State<BooksState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let result: Reply = async {
        let body = json_of(&headers, &body)?;
        let flag = |key: &str| match body.get(key).filter(|v| !v.is_null()) {
            None => Ok(None),
            Some(Value::Bool(on)) => Ok(Some(*on)),
            Some(_) => Err(Refusal::bad_request(format!("{key} must be true or false"))),
        };
        let (attach_pdf, draft_bills) = (flag("attachPdf")?, flag("draftBills")?);
        let entity_id = entity_of(&caller).await?;
        let stored = weldsuite_books_domain::entity_settings::load(&caller.db, &entity_id).await?;
        let before = PeppolSettings::of(stored.as_ref());
        let after = PeppolSettings {
            attach_pdf: attach_pdf.unwrap_or(before.attach_pdf),
            draft_bills: draft_bills.unwrap_or(before.draft_bills),
        };
        if before != after {
            let mut next = stored
                .and_then(|s| s.as_object().cloned())
                .unwrap_or_default();
            next.insert(KEY.to_owned(), after.to_json());
            weldsuite_books_domain::differences::store(
                &caller.db,
                &entity_id,
                &Value::Object(next),
            )
            .await?;
            let mut changes = Map::new();
            changes.insert(KEY.to_owned(), change(before.to_json(), after.to_json()));
            write_accounting_audit(
                &caller,
                &caller.db,
                AuditInput {
                    accounting_entity_id: Some(&entity_id),
                    entity_type: "accounting_settings",
                    entity_id: &entity_id,
                    action: "updated",
                    changes: Some(changes),
                },
            )
            .await;
            caller.publish(
                &state,
                ACCOUNTING_SETTINGS_UPDATED,
                &entity_id,
                json!({ "entityId": entity_id, "peppol": after.to_json() }),
            );
        }
        answer(&caller, &state, &entity_id).await
    }
    .await;
    reply(result, "Failed to update the Peppol settings")
}
