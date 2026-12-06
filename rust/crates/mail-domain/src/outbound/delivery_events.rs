//! Delivery events (`outbound/delivery-events.ts`) and their queue consumer
//! (`handleSendingEventsBatch`): `message.delivered | deferred | bounced |
//! complained | rejected | failed`, applied to the sender's workspace:
//!
//! - the ledger counts them (bounce and complaint rates drive the risk);
//! - the matching SENT copy gets its `delivery_status`;
//! - hard bounces and complaints become suppressions.
//!
//! On Global the events are Cloudflare Email Sending's, on a queue; on
//! Kubernetes the relay's webhook maps its payload to the same shape and
//! publishes it on NATS (ADR MAIL-010), so this parser serves both.
//!
//! **Tagged events (`WeldBound`).** A submission may carry `X-WeldSuite-Tag`;
//! the MTA copies it to `payload.tag` of every event of the message. An
//! event whose tag starts with [`BOUND_TAG_PREFIX`] (`bound.`, then
//! `<workspace id>.<send id>`) is not mail of a mailbox: it never goes
//! through the sender routing above (which would drop it as an unknown
//! sender). [`handle_sending_events_batch_with`] hands it to the
//! [`TaggedDeliveryEvents`] the binary registers, or drops it when there is
//! none.

use std::collections::BTreeMap;

use sea_orm::sea_query::{Alias, Expr, Func, Query, SelectStatement};
use sea_orm::{
    ColumnTrait, DbErr, EntityTrait, JoinType, QueryFilter, QueryOrder, QuerySelect, RelationDef,
};
use serde_json::{Value, json};
use weldsuite_db::{PgPool, orm};
use weldsuite_ports::BoxFuture;
use weldsuite_schema::master::{mail_account_registry, workspaces};
use weldsuite_schema::tenant::mail_messages;

use super::clock::{now_ms, parse_iso, timestamp};
use super::correspondents::add_suppression;
use super::ledger::OutboundLedger;
use super::ledger_core::{DeliveryEventType, LedgerSubject};
use super::review::Delivery;
use crate::text::{js_trim, utf16_prefix};

/// `ParsedSendingEvent`: one delivery event as the MTA (or Cloudflare)
/// published it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedSendingEvent {
    /// `Delivered`, `Deferred`, `HardBounce`, `SoftBounce` (a bounce the
    /// MTA gave up on: retries out, or a 5xx that does not mean the address
    /// is gone) or `Complained` (a feedback-loop report); `Rejected` and
    /// `Failed` only come from Cloudflare.
    pub kind: DeliveryEventType,
    /// The From address, lower case: the mailbox the mail was sent as.
    pub sender: String,
    /// The recipient address, lower case.
    pub recipient: String,
    /// ms since the epoch.
    pub at_ms: i64,
    /// SMTP response or bounce/complaint type, at most 500 characters.
    pub detail: Option<String>,
    /// The submission's `X-WeldSuite-Tag` (`payload.tag`), when it had one.
    pub tag: Option<String>,
}

impl ParsedSendingEvent {
    /// Whether the event is `WeldBound`'s: its tag starts with
    /// [`BOUND_TAG_PREFIX`].
    #[must_use]
    pub fn is_bound(&self) -> bool {
        self.tag
            .as_deref()
            .is_some_and(|tag| tag.starts_with(BOUND_TAG_PREFIX))
    }
}

/// The start of a `WeldBound` tag: `bound.<workspace id>.<send id>`.
pub const BOUND_TAG_PREFIX: &str = "bound.";

const PREFIX: &str = "cf.email.sending.message.";

