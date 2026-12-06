//! `weldsuite admin phone-numbers …`: the carrier numbers (DIDWW) of a
//! workspace, by hand until ordering numbers is built into the platform:
//!
//! - `list --workspace <workspace>`: the workspace's numbers.
//! - `add --workspace <workspace> --number <E.164> [--did-id <DIDWW DID id>]
//!   [--name <friendly name>] [--default] --reason <text>`: attaches a number
//!   the install holds at the carrier (tenant `voip_phone_numbers` row, master
//!   `phone_number_registry` entry); a number registered to another workspace
//!   is refused.
//! - `remove --workspace <workspace> --number <E.164> --reason <text>`: takes
//!   it away again.
//!
//! The rules and writes are `weldsuite_call::staff_numbers`; every change is
//! audited in `admin_audit_events` like the rest of `weldsuite admin`
//! (ADR SEC-014).

use serde_json::json;
use sqlx::PgPool;
use weldsuite_call::staff_numbers::{self, NewNumber, Workspace};
use weldsuite_staff_domain::access::find_workspace;
use weldsuite_staff_domain::audit::{AuditEntry, record_failure, record_success};
use weldsuite_staff_domain::{StaffError, StaffResult, staff};

use crate::admin::{or_dash, pretty, table};

/// One `phone-numbers` command.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum PhoneNumbersCommand {
    List {
        workspace: String,
    },
    Add {
        workspace: String,
        number: String,
        did_id: Option<String>,
        name: Option<String>,
        make_default: bool,
    },
    Remove {
        workspace: String,
        number: String,
    },
}

impl PhoneNumbersCommand {
    pub(crate) fn writes(&self) -> bool {
        !matches!(self, Self::List { .. })
    }

    /// From `phone-numbers <action>` and the flags the parser left.
    pub(crate) fn parse(
        action: Option<&str>,
        extra: Option<&str>,
        take: &mut dyn FnMut(&str) -> Option<String>,
    ) -> Result<Self, String> {
        if let Some(extra) = extra {
            return Err(format!("unexpected argument {extra}"));
        }
        let action = action.ok_or("phone-numbers needs an action: list, add or remove")?;
        let workspace = take("--workspace").ok_or("name the workspace: --workspace <workspace>")?;
        let number = |take: &mut dyn FnMut(&str) -> Option<String>| {
            take("--number").ok_or_else(|| "name the number: --number <E.164>".to_owned())
        };
        let command = match action {
            "list" => Self::List { workspace },
            "add" => Self::Add {
                workspace,
                number: number(take)?,
                did_id: take("--did-id"),
                name: take("--name"),
                make_default: take("--default").is_some(),
            },
            "remove" => Self::Remove {
                workspace,
                number: number(take)?,
            },
            other => return Err(format!("unknown phone-numbers action {other}")),
        };
        Ok(command)
    }
}

fn audit<'a>(
    workspace: &'a str,
    target: &'a str,
    action: &'a str,
    actor: &'a str,
    reason: &'a str,
    details: serde_json::Value,
) -> AuditEntry<'a> {
    AuditEntry {
        workspace_id: Some(workspace),
        target_type: "phone_number",
        target_id: target,
        action,
        actor_email: actor,
        reason: Some(reason),
        details: Some(details),
    }
}

fn refused(message: impl Into<String>) -> StaffError {
    StaffError::Refused(message.into())
}

