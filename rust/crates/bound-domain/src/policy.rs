//! WeldBound's sending policy (ADR BOUND-003): one master row per workspace
//! (`bound_sending_policies`) with a tier, the day's count and the staff's
//! notes. The tiers' daily limits, the promotion after good campaigns, the
//! restriction on bad 30-day results and the campaign auto-pause are plain
//! functions here, so they are tested without a database.

use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, ExprTrait as _, QueryFilter};
use time::{Date, OffsetDateTime};
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::generate_id;
use weldsuite_schema::master::bound_sending_policies as policies;

use crate::text::{Locale, Msg};

/// Recipients a day in the `new` tier.
pub const NEW_DAILY_LIMIT: i64 = 500;
/// Recipients a day in the `standard` tier.
pub const STANDARD_DAILY_LIMIT: i64 = 20_000;
/// Recipients a day in the `restricted` tier.
pub const RESTRICTED_DAILY_LIMIT: i64 = 100;

/// Good campaigns it takes to leave `new`.
pub const PROMOTION_CAMPAIGNS: i32 = 3;
/// A campaign counts towards the promotion from this many recipients.
pub const PROMOTION_MIN_RECIPIENTS: i64 = 100;
/// Hard bounces (share of recipients) a good campaign stays under.
pub const GOOD_HARD_BOUNCE_RATE: f64 = 0.02;
/// Complaints (share of recipients) a good campaign stays under.
pub const GOOD_COMPLAINT_RATE: f64 = 0.001;

/// A campaign is checked for an auto-pause from this many deliveries.
pub const PAUSE_MIN_DELIVERED: i64 = 500;
/// Hard bounces above this share pause a campaign.
pub const PAUSE_HARD_BOUNCE_RATE: f64 = 0.05;
/// Complaints above this share pause a campaign.
pub const PAUSE_COMPLAINT_RATE: f64 = 0.003;

/// The 30-day restriction needs at least this many submissions, so a few
/// early bounces on a tiny send do not restrict a workspace.
pub const RESTRICT_MIN_SUBMITTED: i64 = 100;
/// Hard bounces above this share of the last 30 days restrict the workspace.
pub const RESTRICT_HARD_BOUNCE_RATE: f64 = 0.03;
/// Complaints above this share of the last 30 days restrict the workspace.
pub const RESTRICT_COMPLAINT_RATE: f64 = 0.001;

/// What a member may resume an auto-paused campaign: once.
pub const MEMBER_RESUMES: i32 = 1;

/// The `pause_reason` of a campaign the policy paused. The rest is a stable
/// code and its argument (`auto:hardBounceRate:5.3`), never text: the reader's
/// language comes from [`reason_text`].
pub const AUTO_PAUSE_PREFIX: &str = "auto:";
/// `pause_reason` of a campaign a member paused.
pub const MANUAL_PAUSE: &str = "manual";
/// `pause_reason` of a campaign paused because the month's allowance ran out.
pub const QUOTA_PAUSE: &str = "quota";
/// `pause_reason` of a campaign paused because the allowance ran out and the
/// wallet can't pay for more.
pub const CREDITS_PAUSE: &str = "credits";
/// `pause_reason` of a campaign whose sender's domain stopped being ready
/// for campaigns (deleted, unverified or no longer enabled) before it went.
pub const SENDER_PAUSE: &str = "sender";
/// The start of the `pause_reason` of a campaign that failed
/// (`error:noSender`).
pub const FAILURE_PREFIX: &str = "error:";
/// A failed campaign without a rendered message.
pub const FAILURE_NO_MESSAGE: &str = "error:noMessage";
/// A failed campaign without a sender address.
pub const FAILURE_NO_SENDER: &str = "error:noSender";

/// The failure reason for a message that cannot be personalised; `detail` is
/// the template engine's own (English) text.
#[must_use]
pub fn failure_personalize(detail: &str) -> String {
    format!("{FAILURE_PREFIX}personalize:{detail}")
}

