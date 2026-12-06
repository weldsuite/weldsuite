//! Delivery events from the MTA (tag `bound.<workspace id>.<send id>`)
//! applied to sends, campaigns and subscriptions.
//!
//! [`apply`] is idempotent: the MTA's consumer retries a whole batch, so each
//! state change is one conditional update and the counters move only when the
//! row did. A hard bounce cleans the person's subscriptions, a complaint
//! marks them complained, and the campaign's auto-pause check and the
//! workspace's 30-day health check follow. The caller publishes the entity
//! events [`Applied`] lists.

use sea_orm::sea_query::{Expr, Func};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, ExprTrait as _, QueryFilter, QuerySelect};
use time::{Duration, OffsetDateTime};
use weldsuite_db::{PgPool, orm};
use weldsuite_mail_domain::outbound::delivery_events::ParsedSendingEvent;
use weldsuite_mail_domain::outbound::ledger_core::DeliveryEventType;
use weldsuite_schema::tenant::{
    bound_campaigns as campaigns, bound_sends as sends, bound_subscriptions,
};

use crate::consent::{self, Actor, Evidence, Mark, Source};
use crate::policy;

/// What the MTA reported about one recipient.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeliveryKind {
    Delivered,
    Deferred,
    HardBounce,
    SoftBounce,
    Complained,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeliveryEvent {
    pub kind: DeliveryKind,
    /// The recipient address, lower case.
    pub recipient: String,
    pub at: OffsetDateTime,
    pub detail: Option<String>,
}

impl DeliveryEvent {
    /// From the MTA's parsed event; `None` for a kind WeldBound has no use
    /// for (`Rejected` and `Failed` come from Cloudflare only).
    #[must_use]
    pub fn from_parsed(event: &ParsedSendingEvent) -> Option<Self> {
        let kind = match event.kind {
            DeliveryEventType::Delivered => DeliveryKind::Delivered,
            DeliveryEventType::Deferred => DeliveryKind::Deferred,
            DeliveryEventType::HardBounce => DeliveryKind::HardBounce,
            DeliveryEventType::SoftBounce => DeliveryKind::SoftBounce,
            DeliveryEventType::Complained => DeliveryKind::Complained,
            DeliveryEventType::Rejected | DeliveryEventType::Failed => return None,
        };
        let at = OffsetDateTime::from_unix_timestamp_nanos(i128::from(event.at_ms) * 1_000_000)
            .unwrap_or_else(|_| OffsetDateTime::now_utc());
        Some(Self {
            kind,
            recipient: event.recipient.trim().to_lowercase(),
            at,
            detail: event.detail.clone(),
        })
    }
}

/// `(workspace id, send id)` from a tag `bound.<workspace id>.<send id>`;
/// `None` for the `doi` and `test` tags and anything else.
#[must_use]
pub fn parse_tag(tag: &str) -> Option<(&str, &str)> {
    let rest = tag.strip_prefix("bound.")?;
    let (workspace_id, send_id) = rest.split_once('.')?;
    if workspace_id.is_empty() || send_id.is_empty() || matches!(send_id, "doi" | "test") {
        return None;
    }
    Some((workspace_id, send_id))
}

/// What applying one event changed, for the caller to announce.
#[derive(Debug, Clone, Default)]
pub struct Applied {
    /// The send exists (and the address matched).
    pub found: bool,
    /// The send's state changed (false for a repeat).
    pub changed: bool,
    /// Subscriptions a hard bounce cleaned: `bound_subscription.cleaned`.
    pub cleaned: Vec<bound_subscriptions::Model>,
    /// Subscriptions a complaint marked: `bound_subscription.complained`.
    pub complained: Vec<bound_subscriptions::Model>,
    /// The campaign the auto-pause stopped, with the reason:
    /// `bound_campaign.paused`.
    pub paused_campaign: Option<(String, String)>,
    /// The workspace was tightened to `restricted`.
    pub restricted: bool,
}

fn system_evidence(note: &str) -> Evidence {
    Evidence {
        source: Source::Api,
        source_id: None,
        consent_text: None,
        ip: None,
        user_agent: None,
        actor: Actor::System,
        note: Some(note.to_owned()),
    }
}

fn clip(detail: Option<&str>) -> Option<String> {
    detail.map(|text| text.chars().take(500).collect())
}

async fn bump(
    db: &sea_orm::DatabaseConnection,
    campaign_id: &str,
    deltas: &[(campaigns::Column, i32)],
) -> Result<(), DbErr> {
    let mut update = campaigns::Entity::update_many();
    for (column, delta) in deltas {
        let next = if *delta >= 0 {
            Expr::col(*column).add(*delta)
        } else {
            // Never below zero, in case an old event repeats.
            Expr::from(Func::greatest([
                Expr::col(*column).add(*delta),
                Expr::val(0),
            ]))
        };
        update = update.col_expr(*column, next);
    }
    update
        .filter(campaigns::Column::Id.eq(campaign_id))
        .exec(db)
        .await?;
    Ok(())
}

