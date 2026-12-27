//! Replies, auto-replies and bounces of the mailboxes a workspace connected
//! itself, read over IMAP as `weldsuite cron reach-reply-sweep` (every five
//! minutes, for the workspaces the master due index lists).
//!
//! The mailbox may be somebody's everyday one, so WeldReach takes from it
//! only what belongs to its campaigns, and changes nothing in it (nothing is
//! marked as read). A pass reads the headers of the messages of the last two
//! days in the inbox and the junk folder, and fetches a message only when it
//! answers one we sent, comes from somebody we wrote to before it arrived, or
//! is a delivery report; a report is kept only when it is about one of ours.
//! Those go through [`deliver_inbound`], as forwarded replies do. There is no
//! cursor to keep: what is stored is recognised by its Message-ID.
//!
//! A refused login is tried once more on the next pass, then the mailbox is
//! taken out of use until its login is entered again: a password that is
//! wrong every five minutes would lock the account.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use futures_util::StreamExt;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, Condition, EntityTrait, QueryFilter, QuerySelect};
use sqlx::PgPool;
use time::OffsetDateTime;
use weldsuite_catalogs::entity_events::REACH_MAILBOX_SUSPENDED;
use weldsuite_db::due_index::{self, SweepResult};
use weldsuite_db::{Keyring, orm};
use weldsuite_events::{EntityEventPublisher, EventContext, EventSource};
use weldsuite_outside_eu::{OutsideEuError, SERVICES};
use weldsuite_ports::imap::MessageHead;
use weldsuite_ports::{
    DynFileStore, ImapConfig, ImapConnector, ImapError, ImapSession, SpecialUse,
};
use weldsuite_reach_domain::credentials::open;
use weldsuite_reach_domain::mailboxes::without_credentials;
use weldsuite_reach_domain::schemas::WELDREACH_APP_CODE;
use weldsuite_reach_domain::{EventSink, ReachEvent, ReachResult, unique};
use weldsuite_schema::tenant::{reach_mailboxes, reach_messages};

use crate::inbound::classify::ReplyClassifier;
use crate::inbound::deliver::{
    DeliverInput, DeliverResult, InboundMailbox, deliver_inbound, match_inbound,
};
use crate::inbound::handler::MAX_INBOUND_BYTES;
use crate::inbound::parse::{ParsedInbound, parse_inbound};
use crate::inbound::rules::classify_inbound;
use crate::send::{SendTenants, SystemEvents};
use crate::{db_error, row_json};

/// The due-index kind.
pub const REPLY_DUE_KIND: &str = "reach_replies";
/// Workspaces per run; the rest stay due.
const MAX_WORKSPACES_PER_RUN: i64 = 200;
/// Under the cron's five minutes, so every run finds the workspace due.
const INTERVAL: time::Duration = time::Duration::minutes(4);
const RETRY_AFTER: time::Duration = time::Duration::minutes(15);
/// A workspace whose access is suspended is looked at again after this.
const SUSPENDED_RECHECK: time::Duration = time::Duration::hours(1);

/// How far back a pass looks: longer than an outage may last.
const LOOK_BACK_SECONDS: i64 = 2 * 86_400;
/// The newest messages of a folder a pass looks at.
const MAX_MESSAGES: usize = 300;
/// One mailbox may take this long.
const MAILBOX_TIMEOUT: Duration = Duration::from_secs(90);
/// Mailboxes of a workspace read at once.
const CONCURRENCY: usize = 4;

/// `paused_reason` of a mailbox whose IMAP login was refused twice.
const IMAP_LOGIN_FAILED: &str = "imap_login_failed";
/// `last_error` from the first refusal on.
const LOGIN_REFUSED: &str =
    "The incoming mail server refused this mailbox's login, so replies can't be read.";

/// What the cron needs.
pub struct ReplyEngine {
    pub master: PgPool,
    pub tenants: SendTenants,
    pub keyring: Keyring,
    pub imap: Arc<dyn ImapConnector>,
    /// `STORAGE`: the raw replies.
    pub storage: Option<Arc<dyn DynFileStore>>,
    pub events: EntityEventPublisher,
    /// The install's AI, which labels the replies; `None` leaves them
    /// `unclassified`.
    pub classifier: Option<ReplyClassifier>,
}

/// One pass over the workspaces that are due.
pub async fn run_reply_sweep(engine: &ReplyEngine, now: OffsetDateTime) -> SweepResult {
    due_index::run_sweep(
        &engine.master,
        REPLY_DUE_KIND,
        now,
        MAX_WORKSPACES_PER_RUN,
        Some(RETRY_AFTER),
        |workspace, at| async move { visit(engine, &workspace, at).await },
    )
    .await
}