/// The failure reason for an audience that can no longer be built (a list
/// deleted, a rule that no longer holds); `detail` is the audience's own
/// (English) text.
#[must_use]
pub fn failure_audience(detail: &str) -> String {
    format!("{FAILURE_PREFIX}audience:{detail}")
}

/// A stored `pause_reason` (a code from this module) in the reader's language.
/// Anything not recognised (staff's words, a reason from before the codes) is
/// returned as stored.
#[must_use]
pub fn reason_text(locale: Locale, stored: &str) -> String {
    let message = if stored == MANUAL_PAUSE {
        Msg::new("pause.manual")
    } else if stored == QUOTA_PAUSE {
        Msg::new("pause.quota")
    } else if stored == CREDITS_PAUSE {
        Msg::new("pause.credits")
    } else if stored == SENDER_PAUSE {
        Msg::new("pause.sender")
    } else if let Some(auto) = stored.strip_prefix(AUTO_PAUSE_PREFIX) {
        match auto.split_once(':') {
            Some(("hardBounceRate", rate)) => Msg::new("pause.autoHardBounce").arg("rate", &rate),
            Some(("complaintRate", rate)) => Msg::new("pause.autoComplaint").arg("rate", &rate),
            _ => return stored.to_owned(),
        }
    } else if let Some(failure) = stored.strip_prefix(FAILURE_PREFIX) {
        match failure {
            "noMessage" => Msg::new("failure.noMessage"),
            "noSender" => Msg::new("failure.noSender"),
            other => {
                if let Some(detail) = other.strip_prefix("personalize:") {
                    Msg::new("failure.personalize").arg("detail", &detail)
                } else if let Some(detail) = other.strip_prefix("audience:") {
                    Msg::new("failure.audience").arg("detail", &detail)
                } else {
                    return stored.to_owned();
                }
            }
        }
    } else {
        return stored.to_owned();
    };
    message.render(locale)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tier {
    New,
    Standard,
    Trusted,
    Restricted,
    Suspended,
}

impl Tier {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::New => "new",
            Self::Standard => "standard",
            Self::Trusted => "trusted",
            Self::Restricted => "restricted",
            Self::Suspended => "suspended",
        }
    }

    /// `None` for a name that is not a tier.
    #[must_use]
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "new" => Some(Self::New),
            "standard" => Some(Self::Standard),
            "trusted" => Some(Self::Trusted),
            "restricted" => Some(Self::Restricted),
            "suspended" => Some(Self::Suspended),
            _ => None,
        }
    }

    /// A stored name, with anything unknown treated as the strictest sending
    /// tier that still sends (`restricted`): a typo never grants volume.
    #[must_use]
    pub fn of_row(name: &str) -> Self {
        Self::parse(name).unwrap_or(Self::Restricted)
    }
}

/// Recipients a day: the override when there is one, else the tier's limit;
/// `None` is no daily cap (`trusted`, bounded by the pool).
#[must_use]
pub fn daily_limit(tier: Tier, override_limit: Option<i32>) -> Option<i64> {
    if let Some(limit) = override_limit {
        return Some(i64::from(Ord::max(limit, 0)));
    }
    match tier {
        Tier::New => Some(NEW_DAILY_LIMIT),
        Tier::Standard => Some(STANDARD_DAILY_LIMIT),
        Tier::Trusted => None,
        Tier::Restricted => Some(RESTRICTED_DAILY_LIMIT),
        Tier::Suspended => Some(0),
    }
}

/// A suspended workspace sends nothing whatever its override says.
#[must_use]
pub fn effective_daily_limit(tier: Tier, override_limit: Option<i32>) -> Option<i64> {
    if tier == Tier::Suspended {
        return Some(0);
    }
    daily_limit(tier, override_limit)
}

