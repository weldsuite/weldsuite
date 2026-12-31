//! An iCalendar recurrence rule (`RRULE`) as Graph's `patternedRecurrence`.

use jiff::civil::{Date, Weekday};
use serde_json::{Value, json};

const DAYS: [(&str, &str); 7] = [
    ("MO", "monday"),
    ("TU", "tuesday"),
    ("WE", "wednesday"),
    ("TH", "thursday"),
    ("FR", "friday"),
    ("SA", "saturday"),
    ("SU", "sunday"),
];

fn day_name(code: &str) -> Option<&'static str> {
    DAYS.iter()
        .find(|(short, _)| *short == code)
        .map(|(_, name)| *name)
}

fn name_of(day: Weekday) -> &'static str {
    let index = usize::try_from(day.to_monday_zero_offset()).unwrap_or_default();
    DAYS[index].1
}

/// `2MO`, `-1FR` or `MO`: which one of the month, and the day.
fn split_day(value: &str) -> Option<(Option<&'static str>, &'static str)> {
    let at = value.len().checked_sub(2)?;
    let (index, code) = (value.get(..at)?, value.get(at..)?);
    let index = match index {
        "" => None,
        "1" | "+1" => Some("first"),
        "2" | "+2" => Some("second"),
        "3" | "+3" => Some("third"),
        "4" | "+4" => Some("fourth"),
        "-1" => Some("last"),
        _ => return None,
    };
    Some((index, day_name(code)?))
}

#[derive(Default)]
struct Rule<'a> {
    freq: &'a str,
    interval: u32,
    count: Option<u32>,
    until: Option<Date>,
    days: Vec<(Option<&'static str>, &'static str)>,
    month_day: Option<i8>,
    month: Option<i8>,
    week_start: Option<&'static str>,
}

fn parse(rule: &str) -> Option<Rule<'_>> {
    let mut out = Rule {
        interval: 1,
        ..Rule::default()
    };
    let rule = rule.trim();
    for part in rule.strip_prefix("RRULE:").unwrap_or(rule).split(';') {
        if part.is_empty() {
            continue;
        }
        let (key, value) = part.split_once('=')?;
        match key {
            "FREQ" => out.freq = value,
            "INTERVAL" => out.interval = value.parse().ok().filter(|n| *n > 0)?,
            "COUNT" => out.count = Some(value.parse().ok().filter(|n| *n > 0)?),
            "UNTIL" => out.until = Some(Date::strptime("%Y%m%d", value.get(..8)?).ok()?),
            "BYDAY" => out.days = value.split(',').map(split_day).collect::<Option<_>>()?,
            "BYMONTHDAY" => out.month_day = Some(value.parse().ok().filter(|d| *d > 0)?),
            "BYMONTH" => out.month = Some(value.parse().ok()?),
            "WKST" => out.week_start = Some(day_name(value)?),
            // BYSETPOS and the rest have no counterpart.
            _ => return None,
        }
    }
    Some(out)
}

/// Graph's recurrence for a rule whose first event is on `start`; `None` for
/// one Graph can't express.
pub fn recurrence(rule: &str, start: Date) -> Option<Value> {
    let rule = parse(rule)?;
    let names: Vec<&str> = rule.days.iter().map(|(_, day)| *day).collect();
    let indexed = rule.days.iter().any(|(index, _)| index.is_some());
    // The one day of the month a monthly or yearly rule names, if any.
    let relative = match rule.days.as_slice() {
        [] => None,
        [(Some(index), day)] if rule.month_day.is_none() => Some((*index, *day)),
        _ if matches!(rule.freq, "MONTHLY" | "YEARLY") => return None,
        _ => None,
    };
    let month = rule.month.unwrap_or_else(|| start.month());
    let day = rule.month_day.unwrap_or_else(|| start.day());
    let mut pattern = match (rule.freq, relative) {
        ("DAILY", _) if names.is_empty() && rule.month.is_none() && rule.month_day.is_none() => {
            json!({ "type": "daily" })
        }
        ("WEEKLY", _) if !indexed && rule.month.is_none() && rule.month_day.is_none() => {
            let days = if names.is_empty() {
                vec![name_of(start.weekday())]
            } else {
                names
            };
            json!({
                "type": "weekly",
                "daysOfWeek": days,
                "firstDayOfWeek": rule.week_start.unwrap_or("monday"),
            })
        }
        ("MONTHLY", None) if rule.month.is_none() => {
            json!({ "type": "absoluteMonthly", "dayOfMonth": day })
        }
        ("MONTHLY", Some((index, day))) if rule.month.is_none() => {
            json!({ "type": "relativeMonthly", "index": index, "daysOfWeek": [day] })
        }
        ("YEARLY", None) => json!({ "type": "absoluteYearly", "dayOfMonth": day, "month": month }),
        ("YEARLY", Some((index, day))) if rule.month.is_some() => {
            json!({ "type": "relativeYearly", "index": index, "daysOfWeek": [day], "month": month })
        }
        _ => return None,
    };
    pattern["interval"] = json!(rule.interval);
    let mut range = json!({ "type": "noEnd", "startDate": start.to_string() });
    if let Some(count) = rule.count {
        range["type"] = json!("numbered");
        range["numberOfOccurrences"] = json!(count);
    } else if let Some(until) = rule.until {
        range["type"] = json!("endDate");
        range["endDate"] = json!(until.to_string());
    }
    Some(json!({ "pattern": pattern, "range": range }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use jiff::civil::date;

    fn of(rule: &str) -> Option<Value> {
        // A Tuesday.
        recurrence(rule, date(2026, 12, 29))
    }

    #[test]
    fn rules_become_patterns() {
        assert_eq!(
            of("RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=5"),
            Some(json!({
                "pattern": {
                    "type": "weekly", "interval": 2, "daysOfWeek": ["monday", "wednesday"],
                    "firstDayOfWeek": "monday",
                },
                "range": { "type": "numbered", "startDate": "2026-12-29", "numberOfOccurrences": 5 },
            }))
        );
        assert_eq!(
            of("FREQ=WEEKLY").expect("weekly")["pattern"]["daysOfWeek"],
            json!(["tuesday"])
        );
        assert_eq!(
            of("FREQ=DAILY;UNTIL=20270131T225959Z").expect("daily")["range"],
            json!({ "type": "endDate", "startDate": "2026-12-29", "endDate": "2027-01-31" })
        );
        assert_eq!(
            of("FREQ=MONTHLY").expect("monthly")["pattern"],
            json!({ "type": "absoluteMonthly", "dayOfMonth": 29, "interval": 1 })
        );
        assert_eq!(
            of("FREQ=MONTHLY;BYDAY=-1FR").expect("last friday")["pattern"],
            json!({ "type": "relativeMonthly", "index": "last", "daysOfWeek": ["friday"], "interval": 1 })
        );
        assert_eq!(
            of("FREQ=YEARLY").expect("yearly")["pattern"],
            json!({ "type": "absoluteYearly", "dayOfMonth": 29, "month": 12, "interval": 1 })
        );
    }

    #[test]
    fn what_graph_cannot_say_is_refused() {
        for rule in [
            "FREQ=HOURLY",
            "FREQ=MONTHLY;BYDAY=MO,TU;BYSETPOS=1",
            "FREQ=MONTHLY;BYDAY=MO,TU",
            "FREQ=DAILY;BYDAY=MO",
            "FREQ=WEEKLY;INTERVAL=0",
            "nonsense",
            "",
        ] {
            assert_eq!(of(rule), None, "{rule}");
        }
    }
}