/// `parseSendingEvent(body)`: `None` for anything that isn't an event we use.
pub fn parse_sending_event(body: &Value) -> Option<ParsedSendingEvent> {
    let event = body.as_object()?;
    let name = event.get("type")?.as_str()?.strip_prefix(PREFIX)?;
    let empty = json!({});
    let payload = match event.get("payload") {
        Some(Value::Null) | None => &empty,
        Some(payload) => payload,
    };
    let address = |field: &str| {
        payload
            .get(field)
            .and_then(Value::as_str)
            .map(|s| js_trim(s).to_lowercase())
            .unwrap_or_default()
    };
    let sender = address("sender");
    let recipient = address("recipient");
    if !sender.contains('@') || !recipient.contains('@') {
        return None;
    }
    let kind = match name {
        "bounced" => {
            if payload.pointer("/bounce/type").and_then(Value::as_str) == Some("soft") {
                DeliveryEventType::SoftBounce
            } else {
                DeliveryEventType::HardBounce
            }
        }
        "delivered" => DeliveryEventType::Delivered,
        "deferred" => DeliveryEventType::Deferred,
        "complained" => DeliveryEventType::Complained,
        "rejected" => DeliveryEventType::Rejected,
        "failed" => DeliveryEventType::Failed,
        _ => return None,
    };
    let at_ms = event
        .get("metadata")
        .and_then(|m| m.get("eventTimestamp"))
        .and_then(Value::as_str)
        .and_then(parse_iso)
        .unwrap_or_else(now_ms);
    let smtp = payload
        .pointer("/delivery/smtpResponse")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty());
    let detail = smtp.map(str::to_owned).or_else(|| {
        (kind == DeliveryEventType::Complained)
            .then(|| payload.pointer("/complaint/type").and_then(Value::as_str))
            .flatten()
            .map(|t| format!("complaint: {t}"))
    });
    let tag = payload
        .get("tag")
        .and_then(Value::as_str)
        .map(|tag| js_trim(tag).to_owned())
        .filter(|tag| !tag.is_empty());
    Some(ParsedSendingEvent {
        kind,
        sender,
        recipient,
        at_ms,
        detail: detail.map(|d| utf16_prefix(&d, 500).to_owned()),
        tag,
    })
}

/// `STATUS_FOR`.
fn status_for(kind: DeliveryEventType) -> &'static str {
    match kind {
        DeliveryEventType::Delivered => "delivered",
        DeliveryEventType::Deferred => "deferred",
        DeliveryEventType::HardBounce | DeliveryEventType::SoftBounce => "bounced",
        DeliveryEventType::Complained => "complained",
        DeliveryEventType::Rejected => "rejected",
        DeliveryEventType::Failed => "failed",
    }
}

/// `STATUS_RANK`: a later event only replaces an equal or weaker status.
fn status_rank(status: &str) -> i32 {
    match status {
        "deferred" => 0,
        "delivered" => 1,
        "failed" | "rejected" => 2,
        "bounced" => 3,
        "complained" => 4,
        _ => -1,
    }
}

/// `exists (select 1 from jsonb_array_elements(coalesce(case when
/// jsonb_typeof("to") = 'array' then "to" end, '[]') || … cc … || … bcc …)
/// as r where lower(r->>'email') = recipient)`: the message went to
/// `recipient`.
fn sent_to(recipient: &str) -> SelectStatement {
    use mail_messages::Column;
    use sea_orm::ExprTrait as _;
    use sea_orm::sea_query::extension::postgres::PgExpr;
    let line = |column: Column| -> Expr {
        let value = || Expr::col((mail_messages::Entity, column));
        let is_array = Expr::from(Func::cust("jsonb_typeof").arg(value())).eq("array");
        Func::coalesce([Expr::case(is_array, value()).into(), Expr::val(json!([]))]).into()
    };
    let lines = PgExpr::concat(
        PgExpr::concat(line(Column::To), line(Column::Cc)),
        line(Column::Bcc),
    );
    let r = Alias::new("r");
    Query::select()
        .expr(Expr::val(1))
        .from_function(Func::cust("jsonb_array_elements").arg(lines), r.clone())
        .cond_where(
            Expr::from(Func::lower(PgExpr::cast_json_field(Expr::col(r), "email"))).eq(recipient),
        )
        .to_owned()
}

/// `markSentCopy(db, accountId, event)`: the delivery status on the latest
/// SENT copy from this account to this recipient (the `postgres` store's
/// `delivery.match`).
pub async fn mark_sent_copy(
    db: &PgPool,
    account_id: &str,
    event: &ParsedSendingEvent,
) -> Result<bool, DbErr> {
    use mail_messages::Column;
    let conn = orm(db);
    let row: Option<(String, Option<String>)> = mail_messages::Entity::find()
        .select_only()
        .columns([Column::Id, Column::DeliveryStatus])
        .filter(Column::AccountId.eq(account_id))
        .filter(Column::Source.eq("sent"))
        .filter(Column::SentDate.gte(timestamp(event.at_ms - 3 * 86_400_000)))
        .filter(Column::SentDate.lte(timestamp(event.at_ms + 3_600_000)))
        .filter(Expr::exists(sent_to(&event.recipient)))
        .order_by_desc(Column::SentDate)
        .into_tuple()
        .one(&conn)
        .await?;
    let Some((id, current)) = row else {
        return Ok(false);
    };
    let next = status_for(event.kind);
    if current
        .as_deref()
        .is_some_and(|status| status_rank(status) > status_rank(next))
    {
        return Ok(false);
    }
    mail_messages::Entity::update_many()
        .col_expr(Column::DeliveryStatus, Expr::value(next))
        .col_expr(
            Column::DeliveryUpdatedAt,
            Expr::value(timestamp(event.at_ms)),
        )
        .col_expr(Column::DeliveryDetail, Expr::value(event.detail.clone()))
        .filter(Column::Id.eq(id))
        .exec(&conn)
        .await?;
    Ok(true)
}

