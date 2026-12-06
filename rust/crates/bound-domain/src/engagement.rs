//! Opens and clicks, recorded in the request (there is no engagement queue):
//! one `bound_events` row, the send's and the campaign's counters, the link's
//! totals and the subscription's `last_opened_at` / `last_clicked_at`.
//!
//! Machine traffic is told apart. Security scanners and link checkers fetch
//! every link in a message, usually within moments of delivery, and mail
//! privacy proxies (Apple Mail Privacy Protection, Google's and Yahoo's image
//! proxies) fetch the open pixel without a person looking. So:
//!
//! - a click within [`MACHINE_CLICK_SECONDS`] of delivery (of submission when
//!   the delivery is not known yet), or from a known scanner user agent, is
//!   `machine`: it adds to the campaign's `machine_click_total` only;
//! - an open from a scanner user agent is `machine` and counts nowhere;
//! - an open from a privacy proxy is `machine` too, but still counts, because
//!   the proxy is the only signal there will ever be.
//!
//! The raw address is never stored: `ip_hash` is the SHA-256 of
//! `<workspace id>|<ip>`.

use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveModelTrait, ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, ExprTrait, PaginatorTrait,
    QueryFilter,
};
use sha2::{Digest, Sha256};
use time::OffsetDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::generate_id;
use weldsuite_schema::tenant::{
    bound_campaigns, bound_events, bound_links, bound_sends, bound_subscriptions,
};

/// A click this soon after delivery is a scanner, not a reader.
pub const MACHINE_CLICK_SECONDS: i64 = 2;

/// Who is behind a request, judged by its user agent.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Traffic {
    Human,
    /// A mail privacy proxy: it opens for the reader.
    Proxy,
    /// A security scanner, link checker or crawler.
    Scanner,
}

const SCANNERS: &[&str] = &[
    "barracuda",
    "mimecast",
    "proofpoint",
    "safelinks",
    "symantec",
    "trendmicro",
    "trend micro",
    "forcepoint",
    "fireeye",
    "sophos",
    "kaspersky",
    "avast",
    "cloudmark",
    "zscaler",
    "ironport",
    "mailscanner",
    "urlscan",
    "linkcheck",
    "microsoft office",
    "ms-office",
    "python-requests",
    "python-urllib",
    "go-http-client",
    "libwww",
    "okhttp",
    "curl/",
    "wget/",
    "java/",
    "headlesschrome",
    "phantomjs",
    "bot",
    "spider",
    "crawler",
    "preview",
];

const PROXIES: &[&str] = &["googleimageproxy", "yahoomailproxy", "ggpht.com"];

/// Classifies a user agent. A missing one is treated as a scanner: real mail
/// clients and browsers always send one.
#[must_use]
pub fn classify_agent(user_agent: Option<&str>) -> Traffic {
    let Some(agent) = user_agent.map(str::trim).filter(|agent| !agent.is_empty()) else {
        return Traffic::Scanner;
    };
    let lower = agent.to_ascii_lowercase();
    if PROXIES.iter().any(|needle| lower.contains(needle)) {
        return Traffic::Proxy;
    }
    // Apple Mail Privacy Protection fetches through a WebKit without
    // "Safari" or "Version/": a browser always has one of them.
    if lower.contains("macintosh")
        && lower.contains("applewebkit")
        && !lower.contains("safari")
        && !lower.contains("version/")
        && !lower.contains("chrome")
    {
        return Traffic::Proxy;
    }
    if SCANNERS.iter().any(|needle| lower.contains(needle)) {
        return Traffic::Scanner;
    }
    Traffic::Human
}

/// Whether a click is a machine's: a scanner's user agent, or too soon after
/// `delivered` (the delivery, else the submission).
#[must_use]
pub fn is_machine_click(
    user_agent: Option<&str>,
    delivered: Option<OffsetDateTime>,
    now: OffsetDateTime,
) -> bool {
    if classify_agent(user_agent) == Traffic::Scanner {
        return true;
    }
    delivered.is_some_and(|at| (now - at).whole_seconds() < MACHINE_CLICK_SECONDS)
}

