//! The e-invoices a legal entity sent and received (`peppol_messages`), and
//! getting a queued one onto the network.
//!
//! Sending is two calls at the access point, the upload and the send, with
//! the document's id there stored in between: after a crash or an answer
//! that never came, the next try asks how far that document is before it
//! sends anything, so an invoice never goes out twice. The e-invoice itself
//! is stored first and sent as stored.

use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveModelTrait, ActiveValue::Set, ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter,
    QueryOrder, QuerySelect,
};
use serde_json::{Map, Value, json};
use time::{Duration, OffsetDateTime};
use weldsuite_catalogs::entity_events::{PEPPOL_MESSAGE_FAILED, PEPPOL_MESSAGE_SENT};
use weldsuite_db::{Keyring, OrmConn, PgPool, decrypt_field, orm};
use weldsuite_ports::PutOptions;
use weldsuite_schema::tenant::{invoices, peppol_messages, peppol_registrations};

use super::access_point::{AccessPoint, AccessPointError, Delivery, PROVIDER};
use super::participant::ParticipantId;
use crate::guards::{AuditInput, change, write_accounting_audit};
use crate::http::{BooksState, Caller};

pub use peppol_messages::Model as Message;
pub use peppol_registrations::Model as Registration;

/// The due-index kind of the workspaces with something to send, ask after or
/// fetch (`weldsuite cron books-peppol`).
pub const SWEEP_KIND: &str = "books-peppol";
/// How long one try may take before another may start.
const LEASE: Duration = Duration::minutes(5);
/// How often the received e-invoices are asked for: the webhook brings them
/// at once, this finds the ones it missed.
const INBOX_EVERY: Duration = Duration::hours(6);
/// After how many tries (some six days) an e-invoice has failed.
const MAX_ATTEMPTS: i32 = 12;
// Why a message or a registration failed: a code the platform words
// (`books.peppol.reason.*`), or else the access point's own reason.
/// The access point did not say it was delivered.
const UNCONFIRMED: &str = "unconfirmed";
/// The receiver's access point did not take it.
const REFUSED: &str = "refused";
/// The company left the network before it was sent.
pub const LEFT: &str = "left";
/// The company has no working registration.
pub const UNREGISTERED: &str = "unregistered";

/// When to look at a message again after `attempts` tries.
fn backoff(attempts: i32) -> Duration {
    match attempts {
        ..=1 => Duration::minutes(1),
        2 => Duration::minutes(5),
        3 => Duration::minutes(30),
        4 => Duration::hours(2),
        5 => Duration::hours(6),
        _ => Duration::hours(20),
    }
}

/// A legal entity's place at the access point.
#[derive(Debug, Clone)]
pub struct Connection {
    pub access: AccessPoint,
    pub registration: Registration,
    /// The company's own key.
    key: String,
}

impl Connection {
    /// `None` while the registration isn't finished, or its key can't be
    /// read.
    pub fn new(access: AccessPoint, registration: Registration, keyring: &Keyring) -> Option<Self> {
        let key = decrypt_field(registration.api_key_encrypted.as_deref()?, keyring)
            .map_err(|error| tracing::error!(%error, "peppol: the company's key can't be read"))
            .ok()?;
        Some(Self {
            access,
            registration,
            key,
        })
    }

    /// The active registration of `entity_id`.
    ///
    /// # Errors
    ///
    /// The database's.
    pub async fn of_entity(
        caller: &Caller,
        state: &BooksState,
        entity_id: &str,
    ) -> Result<Option<Self>, DbErr> {
        let Some(access) = AccessPoint::from_env(&state.env, caller.http(state)) else {
            return Ok(None);
        };
        Ok(registration_of(&caller.db, entity_id)
            .await?
            .filter(|r| r.status == "active" && r.provider == PROVIDER)
            .and_then(|r| Self::new(access, r, &caller.keyring(state))))
    }

    pub fn key(&self) -> &str {
        &self.key
    }
}

