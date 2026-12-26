//! Reading a custom mail domain's stored DMARC reports (ADR MAIL-015): the
//! sums behind the Domains page, and whether the domain is ready for a
//! stricter policy. The page's route and the report consumer
//! (`weldsuite_mail_inbound::dmarc`) both ask [`advice`], so the page and
//! the notification never disagree.
//!
//! The advice always looks at the last [`ADVICE_DAYS`] days, whatever period
//! the page shows: a 7-day period can never hold the 14 days it needs.

use std::collections::{BTreeMap, BTreeSet};

use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, ConnectionTrait, DbErr, EntityTrait, Order, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::Value;
use time::{Duration, OffsetDateTime};
use weldsuite_mail_dmarc::readiness::{self, Advice, Mark, SourceStat, Window};
use weldsuite_mail_dmarc::record::{self, Inspection};
use weldsuite_mail_dmarc::sources;
use weldsuite_schema::tenant::{
    mail_dmarc_records, mail_dmarc_reports, mail_dmarc_sources, mail_domains,
};

/// The days of reports the advice is worked out from.
pub const ADVICE_DAYS: i64 = 30;
/// How far back the policy history goes for the `reject` step.
const POLICY_HISTORY_DAYS: i64 = 60;
/// Sources the readiness looks at one by one; the rest are summed.
const MAX_ADVICE_SOURCES: u64 = 500;
/// Addresses listed per source at most.
const MAX_SOURCE_IPS: usize = 20;

/// `sum(count)` of a selection of records.
pub const SUM_MESSAGES: &str = "coalesce(sum(count), 0)::bigint";
const SUM_PASSED: &str =
    "coalesce(sum(case when dkim_aligned or spf_aligned then count else 0 end), 0)::bigint";
const SUM_DKIM: &str = "coalesce(sum(case when dkim_aligned then count else 0 end), 0)::bigint";
const SUM_SPF: &str = "coalesce(sum(case when spf_aligned then count else 0 end), 0)::bigint";

/// Messages, DMARC passes and aligned identifiers, summed.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Tally {
    pub messages: u64,
    pub passed: u64,
    pub dkim: u64,
    pub spf: u64,
}

impl Tally {
    fn from_sums(messages: i64, passed: i64, dkim: i64, spf: i64) -> Self {
        let n = |v: i64| u64::try_from(v).unwrap_or_default();
        Self {
            messages: n(messages),
            passed: n(passed),
            dkim: n(dkim),
            spf: n(spf),
        }
    }

    fn minus(self, other: Self) -> Self {
        Self {
            messages: self.messages.saturating_sub(other.messages),
            passed: self.passed.saturating_sub(other.passed),
            dkim: self.dkim.saturating_sub(other.dkim),
            spf: self.spf.saturating_sub(other.spf),
        }
    }
}

/// One sending source over a window.
#[derive(Debug, Clone)]
pub struct SourceSums {
    pub key: String,
    pub pool: Option<String>,
    pub ips: Vec<String>,
    pub tally: Tally,
}

/// The domain's rows since `from`, optionally of some reports only.
pub fn window_rows(
    id: &str,
    from: OffsetDateTime,
    reports: Option<&[String]>,
) -> sea_orm::Select<mail_dmarc_records::Entity> {
    let mut find = mail_dmarc_records::Entity::find()
        .filter(mail_dmarc_records::Column::MailDomainId.eq(id))
        .filter(mail_dmarc_records::Column::PeriodEnd.gte(from));
    if let Some(ids) = reports {
        find = find.filter(mail_dmarc_records::Column::ReportId.is_in(ids.iter().cloned()));
    }
    find
}

/// The window's sums, in SQL: a busy domain's reports hold many rows.
///
/// # Errors
///
/// The tenant database's.
pub async fn totals(
    db: &impl ConnectionTrait,
    id: &str,
    from: OffsetDateTime,
    reports: Option<&[String]>,
) -> Result<Tally, DbErr> {
    let sums: Option<(i64, i64, i64, i64)> = window_rows(id, from, reports)
        .select_only()
        .column_as(Expr::cust(SUM_MESSAGES), "messages")
        .column_as(Expr::cust(SUM_PASSED), "passed")
        .column_as(Expr::cust(SUM_DKIM), "dkim")
        .column_as(Expr::cust(SUM_SPF), "spf")
        .into_tuple()
        .one(db)
        .await?;
    Ok(sums.map_or_else(Tally::default, |(m, p, d, s)| Tally::from_sums(m, p, d, s)))
}

