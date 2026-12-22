//! WeldMail's records in a WeldHost zone: which of a mail domain's records
//! (MX, SPF, DKIM, DMARC, the ownership record) the zone holds, and writing
//! the ones it misses (ADR MAIL-019).
//!
//! Nothing that is there is changed or deleted. A record that stands in the
//! way is reported for the user to settle by hand ([`ZoneState`]): another
//! provider's MX, another SPF record (two void each other, RFC 7208 §4.5), a
//! DMARC record of the domain's own that doesn't report to WeldSuite (two
//! void each other too, RFC 7489 §6.6.3), another key at the DKIM selector, or
//! a CNAME at the name. A missing SPF record is held back while the domain's
//! mail goes to another provider: one that names WeldSuite alone would mark
//! that provider's mail as suspect. What WeldReach keeps and what is locked
//! goes through [`refusal`], as every other write does.

use serde::Serialize;
use serde_json::Value;
use weldsuite_db::PgPool;
use weldsuite_mail_dmarc::record::{Record, is_dmarc, mailto_address};

use crate::dns_host::{Created, Dns, RecordInput};
use crate::js::{as_text, text};
use crate::records::{Refusal, create_all, refusal};
use crate::sync::sync_zone;
use crate::weldreach::is_spf;

/// A record a mail domain publishes.
#[derive(Debug, Clone)]
pub struct MailRecord {
    /// `mx`, `spf`, `dkim`, `dmarc` or `verification`
    /// (`mail_domains.dns_records`).
    pub purpose: String,
    pub input: RecordInput,
}

/// Where a mail record stands in the zone, as `mail_domains.dns_records`
/// keeps it under `zone`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum ZoneState {
    /// The zone holds it.
    Present,
    /// It doesn't, and nothing stands in the way.
    Missing,
    /// Records with these values stand in the way.
    Conflict { found: Vec<String> },
    /// The SPF record, held back while these MX hosts, another provider's,
    /// receive the domain's mail.
    Held { found: Vec<String> },
    /// A locked record stands in the way.
    Locked { found: Vec<String>, reason: String },
    /// WeldReach keeps this record for the domain.
    WeldReach { found: Vec<String> },
    /// The DNS host could not be read or refused the record, in its words.
    Failed { message: String },
}

/// What [`publish`] did.
#[derive(Debug, Clone)]
pub struct Published {
    /// The records written now, for their entity events.
    pub written: Vec<RecordInput>,
    /// Where each asked record stands afterwards, in the order asked.
    pub states: Vec<ZoneState>,
}

fn bare(name: &str) -> String {
    name.trim().trim_end_matches('.').to_lowercase()
}

/// The term of an SPF record that lets WeldSuite send: its include, or `mx`
/// where the install has none.
fn spf_term(value: &str) -> Option<&str> {
    value
        .split_whitespace()
        .find(|term| term.starts_with("include:") || *term == "mx")
}

/// The key of a DKIM record (`p=`).
fn dkim_key(value: &str) -> Option<&str> {
    value
        .split(';')
        .map(str::trim)
        .find_map(|part| part.strip_prefix("p="))
}

/// Whether a record valued `found` does what the record valued `wanted` is
/// for. MX values are host names, without their priority; TXT values are
/// unquoted. An SPF record serves when it includes WeldSuite among others,
/// and any DMARC record does.
pub fn serves(purpose: &str, wanted: &str, found: &str) -> bool {
    match purpose {
        "mx" => bare(found) == bare(wanted),
        "spf" => {
            is_spf(found)
                && spf_term(wanted).is_some_and(|wanted| {
                    found
                        .split_whitespace()
                        .any(|term| term.eq_ignore_ascii_case(wanted))
                })
        }
        "dkim" => dkim_key(found).is_some() && dkim_key(found) == dkim_key(wanted),
        "dmarc" => is_dmarc(found),
        "verification" => found == wanted,
        _ => false,
    }
}

/// Whether the domain's DMARC record `found` needs nothing of `wanted`: it
/// says the same, or receivers can use it and it sends its reports to every
/// address `wanted` names. Its policy is the domain's own business.
fn dmarc_suffices(wanted: &str, found: &str) -> bool {
    let (Some(wanted), Some(found)) = (Record::parse(wanted), Record::parse(found)) else {
        return false;
    };
    if wanted.render() == found.render() {
        return true;
    }
    let reports = wanted.policy().map(|policy| policy.rua).unwrap_or_default();
    found.policy().is_some()
        && reports
            .iter()
            .filter_map(|uri| mailto_address(uri))
            .all(|address| found.reports_to(&address))
}

