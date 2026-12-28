//! The prepaid credits wallet (`@weldsuite/credits`) as calls meter
//! against it: a pre-flight check before dialling, and the settlement of a
//! finished call, per started minute, idempotent on the call id. When the
//! wallet ran dry mid-call the settlement takes what it holds and writes the
//! rest off (ADR BILL-019): the wallet never goes below zero. Both go
//! through `weldsuite_core_domain::credits`, so a call spends plan tokens
//! first (BILL-018).

use sea_orm::prelude::BigDecimal;
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use weldsuite_core_domain::credits::{LedgerEntry, charge_up_to, charged_for_key, check_credits};
use weldsuite_core_domain::meters::{
    Covered, Meter, MeterContext, MeterUse, cover_done, give_back, left_to_cover,
};
use weldsuite_core_domain::service_rates::Service;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::master::{telephony_service_rates as rates, workspaces};

/// `resolveInternalWorkspaceId`: `workspaces.id` from either id of a
/// workspace.
pub(crate) async fn resolve_workspace(
    master: &PgPool,
    reference: &str,
) -> Result<Option<String>, DbErr> {
    workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::Id)
        .filter(
            Condition::any()
                .add(workspaces::Column::Id.eq(reference))
                .add(workspaces::Column::ClerkOrgId.eq(reference)),
        )
        .limit(1)
        .into_tuple()
        .one(&orm(master))
        .await
}

/// `checkCredits(db, workspaceId, amount)`: `(available, currentBalance)`.
pub(crate) async fn check(
    master: &PgPool,
    workspace_id: &str,
    amount: i64,
) -> Result<(bool, i64), DbErr> {
    match check_credits(master, workspace_id, amount).await {
        Ok(check) => Ok((check.available, check.current_balance)),
        Err(weldsuite_core_domain::credits::CreditsError::Database(error)) => Err(error),
        Err(error) => Err(DbErr::Custom(error.to_string())),
    }
}

/// The rate card (ADR CALL-012): what a minute to a destination costs, in hundredths of a credit (the rate
/// card's `credits_per_unit` has two decimals).
pub(crate) type Hundredths = i64;

/// The flat per-minute rate, as [`Hundredths`].
pub(crate) const FLAT_RATE: Hundredths = match Service::CallMinute.default_rate() {
    Some(rate) => rate,
    None => 0,
};

/// The rate card's answer for one destination.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Rate {
    /// Credits per started minute.
    PerMinute(Hundredths),
    /// The longest matching row is switched off: the destination is refused.
    Blocked,
}

/// One `call_out…` row of `telephony_service_rates`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RateRow {
    pub(crate) service_type: String,
    pub(crate) hundredths: Hundredths,
    pub(crate) is_active: bool,
}

/// `credits_per_unit` as [`Hundredths`]; `None` for a negative or unreadable
/// value.
pub(crate) fn hundredths_of(value: &BigDecimal) -> Option<Hundredths> {
    let text = value.with_scale(2).to_string();
    let hundredths = text.replace('.', "").parse::<i64>().ok()?;
    (hundredths >= 0).then_some(hundredths)
}

/// The prefix digits of a `call_out:+<digits>` row; `Some("")` for the
/// fallback row `call_out`, `None` for any other row.
fn prefix_of(service_type: &str) -> Option<&str> {
    if service_type == "call_out" {
        return Some("");
    }
    let digits = service_type.strip_prefix("call_out:+")?;
    (!digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit())).then_some(digits)
}

/// The rate to `destination` (a number; its digits are matched, `+` or not):
/// the row with the longest prefix, else the fallback row `call_out`, else the
/// flat rate. An inactive row that is that match blocks the destination; of two
/// rows for one prefix, an inactive one wins.
pub(crate) fn rate_for(rows: &[RateRow], destination: &str) -> Rate {
    let digits: String = destination.chars().filter(char::is_ascii_digit).collect();
    let mut best: Option<(usize, &RateRow)> = None;
    for row in rows {
        let Some(prefix) = prefix_of(&row.service_type) else {
            continue;
        };
        if !digits.starts_with(prefix) {
            continue;
        }
        let better = match best {
            None => true,
            Some((length, held)) => {
                prefix.len() > length
                    || (prefix.len() == length && held.is_active && !row.is_active)
            }
        };
        if better {
            best = Some((prefix.len(), row));
        }
    }
    match best {
        Some((_, row)) if !row.is_active => Rate::Blocked,
        Some((_, row)) => Rate::PerMinute(row.hundredths),
        None => Rate::PerMinute(FLAT_RATE),
    }
}