/// The busiest `limit` sources of the window, grouped in SQL.
///
/// # Errors
///
/// The tenant database's.
pub async fn source_sums(
    db: &impl ConnectionTrait,
    id: &str,
    from: OffsetDateTime,
    reports: Option<&[String]>,
    limit: u64,
) -> Result<Vec<SourceSums>, DbErr> {
    type Row = (String, Option<String>, Option<String>, i64, i64, i64, i64);
    let rows: Vec<Row> = window_rows(id, from, reports)
        .select_only()
        .column(mail_dmarc_records::Column::SourceKey)
        .column_as(Expr::cust("max(weldsuite_pool)"), "pool")
        .column_as(
            Expr::cust(format!(
                "array_to_string((array_agg(distinct source_ip))[1:{MAX_SOURCE_IPS}], ',')"
            )),
            "ips",
        )
        .column_as(Expr::cust(SUM_MESSAGES), "messages")
        .column_as(Expr::cust(SUM_PASSED), "passed")
        .column_as(Expr::cust(SUM_DKIM), "dkim")
        .column_as(Expr::cust(SUM_SPF), "spf")
        .group_by(mail_dmarc_records::Column::SourceKey)
        .order_by(Expr::cust("coalesce(sum(count), 0)"), Order::Desc)
        .order_by(mail_dmarc_records::Column::SourceKey, Order::Asc)
        .limit(limit)
        .into_tuple()
        .all(db)
        .await?;
    Ok(rows
        .into_iter()
        .map(|(key, pool, ips, m, p, d, s)| SourceSums {
            key,
            pool,
            ips: ips
                .unwrap_or_default()
                .split(',')
                .filter(|ip| !ip.is_empty())
                .map(str::to_owned)
                .collect(),
            tally: Tally::from_sums(m, p, d, s),
        })
        .collect())
}

/// What the workspace said about the domain's sources, by source key.
///
/// # Errors
///
/// The tenant database's.
pub async fn marks(db: &impl ConnectionTrait, id: &str) -> Result<BTreeMap<String, Mark>, DbErr> {
    Ok(mail_dmarc_sources::Entity::find()
        .filter(mail_dmarc_sources::Column::MailDomainId.eq(id))
        .all(db)
        .await?
        .into_iter()
        .filter_map(|m| Mark::parse(&m.mark).map(|mark| (m.source_key, mark)))
        .collect())
}

/// The domain's DMARC record as its last DNS check left it.
#[derive(Debug, Clone)]
pub struct CheckedRecord {
    /// Whether a check has looked at it at all.
    pub checked: bool,
    /// The record to publish.
    pub suggested: String,
    pub inspection: Inspection,
}