/// Where a record stands among the zone's rows.
enum Standing<'a> {
    Present,
    Missing,
    Conflict(Vec<&'a Value>),
}

fn value_of(row: &Value) -> &str {
    text(row, "value").unwrap_or_default()
}

fn values_of(rows: &[&Value]) -> Vec<String> {
    rows.iter().map(|row| value_of(row).to_owned()).collect()
}

/// The rows of the zone at `name`, of one type.
fn rows_at<'a>(rows: &'a [Value], name: &str, kind: &str) -> Vec<&'a Value> {
    let name = bare(name);
    rows.iter()
        .filter(|row| text(row, "type") == Some(kind))
        .filter(|row| bare(text(row, "name").unwrap_or_default()) == name)
        .collect()
}

fn standing<'a>(record: &MailRecord, rows: &'a [Value]) -> Standing<'a> {
    let input = &record.input;
    let aliases = rows_at(rows, &input.name, "CNAME");
    if !aliases.is_empty() {
        return Standing::Conflict(aliases);
    }
    let mut same_name = rows_at(rows, &input.name, &input.kind);
    let served = |row: &&Value| serves(&record.purpose, &input.content, value_of(row));
    let (present, rivals) = match record.purpose.as_str() {
        // Beside others it counts, as it does for the lookup: WeldSuite's MX
        // still receives, and what else is there is the customer's choice.
        "mx" | "dkim" => (same_name.iter().any(served), same_name),
        "spf" => {
            same_name.retain(|row| is_spf(value_of(row)));
            (same_name.len() == 1 && served(&same_name[0]), same_name)
        }
        "dmarc" => {
            same_name.retain(|row| is_dmarc(value_of(row)));
            let suffices = |row: &&Value| dmarc_suffices(&input.content, value_of(row));
            (same_name.len() == 1 && suffices(&same_name[0]), same_name)
        }
        // Any number of TXT records may prove the domain.
        _ => (same_name.iter().any(served), Vec::new()),
    };
    if present {
        Standing::Present
    } else if rivals.is_empty() {
        Standing::Missing
    } else {
        Standing::Conflict(rivals)
    }
}

/// Where each record stands among the zone's `rows`.
pub async fn states(
    db: &PgPool,
    zone_id: &str,
    wanted: &[MailRecord],
    rows: &[Value],
) -> Result<Vec<ZoneState>, sea_orm::DbErr> {
    let standings: Vec<Standing> = wanted.iter().map(|record| standing(record, rows)).collect();
    let other_mx: Vec<String> = wanted
        .iter()
        .zip(&standings)
        .find_map(|(record, standing)| match standing {
            Standing::Conflict(rows) if record.purpose == "mx" => Some(values_of(rows)),
            _ => None,
        })
        .unwrap_or_default();
    let mut states = Vec::with_capacity(wanted.len());
    for (record, standing) in wanted.iter().zip(&standings) {
        states.push(match standing {
            Standing::Present => ZoneState::Present,
            Standing::Missing if record.purpose == "spf" && !other_mx.is_empty() => {
                ZoneState::Held {
                    found: other_mx.clone(),
                }
            }
            Standing::Missing => refusal(db, zone_id, None, Some(&record.input))
                .await?
                .map_or(ZoneState::Missing, |refusal| refused(&refusal, Vec::new())),
            Standing::Conflict(rows) => conflict(db, zone_id, rows).await?,
        });
    }
    Ok(states)
}

/// The state of a record these rows stand in the way of: who keeps them,
/// when someone does.
async fn conflict(
    db: &PgPool,
    zone_id: &str,
    rows: &[&Value],
) -> Result<ZoneState, sea_orm::DbErr> {
    for row in rows {
        if let Some(refusal) = refusal(db, zone_id, Some(row), None).await? {
            return Ok(refused(&refusal, values_of(rows)));
        }
    }
    Ok(ZoneState::Conflict {
        found: values_of(rows),
    })
}

