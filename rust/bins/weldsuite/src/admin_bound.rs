//! `weldsuite admin bound …`: staff's hand on WeldBound's sending policy
//! (ADR BOUND-007), audited in `admin_audit_events` like the rest of
//! `weldsuite admin` (ADR SEC-014):
//!
//! - `show <workspace>`: the workspace's tier, daily limit and today's count,
//!   and its paused campaigns.
//! - `policy <workspace> [--tier new|standard|trusted|restricted|suspended]
//!   [--daily-limit <n>|none] [--note <text>] --reason <text>`: sets the
//!   tier, the daily limit override (`none` removes it) and the note, and
//!   marks the review done.
//! - `resume <workspace> <campaign> --reason <text>`: resumes a paused
//!   campaign as staff, which a member cannot after one resume of a campaign
//!   the policy paused.

use std::fmt::Write as _;

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder};
use serde_json::{Value, json};
use sqlx::PgPool;
use weldsuite_bound::weldsuite_bound_domain::policy::{self, StaffChange, Tier};
use weldsuite_bound::weldsuite_bound_domain::send::{self, StateError};
use weldsuite_schema::tenant::bound_campaigns as campaigns;
use weldsuite_staff_domain::access::find_workspace;
use weldsuite_staff_domain::audit::{AuditEntry, record_failure, record_success};
use weldsuite_staff_domain::staff;
use weldsuite_staff_domain::{StaffError, StaffResult};

/// One `bound` command.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum BoundCommand {
    Show {
        workspace: String,
    },
    Policy {
        workspace: String,
        tier: Option<Tier>,
        /// `Some(None)` removes the override.
        daily_limit: Option<Option<i32>>,
        note: Option<String>,
    },
    Resume {
        workspace: String,
        campaign: String,
    },
}

impl BoundCommand {
    pub(crate) fn writes(&self) -> bool {
        !matches!(self, Self::Show { .. })
    }

    /// From `bound <action> <workspace> [<campaign>]` and the flags the
    /// parser left.
    pub(crate) fn parse(
        action: Option<&str>,
        words: (Option<&str>, Option<&str>),
        take: &mut dyn FnMut(&str) -> Option<String>,
    ) -> Result<Self, String> {
        let workspace = || {
            words
                .0
                .map(str::to_owned)
                .ok_or_else(|| "name the workspace".to_owned())
        };
        match action {
            Some("show") => Ok(Self::Show {
                workspace: workspace()?,
            }),
            Some("resume") => Ok(Self::Resume {
                workspace: workspace()?,
                campaign: words
                    .1
                    .map(str::to_owned)
                    .ok_or("name the campaign: bound resume <workspace> <campaign>")?,
            }),
            Some("policy") => {
                let tier = take("--tier")
                    .map(|raw| {
                        Tier::parse(&raw).ok_or_else(|| {
                            "--tier is new, standard, trusted, restricted or suspended".to_owned()
                        })
                    })
                    .transpose()?;
                let daily_limit = take("--daily-limit")
                    .map(|raw| {
                        if raw.eq_ignore_ascii_case("none") {
                            return Ok(None);
                        }
                        raw.parse::<i32>()
                            .ok()
                            .filter(|limit| *limit >= 0)
                            .map(Some)
                            .ok_or_else(|| "--daily-limit is a number or none".to_owned())
                    })
                    .transpose()?;
                let note = take("--note");
                if tier.is_none() && daily_limit.is_none() && note.is_none() {
                    return Err("bound policy needs --tier, --daily-limit or --note".to_owned());
                }
                Ok(Self::Policy {
                    workspace: workspace()?,
                    tier,
                    daily_limit,
                    note,
                })
            }
            Some(other) => Err(format!("unknown bound action {other}")),
            None => Err("bound needs an action: show, policy or resume".to_owned()),
        }
    }
}

fn env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

fn pretty(value: &Value) -> String {
    let mut text = serde_json::to_string_pretty(value).unwrap_or_default();
    text.push('\n');
    text
}

fn refused(what: &str, error: impl std::fmt::Display) -> StaffError {
    StaffError::Refused(format!("{what}: {error}"))
}

fn limit_text(limit: Option<i64>) -> String {
    limit.map_or_else(|| "unlimited".to_owned(), |limit| limit.to_string())
}