/// Applies one delivery event.
///
/// # Errors
/// A database failed (the caller retries the batch).
#[allow(
    clippy::too_many_lines,
    reason = "one arm per kind of delivery event, each with its own counters"
)]
pub async fn apply(
    db: &PgPool,
    master: &PgPool,
    workspace_id: &str,
    send_id: &str,
    event: &DeliveryEvent,
) -> Result<Applied, DbErr> {
    let conn = orm(db);
    let Some(send) = sends::Entity::find_by_id(send_id.to_owned())
        .one(&conn)
        .await?
    else {
        return Ok(Applied::default());
    };
    if send.email.trim().to_lowercase() != event.recipient {
        return Ok(Applied::default());
    }
    let mut applied = Applied {
        found: true,
        ..Applied::default()
    };
    let at = event.at;
    let detail = clip(event.detail.as_deref());
    let now = OffsetDateTime::now_utc();
    match event.kind {
        DeliveryKind::Delivered => {
            let moved = sends::Entity::update_many()
                .col_expr(sends::Column::Status, Expr::value("delivered"))
                .col_expr(sends::Column::DeliveredAt, Expr::value(at))
                .col_expr(sends::Column::UpdatedAt, Expr::value(now))
                .filter(sends::Column::Id.eq(send_id))
                .filter(sends::Column::Status.is_in([
                    "submitting",
                    "submitted",
                    "deferred",
                    "unknown",
                ]))
                .exec(&conn)
                .await?;
            if moved.rows_affected > 0 {
                applied.changed = true;
                bump(
                    &conn,
                    &send.campaign_id,
                    &[(campaigns::Column::DeliveredCount, 1)],
                )
                .await?;
            }
        }
        DeliveryKind::Deferred => {
            let moved = sends::Entity::update_many()
                .col_expr(sends::Column::Status, Expr::value("deferred"))
                .col_expr(sends::Column::UpdatedAt, Expr::value(now))
                .filter(sends::Column::Id.eq(send_id))
                .filter(sends::Column::Status.is_in(["submitting", "submitted"]))
                .exec(&conn)
                .await?;
            applied.changed = moved.rows_affected > 0;
        }
        DeliveryKind::HardBounce | DeliveryKind::SoftBounce => {
            let hard = event.kind == DeliveryKind::HardBounce;
            let kind = if hard { "hard" } else { "soft" };
            // A hard bounce replaces a soft one; nothing replaces a hard one;
            // a soft one never replaces a delivery.
            let mut moved = sends::Entity::update_many()
                .col_expr(sends::Column::Status, Expr::value("bounced"))
                .col_expr(sends::Column::BounceKind, Expr::value(kind))
                .col_expr(sends::Column::BouncedAt, Expr::value(at))
                .col_expr(sends::Column::Error, Expr::value(detail.clone()))
                .col_expr(sends::Column::UpdatedAt, Expr::value(now))
                .filter(sends::Column::Id.eq(send_id));
            moved = if hard {
                moved.filter(
                    sea_orm::Condition::any()
                        .add(sends::Column::Status.ne("bounced"))
                        .add(sends::Column::BounceKind.ne("hard"))
                        .add(sends::Column::BounceKind.is_null()),
                )
            } else {
                moved.filter(sends::Column::Status.is_in([
                    "submitting",
                    "submitted",
                    "deferred",
                    "unknown",
                ]))
            };
            let moved = moved.exec(&conn).await?;
            if moved.rows_affected > 0 {
                applied.changed = true;
                let mut deltas = Vec::new();
                match (send.status.as_str(), send.bounce_kind.as_deref()) {
                    ("delivered", _) => deltas.push((campaigns::Column::DeliveredCount, -1)),
                    ("bounced", Some("soft")) => {
                        deltas.push((campaigns::Column::SoftBouncedCount, -1));
                    }
                    _ => {}
                }
                deltas.push(if hard {
                    (campaigns::Column::BouncedCount, 1)
                } else {
                    (campaigns::Column::SoftBouncedCount, 1)
                });
                bump(&conn, &send.campaign_id, &deltas).await?;
                if hard {
                    let evidence = system_evidence("hard bounce");
                    applied.cleaned =
                        consent::mark(db, &send.person_id, Mark::Cleaned, &evidence).await?;
                }
            }
        }
        DeliveryKind::Complained => {
            let moved = sends::Entity::update_many()
                .col_expr(sends::Column::ComplainedAt, Expr::value(at))
                .col_expr(sends::Column::UpdatedAt, Expr::value(now))
                .filter(sends::Column::Id.eq(send_id))
                .filter(sends::Column::ComplainedAt.is_null())
                .exec(&conn)
                .await?;
            if moved.rows_affected > 0 {
                applied.changed = true;
                bump(
                    &conn,
                    &send.campaign_id,
                    &[(campaigns::Column::ComplainedCount, 1)],
                )
                .await?;
                let evidence = system_evidence("complaint");
                applied.complained =
                    consent::mark(db, &send.person_id, Mark::Complained, &evidence).await?;
            }
        }
    }
    if applied.changed && event.kind != DeliveryKind::Deferred {
        applied.paused_campaign = auto_pause(&conn, &send.campaign_id, now).await?;
        if matches!(
            event.kind,
            DeliveryKind::HardBounce | DeliveryKind::Complained
        ) {
            applied.restricted = check_workspace_health(db, master, workspace_id, now).await?;
        }
    }
    Ok(applied)
}