/// The live registration of `entity_id`, whatever its status.
///
/// # Errors
///
/// The database's.
pub async fn registration_of(db: &PgPool, entity_id: &str) -> Result<Option<Registration>, DbErr> {
    peppol_registrations::Entity::find()
        .filter(peppol_registrations::Column::EntityId.eq(entity_id))
        .filter(peppol_registrations::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await
}

/// A message as the platform shows it.
pub fn message_json(message: &Message) -> Value {
    json!({
        "id": message.id,
        "createdAt": weldsuite_events::iso_timestamp(message.created_at),
        "direction": message.direction,
        "documentType": message.document_type,
        "documentNumber": message.document_number,
        "invoiceId": message.invoice_id,
        "billId": message.bill_id,
        "documentId": message.document_id,
        "senderId": message.sender_id,
        "receiverId": message.receiver_id,
        "status": message.status,
        "error": message.error,
        "completedAt": message.completed_at.map(weldsuite_events::iso_timestamp),
    })
}

/// What an event says of a message: never the e-invoice.
pub fn event_data(message: &Message) -> Value {
    json!({
        "id": message.id,
        "direction": message.direction,
        "documentType": message.document_type,
        "documentNumber": message.document_number,
        "status": message.status,
        "invoiceId": message.invoice_id,
        "billId": message.bill_id,
        "documentId": message.document_id,
        "senderId": message.sender_id,
        "receiverId": message.receiver_id,
        "entityId": message.entity_id,
    })
}

/// Where the e-invoices of a workspace are kept.
pub fn file_key(caller: &Caller, folder: &str, name: &str) -> String {
    let owner = caller
        .clerk_org_id
        .as_deref()
        .unwrap_or(&caller.workspace_id);
    format!("workspaces/{owner}/peppol/{folder}/{name}")
}

/// Why nothing was stored.
#[derive(Debug)]
pub enum StoreError {
    /// The server has no file storage.
    NoStorage,
    Failed(String),
}

/// Keeps a file in the workspace's private storage.
///
/// # Errors
///
/// [`StoreError`].
pub async fn store(
    caller: &Caller,
    state: &BooksState,
    key: &str,
    bytes: Vec<u8>,
    content_type: &str,
) -> Result<(), StoreError> {
    let stores = caller
        .buckets(state)
        .file_stores()
        .ok_or(StoreError::NoStorage)?;
    stores
        .private
        .put_boxed(key, bytes, &PutOptions::content_type(content_type))
        .await
        .map(|_| ())
        .map_err(|error| StoreError::Failed(error.to_string()))
}

/// A stored e-invoice. `None` when it is gone.
///
/// # Errors
///
/// [`StoreError`].
pub async fn stored(
    caller: &Caller,
    state: &BooksState,
    key: &str,
) -> Result<Option<Vec<u8>>, StoreError> {
    let stores = caller
        .buckets(state)
        .file_stores()
        .ok_or(StoreError::NoStorage)?;
    stores
        .private
        .get_boxed(key)
        .await
        .map(|object| object.map(|o| o.bytes))
        .map_err(|error| StoreError::Failed(error.to_string()))
}

// ── Sending ─────────────────────────────────────────────────────────────────

/// An e-invoice to send.
#[derive(Debug, Clone)]
pub struct Outgoing<'a> {
    pub invoice_id: &'a str,
    pub credit_note: bool,
    pub number: &'a str,
    pub receiver: &'a ParticipantId,
    pub ubl: String,
}

/// Why an e-invoice was not queued.
#[derive(Debug)]
pub enum QueueError {
    /// It went out before, or is on its way.
    Already(Box<Message>),
    Store(StoreError),
    Database(DbErr),
}

impl From<DbErr> for QueueError {
    fn from(error: DbErr) -> Self {
        Self::Database(error)
    }
}

/// The e-invoices of an invoice, newest first.
///
/// # Errors
///
/// The database's.
pub async fn of_invoice(db: &PgPool, invoice_id: &str) -> Result<Vec<Message>, DbErr> {
    peppol_messages::Entity::find()
        .filter(peppol_messages::Column::InvoiceId.eq(invoice_id))
        .order_by_desc(peppol_messages::Column::CreatedAt)
        .order_by_desc(peppol_messages::Column::Id)
        .all(&orm(db))
        .await
}