/// Reads a workspace's connected mailboxes; when to come back (`None`: it has
/// none, until one is connected).
async fn visit(
    engine: &ReplyEngine,
    workspace: &str,
    now: OffsetDateTime,
) -> Result<Option<OffsetDateTime>, String> {
    let access = weldsuite_pipeline::read_app_access(&engine.master, workspace, WELDREACH_APP_CODE)
        .await
        .map_err(|error| error.to_string())?;
    if access.workspace_id.is_none() {
        return Ok(None);
    }
    if access.status != "approved" {
        return Ok(Some(now + SUSPENDED_RECHECK));
    }
    let tenant = (engine.tenants)(workspace.to_owned()).await?;
    let mailboxes = reach_mailboxes::Entity::find()
        .filter(reach_mailboxes::Column::DeletedAt.is_null())
        .filter(reach_mailboxes::Column::Status.is_in(["warming", "active", "paused", "error"]))
        .filter(reach_mailboxes::Column::ImapCredentials.is_not_null())
        // Mailboxes provisioned at Mailpool are not used.
        .filter(reach_mailboxes::Column::MailpoolMailboxId.is_null())
        .filter(
            Condition::any()
                .add(reach_mailboxes::Column::PausedReason.is_null())
                .add(reach_mailboxes::Column::PausedReason.ne(IMAP_LOGIN_FAILED)),
        )
        .all(&orm(&tenant.db))
        .await
        .map_err(|error| error.to_string())?;
    if mailboxes.is_empty() {
        return Ok(None);
    }
    let org_id = tenant
        .clerk_org_id
        .clone()
        .unwrap_or_else(|| workspace.to_owned());
    let pass = Pass {
        engine,
        db: &tenant.db,
        org_id: &org_id,
        now,
    };
    futures_util::stream::iter(mailboxes)
        .for_each_concurrent(CONCURRENCY, |mailbox| pass.mailbox(mailbox))
        .await;
    Ok(Some(now + INTERVAL))
}

/// Why a mailbox's pass stopped.
enum Stopped {
    /// Its server is outside the EU and switched off for the workspace.
    Off(String),
    Imap(ImapError),
    Other(String),
}

impl From<ImapError> for Stopped {
    fn from(error: ImapError) -> Self {
        Self::Imap(error)
    }
}

struct Pass<'a> {
    engine: &'a ReplyEngine,
    db: &'a PgPool,
    org_id: &'a str,
    now: OffsetDateTime,
}