/// Whole credits for `duration_secs` at `rate`: every started minute, rounded
/// up to a whole credit (the ledger holds whole credits).
pub(crate) fn cost_of(rate: Hundredths, duration_secs: i64) -> i64 {
    let minutes = (duration_secs.max(0) + 59) / 60;
    (minutes * rate + 99) / 100
}

/// How long the `balance` covers a call at `rate`, in seconds: whole
/// minutes, at most `most`. Nothing when it doesn't cover one.
pub(crate) fn covered_secs(balance: i64, rate: Hundredths, most: u32) -> u32 {
    if rate <= 0 {
        return most;
    }
    let minutes = balance.max(0).saturating_mul(100) / rate;
    u32::try_from(minutes.saturating_mul(60)).map_or(most, |secs| secs.min(most))
}

/// Whether a minute at `rate` comes out of the plan's call minutes: calls in
/// the app, inbound ones and destinations at the flat rate or less. A dearer
/// destination (mobile, international) is always paid.
const fn in_allowance(rate: Hundredths) -> bool {
    rate <= FLAT_RATE
}

/// The minutes at `rate` the plan still covers this month: a call may start
/// on them with an empty wallet.
pub(crate) async fn included_minutes(
    ctx: MeterContext<'_>,
    workspace_id: &str,
    rate: Hundredths,
) -> i64 {
    if !in_allowance(rate) {
        return 0;
    }
    left_to_cover(ctx, workspace_id, Meter::CallMinutes).await
}

/// [`covered_secs`] with the plan's `included` minutes before the balance's.
pub(crate) fn covered_secs_with(included: i64, balance: i64, rate: Hundredths, most: u32) -> u32 {
    let included = u32::try_from(included.max(0).saturating_mul(60)).unwrap_or(most);
    included
        .saturating_add(covered_secs(balance, rate, most))
        .min(most)
}

/// The rate card's rows (`call_out`, `call_out:+<prefix>`), on or off.
pub(crate) async fn rate_rows(master: &PgPool) -> Result<Vec<RateRow>, DbErr> {
    let rows: Vec<(String, BigDecimal, bool)> = rates::Entity::find()
        .select_only()
        .columns([
            rates::Column::ServiceType,
            rates::Column::CreditsPerUnit,
            rates::Column::IsActive,
        ])
        .filter(rates::Column::ServiceType.like("call\\_out%"))
        .into_tuple()
        .all(&orm(master))
        .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(service_type, value, is_active)| {
            prefix_of(&service_type)?;
            Some(RateRow {
                service_type,
                hundredths: hundredths_of(&value)?,
                is_active,
            })
        })
        .collect())
}

/// What a minute to `destination` costs on the rate card.
pub(crate) async fn destination_rate(master: &PgPool, destination: &str) -> Result<Rate, DbErr> {
    Ok(rate_for(&rate_rows(master).await?, destination))
}

/// Settle a finished call at the flat rate (Telnyx):
/// `(creditsConsumed, creditTransactionId)`, the credits taken (what the
/// wallet held, when it ran dry). `metadata` is the consumption's.
pub(crate) async fn settle_call(
    ctx: MeterContext<'_>,
    workspace_id: &str,
    call_id: &str,
    duration_secs: i64,
    extra: (&str, Value),
    user_id: Option<&str>,
) -> Result<(i64, String), String> {
    settle_call_at(
        ctx,
        workspace_id,
        call_id,
        duration_secs,
        FLAT_RATE,
        extra,
        user_id,
    )
    .await
}