/// Stores the e-invoice and queues it. The invoice's row is locked for the
/// moment, so two requests at once queue one.
///
/// # Errors
///
/// [`QueueError`]; an invoice goes out once unless sending it failed.
pub async fn queue(
    caller: &Caller,
    state: &BooksState,
    connection: &Connection,
    outgoing: Outgoing<'_>,
) -> Result<Message, QueueError> {
    let id = weldsuite_kit::generate_id("ppm");
    let key = file_key(caller, "out", &format!("{id}.xml"));
    store(
        caller,
        state,
        &key,
        outgoing.ubl.into_bytes(),
        "application/xml",
    )
    .await
    .map_err(QueueError::Store)?;
    let now = OffsetDateTime::now_utc();
    let mut tx = caller.db.begin().await.map_err(weldsuite_db::orm_error)?;
    invoices::Entity::find_by_id(outgoing.invoice_id.to_owned())
        .select_only()
        .column(invoices::Column::Id)
        .lock_exclusive()
        .into_tuple::<String>()
        .one(&OrmConn::new(&mut tx))
        .await?;
    let earlier = peppol_messages::Entity::find()
        .filter(peppol_messages::Column::InvoiceId.eq(outgoing.invoice_id))
        .filter(peppol_messages::Column::Direction.eq("out"))
        .filter(peppol_messages::Column::Status.ne("failed"))
        .one(&OrmConn::new(&mut tx))
        .await?;
    if let Some(earlier) = earlier {
        if let Some(stores) = caller.buckets(state).file_stores() {
            let _ = stores.private.delete_boxed(&key).await;
        }
        return Err(QueueError::Already(Box::new(earlier)));
    }
    let message = peppol_messages::ActiveModel {
        id: Set(id),
        created_at: Set(now),
        updated_at: Set(now),
        entity_id: Set(connection.registration.entity_id.clone()),
        direction: Set("out".to_owned()),
        document_type: Set(if outgoing.credit_note {
            "credit_note"
        } else {
            "invoice"
        }
        .to_owned()),
        document_number: Set(Some(outgoing.number.to_owned())),
        invoice_id: Set(Some(outgoing.invoice_id.to_owned())),
        bill_id: Set(None),
        document_id: Set(None),
        sender_id: Set(Some(connection.registration.participant_id.clone())),
        receiver_id: Set(Some(outgoing.receiver.to_string())),
        provider: Set(connection.registration.provider.clone()),
        provider_message_id: Set(None),
        status: Set("queued".to_owned()),
        error: Set(None),
        file_key: Set(Some(key)),
        attempts: Set(0),
        next_attempt_at: Set(Some(now)),
        completed_at: Set(None),
        created_by: Set(caller.user().map(str::to_owned)),
    }
    .insert(&OrmConn::new(&mut tx))
    .await?;
    tx.commit().await.map_err(weldsuite_db::orm_error)?;
    Ok(message)
}

/// The access point has news of `document`: its message can be tried now.
/// The message, when it is still open.
///
/// # Errors
///
/// The database's.
pub async fn hasten(db: &PgPool, document: &str) -> Result<Option<String>, DbErr> {
    let found: Option<String> = peppol_messages::Entity::find()
        .select_only()
        .column(peppol_messages::Column::Id)
        .filter(peppol_messages::Column::Provider.eq(PROVIDER))
        .filter(peppol_messages::Column::ProviderMessageId.eq(document))
        .filter(peppol_messages::Column::Direction.eq("out"))
        .filter(peppol_messages::Column::Status.is_in(["queued", "sending"]))
        .into_tuple()
        .one(&orm(db))
        .await?;
    if let Some(id) = &found {
        peppol_messages::Entity::update_many()
            .col_expr(
                peppol_messages::Column::NextAttemptAt,
                Expr::value(OffsetDateTime::now_utc()),
            )
            .filter(peppol_messages::Column::Id.eq(id.as_str()))
            .filter(peppol_messages::Column::Status.is_in(["queued", "sending"]))
            .exec(&orm(db))
            .await?;
    }
    Ok(found)
}

/// What a try came to.
enum Step {
    Sent,
    Failed(String),
    /// Uploaded or on its way: ask again later.
    Waiting,
    /// Not taken in yet, and why.
    Again(String),
}

impl From<AccessPointError> for Step {
    fn from(error: AccessPointError) -> Self {
        match error {
            AccessPointError::Unavailable(message) => Self::Again(message),
            AccessPointError::Refused { message, .. } => Self::Failed(message),
        }
    }
}

/// Takes a queued message to the network, or asks how far it is. One try at
/// a time: a second caller finds it taken and gets it as it stands. The
/// message afterwards; `None` for one that doesn't exist.
///
/// # Errors
///
/// The database's.
pub async fn attempt(
    caller: &Caller,
    state: &BooksState,
    connection: &Connection,
    id: &str,
) -> Result<Option<Message>, DbErr> {
    let db = &caller.db;
    let now = OffsetDateTime::now_utc();
    let taken = peppol_messages::Entity::update_many()
        .col_expr(peppol_messages::Column::Status, Expr::value("sending"))
        .col_expr(
            peppol_messages::Column::Attempts,
            Expr::cust("\"attempts\" + 1"),
        )
        .col_expr(
            peppol_messages::Column::NextAttemptAt,
            Expr::value(now + LEASE),
        )
        .col_expr(peppol_messages::Column::UpdatedAt, Expr::value(now))
        .filter(peppol_messages::Column::Id.eq(id))
        .filter(peppol_messages::Column::Direction.eq("out"))
        .filter(peppol_messages::Column::Status.is_in(["queued", "sending"]))
        .filter(peppol_messages::Column::NextAttemptAt.lte(now))
        .exec(&orm(db))
        .await?;
    let Some(message) = peppol_messages::Entity::find_by_id(id.to_owned())
        .one(&orm(db))
        .await?
    else {
        return Ok(None);
    };
    if taken.rows_affected != 1 {
        return Ok(Some(message));
    }
    let step = step(caller, state, connection, &message).await?;
    settle(caller, state, message, step).await.map(Some)
}

