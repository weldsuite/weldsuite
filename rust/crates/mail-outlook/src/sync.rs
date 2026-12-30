//! Reading a connected mailbox. A request ([`request_sync`]) goes over the
//! `mail.inbound` stream, so that `weldsuite consume` stores the messages with
//! what it stores all other mail with. One request reads one page of the
//! Inbox and one of Sent Items and asks for the next, so a mailbox with much
//! to catch up on doesn't hold a worker.
//!
//! Graph's change links say what came since the last read. A link is stored
//! only after its messages are, and a message already here is skipped by its
//! Message-ID, so a read that stops halfway loses and repeats nothing.

use std::sync::Arc;
use std::time::Duration;

use sea_orm::sea_query::{Alias, Func, Query};
use sea_orm::{ConnectionTrait, DbErr};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use weldsuite_db::{OrmConn, PgPool, orm_error};
use weldsuite_mail_inbound::InboundContext;
use weldsuite_mail_inbound::deliver::{finish_workspace_delivery, upsert_contacts};
use weldsuite_mail_inbound::parsed::parse_inbound;
use weldsuite_mail_inbound::recipients::{RecipientAccount, known_mailbox};
use weldsuite_mail_inbound::store::{Connected, store_connected_email};
use weldsuite_mail_inbound::threats::inspect;
use weldsuite_msgraph as msgraph;
use weldsuite_ports::{
    BatchHandler, BoxFuture, BusMessage, Delivery, Disposition, DynEventBus, HttpRequest, PortError,
};
use weldsuite_schema::tenant::enums::MailSyncStatus;

use crate::account::{self, Connection, Mailbox};
use crate::graph::{GraphError, Outlook, failed};
use crate::send::SENT_HERE_HEADER;

/// Messages one request reads from each folder.
const PAGE: usize = 20;
/// A subscription is renewed when less than this is left of it (seconds).
/// The catch-up comes by several times before then.
const RENEW_BEFORE: i64 = 36 * 3600;
/// The advisory-lock class of a mailbox's reading.
const READ_LOCK_CLASS: i32 = 0x0B0D_4011;

/// A mailbox to read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRequest {
    pub workspace_id: String,
    pub account_id: String,
}

/// The message on `mail.inbound`, among the envelopes Haraka puts there.
#[derive(Serialize, Deserialize)]
struct OutlookEnvelope {
    outlook: SyncRequest,
}

/// Asks for a read of a mailbox. Requests are never folded together: one that
/// arrives while another runs may be about a message that one missed.
///
/// # Errors
///
/// When the bus doesn't take it.
pub async fn request_sync(
    bus: &dyn DynEventBus,
    subject: &str,
    request: SyncRequest,
) -> Result<(), PortError> {
    let id = weldsuite_kit::generate_id("outlook");
    let message = BusMessage::json(subject, id, &OutlookEnvelope { outlook: request })?;
    bus.publish_boxed(message).await
}

/// The `mail.inbound` handler in front of the one for delivered mail: it
/// takes the requests of this crate.
pub struct OutlookMailRouter {
    /// `None` where the install has no Microsoft app: requests are dropped.
    pub outlook: Option<Arc<Outlook>>,
    pub ctx: InboundContext,
    pub bus: Arc<dyn DynEventBus>,
    /// The subject requests go to.
    pub subject: String,
    pub mail: Arc<dyn BatchHandler>,
}

impl BatchHandler for OutlookMailRouter {
    fn handle<'a>(&'a self, batch: &'a [Delivery]) -> BoxFuture<'a, Vec<Disposition>> {
        Box::pin(async move {
            let mut out = Vec::with_capacity(batch.len());
            for delivery in batch {
                match serde_json::from_slice::<OutlookEnvelope>(&delivery.payload) {
                    Ok(envelope) => out.push(Box::pin(self.read(envelope.outlook)).await),
                    Err(_) => out.extend(self.mail.handle(std::slice::from_ref(delivery)).await),
                }
            }
            out
        })
    }
}

/// The folders that are read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Folder {
    Inbox,
    Sent,
}

impl Folder {
    fn name(self) -> &'static str {
        match self {
            Self::Inbox => "inbox",
            Self::Sent => "sentitems",
        }
    }

    fn cursor(self, connection: &mut Connection) -> &mut Option<String> {
        match self {
            Self::Inbox => &mut connection.inbox_cursor,
            Self::Sent => &mut connection.sent_cursor,
        }
    }
}