/// `sha256("<workspace id>|<ip>")` as hex; `None` without an address.
#[must_use]
pub fn hash_ip(workspace_id: &str, ip: Option<&str>) -> Option<String> {
    let ip = ip.map(str::trim).filter(|ip| !ip.is_empty())?;
    Some(hex::encode(Sha256::digest(
        format!("{workspace_id}|{ip}").as_bytes(),
    )))
}

fn clip(user_agent: Option<&str>) -> Option<String> {
    user_agent
        .map(|agent| agent.chars().take(512).collect::<String>())
        .filter(|agent| !agent.is_empty())
}

/// What was recorded.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Recorded {
    pub campaign_id: String,
    pub person_id: String,
    /// Written as a machine event.
    pub machine: bool,
}

/// The link a click token points at.
#[derive(Debug, Clone, PartialEq)]
pub struct LinkTarget {
    pub campaign_id: String,
    pub url: String,
    /// The campaign's `utm` column, for `append_utm`.
    pub utm: Option<serde_json::Value>,
}

/// The URL of link `idx` of the campaign `send_id` belongs to. `None` for an
/// unknown send or link.
///
/// # Errors
/// On a database error.
pub async fn find_link(db: &PgPool, send_id: &str, idx: i32) -> Result<Option<LinkTarget>, DbErr> {
    let conn = orm(db);
    let Some(send) = bound_sends::Entity::find_by_id(send_id).one(&conn).await? else {
        return Ok(None);
    };
    let Some(link) = bound_links::Entity::find()
        .filter(bound_links::Column::CampaignId.eq(&send.campaign_id))
        .filter(bound_links::Column::Idx.eq(idx))
        .one(&conn)
        .await?
    else {
        return Ok(None);
    };
    let campaign = bound_campaigns::Entity::find_by_id(&send.campaign_id)
        .one(&conn)
        .await?;
    Ok(Some(LinkTarget {
        campaign_id: send.campaign_id,
        url: link.url,
        utm: campaign.and_then(|campaign| campaign.utm),
    }))
}

/// Counts the send's first open: the send, the campaign and the
/// subscription. Races between two requests are settled by the
/// `first_opened_at IS NULL` guard: only one of them is "first".
async fn bump_open(
    conn: &sea_orm::DatabaseConnection,
    send: &bound_sends::Model,
    now: OffsetDateTime,
) -> Result<(), DbErr> {
    let first = bound_sends::Entity::update_many()
        .col_expr(bound_sends::Column::FirstOpenedAt, Expr::value(now))
        .filter(bound_sends::Column::Id.eq(&send.id))
        .filter(bound_sends::Column::FirstOpenedAt.is_null())
        .exec(conn)
        .await?
        .rows_affected
        == 1;
    bound_campaigns::Entity::update_many()
        .col_expr(
            bound_campaigns::Column::OpenTotal,
            Expr::col(bound_campaigns::Column::OpenTotal).add(1),
        )
        .filter(bound_campaigns::Column::Id.eq(&send.campaign_id))
        .exec(conn)
        .await?;
    if first {
        bound_campaigns::Entity::update_many()
            .col_expr(
                bound_campaigns::Column::OpenedCount,
                Expr::col(bound_campaigns::Column::OpenedCount).add(1),
            )
            .filter(bound_campaigns::Column::Id.eq(&send.campaign_id))
            .exec(conn)
            .await?;
    }
    bound_sends::Entity::update_many()
        .col_expr(
            bound_sends::Column::OpenCount,
            Expr::col(bound_sends::Column::OpenCount).add(1),
        )
        .filter(bound_sends::Column::Id.eq(&send.id))
        .exec(conn)
        .await?;
    touch_subscription(conn, send, now, false).await
}

async fn touch_subscription(
    conn: &sea_orm::DatabaseConnection,
    send: &bound_sends::Model,
    now: OffsetDateTime,
    clicked: bool,
) -> Result<(), DbErr> {
    let column = if clicked {
        bound_subscriptions::Column::LastClickedAt
    } else {
        bound_subscriptions::Column::LastOpenedAt
    };
    bound_subscriptions::Entity::update_many()
        .col_expr(column, Expr::value(now))
        .filter(bound_subscriptions::Column::Id.eq(&send.subscription_id))
        .exec(conn)
        .await?;
    Ok(())
}