/// A workspace's tenant database, by `workspaces.id` or Clerk org id.
pub trait TenantDatabases: Send + Sync {
    fn tenant<'a>(&'a self, reference: &'a str) -> BoxFuture<'a, Result<PgPool, String>>;
}

struct SenderRoute {
    subject: LedgerSubject,
    account_id: String,
    clerk_org_id: Option<String>,
}

/// `(workspace_id, personal_account_id, account_id, clerk_org_id)`.
type RegistryRow = (Option<String>, Option<String>, String, Option<String>);

/// `leftJoin(workspaces, eq(workspaces.id, registry.workspaceId))`.
fn registry_workspace() -> RelationDef {
    mail_account_registry::Entity::belongs_to(workspaces::Entity)
        .from(mail_account_registry::Column::WorkspaceId)
        .to(workspaces::Column::Id)
        .into()
}

async fn resolve_sender(master: &PgPool, sender: &str) -> Result<Option<SenderRoute>, DbErr> {
    use mail_account_registry::Column;
    let row: Option<RegistryRow> = mail_account_registry::Entity::find()
        .select_only()
        .columns([
            Column::WorkspaceId,
            Column::PersonalAccountId,
            Column::AccountId,
        ])
        .column(workspaces::Column::ClerkOrgId)
        .join(JoinType::LeftJoin, registry_workspace())
        .filter(Column::Email.eq(sender))
        .into_tuple()
        .one(&orm(master))
        .await?;
    Ok(
        row.and_then(|(workspace, personal, account_id, clerk_org_id)| {
            if let Some(workspace_id) = workspace {
                return Some(SenderRoute {
                    subject: LedgerSubject::Workspace {
                        workspace_id,
                        clerk_org_id: clerk_org_id.clone(),
                    },
                    account_id,
                    clerk_org_id,
                });
            }
            personal.map(|personal_account_id| SenderRoute {
                subject: LedgerSubject::Personal {
                    personal_account_id,
                    plan: "free".to_owned(),
                },
                account_id,
                clerk_org_id: None,
            })
        }),
    )
}

/// Takes the events of tagged messages (`bound.` tags: `WeldBound`'s) that
/// the sender routing must not see. The binary implements it with
/// `WeldBound`'s `delivery::apply` and passes it to
/// [`handle_sending_events_batch_with`]; `weldsuite-mail-domain` knows
/// nothing of `WeldBound`.
///
/// A batch is retried as a whole when [`handle_sending_events_batch_with`]
/// fails anywhere (the queue redelivers it), so `handle` must be idempotent:
/// the same event twice changes nothing the second time.
pub trait TaggedDeliveryEvents: Send + Sync {
    /// Applies `events` (all of them `is_bound`, in arrival order).
    /// `Err` is an infrastructure failure (a database that cannot be
    /// reached): the whole batch is retried. An event that does not belong to
    /// anything (a send that is gone) is not an error: skip it.
    fn handle<'a>(&'a self, events: &'a [ParsedSendingEvent])
    -> BoxFuture<'a, Result<(), String>>;
}

/// What applying events needs.
pub struct DeliveryEventsDeps<'a> {
    pub master: &'a PgPool,
    pub ledger: Option<&'a dyn OutboundLedger>,
    pub tenants: &'a dyn TenantDatabases,
}

/// `applySendingEvents(env, events)`: the number applied. Events from an
/// unknown sender are skipped. Fails only on infrastructure, so the queue
/// retries the batch.
pub async fn apply_sending_events(
    deps: &DeliveryEventsDeps<'_>,
    events: &[ParsedSendingEvent],
) -> Result<usize, String> {
    let mut by_sender: BTreeMap<&str, Vec<&ParsedSendingEvent>> = BTreeMap::new();
    let mut order: Vec<&str> = Vec::new();
    for event in events {
        if !by_sender.contains_key(event.sender.as_str()) {
            order.push(&event.sender);
        }
        by_sender.entry(&event.sender).or_default().push(event);
    }
    let mut applied = 0;
    for sender in order {
        let sender_events = &by_sender[sender];
        let Some(route) = resolve_sender(deps.master, sender)
            .await
            .map_err(|error| error.to_string())?
        else {
            continue;
        };
        if let Some(ledger) = deps.ledger {
            let key = route.subject.ledger_key();
            for event in sender_events {
                ledger
                    .record_delivery(&key, &route.subject, event.kind, event.at_ms)
                    .await
                    .map_err(|error| error.to_string())?;
            }
        }
        if let (LedgerSubject::Workspace { .. }, Some(org)) = (&route.subject, &route.clerk_org_id)
        {
            let db = deps.tenants.tenant(org).await?;
            for event in sender_events {
                apply_to_tenant(&db, &route.account_id, sender, event).await;
            }
        }
        applied += sender_events.len();
    }
    Ok(applied)
}