/// Reads the DMARC entry of the domain's `dns_records`; the inspection is
/// recomputed from the records found.
pub fn checked_record(row: &mail_domains::Model, address: Option<&str>) -> CheckedRecord {
    let entry = row
        .dns_records
        .as_ref()
        .and_then(Value::as_array)
        .and_then(|records| records.iter().find(|r| r["purpose"] == "dmarc"));
    let found: Vec<String> = entry
        .and_then(|e| e["dmarc"]["found"].as_array())
        .map(|found| {
            found
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default();
    let suggested = entry
        .and_then(|e| e["value"].as_str())
        .map_or_else(|| record::suggested_new(address), str::to_owned);
    CheckedRecord {
        checked: entry.is_some_and(|e| e.get("dmarc").is_some()),
        inspection: record::inspect(&found, address, &suggested),
        suggested,
    }
}

/// Whether the domain is ready for a stricter policy, from the
/// authenticated reports of the last [`ADVICE_DAYS`] days.
///
/// # Errors
///
/// The tenant database's.
pub async fn advice(
    db: &impl ConnectionTrait,
    id: &str,
    inspection: &Inspection,
    marks: &BTreeMap<String, Mark>,
    now: OffsetDateTime,
) -> Result<Advice, DbErr> {
    let from = now - Duration::days(ADVICE_DAYS);
    // A domain gets a few reports a day per receiver: these are few.
    let reports = mail_dmarc_reports::Entity::find()
        .filter(mail_dmarc_reports::Column::MailDomainId.eq(id))
        .filter(mail_dmarc_reports::Column::Authenticated.eq(true))
        .filter(
            mail_dmarc_reports::Column::PeriodEnd.gte(now - Duration::days(POLICY_HISTORY_DAYS)),
        )
        .order_by_desc(mail_dmarc_reports::Column::PeriodEnd)
        .all(db)
        .await?;
    let recent: Vec<&mail_dmarc_reports::Model> =
        reports.iter().filter(|r| r.period_end >= from).collect();
    let ids: Vec<String> = recent.iter().map(|r| r.id.clone()).collect();
    let total = totals(db, id, from, Some(&ids)).await?;
    let busiest = source_sums(db, id, from, Some(&ids), MAX_ADVICE_SOURCES).await?;
    let days: BTreeSet<time::Date> = recent.iter().map(|r| r.period_end.date()).collect();
    let reporters: BTreeSet<&str> = recent.iter().map(|r| r.reporter_domain.as_str()).collect();
    let current = inspection.policy.as_ref().map(|p| p.p.as_str());
    let window = Window {
        days_with_reports: u32::try_from(days.len()).unwrap_or(u32::MAX),
        reporters: u32::try_from(reporters.len()).unwrap_or(u32::MAX),
        sources: source_stats(&busiest, total, marks),
        days_at_policy: current.map_or(0, |p| days_at_policy(&reports, p, now)),
    };
    Ok(readiness::advise(inspection, &window))
}

/// The sources as the readiness reads them. Those beyond the busiest are one
/// summed source ([`sources::REST_KEY`]): they count toward the pass rate,
/// never as one failing source.
fn source_stats(
    busiest: &[SourceSums],
    total: Tally,
    marks: &BTreeMap<String, Mark>,
) -> Vec<SourceStat> {
    let mut listed = Tally::default();
    let mut stats: Vec<SourceStat> = busiest
        .iter()
        .map(|source| {
            listed.messages += source.tally.messages;
            listed.passed += source.tally.passed;
            SourceStat {
                key: source.key.clone(),
                messages: source.tally.messages,
                passed: source.tally.passed,
                mark: marks.get(&source.key).copied(),
            }
        })
        .collect();
    let rest = total.minus(listed);
    if rest.messages > 0 {
        stats.push(SourceStat {
            key: sources::REST_KEY.to_owned(),
            messages: rest.messages,
            passed: rest.passed,
            mark: None,
        });
    }
    stats
}

/// Days the reports (authenticated, newest first) have shown policy
/// `current` without a break, counted back from the newest.
fn days_at_policy(
    reports: &[mail_dmarc_reports::Model],
    current: &str,
    now: OffsetDateTime,
) -> u32 {
    let mut oldest = None;
    for report in reports {
        let p = report
            .policy
            .as_ref()
            .and_then(|policy| policy["p"].as_str())
            .unwrap_or("none")
            .to_ascii_lowercase();
        if p != current {
            break;
        }
        oldest = Some(report.period_start);
    }
    oldest.map_or(0, |start| {
        u32::try_from((now - start).whole_days().max(0)).unwrap_or(u32::MAX)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tallies_subtract_without_going_below_zero() {
        let all = Tally::from_sums(10, 8, 7, 1);
        let listed = Tally::from_sums(12, 5, 7, 0);
        assert_eq!(all.minus(listed), Tally::from_sums(0, 3, 0, 1));
    }

    #[test]
    fn sources_beyond_the_busiest_are_summed() {
        let busiest = [SourceSums {
            key: "name:a.test".to_owned(),
            pool: None,
            ips: Vec::new(),
            tally: Tally::from_sums(6, 6, 6, 0),
        }];
        let marks = BTreeMap::from([("name:a.test".to_owned(), Mark::Mine)]);
        let stats = source_stats(&busiest, Tally::from_sums(10, 9, 9, 0), &marks);
        assert_eq!(stats.len(), 2);
        assert_eq!(stats[0].mark, Some(Mark::Mine));
        assert_eq!(
            (stats[1].key.as_str(), stats[1].messages, stats[1].passed),
            (sources::REST_KEY, 4, 3)
        );
    }
}
