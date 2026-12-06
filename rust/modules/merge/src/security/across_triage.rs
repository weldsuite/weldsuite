//! Triage of one finding for the surfaces that are not the member routes:
//! WeldConnect's `merge.update_finding` and WeldAgent's
//! `merge_update_finding`. Same rules as `PATCH /security/findings/:id`:
//! `open` or `dismissed` only (`fixed` is a scan's verdict), a dismissal needs
//! a resolution, and reopening clears resolution, note and expiry.
//!
//! The caller checks `merge_security:triage` for the member it acts for.

use sea_orm::ActiveValue::Set;
use sea_orm::{ActiveModelTrait, DbErr, EntityTrait};
use serde_json::{Map, Value, json};
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::validation::{Field, Format, Issues, Presence, Text};
use weldsuite_schema::tenant::merge_findings;

use crate::PendingEvent;
use crate::db::{instant_opt, now_at};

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

/// The event action a status change publishes.
pub(crate) fn action_for(before: &str, after: &str) -> &'static str {
    match (before, after) {
        (b, "dismissed") if b != "dismissed" => "dismissed",
        (b, "open") if b != "open" => "reopened",
        _ => "updated",
    }
}

/// Triages a finding: the row after, and the event to publish.
pub(crate) async fn triage(
    db: &PgPool,
    input: &TriageInput,
    user_id: &str,
) -> Result<Result<(merge_findings::Model, PendingEvent), TriageRefusal>, DbErr> {
    let Some(before) = merge_findings::Entity::find_by_id(input.finding_id.clone())
        .one(&orm(db))
        .await?
        .filter(|finding| finding.deleted_at.is_none())
    else {
        return Ok(Err(TriageRefusal::NotFound));
    };
    let (resolution, note, until) = match input.status.as_str() {
        "dismissed" => {
            let Some(resolution) = input.resolution.clone() else {
                return Ok(Err(TriageRefusal::Invalid(
                    "A dismissed finding needs a resolution",
                )));
            };
            let until = instant_opt(input.dismissed_until.as_deref())?;
            (Some(resolution), input.note.clone(), until)
        }
        "open" => (None, None, None),
        _ => {
            return Ok(Err(TriageRefusal::Invalid(
                "The status must be open or dismissed",
            )));
        }
    };
    let (_, at) = now_at();
    let after = merge_findings::ActiveModel {
        id: sea_orm::ActiveValue::Unchanged(before.id.clone()),
        status: Set(input.status.clone()),
        resolution: Set(resolution),
        resolution_note: Set(note),
        dismissed_until: Set(until),
        triaged_by_user_id: Set(Some(user_id.to_owned())),
        triaged_at: Set(Some(at)),
        // Reopened by hand: not fixed any more.
        fixed_at: Set(if input.status == "open" {
            None
        } else {
            before.fixed_at
        }),
        updated_at: Set(at),
        ..Default::default()
    }
    .update(&orm(db))
    .await?;
    let action = action_for(&before.status, &after.status);
    let mut changes = Map::new();
    changes.insert(
        "status".to_owned(),
        json!({ "old": before.status, "new": after.status }),
    );
    let event = PendingEvent::new(
        "merge_finding",
        action,
        &after.id,
        finding_event_data(&after),
    )
    .with_changes(Some(changes));
    Ok(Ok((after, event)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_action_follows_the_status() {
        assert_eq!(action_for("open", "dismissed"), "dismissed");
        assert_eq!(action_for("dismissed", "open"), "reopened");
        assert_eq!(action_for("fixed", "open"), "reopened");
        assert_eq!(action_for("open", "open"), "updated");
        assert_eq!(action_for("dismissed", "dismissed"), "updated");
    }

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
}