#[allow(clippy::too_many_arguments, reason = "one event row")]
async fn insert_event(
    conn: &sea_orm::DatabaseConnection,
    workspace_id: &str,
    send: &bound_sends::Model,
    kind: &str,
    link_idx: Option<i32>,
    machine: bool,
    ip: Option<&str>,
    user_agent: Option<&str>,
    now: OffsetDateTime,
) -> Result<(), DbErr> {
    bound_events::ActiveModel {
        id: Set(generate_id("bevt")),
        campaign_id: Set(send.campaign_id.clone()),
        send_id: Set(send.id.clone()),
        person_id: Set(send.person_id.clone()),
        kind: Set(kind.to_owned()),
        link_idx: Set(link_idx),
        machine: Set(machine),
        ip_hash: Set(hash_ip(workspace_id, ip)),
        user_agent: Set(clip(user_agent)),
        created_at: Set(now),
    }
    .insert(conn)
    .await?;
    Ok(())
}

/// Records an open of the send. `None` for an unknown send.
///
/// # Errors
/// On a database error.
pub async fn record_open(
    db: &PgPool,
    workspace_id: &str,
    send_id: &str,
    ip: Option<&str>,
    user_agent: Option<&str>,
) -> Result<Option<Recorded>, DbErr> {
    let conn = orm(db);
    let Some(send) = bound_sends::Entity::find_by_id(send_id).one(&conn).await? else {
        return Ok(None);
    };
    let now = OffsetDateTime::now_utc();
    let traffic = classify_agent(user_agent);
    let machine = traffic != Traffic::Human;
    insert_event(
        &conn,
        workspace_id,
        &send,
        "open",
        None,
        machine,
        ip,
        user_agent,
        now,
    )
    .await?;
    if traffic != Traffic::Scanner {
        bump_open(&conn, &send, now).await?;
    }
    Ok(Some(Recorded {
        campaign_id: send.campaign_id,
        person_id: send.person_id,
        machine,
    }))
}

/// Records a click on link `idx` of the send. `None` for an unknown send.
/// A human click also counts as the open the pixel may have missed.
///
/// # Errors
/// On a database error.
pub async fn record_click(
    db: &PgPool,
    workspace_id: &str,
    send_id: &str,
    idx: i32,
    ip: Option<&str>,
    user_agent: Option<&str>,
) -> Result<Option<Recorded>, DbErr> {
    let conn = orm(db);
    let Some(send) = bound_sends::Entity::find_by_id(send_id).one(&conn).await? else {
        return Ok(None);
    };
    let now = OffsetDateTime::now_utc();
    let machine = is_machine_click(user_agent, send.delivered_at.or(send.submitted_at), now);
    insert_event(
        &conn,
        workspace_id,
        &send,
        "click",
        Some(idx),
        machine,
        ip,
        user_agent,
        now,
    )
    .await?;
    let recorded = Recorded {
        campaign_id: send.campaign_id.clone(),
        person_id: send.person_id.clone(),
        machine,
    };
    if machine {
        bound_campaigns::Entity::update_many()
            .col_expr(
                bound_campaigns::Column::MachineClickTotal,
                Expr::col(bound_campaigns::Column::MachineClickTotal).add(1),
            )
            .filter(bound_campaigns::Column::Id.eq(&send.campaign_id))
            .exec(&conn)
            .await?;
        return Ok(Some(recorded));
    }
    // Is this the send's first human click on this link? The event just
    // written is one of them.
    let on_link = bound_events::Entity::find()
        .filter(bound_events::Column::SendId.eq(&send.id))
        .filter(bound_events::Column::Kind.eq("click"))
        .filter(bound_events::Column::LinkIdx.eq(idx))
        .filter(bound_events::Column::Machine.eq(false))
        .count(&conn)
        .await?;
    let first_click = bound_sends::Entity::update_many()
        .col_expr(bound_sends::Column::FirstClickedAt, Expr::value(now))
        .filter(bound_sends::Column::Id.eq(&send.id))
        .filter(bound_sends::Column::FirstClickedAt.is_null())
        .exec(&conn)
        .await?
        .rows_affected
        == 1;
    bound_sends::Entity::update_many()
        .col_expr(
            bound_sends::Column::ClickCount,
            Expr::col(bound_sends::Column::ClickCount).add(1),
        )
        .filter(bound_sends::Column::Id.eq(&send.id))
        .exec(&conn)
        .await?;
    bound_campaigns::Entity::update_many()
        .col_expr(
            bound_campaigns::Column::ClickTotal,
            Expr::col(bound_campaigns::Column::ClickTotal).add(1),
        )
        .filter(bound_campaigns::Column::Id.eq(&send.campaign_id))
        .exec(&conn)
        .await?;
    if first_click {
        bound_campaigns::Entity::update_many()
            .col_expr(
                bound_campaigns::Column::ClickedCount,
                Expr::col(bound_campaigns::Column::ClickedCount).add(1),
            )
            .filter(bound_campaigns::Column::Id.eq(&send.campaign_id))
            .exec(&conn)
            .await?;
    }
    let mut link = bound_links::Entity::update_many()
        .col_expr(
            bound_links::Column::ClickTotal,
            Expr::col(bound_links::Column::ClickTotal).add(1),
        )
        .filter(bound_links::Column::CampaignId.eq(&send.campaign_id))
        .filter(bound_links::Column::Idx.eq(idx));
    if on_link <= 1 {
        link = link.col_expr(
            bound_links::Column::ClickUnique,
            Expr::col(bound_links::Column::ClickUnique).add(1),
        );
    }
    link.exec(&conn).await?;
    if send.first_opened_at.is_none() {
        bump_open(&conn, &send, now).await?;
    }
    touch_subscription(&conn, &send, now, true).await?;
    Ok(Some(recorded))
}