/// [`settle_call`] at the destination's `rate`.
pub(crate) async fn settle_call_at(
    ctx: MeterContext<'_>,
    workspace_id: &str,
    call_id: &str,
    duration_secs: i64,
    rate: Hundredths,
    extra: (&str, Value),
    user_id: Option<&str>,
) -> Result<(i64, String), String> {
    settle_call_keyed(
        ctx,
        workspace_id,
        call_id,
        "",
        duration_secs,
        rate,
        extra,
        user_id,
    )
    .await
}

/// [`settle_call_at`] under its own ledger key, `voip:{call}{key_suffix}`: a
/// second charge on one call (an inbound call's forward leg, `:fwd`) that the
/// call's own settlement does not stand in for.
#[allow(
    clippy::too_many_arguments,
    reason = "the ledger entry's parts, as settle_call_at takes them"
)]
pub(crate) async fn settle_call_keyed(
    ctx: MeterContext<'_>,
    workspace_id: &str,
    call_id: &str,
    key_suffix: &str,
    duration_secs: i64,
    rate: Hundredths,
    extra: (&str, Value),
    user_id: Option<&str>,
) -> Result<(i64, String), String> {
    let minutes = (duration_secs.max(0) + 59) / 60;
    if cost_of(rate, duration_secs) <= 0 {
        return Ok((0, String::new()));
    }
    let key = format!("voip:{call_id}{key_suffix}");
    let minutes_used = MeterUse {
        workspace_id,
        meter: Meter::CallMinutes,
        quantity: minutes,
        idempotency_key: &key,
    };
    let covered = if in_allowance(rate) {
        cover_done(ctx, minutes_used).await
    } else {
        Covered::Uses(0)
    };
    let included = match covered {
        Covered::Uses(included) => included,
        Covered::Repeat => {
            // Settled before: what it charged, or nothing when the plan
            // covered every minute.
            let charged = charged_for_key(ctx.master, &key)
                .await
                .map_err(|error| error.to_string())?;
            return Ok(charged.map_or((0, String::new()), |charged| {
                (charged.taken, charged.transaction_id)
            }));
        }
    };
    let cost = cost_of(rate, (minutes - included) * 60);
    if cost <= 0 {
        return Ok((0, String::new()));
    }
    let mut metadata = json!({ "callId": call_id, "durationSecs": duration_secs });
    metadata[extra.0] = extra.1;
    if included > 0 {
        metadata["includedMinutes"] = json!(included);
    }
    let entry = LedgerEntry {
        workspace_id,
        amount: cost,
        service_type: Some("voip_call"),
        idempotency_key: Some(key.clone()),
        reference_id: Some(call_id),
        reference_type: Some("voip_call"),
        description: Some(format!("VoIP call ({minutes} min)")),
        metadata: Some(metadata),
    };
    match charge_up_to(ctx.master, &entry, user_id).await {
        Ok(charged) => Ok((charged.taken, charged.transaction_id)),
        Err(error) => {
            // A retry finds the allowance as it was.
            if in_allowance(rate) {
                give_back(ctx, minutes_used).await;
            }
            Err(error.to_string())
        }
    }
}

#[cfg(test)]
mod tests {
    use std::str::FromStr;

    use super::*;

    fn row(service_type: &str, rate: &str, is_active: bool) -> RateRow {
        RateRow {
            service_type: service_type.to_owned(),
            hundredths: hundredths_of(&BigDecimal::from_str(rate).expect("a decimal"))
                .expect("a rate"),
            is_active,
        }
    }

    #[test]
    fn a_call_lasts_as_long_as_the_balance_covers() {
        let four_hours = 4 * 60 * 60;
        // 100 credits at 3 a minute: 33 minutes, not 34.
        assert_eq!(covered_secs(100, 300, four_hours), 33 * 60);
        assert!(cost_of(300, 33 * 60) <= 100);
        // At a rate below a credit the minutes still fit the balance.
        let secs = covered_secs(10, 145, four_hours);
        assert_eq!(secs, 6 * 60);
        assert!(cost_of(145, i64::from(secs)) <= 10);
        // Plenty, or a free destination: the longest call.
        assert_eq!(covered_secs(1_000_000, 300, four_hours), four_hours);
        assert_eq!(covered_secs(0, 0, four_hours), four_hours);
        // Not a minute, or an empty wallet: nothing.
        assert_eq!(covered_secs(2, 300, four_hours), 0);
        assert_eq!(covered_secs(-5, 300, four_hours), 0);
        // The plan's minutes come first, and stretch no call past the longest.
        assert_eq!(covered_secs_with(10, 0, 300, four_hours), 10 * 60);
        assert_eq!(covered_secs_with(10, 100, 300, four_hours), 43 * 60);
        assert_eq!(
            covered_secs_with(i64::MAX, 100, 300, four_hours),
            four_hours
        );
        assert_eq!(covered_secs_with(0, 2, 300, four_hours), 0);
    }