/// What is left of today's limit; `None` is unlimited. The count of another
/// day does not count.
#[must_use]
pub fn remaining_today(row: &policies::Model, today: Date) -> Option<i64> {
    let limit = effective_daily_limit(Tier::of_row(&row.tier), row.daily_limit_override)?;
    let sent = if row.sent_day == Some(today) {
        i64::from(row.sent_today)
    } else {
        0
    };
    Some(Ord::max(limit - sent, 0))
}

#[allow(clippy::cast_precision_loss, reason = "counts are far below 2^52")]
fn rate(part: i64, whole: i64) -> f64 {
    if whole <= 0 {
        0.0
    } else {
        part as f64 / whole as f64
    }
}

/// Why a campaign should pause itself, from its counters: after 500
/// deliveries, hard bounces above 5% (of delivered plus bounced) or
/// complaints above 0.3% (of delivered). Every resume (`resumes`) moves the
/// next check back by another 500 deliveries, so a resumed campaign is not
/// paused again at once by the same numbers.
#[must_use]
pub fn auto_pause_reason(
    delivered: i64,
    hard_bounced: i64,
    complained: i64,
    resumes: i32,
) -> Option<String> {
    if delivered < PAUSE_MIN_DELIVERED * (i64::from(Ord::max(resumes, 0)) + 1) {
        return None;
    }
    let bounce = rate(hard_bounced, delivered + hard_bounced);
    if bounce > PAUSE_HARD_BOUNCE_RATE {
        return Some(format!(
            "{AUTO_PAUSE_PREFIX}hardBounceRate:{:.1}",
            bounce * 100.0
        ));
    }
    let complaint = rate(complained, delivered);
    if complaint > PAUSE_COMPLAINT_RATE {
        return Some(format!(
            "{AUTO_PAUSE_PREFIX}complaintRate:{:.2}",
            complaint * 100.0
        ));
    }
    None
}

/// Whether a finished campaign counts towards leaving `new`.
#[must_use]
pub fn is_good_campaign(recipients: i64, hard_bounced: i64, complained: i64) -> bool {
    recipients >= PROMOTION_MIN_RECIPIENTS
        && rate(hard_bounced, recipients) < GOOD_HARD_BOUNCE_RATE
        && rate(complained, recipients) < GOOD_COMPLAINT_RATE
}

/// Whether the last 30 days' results restrict the workspace.
#[must_use]
pub fn exceeds_restriction(submitted: i64, hard_bounced: i64, complained: i64) -> bool {
    submitted >= RESTRICT_MIN_SUBMITTED
        && (rate(hard_bounced, submitted) > RESTRICT_HARD_BOUNCE_RATE
            || rate(complained, submitted) > RESTRICT_COMPLAINT_RATE)
}

/// Whether a `pause_reason` is the policy's.
#[must_use]
pub fn is_auto_pause(reason: Option<&str>) -> bool {
    reason.is_some_and(|reason| reason.starts_with(AUTO_PAUSE_PREFIX))
}

/// The workspace's policy row, made on first use (tier `new`).
///
/// # Errors
/// The master database failed.
pub async fn load(master: &PgPool, workspace_id: &str) -> Result<policies::Model, DbErr> {
    let db = orm(master);
    let find = || {
        policies::Entity::find()
            .filter(policies::Column::WorkspaceId.eq(workspace_id))
            .one(&db)
    };
    if let Some(row) = find().await? {
        return Ok(row);
    }
    let now = OffsetDateTime::now_utc();
    policies::Entity::insert(policies::ActiveModel {
        id: Set(generate_id("bpol")),
        workspace_id: Set(workspace_id.to_owned()),
        tier: Set(Tier::New.as_str().to_owned()),
        good_campaigns: Set(0),
        sent_today: Set(0),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    })
    .on_conflict(OnConflict::new().do_nothing().to_owned())
    .exec_without_returning(&db)
    .await?;
    find()
        .await?
        .ok_or_else(|| DbErr::RecordNotFound("the sending policy was not created".to_owned()))
}