/// Mark the SENT copy and suppress the address after a hard bounce or a
/// complaint. Never fails: a tenant without the tables yet is logged.
async fn apply_to_tenant(db: &PgPool, account_id: &str, sender: &str, event: &ParsedSendingEvent) {
    let result = async {
        mark_sent_copy(db, account_id, event).await?;
        let reason = match event.kind {
            DeliveryEventType::Complained => "complaint",
            DeliveryEventType::HardBounce => "hard_bounce",
            _ => return Ok(()),
        };
        let details = event.detail.as_ref().map(|d| json!({ "detail": d }));
        add_suppression(
            db,
            &event.recipient,
            reason,
            Some(sender),
            "cloudflare_event",
            details.as_ref(),
            now_ms(),
        )
        .await
    }
    .await;
    if let Err(error) = result {
        tracing::warn!(%error, "[outbound-events] tenant update failed");
    }
}

/// `handleSendingEventsBatch(batch, env)`: parse and apply; malformed
/// messages are acked and dropped, an infrastructure failure retries all.
/// Tagged events with a `bound.` tag are dropped (see
/// [`handle_sending_events_batch_with`] to take them).
pub async fn handle_sending_events_batch(
    deps: &DeliveryEventsDeps<'_>,
    bodies: &[Value],
) -> Delivery {
    handle_sending_events_batch_with(deps, None, bodies).await
}