    #[test]
    fn reads_two_decimal_rates() {
        let hundredths = |text: &str| hundredths_of(&BigDecimal::from_str(text).expect("decimal"));
        assert_eq!(hundredths("3.00"), Some(300));
        assert_eq!(hundredths("0.45"), Some(45));
        assert_eq!(hundredths("12"), Some(1200));
        assert_eq!(hundredths("-1.00"), None);
    }

    #[test]
    fn the_longest_prefix_wins() {
        let rows = [
            row("call_out", "5.00", true),
            row("call_out:+31", "1.50", true),
            row("call_out:+316", "4.00", true),
            row("call_out:+1", "2.00", true),
            row("voip_call", "9.00", true),
        ];
        assert_eq!(rate_for(&rows, "+31201234567"), Rate::PerMinute(150));
        assert_eq!(rate_for(&rows, "+31612345678"), Rate::PerMinute(400));
        assert_eq!(rate_for(&rows, "+14155550100"), Rate::PerMinute(200));
        // No prefix matches: the fallback row.
        assert_eq!(rate_for(&rows, "+4930123456"), Rate::PerMinute(500));
        // Without a `+`, the digits are still matched.
        assert_eq!(rate_for(&rows, "31201234567"), Rate::PerMinute(150));
    }

    #[test]
    fn without_a_card_the_flat_rate_applies() {
        assert_eq!(rate_for(&[], "+31201234567"), Rate::PerMinute(FLAT_RATE));
        let unrelated = [row("voip_call", "9.00", true), row("sms", "1.00", true)];
        assert_eq!(
            rate_for(&unrelated, "+31201234567"),
            Rate::PerMinute(FLAT_RATE)
        );
    }

    #[test]
    fn an_inactive_longest_match_blocks() {
        let rows = [
            row("call_out:+31", "1.50", true),
            row("call_out:+316", "4.00", false),
        ];
        assert_eq!(rate_for(&rows, "+31612345678"), Rate::Blocked);
        assert_eq!(rate_for(&rows, "+31201234567"), Rate::PerMinute(150));
        // An inactive shorter row does not block a destination a longer
        // active row matches.
        let rows = [
            row("call_out:+31", "1.50", false),
            row("call_out:+316", "4.00", true),
        ];
        assert_eq!(rate_for(&rows, "+31612345678"), Rate::PerMinute(400));
        assert_eq!(rate_for(&rows, "+31201234567"), Rate::Blocked);
        // An inactive fallback blocks what nothing else matches.
        let rows = [
            row("call_out", "5.00", false),
            row("call_out:+31", "1.50", true),
        ];
        assert_eq!(rate_for(&rows, "+4930123456"), Rate::Blocked);
        // Two rows for one prefix: the inactive one wins.
        let rows = [
            row("call_out:+31", "1.50", true),
            row("call_out:+31", "1.50", false),
        ];
        assert_eq!(rate_for(&rows, "+3120"), Rate::Blocked);
    }

    #[test]
    fn a_malformed_prefix_row_is_ignored() {
        let rows = [
            row("call_out:+", "1.00", true),
            row("call_out:31", "1.00", true),
            row("call_out:+3x", "1.00", true),
            row("call_outx", "1.00", true),
        ];
        assert_eq!(rate_for(&rows, "+31201234567"), Rate::PerMinute(FLAT_RATE));
    }