/// Counts `count` recipients against today's limit; a new day starts at
/// `count`. One statement, so two workers never lose a count.
///
/// # Errors
/// The master database failed.
pub async fn record_sent(
    master: &PgPool,
    workspace_id: &str,
    count: i64,
    today: Date,
) -> Result<(), DbErr> {
    let count = i32::try_from(count).unwrap_or(i32::MAX);
    policies::Entity::update_many()
        .col_expr(
            policies::Column::SentToday,
            Expr::case(
                Expr::col(policies::Column::SentDay).eq(today),
                Expr::col(policies::Column::SentToday).add(count),
            )
            .finally(count)
            .into(),
        )
        .col_expr(policies::Column::SentDay, Expr::value(today))
        .col_expr(
            policies::Column::UpdatedAt,
            Expr::value(OffsetDateTime::now_utc()),
        )
        .filter(policies::Column::WorkspaceId.eq(workspace_id))
        .exec(&orm(master))
        .await?;
    Ok(())
}

/// A finished campaign's bookkeeping: a good one counts towards the
/// promotion, and the third takes a `new` workspace to `standard`. Returns
/// the tier after.
///
/// # Errors
/// The master database failed.
pub async fn campaign_finished(
    master: &PgPool,
    workspace_id: &str,
    recipients: i64,
    hard_bounced: i64,
    complained: i64,
) -> Result<Tier, DbErr> {
    let row = load(master, workspace_id).await?;
    let tier = Tier::of_row(&row.tier);
    if !is_good_campaign(recipients, hard_bounced, complained) {
        return Ok(tier);
    }
    let db = orm(master);
    let now = OffsetDateTime::now_utc();
    policies::Entity::update_many()
        .col_expr(
            policies::Column::GoodCampaigns,
            Expr::col(policies::Column::GoodCampaigns).add(1),
        )
        .col_expr(policies::Column::UpdatedAt, Expr::value(now))
        .filter(policies::Column::WorkspaceId.eq(workspace_id))
        .exec(&db)
        .await?;
    if tier != Tier::New {
        return Ok(tier);
    }
    let promoted = policies::Entity::update_many()
        .col_expr(
            policies::Column::Tier,
            Expr::value(Tier::Standard.as_str().to_owned()),
        )
        .filter(policies::Column::WorkspaceId.eq(workspace_id))
        .filter(policies::Column::Tier.eq(Tier::New.as_str()))
        .filter(policies::Column::GoodCampaigns.gte(PROMOTION_CAMPAIGNS))
        .exec(&db)
        .await?;
    Ok(if promoted.rows_affected > 0 {
        Tier::Standard
    } else {
        tier
    })
}

/// Tightens a workspace to `restricted` and asks staff for a review. Never
/// loosens: a `restricted` or `suspended` workspace is left as it is.
/// Returns whether the tier changed.
///
/// # Errors
/// The master database failed.
pub async fn restrict(master: &PgPool, workspace_id: &str, note: &str) -> Result<bool, DbErr> {
    load(master, workspace_id).await?;
    let now = OffsetDateTime::now_utc();
    let result = policies::Entity::update_many()
        .col_expr(
            policies::Column::Tier,
            Expr::value(Tier::Restricted.as_str().to_owned()),
        )
        .col_expr(policies::Column::ReviewRequestedAt, Expr::value(now))
        .col_expr(policies::Column::Note, Expr::value(note.to_owned()))
        .col_expr(policies::Column::UpdatedAt, Expr::value(now))
        .filter(policies::Column::WorkspaceId.eq(workspace_id))
        .filter(policies::Column::Tier.is_in([
            Tier::New.as_str(),
            Tier::Standard.as_str(),
            Tier::Trusted.as_str(),
        ]))
        .exec(&orm(master))
        .await?;
    Ok(result.rows_affected > 0)
}

/// What staff change (`weldsuite admin bound policy`).
#[derive(Debug, Clone, Default)]
pub struct StaffChange {
    pub tier: Option<Tier>,
    /// `Some(None)` removes the override.
    pub daily_limit_override: Option<Option<i32>>,
    pub note: Option<String>,
    pub reviewed_by: String,
}