/// Runs `command`; a change needs `actor` (an active non-viewer staff row) and
/// `reason`.
#[allow(
    clippy::too_many_lines,
    reason = "the list, the add and the remove, each whole"
)]
pub(crate) async fn execute(
    master: &PgPool,
    command: &PhoneNumbersCommand,
    actor: Option<&str>,
    reason: &str,
    dry_run: bool,
    json: bool,
) -> StaffResult<String> {
    let workspace_ref = match command {
        PhoneNumbersCommand::List { workspace }
        | PhoneNumbersCommand::Add { workspace, .. }
        | PhoneNumbersCommand::Remove { workspace, .. } => workspace,
    };
    let actor = if command.writes() {
        let actor = staff::writer(master, actor.unwrap_or_default()).await?;
        if reason.trim().chars().count() < 3 {
            return Err(refused("--reason is required (at least 3 characters)."));
        }
        Some(actor)
    } else {
        None
    };
    let found = find_workspace(master, workspace_ref).await?;
    if command.writes() && found.deleted {
        return Err(refused(format!(
            "{} ({}) is deleted.",
            found.name, found.id
        )));
    }
    let organization = staff_numbers::organization_of(master, &found.id)
        .await
        .map_err(refused)?;
    let workspace = Workspace {
        id: &found.id,
        clerk_org_id: organization.as_deref(),
    };
    let tenant = crate::admin_outside_eu::tenant_db(master, &found.id).await?;
    match command {
        PhoneNumbersCommand::List { .. } => {
            let rows = staff_numbers::list(&tenant).await.map_err(refused)?;
            if json {
                let rows: Vec<_> = rows
                    .iter()
                    .map(|row| {
                        json!({
                            "id": row.id,
                            "phoneNumber": row.phone_number,
                            "provider": row.provider,
                            "status": row.status,
                            "displayName": row.display_name,
                            "didId": row.provider_phone_number_id,
                            "isDefault": row.is_default,
                            "allowInbound": row.allow_inbound,
                            "allowOutbound": row.allow_outbound,
                        })
                    })
                    .collect();
                return Ok(pretty(
                    &json!({ "workspace": found.id, "phoneNumbers": rows }),
                ));
            }
            let rows: Vec<Vec<String>> = rows
                .iter()
                .map(|row| {
                    vec![
                        row.phone_number.clone(),
                        row.provider.clone(),
                        row.status.clone(),
                        if row.is_default { "yes" } else { "no" }.to_owned(),
                        if row.allow_inbound { "yes" } else { "no" }.to_owned(),
                        if row.allow_outbound { "yes" } else { "no" }.to_owned(),
                        or_dash(row.provider_phone_number_id.as_deref()),
                        or_dash(row.display_name.as_deref()),
                    ]
                })
                .collect();
            Ok(format!(
                "{} ({})\n{}",
                found.name,
                found.id,
                table(
                    &[
                        "NUMBER", "PROVIDER", "STATUS", "DEFAULT", "IN", "OUT", "DID", "NAME"
                    ],
                    &rows
                )
            ))
        }
        PhoneNumbersCommand::Add {
            number,
            did_id,
            name,
            make_default,
            ..
        } => {
            let number = staff_numbers::parse_number(number).map_err(refused)?;
            if dry_run {
                return Ok(format!(
                    "Would attach {number} to {} ({}).\n",
                    found.name, found.id
                ));
            }
            let actor = actor.as_ref().map_or_else(String::new, |a| a.email.clone());
            let action = "workspace.phone_number.add";
            let details = json!({ "number": number, "didId": did_id });
            match staff_numbers::add(
                master,
                &tenant,
                workspace,
                NewNumber {
                    number: &number,
                    did_id: did_id.as_deref(),
                    name: name.as_deref(),
                    make_default: *make_default,
                },
            )
            .await
            {
                Ok((id, number)) => {
                    record_success(
                        &weldsuite_db::orm(master),
                        &audit(&found.id, &id, action, &actor, reason, details),
                    )
                    .await?;
                    Ok(if json {
                        pretty(&json!({ "workspace": found.id, "id": id, "phoneNumber": number }))
                    } else {
                        format!(
                            "Attached {number} ({id}) to {} ({}).\n",
                            found.name, found.id
                        )
                    })
                }
                Err(error) => {
                    record_failure(
                        master,
                        &audit(&found.id, &number, action, &actor, reason, details),
                        &error,
                    )
                    .await;
                    Err(refused(error))
                }
            }
        }
        PhoneNumbersCommand::Remove { number, .. } => {
            let number = staff_numbers::parse_number(number).map_err(refused)?;
            if dry_run {
                return Ok(format!(
                    "Would take {number} away from {} ({}).\n",
                    found.name, found.id
                ));
            }
            let actor = actor.as_ref().map_or_else(String::new, |a| a.email.clone());
            let action = "workspace.phone_number.remove";
            let details = json!({ "number": number });
            match staff_numbers::remove(master, &tenant, workspace, &number).await {
                Ok(Some(id)) => {
                    record_success(
                        &weldsuite_db::orm(master),
                        &audit(&found.id, &id, action, &actor, reason, details),
                    )
                    .await?;
                    Ok(if json {
                        pretty(&json!({ "workspace": found.id, "id": id, "removed": number }))
                    } else {
                        format!(
                            "Took {number} ({id}) away from {} ({}).\n",
                            found.name, found.id
                        )
                    })
                }
                Ok(None) => Err(refused(format!(
                    "{} ({}) has no carrier number {number}.",
                    found.name, found.id
                ))),
                Err(error) => {
                    record_failure(
                        master,
                        &audit(&found.id, &number, action, &actor, reason, details),
                        &error,
                    )
                    .await;
                    Err(refused(error))
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(action: &str, flags: &[(&str, &str)]) -> Result<PhoneNumbersCommand, String> {
        let mut flags: Vec<(String, String)> = flags
            .iter()
            .map(|(flag, value)| ((*flag).to_owned(), (*value).to_owned()))
            .collect();
        let mut take = |flag: &str| {
            flags
                .iter()
                .position(|(known, _)| known == flag)
                .map(|index| flags.remove(index).1)
        };
        PhoneNumbersCommand::parse(Some(action), None, &mut take)
    }

    #[test]
    fn parses_add_with_its_options() {
        assert_eq!(
            parse(
                "add",
                &[
                    ("--workspace", "ws_1"),
                    ("--number", "+31201234567"),
                    ("--did-id", "did-1"),
                    ("--name", "Office"),
                    ("--default", ""),
                ],
            ),
            Ok(PhoneNumbersCommand::Add {
                workspace: "ws_1".to_owned(),
                number: "+31201234567".to_owned(),
                did_id: Some("did-1".to_owned()),
                name: Some("Office".to_owned()),
                make_default: true,
            })
        );
        assert_eq!(
            parse(
                "add",
                &[("--workspace", "ws_1"), ("--number", "+31201234567")]
            ),
            Ok(PhoneNumbersCommand::Add {
                workspace: "ws_1".to_owned(),
                number: "+31201234567".to_owned(),
                did_id: None,
                name: None,
                make_default: false,
            })
        );
    }

    #[test]
    fn list_and_remove_need_their_arguments() {
        assert_eq!(
            parse("list", &[("--workspace", "ws_1")]),
            Ok(PhoneNumbersCommand::List {
                workspace: "ws_1".to_owned()
            })
        );
        assert!(parse("list", &[]).is_err());
        assert!(parse("add", &[("--workspace", "ws_1")]).is_err());
        assert!(parse("remove", &[("--workspace", "ws_1")]).is_err());
        assert_eq!(
            parse(
                "remove",
                &[("--workspace", "ws_1"), ("--number", "+31201234567")]
            ),
            Ok(PhoneNumbersCommand::Remove {
                workspace: "ws_1".to_owned(),
                number: "+31201234567".to_owned(),
            })
        );
        assert!(parse("bogus", &[("--workspace", "ws_1")]).is_err());
        assert!(
            !parse("list", &[("--workspace", "ws_1")])
                .expect("list")
                .writes()
        );
    }
}