async fn step(
    caller: &Caller,
    state: &BooksState,
    connection: &Connection,
    message: &Message,
) -> Result<Step, DbErr> {
    let Connection { access, key, .. } = connection;
    let id = |text: &Option<String>| text.as_deref().and_then(ParticipantId::parse);
    let (Some(sender), Some(receiver)) = (id(&message.sender_id), id(&message.receiver_id)) else {
        return Ok(Step::Failed("invalid".to_owned()));
    };
    let document = if let Some(document) = &message.provider_message_id {
        match access.delivery(key, document).await {
            Ok(Delivery::Draft) => {}
            Ok(Delivery::Transit) => return Ok(Step::Waiting),
            Ok(Delivery::Sent) => return Ok(Step::Sent),
            Ok(Delivery::Failed) => return Ok(Step::Failed(REFUSED.to_owned())),
            // Even a refusal here says nothing of the delivery.
            Err(error) => return Ok(Step::Again(error.to_string())),
        }
        document.clone()
    } else {
        let file = match &message.file_key {
            Some(file) => stored(caller, state, file).await,
            None => Ok(None),
        };
        let ubl = match file {
            Ok(Some(bytes)) => String::from_utf8_lossy(&bytes).into_owned(),
            Ok(None) => return Ok(Step::Failed("file_missing".to_owned())),
            Err(error) => return Ok(Step::Again(format!("File storage: {error:?}"))),
        };
        let name = format!(
            "{}.xml",
            message.document_number.as_deref().unwrap_or(&message.id)
        );
        let document = match access.upload(key, &name, &ubl).await {
            Ok(document) => document,
            Err(error) => return Ok(error.into()),
        };
        peppol_messages::Entity::update_many()
            .col_expr(
                peppol_messages::Column::ProviderMessageId,
                Expr::value(document.as_str()),
            )
            .filter(peppol_messages::Column::Id.eq(message.id.as_str()))
            .exec(&orm(&caller.db))
            .await?;
        document
    };
    Ok(
        match access.send(key, &document, &sender, &receiver).await {
            Ok(Delivery::Sent) => Step::Sent,
            Ok(Delivery::Failed) => Step::Failed(REFUSED.to_owned()),
            Ok(Delivery::Draft | Delivery::Transit) => Step::Waiting,
            Err(error) => error.into(),
        },
    )
}

/// Writes what a try came to. An end is written once: whoever ends the
/// message (a try, or the access point's call at the same moment) tells.
async fn settle(
    caller: &Caller,
    state: &BooksState,
    mut message: Message,
    step: Step,
) -> Result<Message, DbErr> {
    let now = OffsetDateTime::now_utc();
    let gone = message.attempts >= MAX_ATTEMPTS;
    let (status, error, done) = match step {
        Step::Sent => ("sent", None, true),
        Step::Failed(reason) => ("failed", Some(reason), true),
        Step::Waiting if gone => ("failed", Some(UNCONFIRMED.to_owned()), true),
        Step::Again(reason) if gone => ("failed", Some(reason), true),
        Step::Waiting => ("sending", None, false),
        Step::Again(reason) => {
            tracing::warn!(message = message.id, reason, "peppol: will try again");
            ("queued", Some(reason), false)
        }
    };
    let next = (!done).then(|| now + backoff(message.attempts));
    let written = peppol_messages::Entity::update_many()
        .col_expr(peppol_messages::Column::Status, Expr::value(status))
        .col_expr(peppol_messages::Column::Error, Expr::value(error.clone()))
        .col_expr(peppol_messages::Column::NextAttemptAt, Expr::value(next))
        .col_expr(
            peppol_messages::Column::CompletedAt,
            Expr::value(done.then_some(now)),
        )
        .col_expr(peppol_messages::Column::UpdatedAt, Expr::value(now))
        .filter(peppol_messages::Column::Id.eq(message.id.as_str()))
        .filter(peppol_messages::Column::Status.is_in(["queued", "sending"]))
        .exec(&orm(&caller.db))
        .await?;
    if written.rows_affected != 1 {
        return Ok(peppol_messages::Entity::find_by_id(message.id.clone())
            .one(&orm(&caller.db))
            .await?
            .unwrap_or(message));
    }
    status.clone_into(&mut message.status);
    message.error = error;
    message.next_attempt_at = next;
    message.completed_at = done.then_some(now);
    if done {
        let sent = status == "sent";
        let mut changes = Map::new();
        changes.insert("peppol".into(), change(Value::Null, json!(status)));
        write_accounting_audit(
            caller,
            &caller.db,
            AuditInput {
                accounting_entity_id: Some(&message.entity_id),
                entity_type: "invoice",
                entity_id: message.invoice_id.as_deref().unwrap_or_default(),
                action: if sent { "peppol_sent" } else { "peppol_failed" },
                changes: Some(changes),
            },
        )
        .await;
        caller.publish(
            state,
            if sent {
                PEPPOL_MESSAGE_SENT
            } else {
                PEPPOL_MESSAGE_FAILED
            },
            &message.id,
            event_data(&message),
        );
    }
    Ok(message)
}

