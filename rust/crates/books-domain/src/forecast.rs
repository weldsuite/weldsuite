//! What is still going to happen to the bank balance, from what the books
//! know (edition feature `books-assistant`): when a customer probably pays,
//! and which payments come back every week, month or quarter. Pure: the
//! caller reads the rows.

use std::collections::BTreeMap;

use crate::dates::{add_days, add_months, diff_days};
use crate::js::round_money;

/// The latest a customer's habit moves a payment.
const MAX_DELAY_DAYS: i64 = 60;
/// How long an overdue document still takes when nothing else is known.
const OVERDUE_DAYS: i64 = 7;
/// How many payments in the same rhythm make a habit.
const TIMES: usize = 3;

/// The days `delays` say a customer pays after the due date: the average,
/// never before the due date.
pub fn usual_delay(delays: &[i64]) -> i64 {
    let count = i64::try_from(delays.len()).unwrap_or(0);
    if count == 0 {
        return 0;
    }
    (delays.iter().sum::<i64>() / count).clamp(0, MAX_DELAY_DAYS)
}

/// The day a document due on `due` is probably paid, seen from `today`.
pub fn expected_day(due: &str, delay: i64, today: &str) -> String {
    let day = add_days(due, delay).unwrap_or_else(|| due.to_owned());
    if day.as_str() > today {
        return day;
    }
    add_days(today, OVERDUE_DAYS).unwrap_or(day)
}

/// A bank line, as far as a habit needs it.
#[derive(Debug, Clone)]
pub struct PastLine {
    /// `YYYY-MM-DD`.
    pub date: String,
    /// Negative is money out.
    pub amount: f64,
    pub name: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rhythm {
    Weekly,
    Monthly,
    Quarterly,
}

impl Rhythm {
    fn of_gap(days: i64) -> Option<Self> {
        match days {
            6..=8 => Some(Self::Weekly),
            25..=37 => Some(Self::Monthly),
            82..=100 => Some(Self::Quarterly),
            _ => None,
        }
    }

    fn days(self) -> i64 {
        match self {
            Self::Weekly => 7,
            Self::Monthly => 31,
            Self::Quarterly => 92,
        }
    }