impl OutlookMailRouter {
    async fn read(&self, request: SyncRequest) -> Disposition {
        let Some(outlook) = &self.outlook else {
            tracing::warn!("[Outlook] MICROSOFT_CLIENT_ID is not set; a mailbox is not read");
            return Disposition::Ack;
        };
        let db = match self.ctx.tenants.tenant_db(&request.workspace_id).await {
            Ok(db) => db,
            Err(error) => return Disposition::retry(format!("the workspace database: {error}")),
        };
        // ADR OPS-026: nothing is read while the workspace has Microsoft off.
        if !weldsuite_outside_eu::allowed(
            &db,
            weldsuite_outside_eu::ServiceId::Microsoft,
            &format!("mail outlook read {}", request.account_id),
        )
        .await
        {
            return Disposition::Ack;
        }
        match self.read_locked(outlook, &db, &request).await {
            Ok(false) => Disposition::Ack,
            Ok(true) => match request_sync(self.bus.as_ref(), &self.subject, request).await {
                Ok(()) => Disposition::Ack,
                Err(error) => Disposition::retry(format!("asking for the next page: {error}")),
            },
            Err(GraphError::SignedOut) => {
                tracing::warn!(account = %request.account_id, "[Outlook] the sign-in ended");
                let recorded = account::record(
                    &db,
                    &request.account_id,
                    MailSyncStatus::Error,
                    Some("The sign-in to Microsoft ended. Connect the mailbox again."),
                )
                .await;
                match recorded {
                    Ok(()) => Disposition::Ack,
                    Err(error) => Disposition::retry(error.to_string()),
                }
            }
            Err(error) => {
                tracing::warn!(%error, account = %request.account_id, "[Outlook] a read failed");
                Disposition::retry(error.to_string())
            }
        }
    }

