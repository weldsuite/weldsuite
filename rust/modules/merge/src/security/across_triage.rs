//! Triage of one finding for the surfaces that are not the member routes:
//! WeldConnect's `merge.update_finding` and WeldAgent's
//! `merge_update_finding`. The same rules as `PATCH /security/findings/:id`,
//! which `findings.rs` owns and this calls: `open` or `dismissed` only
//! (`fixed` is a scan's verdict), a dismissal needs a resolution that fits
//! the kind, an expiry must be in the future, reopening clears resolution,
//! note and expiry.
//!
//! The caller checks `merge_security:triage` for the member it acts for.

use sea_orm::{DbErr, EntityTrait};
use serde_json::{Map, Value, json};
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::validation::{Field, Format, Issues, Presence, Text};
use weldsuite_schema::tenant::merge_findings;

use super::findings::{Triage, apply, dismissal, future_instant};
use crate::PendingEvent;
use crate::db::now_at;

/// `Resolution` of the contract.
pub(crate) const RESOLUTIONS: [&str; 5] = [
    "false_positive",
    "accepted_risk",
    "not_affected",
    "wont_fix",
    "revoked",
];

/// The longest note a triage keeps.
const MAX_NOTE: usize = 2000;

/// What a triage asks for, as validated.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct TriageInput {
    pub(crate) finding_id: String,
    /// `open` or `dismissed`.
    pub(crate) status: String,
    pub(crate) resolution: Option<String>,
    pub(crate) note: Option<String>,
    /// An ISO time.
    pub(crate) dismissed_until: Option<String>,
}

/// Reads `{ findingId, status, resolution?, note?, dismissedUntil? }`.
pub(crate) fn read_triage_input(issues: &mut Issues, fields: &Map<String, Value>) -> TriageInput {
    let finding_id = issues
        .text(fields, "findingId", Presence::Required, Some(1), None)
        .into_option()
        .unwrap_or_default();
    let status = issues
        .choice(fields, "status", Presence::Required, &["open", "dismissed"])
        .into_option()
        .unwrap_or_default();
    let resolution = issues
        .choice(fields, "resolution", Presence::Nullish, &RESOLUTIONS)
        .into_option();
    let note = issues
        .text(fields, "note", Presence::Nullish, None, Some(MAX_NOTE))
        .into_option();
    let dismissed_until = match issues.text_with(
        fields,
        "dismissedUntil",
        Presence::Nullish,
        Text {
            format: Some(Format::DatetimeOffset),
            ..Text::default()
        },
    ) {
        Field::Set(until) => Some(until),
        _ => None,
    };
    TriageInput {
        finding_id,
        status,
        resolution,
        note,
        dismissed_until,
    }
}

/// Why a triage was refused.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum TriageRefusal {
    NotFound,
    Invalid(&'static str),
}

/// The entity event data of a finding: ids, rule, severity and state. No
/// snippet, no secret preview, no secret fingerprint.
pub(crate) fn finding_event_data(finding: &merge_findings::Model) -> Value {
    json!({
        "id": finding.id,
        "repositoryId": finding.repository_id,
        "kind": finding.kind,
        "ruleId": finding.rule_id,
        "title": finding.title,
        "severity": finding.severity,
        "status": finding.status,
        "resolution": finding.resolution,
        "packageName": finding.package_name,
        "filePath": finding.file_path,
        "knownExploited": finding.known_exploited,
        "issueId": finding.issue_id,
    })
}

/// Triages a finding: the row after, and the events to publish (none when
/// the finding was already in the requested state). The rules and the write
/// are the route's (`findings::dismissal`, `findings::apply`): a resolution
/// that fits the kind, a `dismissedUntil` in the future, `fixed_at` cleared
/// by a dismissal, the SLA date set by a reopening.
pub(crate) async fn triage(
    db: &PgPool,
    input: &TriageInput,
    user_id: &str,
) -> Result<Result<(merge_findings::Model, Vec<PendingEvent>), TriageRefusal>, DbErr> {
    let Some(before) = find_model(db, &input.finding_id).await? else {
        return Ok(Err(TriageRefusal::NotFound));
    };
    let (_, now) = now_at();
    let plan = match input.status.as_str() {
        "dismissed" => {
            let until = match input
                .dismissed_until
                .as_deref()
                .map(|iso| future_instant(iso, now))
            {
                None => None,
                Some(Ok(at)) => Some(at),
                Some(Err(message)) => return Ok(Err(TriageRefusal::Invalid(message))),
            };
            dismissal(
                &before.kind,
                input.resolution.clone(),
                input.note.clone(),
                until,
            )
        }
        "open" => Ok(Triage::Reopen),
        _ => Err("The status must be open or dismissed"),
    };
    let plan = match plan {
        Ok(plan) => plan,
        Err(message) => return Ok(Err(TriageRefusal::Invalid(message))),
    };
    let (_, events) = apply(db, user_id, std::slice::from_ref(&before.id), &plan).await?;
    // Already in that state: the finding as it is.
    let after = find_model(db, &before.id).await?.unwrap_or(before);
    Ok(Ok((after, events)))
}

async fn find_model(db: &PgPool, id: &str) -> Result<Option<merge_findings::Model>, DbErr> {
    Ok(merge_findings::Entity::find_by_id(id.to_owned())
        .one(&orm(db))
        .await?
        .filter(|finding| finding.deleted_at.is_none()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_input_needs_a_finding_and_a_status() {
        let mut issues = Issues::default();
        let fields = serde_json::from_value::<Map<String, Value>>(json!({
            "findingId": "mfd_1", "status": "dismissed", "resolution": "wont_fix",
            "note": "later", "dismissedUntil": "2030-01-01T00:00:00Z"
        }))
        .unwrap_or_default();
        let input = read_triage_input(&mut issues, &fields);
        assert!(issues.finish().is_ok());
        assert_eq!(input.finding_id, "mfd_1");
        assert_eq!(input.resolution.as_deref(), Some("wont_fix"));
        assert_eq!(
            input.dismissed_until.as_deref(),
            Some("2030-01-01T00:00:00Z")
        );

        let mut issues = Issues::default();
        read_triage_input(&mut issues, &Map::new());
        assert!(issues.finish().is_err());
    }

    #[test]
    fn a_dismissal_follows_the_routes_rules() {
        // `revoked` is for secrets only.
        assert!(dismissal("dependency", Some("revoked".to_owned()), None, None).is_err());
        assert!(dismissal("secret", Some("revoked".to_owned()), None, None).is_ok());
        assert!(dismissal("code", None, None, None).is_err());
    }

    #[test]
    fn an_expiry_in_the_past_is_refused() {
        let now = time::OffsetDateTime::UNIX_EPOCH + time::Duration::days(100);
        assert!(future_instant("1970-01-02T00:00:00Z", now).is_err());
        assert!(future_instant("2030-01-01T00:00:00Z", now).is_ok());
        assert!(future_instant("not a date", now).is_err());
    }
}