    fn after(self, date: &str, times: i64) -> Option<String> {
        match self {
            Self::Weekly => add_days(date, 7 * times),
            Self::Monthly => add_months(date, times),
            Self::Quarterly => add_months(date, 3 * times),
        }
    }
}

/// A payment that keeps coming back.
#[derive(Debug, Clone, PartialEq)]
pub struct Habit {
    pub name: String,
    /// The last amount.
    pub amount: f64,
    pub rhythm: Rhythm,
    /// The last time.
    pub last: String,
}

impl Habit {
    /// The days it comes back after `today`, up to `until`.
    pub fn days(&self, today: &str, until: &str) -> Vec<String> {
        let mut out = Vec::new();
        for times in 1..200 {
            let Some(day) = self.rhythm.after(&self.last, times) else {
                break;
            };
            if day.as_str() > until {
                break;
            }
            if day.as_str() > today {
                out.push(day);
            }
        }
        out
    }
}

/// The payments in `lines` that come back in a steady rhythm and have not
/// stopped by `today`.
pub fn habits(lines: &[PastLine], today: &str) -> Vec<Habit> {
    let mut groups: BTreeMap<(String, bool), Vec<&PastLine>> = BTreeMap::new();
    for line in lines {
        let name = line.name.trim().to_lowercase();
        if !name.is_empty() && line.amount != 0.0 {
            groups
                .entry((name, line.amount > 0.0))
                .or_default()
                .push(line);
        }
    }
    let mut out = Vec::new();
    for mut group in groups.into_values() {
        group.sort_by(|a, b| a.date.cmp(&b.date));
        // Two payments on one day are no rhythm, and neither is one more in between.
        let recent = &group[group.len().saturating_sub(TIMES + 1)..];
        let gaps: Vec<Option<Rhythm>> = recent
            .windows(2)
            .map(|pair| {
                diff_days(&pair[0].date, &pair[1].date).and_then(|d| Rhythm::of_gap(d.abs()))
            })
            .collect();
        let Some(Some(rhythm)) = gaps.last().copied() else {
            continue;
        };
        if recent.len() < TIMES || gaps.iter().any(|gap| *gap != Some(rhythm)) {
            continue;
        }
        let Some(last) = recent.last() else {
            continue;
        };
        let since = diff_days(&last.date, today).map_or(i64::MAX, i64::abs);
        if since > rhythm.days() + rhythm.days() / 2 {
            continue;
        }
        out.push(Habit {
            name: last.name.trim().to_owned(),
            amount: round_money(last.amount),
            rhythm,
            last: last.date.clone(),
        });
    }
    out
}

/// How many full months say what an ordinary month is, and the fewest that do.
const MONTHS: i64 = 6;
const FEWEST_MONTHS: usize = 3;

/// What comes in and goes out in an ordinary month: the middle of the last
/// full months, so one large payment does not count as ordinary. Nothing when
/// the bank is known for less than three of them.
pub fn usual_month(lines: &[PastLine], today: &str) -> Option<(f64, f64)> {
    let this_month = today.get(..7)?;
    let first = lines.iter().map(|line| line.date.as_str()).min()?;
    let (mut into, mut out) = (Vec::new(), Vec::new());
    for back in 1..=MONTHS {
        let start = add_months(&format!("{this_month}-01"), -back)?;
        // The month the bank was connected in is not a full one.
        if start.as_str() < first.get(..10)? && start.get(..7)? <= first.get(..7)? {
            break;
        }
        let month = lines
            .iter()
            .filter(|line| line.date.get(..7) == start.get(..7));
        let (mut plus, mut minus) = (0.0, 0.0);
        for line in month {
            if line.amount > 0.0 {
                plus += line.amount;
            } else {
                minus -= line.amount;
            }
        }
        into.push(plus);
        out.push(minus);
    }
    if into.len() < FEWEST_MONTHS {
        return None;
    }
    Some((middle(into), middle(out)))
}

fn middle(mut values: Vec<f64>) -> f64 {
    values.sort_by(f64::total_cmp);
    let half = values.len() / 2;
    if values.len() % 2 == 1 {
        values[half]
    } else {
        round_money(f64::midpoint(values[half - 1], values[half]))
    }
}

/// The last day of the month after the quarter `today` is in: when its VAT is
/// paid.
pub fn vat_due_of_quarter(today: &str) -> Option<String> {
    let month: i64 = today.get(5..7)?.parse().ok()?;
    let to_end = 2 - (month - 1) % 3;
    crate::dates::end_of_month(&add_months(&format!("{}-01", today.get(..7)?), to_end + 1)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(date: &str, amount: f64, name: &str) -> PastLine {
        PastLine {
            date: date.to_owned(),
            amount,
            name: name.to_owned(),
        }
    }

    #[test]
    fn a_customer_pays_as_late_as_usual() {
        assert_eq!(usual_delay(&[]), 0);
        assert_eq!(usual_delay(&[10, 14, 12]), 12);
        assert_eq!(usual_delay(&[-5, -3]), 0);
        assert_eq!(expected_day("2027-01-10", 12, "2027-01-11"), "2027-01-22");
        // Long overdue: soon, not in the past.
        assert_eq!(expected_day("2026-10-01", 0, "2027-01-11"), "2027-01-18");
    }

    #[test]
    fn what_comes_every_month_comes_again() {
        let lines = [
            line("2026-10-28", -900.0, "Verhuur BV"),
            line("2026-11-28", -900.0, "Verhuur BV"),
            line("2026-12-28", -950.0, "VERHUUR BV "),
            line("2026-12-01", -12.0, "Café"),
            line("2026-12-03", -9.0, "Café"),
            line("2026-12-28", -9.0, "Café"),
        ];
        let found = habits(&lines, "2027-01-11");
        assert_eq!(found.len(), 1);
        assert!((found[0].amount + 950.0).abs() < 0.001);
        assert_eq!(
            found[0].days("2027-01-11", "2027-03-31"),
            ["2027-01-28", "2027-02-28", "2027-03-28"]
        );
    }

    #[test]
    fn a_habit_that_stopped_does_not_come_back() {
        let lines = [
            line("2026-06-01", -40.0, "Adobe"),
            line("2026-07-01", -40.0, "Adobe"),
            line("2026-08-01", -40.0, "Adobe"),
        ];
        assert_eq!(habits(&lines, "2027-01-11").len(), 0);
        // Two times is no habit yet.
        assert_eq!(habits(&lines[..2], "2026-07-11").len(), 0);
    }

    #[test]
    fn an_ordinary_month_is_the_middle_one() {
        let lines = [
            line("2026-09-15", 5000.0, "A"),
            line("2026-10-01", 3000.0, "A"),
            line("2026-10-20", -1000.0, "B"),
            line("2026-11-05", 4000.0, "A"),
            line("2026-11-20", -1200.0, "B"),
            line("2026-12-05", 90000.0, "A"),
            line("2026-12-20", -1100.0, "B"),
            line("2027-01-05", 1.0, "A"),
        ];
        let (into, out) = usual_month(&lines, "2027-01-11").unwrap_or_default();
        assert!((into - 4000.0).abs() < 0.001);
        assert!((out - 1100.0).abs() < 0.001);
        // Two full months say nothing yet.
        assert_eq!(usual_month(&lines[3..], "2027-01-11"), None);
    }

    #[test]
    fn vat_is_due_the_month_after_the_quarter() {
        assert_eq!(
            vat_due_of_quarter("2026-12-29").as_deref(),
            Some("2027-01-31")
        );
        assert_eq!(
            vat_due_of_quarter("2027-01-11").as_deref(),
            Some("2027-04-30")
        );
        assert_eq!(
            vat_due_of_quarter("2027-02-28").as_deref(),
            Some("2027-04-30")
        );
    }
}