    #[test]
    fn a_started_minute_is_charged_and_credits_round_up() {
        // The flat rate is 3 credits a started minute.
        assert_eq!(cost_of(FLAT_RATE, 0), 0);
        assert_eq!(cost_of(FLAT_RATE, 1), 3);
        assert_eq!(cost_of(FLAT_RATE, 60), 3);
        assert_eq!(cost_of(FLAT_RATE, 61), 6);
        // 1.50 a minute: 1 min -> 2, 2 min -> 3, 3 min -> 5 (4.5 up).
        assert_eq!(cost_of(150, 30), 2);
        assert_eq!(cost_of(150, 120), 3);
        assert_eq!(cost_of(150, 180), 5);
        // 0.01 a minute still costs a credit; a free row costs nothing.
        assert_eq!(cost_of(1, 60), 1);
        assert_eq!(cost_of(0, 600), 0);
        assert_eq!(cost_of(150, -5), 0);
    }

    /// On the migrated master schema, when `WELDSUITE_TEST_MASTER_URL` is
    /// set. A plan for private people is held to its allowances at once.
    #[tokio::test]
    async fn the_plans_minutes_come_before_the_wallet() {
        let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
            eprintln!("WELDSUITE_TEST_MASTER_URL not set; skipping");
            return;
        };
        let master = weldsuite_db::master_pool(&url, 2).expect("master pool");
        let clean = "delete from credit_transactions where workspace_id = 'ws_callmin';
             delete from workspace_credits where workspace_id = 'ws_callmin';
             delete from usage_meters where workspace_id = 'ws_callmin';
             delete from workspaces where id = 'ws_callmin';
             delete from plans where id = 'plan_callmin';";
        sqlx::raw_sql(clean).execute(&master).await.expect("clean");
        sqlx::raw_sql(
            r#"insert into plans (id, name, slug, price_monthly, price_yearly, currency, features)
                 values ('plan_callmin', 'Calls', 'callmin', 5, 50, 'EUR',
                         '{"audience": "personal", "limits": {"pastAllowance": "spend", "meters":
                           {"call_minutes": {"perWorkspace": 10, "block": 1, "tokensPerBlock": 1}}}}');
               insert into workspaces (id, name, slug, clerk_org_id, plan_id)
                 values ('ws_callmin', 'Calls', 'callmin', 'org_callmin', 'plan_callmin');
               insert into workspace_credits (id, workspace_id, current_balance, plan_credits,
                 subscribed_credits, monthly_allocation, rolled_over_credits, period_start, period_end)
                 values ('wcr_callmin', 'ws_callmin', 100, 0, 0, 0, 0, now(), now() + interval '30 days');"#,
        )
        .execute(&master)
        .await
        .expect("seed");
        let cache: std::sync::Arc<dyn weldsuite_ports::DynCache> =
            std::sync::Arc::new(weldsuite_ports::MemoryCache::default());
        let ctx = MeterContext::new(&master, Some(&cache));
        let settle = |id: &'static str, minutes: i64, rate: Hundredths| async move {
            settle_call_at(
                ctx,
                "ws_callmin",
                id,
                minutes * 60,
                rate,
                ("direction", json!("out")),
                None,
            )
            .await
            .expect("settled")
        };

        assert_eq!(included_minutes(ctx, "ws_callmin", FLAT_RATE).await, 10);
        assert_eq!(included_minutes(ctx, "ws_callmin", 1_000).await, 0);
        // A dearer destination takes none of them.
        assert_eq!(settle("c_mobile", 2, 1_000).await.0, 20);
        assert_eq!(settle("c_one", 8, FLAT_RATE).await, (0, String::new()));
        assert_eq!(settle("c_one", 8, FLAT_RATE).await, (0, String::new()));
        // Two of the four minutes are left: two paid, once.
        let paid = settle("c_two", 4, FLAT_RATE).await;
        assert_eq!(paid.0, 6);
        assert_eq!(settle("c_two", 4, FLAT_RATE).await, paid);
        assert_eq!(included_minutes(ctx, "ws_callmin", FLAT_RATE).await, 0);
        sqlx::raw_sql(clean).execute(&master).await.expect("clean");
    }
}