/// Pauses a `sending` campaign whose counters crossed the auto-pause
/// thresholds. Returns `(campaign id, reason)` when it paused it.
///
/// # Errors
/// The tenant database failed.
pub async fn auto_pause(
    conn: &sea_orm::DatabaseConnection,
    campaign_id: &str,
    now: OffsetDateTime,
) -> Result<Option<(String, String)>, DbErr> {
    let Some(campaign) = campaigns::Entity::find_by_id(campaign_id.to_owned())
        .one(conn)
        .await?
    else {
        return Ok(None);
    };
    if campaign.status != "sending" {
        return Ok(None);
    }
    let Some(reason) = policy::auto_pause_reason(
        i64::from(campaign.delivered_count),
        i64::from(campaign.bounced_count),
        i64::from(campaign.complained_count),
        campaign.resume_count,
    ) else {
        return Ok(None);
    };
    let paused = campaigns::Entity::update_many()
        .col_expr(campaigns::Column::Status, Expr::value("paused"))
        .col_expr(campaigns::Column::PausedAt, Expr::value(now))
        .col_expr(campaigns::Column::PauseReason, Expr::value(reason.clone()))
        .col_expr(campaigns::Column::UpdatedAt, Expr::value(now))
        .filter(campaigns::Column::Id.eq(campaign_id))
        .filter(campaigns::Column::Status.eq("sending"))
        .exec(conn)
        .await?;
    Ok((paused.rows_affected > 0).then(|| (campaign_id.to_owned(), reason)))
}

/// Tightens the workspace to `restricted` (and asks staff for a review) when
/// its last 30 days of campaigns have hard bounces above 3% or complaints
/// above 0.1%. Returns whether it changed the tier.
///
/// # Errors
/// A database failed.
pub async fn check_workspace_health(
    tenant: &PgPool,
    master: &PgPool,
    workspace_id: &str,
    now: OffsetDateTime,
) -> Result<bool, DbErr> {
    let since = now - Duration::days(30);
    let rows: Vec<(i32, i32, i32)> = campaigns::Entity::find()
        .select_only()
        .columns([
            campaigns::Column::SubmittedCount,
            campaigns::Column::BouncedCount,
            campaigns::Column::ComplainedCount,
        ])
        .filter(campaigns::Column::StartedAt.gte(since))
        .into_tuple()
        .all(&orm(tenant))
        .await?;
    let (submitted, bounced, complained) = rows.iter().fold((0_i64, 0_i64, 0_i64), |sum, row| {
        (
            sum.0 + i64::from(row.0),
            sum.1 + i64::from(row.1),
            sum.2 + i64::from(row.2),
        )
    });
    if !policy::exceeds_restriction(submitted, bounced, complained) {
        return Ok(false);
    }
    let note = format!(
        "Restricted automatically: {bounced} hard bounces and {complained} complaints in {submitted} emails over 30 days"
    );
    policy::restrict(master, workspace_id, &note).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tags_name_the_workspace_and_the_send() {
        assert_eq!(parse_tag("bound.ws_1.bsnd_9"), Some(("ws_1", "bsnd_9")));
        assert_eq!(parse_tag("bound.ws_1.doi"), None);
        assert_eq!(parse_tag("bound.ws_1.test"), None);
        assert_eq!(parse_tag("other.ws_1.bsnd_9"), None);
        assert_eq!(parse_tag("bound.ws_1"), None);
    }

    #[test]
    fn events_are_read_from_the_mta_shape() {
        let parsed = ParsedSendingEvent {
            kind: DeliveryEventType::HardBounce,
            sender: "news@acme.eu".to_owned(),
            recipient: " A@Example.com ".to_owned(),
            at_ms: 1_800_000_000_000,
            detail: Some("550 5.1.1 no such user".to_owned()),
            tag: Some("bound.ws_1.bsnd_9".to_owned()),
        };
        let event = DeliveryEvent::from_parsed(&parsed).expect("an event");
        assert_eq!(event.kind, DeliveryKind::HardBounce);
        assert_eq!(event.recipient, "a@example.com");
        assert_eq!(event.at.unix_timestamp(), 1_800_000_000);
        let rejected = ParsedSendingEvent {
            kind: DeliveryEventType::Rejected,
            ..parsed
        };
        assert!(DeliveryEvent::from_parsed(&rejected).is_none());
    }

    #[test]
    fn long_details_are_clipped() {
        assert_eq!(clip(Some(&"x".repeat(900))).map(|d| d.len()), Some(500));
        assert_eq!(clip(None), None);
    }
}