/// [`handle_sending_events_batch`] with a handler for the tagged events:
/// the events whose tag starts with [`BOUND_TAG_PREFIX`] go to `tagged`
/// (without one they are dropped, never matched to a mailbox), the rest
/// through the sender routing. Either failing retries the whole batch.
pub async fn handle_sending_events_batch_with(
    deps: &DeliveryEventsDeps<'_>,
    tagged: Option<&dyn TaggedDeliveryEvents>,
    bodies: &[Value],
) -> Delivery {
    let (bound, parsed): (Vec<ParsedSendingEvent>, Vec<ParsedSendingEvent>) = bodies
        .iter()
        .filter_map(parse_sending_event)
        .partition(ParsedSendingEvent::is_bound);
    if !parsed.is_empty()
        && let Err(error) = apply_sending_events(deps, &parsed).await
    {
        tracing::error!(%error, "[outbound-events] batch failed, retrying");
        return Delivery::Retry;
    }
    if bound.is_empty() {
        return Delivery::Ack;
    }
    let Some(tagged) = tagged else {
        tracing::warn!(
            count = bound.len(),
            "[outbound-events] bound events and no handler registered; dropped"
        );
        return Delivery::Ack;
    };
    if let Err(error) = tagged.handle(&bound).await {
        tracing::error!(%error, "[outbound-events] bound events failed, retrying the batch");
        return Delivery::Retry;
    }
    Delivery::Ack
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_cloudflare_events() {
        let bounce = json!({
            "type": "cf.email.sending.message.bounced",
            "payload": {
                "sender": " Tom@Acme.com ",
                "recipient": "gone@x.com",
                "bounce": { "type": "hard" },
                "delivery": { "smtpResponse": "550 5.1.1 no such user" }
            },
            "metadata": { "eventTimestamp": "2026-10-13T09:30:00.000Z" }
        });
        let event = parse_sending_event(&bounce).expect("event");
        assert_eq!(event.kind, DeliveryEventType::HardBounce);
        assert_eq!(event.sender, "tom@acme.com");
        assert_eq!(event.at_ms, 1_791_883_800_000);
        assert_eq!(event.detail.as_deref(), Some("550 5.1.1 no such user"));
        assert_eq!(event.tag, None);
        assert!(!event.is_bound());

        let soft = json!({ "type": "cf.email.sending.message.bounced", "payload": { "sender": "a@b.c", "recipient": "d@e.f", "bounce": { "type": "soft" } } });
        assert_eq!(
            parse_sending_event(&soft).map(|e| e.kind),
            Some(DeliveryEventType::SoftBounce)
        );
        let complaint = json!({ "type": "cf.email.sending.message.complained", "payload": { "sender": "a@b.c", "recipient": "d@e.f", "complaint": { "type": "abuse" } } });
        assert_eq!(
            parse_sending_event(&complaint).and_then(|e| e.detail),
            Some("complaint: abuse".to_owned())
        );
        for bad in [
            json!({ "type": "cf.email.sending.message.opened", "payload": { "sender": "a@b.c", "recipient": "d@e.f" } }),
            json!({ "type": "other.delivered", "payload": { "sender": "a@b.c", "recipient": "d@e.f" } }),
            json!({ "type": "cf.email.sending.message.delivered", "payload": { "sender": "nobody", "recipient": "d@e.f" } }),
            json!("text"),
        ] {
            assert!(parse_sending_event(&bad).is_none());
        }
    }

    #[test]
    fn parses_the_tag() {
        let event = |tag: Value| {
            parse_sending_event(&json!({
                "type": "cf.email.sending.message.delivered",
                "payload": { "sender": "a@b.c", "recipient": "d@e.f", "tag": tag },
            }))
            .expect("event")
        };
        let bound = event(json!(" bound.ws_1.bsnd_2 "));
        assert_eq!(bound.tag.as_deref(), Some("bound.ws_1.bsnd_2"));
        assert!(bound.is_bound());
        let other = event(json!("crm.something"));
        assert_eq!(other.tag.as_deref(), Some("crm.something"));
        assert!(!other.is_bound());
        assert_eq!(event(json!("")).tag, None);
        assert_eq!(event(json!(7)).tag, None);
    }

    /// Remembers what it was given; fails when told to.
    struct Recorder {
        seen: std::sync::Mutex<Vec<ParsedSendingEvent>>,
        fail: bool,
    }

    impl TaggedDeliveryEvents for Recorder {
        fn handle<'a>(
            &'a self,
            events: &'a [ParsedSendingEvent],
        ) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async move {
                self.seen
                    .lock()
                    .expect("lock")
                    .extend(events.iter().cloned());
                if self.fail {
                    Err("database down".to_owned())
                } else {
                    Ok(())
                }
            })
        }
    }

    struct NoTenants;

    impl TenantDatabases for NoTenants {
        fn tenant<'a>(&'a self, _reference: &'a str) -> BoxFuture<'a, Result<PgPool, String>> {
            Box::pin(async { Err("no tenants in this test".to_owned()) })
        }
    }

    /// Events whose tag starts with \`bound.\` never reach the sender routing
    /// (the master database is never asked: the pool below points nowhere);
    /// they go to the handler, or are dropped without one.
    #[tokio::test]
    async fn bound_events_bypass_mailbox_routing() {
        let master = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://nobody@127.0.0.1:1/none")
            .expect("lazy pool");
        let deps = DeliveryEventsDeps {
            master: &master,
            ledger: None,
            tenants: &NoTenants,
        };
        let body = |kind: &str, tag: &str| {
            json!({
                "type": format!("cf.email.sending.message.{kind}"),
                "payload": { "sender": "news@acme.eu", "recipient": "d@e.f", "tag": tag },
            })
        };
        let bodies = [
            body("delivered", "bound.ws_1.bsnd_1"),
            body("bounced", "bound.ws_1.bsnd_2"),
        ];
        let recorder = Recorder {
            seen: std::sync::Mutex::default(),
            fail: false,
        };
        let outcome = handle_sending_events_batch_with(&deps, Some(&recorder), &bodies).await;
        assert!(matches!(outcome, Delivery::Ack));
        let seen = recorder.seen.lock().expect("lock").clone();
        assert_eq!(seen.len(), 2);
        assert_eq!(seen[0].tag.as_deref(), Some("bound.ws_1.bsnd_1"));
        assert_eq!(seen[1].kind, DeliveryEventType::HardBounce);

        // No handler: dropped, acked, still no mailbox lookup.
        let outcome = handle_sending_events_batch(&deps, &bodies).await;
        assert!(matches!(outcome, Delivery::Ack));

        // A handler that cannot reach its database retries the batch.
        let failing = Recorder {
            seen: std::sync::Mutex::default(),
            fail: true,
        };
        let outcome = handle_sending_events_batch_with(&deps, Some(&failing), &bodies).await;
        assert!(matches!(outcome, Delivery::Retry));
    }

    #[test]
    fn stronger_statuses_win() {
        assert!(status_rank("complained") > status_rank("delivered"));
        assert!(status_rank("bounced") > status_rank("failed"));
        assert_eq!(status_for(DeliveryEventType::SoftBounce), "bounced");
    }
}