/// Marks the send unsubscribed and counts it on the campaign, once.
///
/// # Errors
/// On a database error.
pub async fn note_unsubscribed(db: &PgPool, send_id: &str) -> Result<(), DbErr> {
    let conn = orm(db);
    let now = OffsetDateTime::now_utc();
    let Some(send) = bound_sends::Entity::find_by_id(send_id).one(&conn).await? else {
        return Ok(());
    };
    let first = bound_sends::Entity::update_many()
        .col_expr(bound_sends::Column::UnsubscribedAt, Expr::value(now))
        .filter(bound_sends::Column::Id.eq(&send.id))
        .filter(bound_sends::Column::UnsubscribedAt.is_null())
        .exec(&conn)
        .await?
        .rows_affected
        == 1;
    if first {
        bound_campaigns::Entity::update_many()
            .col_expr(
                bound_campaigns::Column::UnsubscribedCount,
                Expr::col(bound_campaigns::Column::UnsubscribedCount).add(1),
            )
            .filter(bound_campaigns::Column::Id.eq(&send.campaign_id))
            .exec(&conn)
            .await?;
    }
    Ok(())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;

    const SAFARI: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
    const MPP: &str =
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";

    #[test]
    fn classifies_agents() {
        assert_eq!(classify_agent(Some(SAFARI)), Traffic::Human);
        assert_eq!(classify_agent(Some(MPP)), Traffic::Proxy);
        assert_eq!(
            classify_agent(Some(
                "Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)"
            )),
            Traffic::Proxy
        );
        assert_eq!(
            classify_agent(Some("Mozilla/5.0 Barracuda Sentinel")),
            Traffic::Scanner
        );
        assert_eq!(classify_agent(Some("curl/8.4.0")), Traffic::Scanner);
        assert_eq!(classify_agent(None), Traffic::Scanner);
        assert_eq!(classify_agent(Some("  ")), Traffic::Scanner);
    }

    #[test]
    fn a_click_right_after_delivery_is_a_machine() {
        let now = OffsetDateTime::now_utc();
        let soon = now - time::Duration::milliseconds(800);
        let later = now - time::Duration::seconds(30);
        assert!(is_machine_click(Some(SAFARI), Some(soon), now));
        assert!(!is_machine_click(Some(SAFARI), Some(later), now));
        assert!(!is_machine_click(Some(SAFARI), None, now));
        assert!(is_machine_click(Some("curl/8"), Some(later), now));
    }

    #[test]
    fn hashes_the_address_per_workspace() {
        let a = hash_ip("ws_1", Some("203.0.113.9")).unwrap();
        assert_eq!(a.len(), 64);
        assert_ne!(a, hash_ip("ws_2", Some("203.0.113.9")).unwrap());
        assert!(!a.contains("203"));
        assert_eq!(hash_ip("ws_1", None), None);
        assert_eq!(hash_ip("ws_1", Some(" ")), None);
    }
}