    /// Reads a page of each folder, one reader per mailbox at a time: two at
    /// once would both store, and tell about, the same new message.
    async fn read_locked(
        &self,
        outlook: &Outlook,
        db: &PgPool,
        request: &SyncRequest,
    ) -> Result<bool, GraphError> {
        // Not a wait inside Postgres, which would hold a connection the
        // reader that has the lock may need.
        for _ in 0..60 {
            let mut lock = db.begin().await.map_err(|e| failed(orm_error(e)))?;
            let mine = try_read_lock(&OrmConn::new(&mut lock), &request.account_id)
                .await
                .map_err(failed)?;
            if mine {
                let result = self.read_mailbox(outlook, db, request).await;
                if let Err(error) = lock.rollback().await {
                    tracing::warn!(%error, "[Outlook] could not end a reader's lock");
                }
                return result;
            }
            drop(lock);
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
        Err(GraphError::Failed(
            "another reader has the mailbox".to_owned(),
        ))
    }

    async fn read_mailbox(
        &self,
        outlook: &Outlook,
        db: &PgPool,
        request: &SyncRequest,
    ) -> Result<bool, GraphError> {
        let Some(mut mailbox) = account::load(db, &request.account_id)
            .await
            .map_err(failed)?
        else {
            return Ok(false);
        };
        let recipient = known_mailbox(&self.ctx, &request.workspace_id, &request.account_id)
            .await
            .map_err(failed)?;
        let Some(recipient) = recipient else {
            return Ok(false);
        };
        subscribe(outlook, db, request, &mut mailbox).await?;
        let mut more = false;
        for folder in [Folder::Inbox, Folder::Sent] {
            more |= self
                .read_page(outlook, db, &recipient, &mut mailbox, folder)
                .await?;
        }
        let status = if more {
            MailSyncStatus::Syncing
        } else {
            MailSyncStatus::Completed
        };
        account::record(db, &mailbox.id, status, None)
            .await
            .map_err(failed)?;
        Ok(more)
    }

    /// One page of a folder; whether there is another.
    async fn read_page(
        &self,
        outlook: &Outlook,
        db: &PgPool,
        recipient: &RecipientAccount,
        mailbox: &mut Mailbox,
        folder: Folder,
    ) -> Result<bool, GraphError> {
        let url = folder
            .cursor(&mut mailbox.connection)
            .clone()
            .filter(|url| msgraph::is_graph_url(url))
            .unwrap_or_else(|| first_page(folder, mailbox.connection.history_from));
        let request =
            HttpRequest::empty("GET", url).header("Prefer", format!("odata.maxpagesize={PAGE}"));
        let page = match outlook.call(db, &mailbox.id, request).await {
            Ok(response) => response.json(),
            Err(GraphError::Expired) => {
                // From the start: what is here already is skipped.
                *folder.cursor(&mut mailbox.connection) = None;
                account::save(db, &mailbox.id, &mailbox.connection)
                    .await
                    .map_err(failed)?;
                return Ok(true);
            }
            Err(error) => return Err(error),
        };
        for item in page["value"].as_array().into_iter().flatten() {
            self.take(outlook, db, recipient, mailbox, folder, item)
                .await?;
        }
        let link = |key: &str| page[key].as_str().map(str::to_owned);
        let next = link("@odata.nextLink");
        let more = next.is_some();
        let cursor = next.or_else(|| link("@odata.deltaLink")).ok_or_else(|| {
            GraphError::Failed("Microsoft Graph's page has no link to go on with".to_owned())
        })?;
        *folder.cursor(&mut mailbox.connection) = Some(cursor);
        account::save(db, &mailbox.id, &mailbox.connection)
            .await
            .map_err(failed)?;
        Ok(more)
    }

    /// One message of a page: stored when it is new here.
    async fn take(
        &self,
        outlook: &Outlook,
        db: &PgPool,
        recipient: &RecipientAccount,
        mailbox: &Mailbox,
        folder: Folder,
        item: &Value,
    ) -> Result<(), GraphError> {
        let received = item["receivedDateTime"]
            .as_str()
            .and_then(|at| OffsetDateTime::parse(at, &Rfc3339).ok());
        // A change link also names messages that left the folder.
        let (Some(id), Some(received), None) =
            (item["id"].as_str(), received, item.get("@removed"))
        else {
            return Ok(());
        };
        let received = received.unix_timestamp();
        if received < mailbox.connection.history_from {
            return Ok(());
        }
        let request = HttpRequest::empty(
            "GET",
            format!(
                "{}/me/messages/{}/$value",
                msgraph::API_BASE,
                msgraph::path_segment(id)
            ),
        );
        let raw = match outlook.call(db, &mailbox.id, request).await {
            Ok(response) => response.body,
            // Deleted since.
            Err(GraphError::NotFound) => return Ok(()),
            Err(error) => return Err(error),
        };
        let sent = folder == Folder::Sent;
        let parsed = parse_inbound(
            &raw,
            std::slice::from_ref(&mailbox.email),
            &weldsuite_kit::generate_id("eml"),
            id,
            received * 1000,
        );
        let (email, attachments) = match parsed {
            Ok(parsed) => parsed,
            Err(error) => {
                // It would fail every time and hold up the messages after it.
                tracing::error!(%error, account = %mailbox.id, "[Outlook] a message can't be read; skipped");
                return Ok(());
            }
        };
        if sent
            && email
                .header(&SENT_HERE_HEADER.to_ascii_lowercase())
                .is_some()
        {
            return Ok(());
        }
        let threats = inspect(&self.ctx, &email, &attachments).await;
        let connected = Connected {
            sent,
            is_read: item["isRead"].as_bool().unwrap_or(false),
            received_ms: received * 1000,
            provider_message_id: id.to_owned(),
        };
        let stored = store_connected_email(
            &self.ctx,
            db,
            recipient,
            &email,
            &attachments,
            &threats,
            &connected,
        )
        .await
        .map_err(failed)?;
        let was_there = received < mailbox.connection.connected_at;
        match stored {
            Some(stored) if !sent && !was_there => {
                finish_workspace_delivery(&self.ctx, recipient, &email, stored).await;
            }
            Some(_) if sent && !was_there => {
                upsert_contacts(
                    &self.ctx,
                    &recipient.workspace_id,
                    Some(&recipient.clerk_org_id),
                    &email,
                )
                .await;
            }
            _ => {}
        }
        Ok(())
    }
}

/// Where the reading of a folder starts: only messages that come into it,
/// from `history_from` on.
fn first_page(folder: Folder, history_from: i64) -> String {
    let from = OffsetDateTime::from_unix_timestamp(history_from)
        .unwrap_or(OffsetDateTime::UNIX_EPOCH)
        .format(&Rfc3339)
        .unwrap_or_default();
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("changeType", "created")
        .append_pair("$select", "id,receivedDateTime,isRead")
        .append_pair("$filter", &format!("receivedDateTime ge {from}"))
        .append_pair("$orderby", "receivedDateTime desc")
        .finish();
    format!(
        "{}/me/mailFolders/{}/messages/delta?{query}",
        msgraph::API_BASE,
        folder.name()
    )
}

/// Has Graph tell us of new messages, for as long as it allows. Without it
/// mail still comes in, with the catch-up.
async fn subscribe(
    outlook: &Outlook,
    db: &PgPool,
    request: &SyncRequest,
    mailbox: &mut Mailbox,
) -> Result<(), GraphError> {
    let now = OffsetDateTime::now_utc();
    let connection = &mut mailbox.connection;
    let Some(origin) = outlook
        .public_url
        .as_deref()
        .filter(|_| outlook.is_notified())
    else {
        return Ok(());
    };
    if connection.subscription_id.is_some()
        && connection.subscription_ends > now.unix_timestamp() + RENEW_BEFORE
    {
        return Ok(());
    }
    let ends = now + time::Duration::minutes(msgraph::SUBSCRIPTION_MINUTES);
    let until = ends.format(&Rfc3339).map_err(failed)?;
    if let Some(id) = &connection.subscription_id {
        let renewal = HttpRequest::json(
            "PATCH",
            format!(
                "{}/subscriptions/{}",
                msgraph::API_BASE,
                msgraph::path_segment(id)
            ),
            &json!({ "expirationDateTime": until }),
        );
        match outlook.call(db, &mailbox.id, renewal).await {
            Ok(_) => {
                connection.subscription_ends = ends.unix_timestamp();
                return account::save(db, &mailbox.id, connection)
                    .await
                    .map_err(failed);
            }
            Err(GraphError::SignedOut) => return Err(GraphError::SignedOut),
            Err(error) => {
                tracing::info!(%error, account = %mailbox.id, "[Outlook] a subscription is made anew");
                connection.subscription_id = None;
            }
        }
    }
    let state = weldsuite_kit::random_string(
        40,
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
    );
    let creation = HttpRequest::json(
        "POST",
        format!("{}/subscriptions", msgraph::API_BASE),
        &json!({
            "changeType": "created",
            "notificationUrl": format!(
                "{origin}/webhook/outlook-mail/{}/{}",
                request.workspace_id, request.account_id
            ),
            "resource": "/me/messages",
            "expirationDateTime": until,
            "clientState": state,
        }),
    );
    match outlook.call(db, &mailbox.id, creation).await {
        Ok(response) => {
            connection.subscription_id = response.json()["id"].as_str().map(str::to_owned);
            connection.subscription_ends = ends.unix_timestamp();
            connection.client_state = Some(state);
        }
        Err(GraphError::SignedOut) => return Err(GraphError::SignedOut),
        Err(error) => {
            tracing::warn!(%error, account = %mailbox.id, "[Outlook] no notifications of new mail");
        }
    }
    account::save(db, &mailbox.id, connection)
        .await
        .map_err(failed)
}

/// `pg_try_advisory_xact_lock`: whether this transaction got the mailbox's
/// lock, held until it ends.
async fn try_read_lock(db: &OrmConn<'_>, account_id: &str) -> Result<bool, DbErr> {
    let mut select = Query::select();
    select.expr_as(
        Func::cust("pg_try_advisory_xact_lock")
            .arg(READ_LOCK_CLASS)
            .arg(Func::cust("hashtext").arg(account_id)),
        Alias::new("mine"),
    );
    let row = db
        .query_one(&select)
        .await?
        .ok_or_else(|| DbErr::RecordNotFound("pg_try_advisory_xact_lock".to_owned()))?;
    row.try_get("", "mine")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_is_read_from_its_new_messages_on() {
        assert_eq!(
            first_page(Folder::Inbox, 1_764_547_200),
            "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?\
             changeType=created&%24select=id%2CreceivedDateTime%2CisRead\
             &%24filter=receivedDateTime+ge+2025-12-01T00%3A00%3A00Z\
             &%24orderby=receivedDateTime+desc"
        );
    }

    #[test]
    fn a_delivered_mail_is_no_request() {
        let haraka = br#"{"key":"inbound/a.eml","rcptTo":["a@b.eu"]}"#;
        assert!(serde_json::from_slice::<OutlookEnvelope>(haraka).is_err());
    }
}