/// Runs `command`; a change needs `actor` (an active non-viewer staff row)
/// and `reason`.
#[allow(clippy::too_many_lines, reason = "the three actions, each whole")]
pub(crate) async fn execute(
    master: &PgPool,
    command: &BoundCommand,
    actor: Option<&str>,
    reason: &str,
    dry_run: bool,
    json: bool,
) -> StaffResult<String> {
    match command {
        BoundCommand::Show { workspace } => {
            let found = find_workspace(master, workspace).await?;
            let row = policy::load(master, &found.id)
                .await
                .map_err(|e| refused("The sending policy could not be read", e))?;
            let today = time::OffsetDateTime::now_utc().date();
            let remaining = policy::remaining_today(&row, today);
            let limit =
                policy::effective_daily_limit(Tier::of_row(&row.tier), row.daily_limit_override);
            let db = crate::admin_outside_eu::tenant_db(master, &found.id).await?;
            let paused = campaigns::Entity::find()
                .filter(campaigns::Column::DeletedAt.is_null())
                .filter(campaigns::Column::Status.eq("paused"))
                .order_by_asc(campaigns::Column::Id)
                .all(&weldsuite_db::orm(&db))
                .await
                .map_err(|e| refused("The campaigns could not be read", e))?;
            if json {
                return Ok(pretty(&json!({
                    "workspace": found.id,
                    "name": found.name,
                    "tier": row.tier,
                    "dailyLimit": limit,
                    "dailyLimitOverride": row.daily_limit_override,
                    "remainingToday": remaining,
                    "goodCampaigns": row.good_campaigns,
                    "reviewRequestedAt": row.review_requested_at.map(weldsuite_events::iso_timestamp),
                    "reviewedBy": row.reviewed_by,
                    "note": row.note,
                    "pausedCampaigns": paused.iter().map(|c| json!({
                        "id": c.id,
                        "name": c.name,
                        "pauseReason": c.pause_reason,
                        "resumeCount": c.resume_count,
                    })).collect::<Vec<_>>(),
                })));
            }
            let mut out = format!(
                "{} ({})\ntier:            {}\ndaily limit:     {}{}\nremaining today: {}\ngood campaigns:  {}\n",
                found.name,
                found.id,
                row.tier,
                limit_text(limit),
                if row.daily_limit_override.is_some() {
                    " (override)"
                } else {
                    ""
                },
                limit_text(remaining),
                row.good_campaigns,
            );
            if let Some(at) = row.review_requested_at {
                let _ = writeln!(
                    out,
                    "review asked:    {}",
                    weldsuite_events::iso_timestamp(at)
                );
            }
            if let Some(note) = &row.note {
                let _ = writeln!(out, "note:            {note}");
            }
            if paused.is_empty() {
                out.push_str("no paused campaigns\n");
            } else {
                out.push_str("paused campaigns:\n");
                for c in &paused {
                    let _ = writeln!(
                        out,
                        "  {}  {}  ({}, resumed {}x)",
                        c.id,
                        c.name,
                        c.pause_reason.as_deref().unwrap_or("-"),
                        c.resume_count
                    );
                }
            }
            Ok(out)
        }
        BoundCommand::Policy {
            workspace,
            tier,
            daily_limit,
            note,
        } => {
            let actor = staff::writer(master, actor.unwrap_or_default()).await?;
            require_reason(reason)?;
            let found = find_workspace(master, workspace).await?;
            if found.deleted {
                return Err(StaffError::Refused(format!(
                    "{} ({}) is deleted.",
                    found.name, found.id
                )));
            }
            if dry_run {
                return Ok(format!(
                    "Would change the sending policy of {} ({}): tier {}, daily limit {}, note {}.\n",
                    found.name,
                    found.id,
                    tier.map_or("unchanged", Tier::as_str),
                    daily_limit.map_or_else(
                        || "unchanged".to_owned(),
                        |limit| limit.map_or_else(|| "none".to_owned(), |l| l.to_string())
                    ),
                    if note.is_some() { "set" } else { "unchanged" },
                ));
            }
            let entry_details = json!({
                "tier": tier.map(Tier::as_str),
                "dailyLimit": daily_limit,
                "note": note,
            });
            let entry = AuditEntry {
                workspace_id: Some(&found.id),
                target_type: "workspace",
                target_id: &found.id,
                action: "workspace.bound.policy",
                actor_email: &actor.email,
                reason: Some(reason),
                details: Some(entry_details),
            };
            let change = StaffChange {
                tier: *tier,
                daily_limit_override: *daily_limit,
                note: note.clone(),
                reviewed_by: actor.email.clone(),
            };
            match policy::staff_update(master, &found.id, &change).await {
                Ok(row) => {
                    record_success(&weldsuite_db::orm(master), &entry).await?;
                    Ok(if json {
                        pretty(&json!({
                            "workspace": found.id,
                            "tier": row.tier,
                            "dailyLimitOverride": row.daily_limit_override,
                        }))
                    } else {
                        format!(
                            "{} ({}) is now {}, daily limit {}.\n",
                            found.name,
                            found.id,
                            row.tier,
                            limit_text(policy::effective_daily_limit(
                                Tier::of_row(&row.tier),
                                row.daily_limit_override
                            )),
                        )
                    })
                }
                Err(error) => {
                    record_failure(master, &entry, &error.to_string()).await;
                    Err(refused("The sending policy could not be saved", error))
                }
            }
        }
        BoundCommand::Resume {
            workspace,
            campaign,
        } => {
            let actor = staff::writer(master, actor.unwrap_or_default()).await?;
            require_reason(reason)?;
            let found = find_workspace(master, workspace).await?;
            if found.deleted {
                return Err(StaffError::Refused(format!(
                    "{} ({}) is deleted.",
                    found.name, found.id
                )));
            }
            if dry_run {
                return Ok(format!(
                    "Would resume campaign {campaign} of {} ({}).\n",
                    found.name, found.id
                ));
            }
            let db = crate::admin_outside_eu::tenant_db(master, &found.id).await?;
            let entry = AuditEntry {
                workspace_id: Some(&found.id),
                target_type: "bound_campaign",
                target_id: campaign,
                action: "workspace.bound.resume",
                actor_email: &actor.email,
                reason: Some(reason),
                details: None,
            };
            match send::resume(&db, master, &found.id, campaign, true).await {
                Ok(row) => {
                    record_success(&weldsuite_db::orm(master), &entry).await?;
                    Ok(if json {
                        pretty(&json!({ "campaign": row.id, "status": row.status }))
                    } else {
                        format!(
                            "Campaign {} ({}) is {} again.\n",
                            row.name, row.id, row.status
                        )
                    })
                }
                Err(error) => {
                    let message = match &error {
                        StateError::NotFound => "There is no such campaign.".to_owned(),
                        StateError::Wrong(status) => {
                            format!("The campaign is {status}, not paused.")
                        }
                        StateError::Suspended => {
                            "The workspace is suspended: change its tier first.".to_owned()
                        }
                        StateError::NeedsStaff | StateError::ChecksFailed(_) => {
                            "The campaign cannot be resumed.".to_owned()
                        }
                        StateError::Db(error) => format!("The database failed: {error}"),
                    };
                    record_failure(master, &entry, &message).await;
                    Err(StaffError::Refused(message))
                }
            }
        }
    }
}