/// Applies a staff change and marks the review done.
///
/// # Errors
/// The master database failed.
pub async fn staff_update(
    master: &PgPool,
    workspace_id: &str,
    change: &StaffChange,
) -> Result<policies::Model, DbErr> {
    load(master, workspace_id).await?;
    let now = OffsetDateTime::now_utc();
    let mut update = policies::Entity::update_many()
        .col_expr(policies::Column::UpdatedAt, Expr::value(now))
        .col_expr(policies::Column::ReviewedAt, Expr::value(now))
        .col_expr(
            policies::Column::ReviewedBy,
            Expr::value(change.reviewed_by.clone()),
        );
    if let Some(tier) = change.tier {
        update = update.col_expr(
            policies::Column::Tier,
            Expr::value(tier.as_str().to_owned()),
        );
        if tier != Tier::Restricted && tier != Tier::Suspended {
            update = update.col_expr(
                policies::Column::ReviewRequestedAt,
                Expr::value(Option::<OffsetDateTime>::None),
            );
        }
    }
    if let Some(limit) = change.daily_limit_override {
        update = update.col_expr(policies::Column::DailyLimitOverride, Expr::value(limit));
    }
    if let Some(note) = &change.note {
        update = update.col_expr(policies::Column::Note, Expr::value(note.clone()));
    }
    update
        .filter(policies::Column::WorkspaceId.eq(workspace_id))
        .exec(&orm(master))
        .await?;
    load(master, workspace_id).await
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use time::macros::date;

    use super::*;

    fn row(
        tier: &str,
        override_limit: Option<i32>,
        day: Option<Date>,
        sent: i32,
    ) -> policies::Model {
        let now = OffsetDateTime::UNIX_EPOCH;
        policies::Model {
            id: "bpol_1".to_owned(),
            workspace_id: "ws_1".to_owned(),
            tier: tier.to_owned(),
            daily_limit_override: override_limit,
            good_campaigns: 0,
            sent_day: day,
            sent_today: sent,
            paused_at: None,
            pause_reason: None,
            review_requested_at: None,
            reviewed_by: None,
            reviewed_at: None,
            note: None,
            created_at: now,
            updated_at: now,
        }
    }

    #[test]
    fn tiers_have_their_daily_limits() {
        assert_eq!(daily_limit(Tier::New, None), Some(500));
        assert_eq!(daily_limit(Tier::Standard, None), Some(20_000));
        assert_eq!(daily_limit(Tier::Trusted, None), None);
        assert_eq!(daily_limit(Tier::Restricted, None), Some(100));
        assert_eq!(daily_limit(Tier::Suspended, None), Some(0));
    }

    #[test]
    fn the_override_wins_but_not_over_a_suspension() {
        assert_eq!(daily_limit(Tier::New, Some(2_000)), Some(2_000));
        assert_eq!(effective_daily_limit(Tier::Trusted, Some(50)), Some(50));
        assert_eq!(effective_daily_limit(Tier::Suspended, Some(50)), Some(0));
    }

    #[test]
    fn an_unknown_tier_is_restricted() {
        assert_eq!(Tier::of_row("gold"), Tier::Restricted);
        assert_eq!(Tier::of_row("standard"), Tier::Standard);
    }

    #[test]
    fn the_day_rolls_over() {
        let today = date!(2026 - 12 - 06);
        let yesterday = date!(2026 - 12 - 05);
        assert_eq!(
            remaining_today(&row("new", None, Some(today), 120), today),
            Some(380)
        );
        assert_eq!(
            remaining_today(&row("new", None, Some(yesterday), 500), today),
            Some(500)
        );
        assert_eq!(
            remaining_today(&row("new", None, None, 0), today),
            Some(500)
        );
        assert_eq!(
            remaining_today(&row("new", None, Some(today), 900), today),
            Some(0)
        );
        assert_eq!(
            remaining_today(&row("trusted", None, Some(today), 900), today),
            None
        );
    }

    #[test]
    fn a_good_campaign_needs_volume_and_clean_results() {
        assert!(is_good_campaign(1_000, 19, 0));
        assert!(!is_good_campaign(1_000, 20, 0));
        assert!(!is_good_campaign(1_000, 0, 1));
        assert!(!is_good_campaign(99, 0, 0));
    }

    #[test]
    fn a_campaign_pauses_after_500_deliveries() {
        assert_eq!(auto_pause_reason(499, 400, 10, 0), None);
        assert!(
            auto_pause_reason(500, 40, 0, 0)
                .unwrap()
                .starts_with(AUTO_PAUSE_PREFIX)
        );
        assert_eq!(auto_pause_reason(950, 50, 0, 0), None);
        assert!(
            auto_pause_reason(1_000, 0, 4, 0)
                .unwrap()
                .contains("complaint")
        );
        assert_eq!(auto_pause_reason(1_000, 0, 3, 0), None);
        // A resumed campaign gets another 500 deliveries first.
        assert_eq!(auto_pause_reason(700, 100, 0, 1), None);
        assert!(auto_pause_reason(1_000, 100, 0, 1).is_some());
    }

    #[test]
    fn thirty_day_results_restrict() {
        assert!(!exceeds_restriction(50, 50, 50));
        assert!(exceeds_restriction(1_000, 31, 0));
        assert!(!exceeds_restriction(1_000, 30, 0));
        assert!(exceeds_restriction(1_000, 0, 2));
        assert!(!exceeds_restriction(1_000, 0, 1));
    }

    #[test]
    fn only_the_policys_pauses_are_automatic() {
        assert!(is_auto_pause(Some("auto:complaintRate:0.40")));
        assert!(!is_auto_pause(Some(MANUAL_PAUSE)));
        assert!(!is_auto_pause(Some(FAILURE_NO_SENDER)));
        assert!(!is_auto_pause(None));
    }

    #[test]
    fn the_auto_pause_stores_a_code_with_its_rate() {
        assert_eq!(
            auto_pause_reason(500, 40, 0, 0).as_deref(),
            Some("auto:hardBounceRate:7.4")
        );
        assert_eq!(
            auto_pause_reason(1_000, 0, 4, 0).as_deref(),
            Some("auto:complaintRate:0.40")
        );
    }

    fn locale(tag: &str) -> Locale {
        Locale::parse(tag).unwrap()
    }

    #[test]
    fn reasons_read_in_the_requests_language() {
        let auto = "auto:complaintRate:0.40";
        assert_eq!(
            reason_text(Locale::EN, auto),
            "Too many complaints: 0.40% of the delivered emails were marked as spam"
        );
        assert!(reason_text(locale("nl"), auto).starts_with("Te veel klachten"));
        assert!(reason_text(locale("es"), auto).starts_with("Demasiadas quejas"));
        assert!(reason_text(locale("fr"), auto).starts_with("Trop de plaintes"));
        assert!(reason_text(locale("nl"), MANUAL_PAUSE).contains("Gepauzeerd"));
        assert!(reason_text(locale("fr"), QUOTA_PAUSE).contains("quota"));
        assert!(reason_text(locale("nl"), FAILURE_NO_SENDER).contains("afzender"));
        assert!(
            reason_text(Locale::EN, &failure_personalize("undefined value"))
                .ends_with("undefined value")
        );
        assert_eq!(
            reason_text(Locale::EN, &failure_audience("The list no longer exists")),
            "The audience could not be built: The list no longer exists"
        );
        assert!(reason_text(locale("nl"), SENDER_PAUSE).contains("afzender"));
        assert!(!is_auto_pause(Some(SENDER_PAUSE)));
    }

    #[test]
    fn an_unknown_reason_stays_as_stored() {
        for stored in [
            "Paused for the audit",
            "auto: complaint rate 0.40%",
            "auto:nothing:1",
            "error:other",
        ] {
            assert_eq!(reason_text(locale("nl"), stored), stored);
        }
    }
}