fn refused(refusal: &Refusal, found: Vec<String>) -> ZoneState {
    match refusal {
        Refusal::ManagedByWeldReach => ZoneState::WeldReach { found },
        Refusal::Locked(reasons) => ZoneState::Locked {
            found,
            reason: reasons.first().map(as_text).unwrap_or_default(),
        },
    }
}

/// The record as it is written: with the TTL of the record set it joins, as
/// the records of one name and type share theirs.
fn as_written(record: &MailRecord, rows: &[Value]) -> RecordInput {
    let mut input = record.input.clone();
    if input.ttl.is_none() {
        input.ttl = rows_at(rows, &input.name, &input.kind)
            .first()
            .and_then(|row| row.get("ttl"))
            .and_then(Value::as_f64);
    }
    input
}

/// Writes the records the zone misses, as the DNS host has it now, and says
/// where each stands. Nothing is written when the zone can't be read, and a
/// repeated call writes nothing. A failure at the DNS host is a
/// [`ZoneState::Failed`], never an error.
pub async fn publish(
    db: &PgPool,
    dns: &Dns,
    zone_id: &str,
    external_zone_id: &str,
    wanted: &[MailRecord],
) -> Result<Published, sea_orm::DbErr> {
    let zone = sync_zone(db, dns, zone_id, Some(external_zone_id)).await?;
    let mut states = states(db, zone_id, wanted, &zone.records).await?;
    let missing: Vec<usize> = states
        .iter()
        .enumerate()
        .filter(|(_, state)| **state == ZoneState::Missing)
        .map(|(index, _)| index)
        .collect();
    let mut written = Vec::new();
    if !zone.ok {
        let message = zone.error.unwrap_or_default();
        for index in missing {
            states[index] = ZoneState::Failed {
                message: message.clone(),
            };
        }
        return Ok(Published { written, states });
    }
    if missing.is_empty() {
        return Ok(Published { written, states });
    }
    let inputs: Vec<RecordInput> = missing
        .iter()
        .map(|index| as_written(&wanted[*index], &zone.records))
        .collect();
    let (outcomes, after) = create_all(db, dns, zone_id, external_zone_id, &inputs).await?;
    for ((index, input), outcome) in missing.into_iter().zip(inputs).zip(outcomes) {
        states[index] = match outcome {
            Ok(outcome) => {
                if outcome == Created::Created {
                    written.push(input);
                }
                ZoneState::Present
            }
            // Refused or unanswered, but there: another request wrote it.
            Err(_) if matches!(standing(&wanted[index], &after.records), Standing::Present) => {
                ZoneState::Present
            }
            Err(message) => ZoneState::Failed { message },
        };
    }
    Ok(Published { written, states })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const SPF: &str = "v=spf1 include:_spf.weldsuite.test ~all";
    const DMARC: &str = "v=DMARC1; p=none; rua=mailto:dmarc@reports.test";

    fn record(purpose: &str, kind: &str, name: &str, content: &str) -> MailRecord {
        MailRecord {
            purpose: purpose.to_owned(),
            input: RecordInput {
                kind: kind.to_owned(),
                name: name.to_owned(),
                content: content.to_owned(),
                ttl: None,
                priority: (kind == "MX").then_some(10.0),
                comment: None,
            },
        }
    }

    fn row(kind: &str, name: &str, value: &str) -> Value {
        json!({ "type": kind, "name": name, "value": value, "ttl": 300 })
    }

    /// `None` when the zone holds it, else the values in its way.
    fn rivals(record: &MailRecord, rows: &[Value]) -> Option<Vec<String>> {
        match standing(record, rows) {
            Standing::Present => None,
            Standing::Missing => Some(Vec::new()),
            Standing::Conflict(rows) => Some(values_of(&rows)),
        }
    }

    #[test]
    fn an_mx_conflicts_unless_ours_is_among_them() {
        let mx = record("mx", "MX", "acme.test", "mx.weldsuite.test");
        assert_eq!(rivals(&mx, &[]), Some(vec![]));
        let google = row("MX", "acme.test", "aspmx.l.google.com");
        assert_eq!(
            rivals(&mx, std::slice::from_ref(&google)),
            Some(vec!["aspmx.l.google.com".to_owned()])
        );
        let ours = row("MX", "Acme.test.", "MX.weldsuite.test.");
        assert_eq!(rivals(&mx, &[google, ours]), None);
        // Another name's MX is not in the way.
        let sub = row("MX", "sub.acme.test", "mx.other.test");
        assert_eq!(rivals(&mx, &[sub]), Some(vec![]));
    }

    #[test]
    fn one_spf_record_serves_and_two_never_do() {
        let spf = record("spf", "TXT", "acme.test", SPF);
        let site = row("TXT", "acme.test", "google-site-verification=1");
        assert_eq!(rivals(&spf, std::slice::from_ref(&site)), Some(vec![]));
        let other = row("TXT", "acme.test", "v=spf1 include:_spf.google.com ~all");
        assert_eq!(
            rivals(&spf, &[site, other.clone()]),
            Some(vec!["v=spf1 include:_spf.google.com ~all".to_owned()])
        );
        let both = row(
            "TXT",
            "acme.test",
            "v=spf1 include:_spf.google.com include:_spf.weldsuite.test ~all",
        );
        assert_eq!(rivals(&spf, &[both]), None);
        let ours = row("TXT", "acme.test", SPF);
        assert_eq!(rivals(&spf, &[ours, other]).map(|r| r.len()), Some(2));
    }

    #[test]
    fn a_dkim_key_and_a_dmarc_record_of_their_own_conflict() {
        let name = "ws1._domainkey.acme.test";
        let dkim = record("dkim", "TXT", name, "v=DKIM1; k=rsa; p=ABC");
        assert_eq!(rivals(&dkim, &[row("TXT", name, "v=DKIM1; p=ABC")]), None);
        assert_eq!(
            rivals(&dkim, &[row("TXT", name, "v=DKIM1; p=XYZ")]).map(|r| r.len()),
            Some(1)
        );
        // Nothing can stand beside a CNAME.
        assert_eq!(
            rivals(&dkim, &[row("CNAME", name, "dkim.other.test")]),
            Some(vec!["dkim.other.test".to_owned()])
        );

        let dmarc = record("dmarc", "TXT", "_dmarc.acme.test", DMARC);
        let at = |value: &str| row("TXT", "_dmarc.acme.test", value);
        assert_eq!(rivals(&dmarc, &[at("unrelated")]), Some(vec![]));
        assert_eq!(
            rivals(
                &dmarc,
                &[at("v=DMARC1;p=none;rua=mailto:dmarc@reports.test")]
            ),
            None
        );
        assert_eq!(
            rivals(&dmarc, &[at("v=DMARC1; p=reject")]),
            Some(vec!["v=DMARC1; p=reject".to_owned()])
        );
        // Its own record that reports to WeldSuite as well: nothing to do.
        let own = at("v=DMARC1; p=reject; rua=mailto:me@acme.test,mailto:dmarc@reports.test");
        assert_eq!(rivals(&dmarc, &[own]), None);
        // An install without a report address asks nothing of a usable record.
        let plain = record("dmarc", "TXT", "_dmarc.acme.test", "v=DMARC1; p=none");
        assert_eq!(rivals(&plain, &[at("v=DMARC1; p=reject")]), None);
        assert_eq!(rivals(&plain, &[at("v=DMARC1")]).map(|r| r.len()), Some(1));
        assert_eq!(
            rivals(&dmarc, &[at(DMARC), at("v=DMARC1; p=reject")]).map(|r| r.len()),
            Some(2)
        );
    }

    #[test]
    fn a_record_joins_its_set_with_the_sets_ttl() {
        let spf = record("spf", "TXT", "acme.test", SPF);
        let site = row("TXT", "acme.test", "google-site-verification=1");
        assert_eq!(as_written(&spf, &[site]).ttl, Some(300.0));
        assert_eq!(as_written(&spf, &[]).ttl, None);
    }

    #[test]
    fn states_are_told_by_their_name() {
        let json = |state: &ZoneState| serde_json::to_value(state).expect("json");
        assert_eq!(json(&ZoneState::Present), json!({ "state": "present" }));
        assert_eq!(
            json(&ZoneState::WeldReach { found: vec![] }),
            json!({ "state": "weldreach", "found": [] })
        );
        assert_eq!(
            json(&ZoneState::Locked {
                found: vec!["mx.test".to_owned()],
                reason: "Pinned".to_owned()
            }),
            json!({ "state": "locked", "found": ["mx.test"], "reason": "Pinned" })
        );
    }
}