/// Ends what an entity still had to send: it has no connection any more.
///
/// # Errors
///
/// The database's.
pub async fn fail_open(
    caller: &Caller,
    state: &BooksState,
    entity_id: &str,
    reason: &str,
) -> Result<(), DbErr> {
    let open = peppol_messages::Entity::find()
        .filter(peppol_messages::Column::EntityId.eq(entity_id))
        .filter(peppol_messages::Column::Direction.eq("out"))
        .filter(peppol_messages::Column::Status.is_in(["queued", "sending"]))
        .all(&orm(&caller.db))
        .await?;
    for message in open {
        settle(caller, state, message, Step::Failed(reason.to_owned())).await?;
    }
    Ok(())
}

// ── What is due ─────────────────────────────────────────────────────────────

/// The messages to try or ask after now, oldest first.
///
/// # Errors
///
/// The database's.
pub async fn due(db: &PgPool, now: OffsetDateTime) -> Result<Vec<Message>, DbErr> {
    peppol_messages::Entity::find()
        .filter(peppol_messages::Column::Status.is_in(["queued", "sending"]))
        .filter(peppol_messages::Column::NextAttemptAt.lte(now))
        .order_by_asc(peppol_messages::Column::NextAttemptAt)
        .limit(200)
        .all(&orm(db))
        .await
}

/// The active registrations whose received e-invoices are to be asked for.
///
/// # Errors
///
/// The database's.
pub async fn inboxes_due(db: &PgPool, now: OffsetDateTime) -> Result<Vec<Registration>, DbErr> {
    peppol_registrations::Entity::find()
        .filter(peppol_registrations::Column::Status.eq("active"))
        .filter(peppol_registrations::Column::DeletedAt.is_null())
        .filter(
            Condition::any()
                .add(peppol_registrations::Column::ReceivedCheckedAt.is_null())
                .add(peppol_registrations::Column::ReceivedCheckedAt.lte(now - INBOX_EVERY)),
        )
        .all(&orm(db))
        .await
}

/// When this workspace has something to do next; `None` for never.
///
/// # Errors
///
/// The database's.
pub async fn next_due(db: &PgPool) -> Result<Option<OffsetDateTime>, DbErr> {
    let message: Option<Option<OffsetDateTime>> = peppol_messages::Entity::find()
        .select_only()
        .column(peppol_messages::Column::NextAttemptAt)
        .filter(peppol_messages::Column::Status.is_in(["queued", "sending"]))
        .order_by_asc(peppol_messages::Column::NextAttemptAt)
        .into_tuple()
        .one(&orm(db))
        .await?;
    let checked: Vec<Option<OffsetDateTime>> = peppol_registrations::Entity::find()
        .select_only()
        .column(peppol_registrations::Column::ReceivedCheckedAt)
        .filter(peppol_registrations::Column::Status.eq("active"))
        .filter(peppol_registrations::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(checked
        .into_iter()
        .map(|at| at.map_or_else(OffsetDateTime::now_utc, |at| at + INBOX_EVERY))
        .chain(message.flatten())
        .min())
}

/// Tells the due index when this workspace has something to do.
pub async fn sync_due(caller: &Caller, state: &BooksState) {
    if let Some(master) = caller.master(state) {
        weldsuite_db::due_index::sync_due(&master, SWEEP_KIND, &caller.workspace_id, || {
            next_due(&caller.db)
        })
        .await;
    }
}