impl Pass<'_> {
    fn events(&self) -> SystemEvents<'_> {
        SystemEvents {
            publisher: &self.engine.events,
            context: EventContext::new(self.org_id.to_owned(), "system", EventSource::System),
        }
    }

    /// One mailbox. Its trouble never stops the others.
    async fn mailbox(&self, mailbox: reach_mailboxes::Model) {
        let read = tokio::time::timeout(MAILBOX_TIMEOUT, self.read(&mailbox)).await;
        let settled = match read {
            Ok(Ok(stored)) => {
                if stored > 0 {
                    tracing::info!(mailbox = mailbox.id, stored, "[reach-replies]");
                }
                self.login_worked(&mailbox).await
            }
            Ok(Err(Stopped::Imap(error))) if error.auth_failed() => {
                tracing::warn!(mailbox = mailbox.id, error = %error, "[reach-replies] login refused");
                self.login_refused(&mailbox).await
            }
            Ok(Err(Stopped::Imap(error))) => {
                tracing::warn!(mailbox = mailbox.id, error = %error, "[reach-replies] not read");
                Ok(())
            }
            Ok(Err(Stopped::Off(error))) => {
                tracing::info!(mailbox = mailbox.id, error, "[reach-replies] switched off");
                if mailbox.last_error.as_deref() == Some(error.as_str()) {
                    Ok(())
                } else {
                    self.save(&mailbox, Some(&error), None).await
                }
            }
            Ok(Err(Stopped::Other(error))) => {
                tracing::error!(mailbox = mailbox.id, error, "[reach-replies] failed");
                Ok(())
            }
            Err(_) => {
                tracing::warn!(mailbox = mailbox.id, "[reach-replies] took too long");
                Ok(())
            }
        };
        if let Err(error) = settled {
            tracing::error!(mailbox = mailbox.id, error = %error.message, "[reach-replies] state not saved");
        }
    }

    /// How many messages were stored.
    async fn read(&self, mailbox: &reach_mailboxes::Model) -> Result<usize, Stopped> {
        let Some(login) = open(&self.engine.keyring, mailbox.imap_credentials.as_deref()) else {
            return Err(Stopped::Other("the login can't be opened".to_owned()));
        };
        weldsuite_outside_eu::require_mail_host(self.db, &login.host)
            .await
            .map_err(|off| match off.service() {
                Some(_) => Stopped::Off(off.to_string()),
                None => Stopped::Other(off.to_string()),
            })?;
        let config = ImapConfig::new(&login.host, login.port, &login.username, &login.password);
        let mut session = self.engine.imap.connect(&config).await?;
        let stored = self.folders(session.as_mut(), mailbox).await;
        session.logout().await;
        stored
    }

    /// The inbox, then the junk folder: a reply to cold mail often lands there.
    async fn folders(
        &self,
        session: &mut dyn ImapSession,
        mailbox: &reach_mailboxes::Model,
    ) -> Result<usize, Stopped> {
        let mut stored = self.folder(session, "INBOX", mailbox).await?;
        if let Some(junk) = session.find_special_use(SpecialUse::Junk).await? {
            stored += self.folder(session, &junk, mailbox).await?;
        }
        Ok(stored)
    }

    async fn folder(
        &self,
        session: &mut dyn ImapSession,
        folder: &str,
        mailbox: &reach_mailboxes::Model,
    ) -> Result<usize, Stopped> {
        session.select(folder).await?;
        let mut uids = session
            .search_since(self.now.unix_timestamp() - LOOK_BACK_SECONDS)
            .await?;
        let older = uids.len().saturating_sub(MAX_MESSAGES);
        uids.drain(..older);
        let heads = session.fetch_heads(&uids).await?;
        let wanted = self
            .wanted(&mailbox.id, heads)
            .await
            .map_err(|error| Stopped::Other(error.message))?;
        let mut stored = 0;
        for head in wanted {
            // A reply with a large attachment still ends the sequence: its
            // headers say enough.
            let raw = if head.size as usize > MAX_INBOUND_BYTES {
                head.headers
            } else {
                match session.fetch_message(head.uid).await? {
                    Some(raw) => raw,
                    None => continue,
                }
            };
            match self.deliver(mailbox, &raw).await {
                Ok(true) => stored += 1,
                Ok(false) => {}
                // Not stored, so the next pass tries again.
                Err(error) => {
                    tracing::error!(mailbox = mailbox.id, error, "[reach-replies] not delivered");
                }
            }
        }
        Ok(stored)
    }

    /// The messages that may be about something we sent, without those that
    /// are stored already.
    async fn wanted(
        &self,
        mailbox_id: &str,
        heads: Vec<MessageHead>,
    ) -> ReachResult<Vec<MessageHead>> {
        let heads: Vec<(MessageHead, ParsedInbound)> = heads
            .into_iter()
            .filter_map(|head| Some((parse_inbound(&head.headers).ok()?, head)))
            .map(|(parsed, head)| (head, parsed))
            .collect();
        let ids = unique(
            &heads
                .iter()
                .flat_map(|(_, parsed)| parsed.message_id.iter().chain(answers(parsed)))
                .cloned()
                .collect::<Vec<_>>(),
        );
        let senders = unique(
            &heads
                .iter()
                .filter_map(|(_, parsed)| parsed.from.as_ref().map(|from| from.email.clone()))
                .collect::<Vec<_>>(),
        );
        let stored = self.stored_ids(&ids).await?;
        let written_to = self.first_written_to(mailbox_id, &senders).await?;
        Ok(heads
            .into_iter()
            .filter(|(head, parsed)| {
                if parsed
                    .message_id
                    .as_ref()
                    .is_some_and(|id| stored.contains(id))
                {
                    return false;
                }
                answers(parsed).any(|id| stored.contains(id))
                    || may_be_a_report(parsed)
                    || parsed
                        .from
                        .as_ref()
                        .and_then(|from| written_to.get(&from.email))
                        .is_some_and(|first| {
                            head.received_at
                                .is_none_or(|at| at >= first.unix_timestamp())
                        })
            })
            .map(|(head, _)| head)
            .collect())
    }

    /// Which of these Message-IDs WeldReach has, sent or received.
    async fn stored_ids(&self, ids: &[String]) -> ReachResult<HashSet<String>> {
        if ids.is_empty() {
            return Ok(HashSet::new());
        }
        let rows: Vec<String> = reach_messages::Entity::find()
            .select_only()
            .column(reach_messages::Column::MessageIdHeader)
            .filter(reach_messages::Column::MessageIdHeader.is_in(ids))
            .into_tuple()
            .all(&orm(self.db))
            .await
            .map_err(db_error)?;
        Ok(rows.into_iter().collect())
    }

    /// When this mailbox first wrote to each of these addresses.
    async fn first_written_to(
        &self,
        mailbox_id: &str,
        addresses: &[String],
    ) -> ReachResult<HashMap<String, OffsetDateTime>> {
        if addresses.is_empty() {
            return Ok(HashMap::new());
        }
        let rows: Vec<(String, Option<OffsetDateTime>)> = reach_messages::Entity::find()
            .select_only()
            .column(reach_messages::Column::ToEmail)
            .column_as(reach_messages::Column::SentAt.min(), "first")
            .filter(reach_messages::Column::MailboxId.eq(mailbox_id))
            .filter(reach_messages::Column::Direction.eq("out"))
            .filter(reach_messages::Column::SentAt.is_not_null())
            .filter(reach_messages::Column::ToEmail.is_in(addresses))
            .group_by(reach_messages::Column::ToEmail)
            .into_tuple()
            .all(&orm(self.db))
            .await
            .map_err(db_error)?;
        Ok(rows
            .into_iter()
            .filter_map(|(email, at)| Some((email, at?)))
            .collect())
    }

    /// Whether the message was stored.
    async fn deliver(&self, mailbox: &reach_mailboxes::Model, raw: &[u8]) -> Result<bool, String> {
        let parsed = parse_inbound(raw)?;
        // Everything here was picked by its headers; a delivery report says
        // only inside whose message it returns.
        let bounce = classify_inbound(&parsed).bounce;
        let sender = parsed
            .from
            .as_ref()
            .map(|from| from.email.clone())
            .unwrap_or_default();
        let matched = match_inbound(self.db, &mailbox.id, &parsed, bounce.as_ref(), &sender)
            .await
            .map_err(|error| error.message)?;
        if matched.how == "none" {
            return Ok(false);
        }
        let events = self.events();
        let result = deliver_inbound(DeliverInput {
            db: self.db,
            clerk_org_id: self.org_id,
            mailbox: &InboundMailbox {
                id: mailbox.id.clone(),
                email: mailbox.email.clone(),
            },
            raw,
            parsed: Some(parsed),
            storage: self.engine.storage.clone(),
            events: &events,
            now: self.now,
            classifier: self.engine.classifier.as_ref(),
        })
        .await
        .map_err(|error| error.message)?;
        Ok(matches!(result, DeliverResult::Stored { .. }))
    }

    /// Forgets an earlier refusal.
    async fn login_worked(&self, mailbox: &reach_mailboxes::Model) -> ReachResult<()> {
        let ours = mailbox
            .last_error
            .as_deref()
            .is_some_and(|error| error == LOGIN_REFUSED || is_switched_off(error));
        if ours {
            self.save(mailbox, None, None).await
        } else {
            Ok(())
        }
    }

    /// The first refusal is noted, the second takes the mailbox out of use.
    async fn login_refused(&self, mailbox: &reach_mailboxes::Model) -> ReachResult<()> {
        let again = mailbox.last_error.as_deref() == Some(LOGIN_REFUSED);
        self.save(
            mailbox,
            Some(LOGIN_REFUSED),
            again.then_some(IMAP_LOGIN_FAILED),
        )
        .await
    }

    /// Stores the error, and with `stop` takes the mailbox out of use. Only
    /// while its login is still the one that was tried.
    async fn save(
        &self,
        mailbox: &reach_mailboxes::Model,
        error: Option<&str>,
        stop: Option<&str>,
    ) -> ReachResult<()> {
        use reach_mailboxes::Column;
        let mut update = reach_mailboxes::Entity::update_many()
            .col_expr(Column::LastError, Expr::value(error.map(str::to_owned)))
            .col_expr(Column::UpdatedAt, Expr::value(self.now));
        if let Some(reason) = stop {
            update = update
                .col_expr(Column::Status, Expr::value("error"))
                .col_expr(Column::PausedReason, Expr::value(reason));
        }
        let saved = update
            .filter(Column::Id.eq(mailbox.id.as_str()))
            .filter(Column::ImapCredentials.eq(mailbox.imap_credentials.clone()))
            .exec_with_returning(&orm(self.db))
            .await
            .map_err(db_error)?
            .into_iter()
            .next();
        if let (Some(saved), Some(_)) = (saved, stop) {
            let row = row_json(saved)?;
            self.events().emit(ReachEvent::new(
                REACH_MAILBOX_SUSPENDED,
                &mailbox.id,
                without_credentials(&row),
            ));
        }
        Ok(())
    }
}

/// Whether the stored error is that the mailbox's service was switched off.
fn is_switched_off(error: &str) -> bool {
    SERVICES
        .iter()
        .any(|service| OutsideEuError::message(service.id) == error)
}

/// What the message answers.
fn answers(parsed: &ParsedInbound) -> impl Iterator<Item = &String> {
    parsed.in_reply_to.iter().chain(parsed.references.iter())
}

/// Whether the headers look like a delivery report's.
fn may_be_a_report(parsed: &ParsedInbound) -> bool {
    parsed
        .content_type
        .to_ascii_lowercase()
        .contains("multipart/report")
        || parsed.header("x-failed-recipients").is_some()
        || parsed.from.as_ref().is_some_and(|from| {
            let local = from.email.split('@').next().unwrap_or_default();
            matches!(local, "mailer-daemon" | "postmaster")
        })
}