fn require_reason(reason: &str) -> StaffResult<()> {
    if reason.trim().chars().count() < 3 {
        return Err(StaffError::Refused(
            "--reason is required (at least 3 characters).".to_owned(),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(
        action: &str,
        words: (Option<&str>, Option<&str>),
        flags: &[(&str, &str)],
    ) -> Result<BoundCommand, String> {
        let mut flags: Vec<(String, String)> = flags
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        BoundCommand::parse(Some(action), words, &mut |name| {
            flags
                .iter()
                .position(|(k, _)| k == name)
                .map(|i| flags.remove(i).1)
        })
    }

    #[test]
    fn policy_takes_a_tier_a_limit_and_a_note() {
        let command = parse(
            "policy",
            (Some("ws_1"), None),
            &[
                ("--tier", "trusted"),
                ("--daily-limit", "none"),
                ("--note", "ok"),
            ],
        )
        .expect("valid");
        assert_eq!(
            command,
            BoundCommand::Policy {
                workspace: "ws_1".to_owned(),
                tier: Some(Tier::Trusted),
                daily_limit: Some(None),
                note: Some("ok".to_owned()),
            }
        );
        assert!(command.writes());
    }

    #[test]
    fn policy_needs_something_to_change() {
        assert!(parse("policy", (Some("ws_1"), None), &[]).is_err());
        assert!(parse("policy", (Some("ws_1"), None), &[("--tier", "gold")]).is_err());
        assert!(parse("policy", (Some("ws_1"), None), &[("--daily-limit", "-5")]).is_err());
    }

    #[test]
    fn resume_names_a_workspace_and_a_campaign() {
        assert!(parse("resume", (Some("ws_1"), None), &[]).is_err());
        let command = parse("resume", (Some("ws_1"), Some("bcmp_1")), &[]).expect("valid");
        assert!(command.writes());
        assert!(
            !parse("show", (Some("ws_1"), None), &[])
                .expect("valid")
                .writes()
        );
    }
}
