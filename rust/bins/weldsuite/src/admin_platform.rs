//! `weldsuite admin flags|apps|workspaces`: feature flag overrides, the apps
//! installed in a workspace, and the install's workspaces. The rules and
//! the writes are in `weldsuite_staff_domain::{flags, apps, workspaces}`;
//! this file parses the words after the area and prints.

use std::fmt::Write as _;

use serde_json::{Value, json};
use sqlx::PgPool;
use weldsuite_staff_domain::access::find_workspace;
use weldsuite_staff_domain::apps::{self, AppChange};
use weldsuite_staff_domain::flags::{self, FlagChange, format_value};
use weldsuite_staff_domain::workspaces::{self, Status, Suspension};
use weldsuite_staff_domain::{StaffError, StaffResult, staff};

use crate::admin::{or_dash, pretty, table};

/// One `flags`, `apps` or `workspaces` command.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum PlatformCommand {
    FlagsList {
        workspace: Option<String>,
    },
    /// `flags set` (`value`) or `flags unset`.
    FlagsChange {
        key: String,
        value: Option<String>,
        workspace: Option<String>,
    },
    AppsList {
        workspace: String,
    },
    AppsChange {
        workspace: String,
        app: String,
        enable: bool,
    },
    WorkspacesList {
        search: Option<String>,
        status: Option<Status>,
        limit: u64,
    },
    WorkspacesShow {
        workspace: String,
    },
    WorkspacesSuspend {
        workspace: String,
        suspend: bool,
        cancel_deletion: bool,
    },
}

impl PlatformCommand {
    pub(crate) fn writes(&self) -> bool {
        matches!(
            self,
            Self::FlagsChange { .. } | Self::AppsChange { .. } | Self::WorkspacesSuspend { .. }
        )
    }

    /// From `<area> <action> [<first>] [<second>]`, `--app` (which the
    /// parser takes for every area) and the flags it left.
    pub(crate) fn parse(
        area: &str,
        action: Option<&str>,
        words: (Option<&str>, Option<&str>),
        app: Option<&str>,
        take: &mut dyn FnMut(&str) -> Option<String>,
    ) -> Result<Self, String> {
        let (first, second) = words;
        let named = |what: &str| {
            first
                .map(str::to_owned)
                .ok_or_else(|| format!("name the {what}"))
        };
        if second.is_some() && !(area == "flags" && action == Some("set")) {
            return Err(format!(
                "unexpected argument {}",
                second.unwrap_or_default()
            ));
        }
        let command = match (area, action) {
            ("flags", Some("list")) => Self::FlagsList {
                workspace: take("--workspace"),
            },
            ("flags", Some("set")) => Self::FlagsChange {
                key: named("flag")?,
                value: Some(
                    second
                        .map(str::to_owned)
                        .ok_or("flags set needs the value: flags set <key> <value>")?,
                ),
                workspace: take("--workspace"),
            },
            ("flags", Some("unset")) => Self::FlagsChange {
                key: named("flag")?,
                value: None,
                workspace: take("--workspace"),
            },
            ("apps", Some("list")) => Self::AppsList {
                workspace: named("workspace")?,
            },
            ("apps", Some(word @ ("enable" | "disable"))) => Self::AppsChange {
                workspace: named("workspace")?,
                app: app.map(str::to_owned).ok_or("name the app: --app <code>")?,
                enable: word == "enable",
            },
            ("workspaces", Some("list")) => Self::WorkspacesList {
                search: take("--search"),
                status: take("--status")
                    .map(|status| Status::parse(&status).map_err(|error| error.to_string()))
                    .transpose()?,
                limit: match take("--limit") {
                    Some(limit) => limit
                        .parse::<u64>()
                        .ok()
                        .filter(|limit| (1..=10_000).contains(limit))
                        .ok_or("--limit is a number from 1 to 10000")?,
                    None => workspaces::DEFAULT_LIMIT,
                },
            },
            ("workspaces", Some("show")) => Self::WorkspacesShow {
                workspace: named("workspace")?,
            },
            ("workspaces", Some(word @ ("suspend" | "unsuspend"))) => {
                let cancel_deletion = take("--cancel-deletion").is_some();
                if cancel_deletion && word == "suspend" {
                    return Err("--cancel-deletion applies to unsuspend only".to_owned());
                }
                Self::WorkspacesSuspend {
                    workspace: named("workspace")?,
                    suspend: word == "suspend",
                    cancel_deletion,
                }
            }
            (area, Some(word)) => return Err(format!("unknown {area} action {word}")),
            ("flags", None) => return Err("flags needs an action: list, set or unset".to_owned()),
            ("apps", None) => {
                return Err("apps needs an action: list, enable or disable".to_owned());
            }
            (area, None) => {
                return Err(format!(
                    "{area} needs an action: list, show, suspend or unsuspend"
                ));
            }
        };
        if app.is_some() && !matches!(command, Self::AppsChange { .. }) {
            return Err("--app applies to apps enable and disable only".to_owned());
        }
        Ok(command)
    }
}

fn flag_value(value: Option<&Value>) -> String {
    value.map_or_else(|| "-".to_owned(), format_value)
}

fn refused(message: &str) -> StaffError {
    StaffError::Refused(message.to_owned())
}

/// Runs `command`; a change needs `actor` (an active non-viewer staff row)
/// and `reason`.
#[allow(
    clippy::too_many_lines,
    reason = "one arm per command, each printing its own result"
)]
pub(crate) async fn execute(
    master: &PgPool,
    command: &PlatformCommand,
    actor: Option<&str>,
    reason: &str,
    dry_run: bool,
    json: bool,
) -> StaffResult<String> {
    let would = if dry_run { "Would " } else { "" };
    match command {
        PlatformCommand::FlagsList { workspace } => {
            let (workspace, states) = flags::list(master, workspace.as_deref()).await?;
            if json {
                let rows: Vec<Value> = states
                    .iter()
                    .map(|state| {
                        json!({
                            "key": state.key,
                            "type": state.kind,
                            "default": state.default,
                            "everyone": state.everyone,
                            "workspace": state.workspace,
                            "effective": state.effective(),
                        })
                    })
                    .collect();
                return Ok(pretty(&json!({
                    "workspace": workspace.as_ref().map(|w| &w.id),
                    "flags": rows,
                })));
            }
            let mut header = vec!["FLAG", "TYPE", "DEFAULT", "EVERYONE"];
            if workspace.is_some() {
                header.push("WORKSPACE");
            }
            header.push("EFFECTIVE");
            let rows: Vec<Vec<String>> = states
                .iter()
                .map(|state| {
                    let mut row = vec![
                        state.key.clone(),
                        state.kind.unwrap_or("not in catalog").to_owned(),
                        flag_value(state.default.as_ref()),
                        flag_value(state.everyone.as_ref()),
                    ];
                    if workspace.is_some() {
                        row.push(flag_value(state.workspace.as_ref()));
                    }
                    row.push(flag_value(state.effective()));
                    row
                })
                .collect();
            let title = workspace
                .map(|w| format!("{} ({})\n", w.name, w.id))
                .unwrap_or_default();
            Ok(format!("{title}{}", table(&header, &rows)))
        }
        PlatformCommand::FlagsChange {
            key,
            value,
            workspace,
        } => {
            let actor = staff::writer(master, actor.unwrap_or_default()).await?;
            let outcome = flags::change(
                master,
                &actor,
                FlagChange {
                    key,
                    workspace: workspace.as_deref(),
                    value: value.as_deref(),
                    reason,
                    dry_run,
                },
            )
            .await?;
            if json {
                return Ok(pretty(&json!({
                    "key": outcome.key,
                    "workspace": outcome.workspace.as_ref().map(|w| &w.id),
                    "before": outcome.before,
                    "after": outcome.after,
                    "applied": outcome.applied,
                })));
            }
            let scope = outcome.workspace.as_ref().map_or_else(
                || "everyone".to_owned(),
                |w| format!("{} ({})", w.name, w.id),
            );
            Ok(match &outcome.after {
                Some(after) => format!(
                    "{would}{} {} for {scope}: {} (was {}).\n",
                    if dry_run { "set" } else { "Set" },
                    outcome.key,
                    format_value(after),
                    flag_value(outcome.before.as_ref()),
                ),
                None => format!(
                    "{would}{} {} for {scope} (was {}); the default or the wider value applies.\n",
                    if dry_run { "clear" } else { "Cleared" },
                    outcome.key,
                    flag_value(outcome.before.as_ref()),
                ),
            })
        }
        PlatformCommand::AppsList { workspace } => {
            let found = find_workspace(master, workspace).await?;
            let db = crate::admin_outside_eu::tenant_db(master, &found.id).await?;
            let rows = apps::list(&db).await?;
            if json {
                let rows: Vec<Value> = rows
                    .iter()
                    .map(|app| {
                        json!({
                            "appCode": app.app_code,
                            "appType": app.app_type,
                            "enabled": app.enabled,
                            "installedBy": app.installed_by,
                            "installedAt": app.installed_at,
                        })
                    })
                    .collect();
                return Ok(pretty(&json!({ "workspace": found.id, "apps": rows })));
            }
            let rows: Vec<Vec<String>> = rows
                .iter()
                .map(|app| {
                    vec![
                        app.app_code.clone(),
                        app.app_type.clone(),
                        if app.enabled { "on" } else { "off" }.to_owned(),
                        or_dash(app.installed_at.as_deref()),
                        or_dash(app.installed_by.as_deref()),
                    ]
                })
                .collect();
            Ok(format!(
                "{} ({})\n{}",
                found.name,
                found.id,
                table(&["APP", "TYPE", "STATE", "INSTALLED", "BY"], &rows)
            ))
        }
        PlatformCommand::AppsChange {
            workspace,
            app,
            enable,
        } => {
            let actor = staff::writer(master, actor.unwrap_or_default()).await?;
            let app_code = apps::app_code(app)?;
            let found = find_workspace(master, workspace).await?;
            if found.deleted {
                return Err(refused("This workspace has been deleted."));
            }
            let db = crate::admin_outside_eu::tenant_db(master, &found.id).await?;
            let outcome = apps::change(
                master,
                &db,
                &actor,
                &found,
                AppChange {
                    app_code,
                    enable: *enable,
                    reason,
                    dry_run,
                },
            )
            .await?;
            if json {
                return Ok(pretty(&json!({
                    "workspace": found.id,
                    "appCode": outcome.app_code,
                    "enabled": outcome.enable,
                    "wasEnabled": outcome.was_enabled,
                    "applied": outcome.applied,
                    "warnings": outcome.warnings,
                })));
            }
            let mut out = String::new();
            if outcome.was_enabled != outcome.enable {
                out = format!(
                    "{would}{} {} for {} ({}).\n",
                    match (dry_run, outcome.enable) {
                        (true, true) => "turn on",
                        (true, false) => "turn off",
                        (false, true) => "Turned on",
                        (false, false) => "Turned off",
                    },
                    outcome.app_code,
                    found.name,
                    found.id
                );
            }
            for warning in &outcome.warnings {
                out.push_str(warning);
                out.push('\n');
            }
            Ok(out)
        }
        PlatformCommand::WorkspacesList {
            search,
            status,
            limit,
        } => {
            let rows = workspaces::list(master, search.as_deref(), *status, *limit).await?;
            if json {
                return Ok(pretty(&Value::Array(
                    rows.iter()
                        .map(workspaces::WorkspaceSummary::json)
                        .collect(),
                )));
            }
            let rows: Vec<Vec<String>> = rows
                .iter()
                .map(|w| {
                    vec![
                        w.id.clone(),
                        w.slug.clone(),
                        w.name.clone(),
                        w.status.as_str().to_owned(),
                        or_dash(w.plan.as_deref()),
                        w.database.clone(),
                        w.created_at.clone(),
                    ]
                })
                .collect();
            Ok(table(
                &[
                    "ID", "SLUG", "NAME", "STATUS", "PLAN", "DATABASE", "CREATED",
                ],
                &rows,
            ))
        }
        PlatformCommand::WorkspacesShow { workspace } => {
            let details = workspaces::show(master, workspace).await?;
            let value = details.json();
            if json {
                return Ok(pretty(&value));
            }
            let mut out = String::new();
            if let Value::Object(fields) = value {
                let width = fields.keys().map(String::len).max().unwrap_or(0);
                for (key, field) in fields {
                    let text = match field {
                        Value::Null => "-".to_owned(),
                        Value::String(text) => text,
                        other => other.to_string(),
                    };
                    let _ = writeln!(out, "{key:<width$}  {text}");
                }
            }
            Ok(out)
        }
        PlatformCommand::WorkspacesSuspend {
            workspace,
            suspend,
            cancel_deletion,
        } => {
            let actor = staff::writer(master, actor.unwrap_or_default()).await?;
            let outcome = workspaces::change(
                master,
                &actor,
                workspace,
                Suspension {
                    suspend: *suspend,
                    cancel_deletion: *cancel_deletion,
                    reason,
                    dry_run,
                },
                async |id: String| crate::admin_outside_eu::tenant_db(master, &id).await,
            )
            .await?;
            if json {
                return Ok(pretty(&json!({
                    "workspace": outcome.workspace.id,
                    "before": outcome.before.as_str(),
                    "after": outcome.after.as_str(),
                    "migrations": outcome.migrations,
                    "applied": outcome.applied,
                    "warnings": outcome.warnings,
                })));
            }
            let mut out = String::new();
            if outcome.before != outcome.after {
                out = format!(
                    "{would}{} {} ({}): {} → {}.\n",
                    match (dry_run, suspend) {
                        (true, true) => "suspend",
                        (true, false) => "unsuspend",
                        (false, true) => "Suspended",
                        (false, false) => "Unsuspended",
                    },
                    outcome.workspace.name,
                    outcome.workspace.id,
                    outcome.before.as_str(),
                    outcome.after.as_str(),
                );
            }
            if !outcome.migrations.is_empty() {
                let _ = writeln!(
                    out,
                    "{} {} migration(s) on its database first: {}",
                    if dry_run { "Would apply" } else { "Applied" },
                    outcome.migrations.len(),
                    outcome.migrations.join(", ")
                );
            }
            for warning in &outcome.warnings {
                out.push_str(warning);
                out.push('\n');
            }
            Ok(out)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(
        area: &str,
        action: Option<&str>,
        words: (Option<&str>, Option<&str>),
        app: Option<&str>,
        flags: &[(&str, &str)],
    ) -> Result<PlatformCommand, String> {
        let mut flags: Vec<(String, String)> = flags
            .iter()
            .map(|(f, v)| ((*f).to_owned(), (*v).to_owned()))
            .collect();
        let mut take = |flag: &str| {
            flags
                .iter()
                .position(|(f, _)| f == flag)
                .map(|index| flags.remove(index).1)
        };
        PlatformCommand::parse(area, action, words, app, &mut take)
    }

    #[test]
    fn flags_set_takes_a_key_and_a_value() {
        assert_eq!(
            parse(
                "flags",
                Some("set"),
                (Some("weldreach-sending"), Some("false")),
                None,
                &[("--workspace", "acme")]
            ),
            Ok(PlatformCommand::FlagsChange {
                key: "weldreach-sending".to_owned(),
                value: Some("false".to_owned()),
                workspace: Some("acme".to_owned()),
            })
        );
        assert!(
            parse(
                "flags",
                Some("set"),
                (Some("weldreach-sending"), None),
                None,
                &[]
            )
            .is_err()
        );
        assert!(parse("flags", Some("unset"), (Some("a"), Some("b")), None, &[]).is_err());
    }

    #[test]
    fn apps_need_the_app_named() {
        assert!(parse("apps", Some("enable"), (Some("acme"), None), None, &[]).is_err());
        assert_eq!(
            parse(
                "apps",
                Some("disable"),
                (Some("acme"), None),
                Some("crm"),
                &[]
            ),
            Ok(PlatformCommand::AppsChange {
                workspace: "acme".to_owned(),
                app: "crm".to_owned(),
                enable: false,
            })
        );
    }

    #[test]
    fn workspaces_list_checks_status_and_limit() {
        assert_eq!(
            parse(
                "workspaces",
                Some("list"),
                (None, None),
                None,
                &[("--status", "suspended"), ("--limit", "5")]
            ),
            Ok(PlatformCommand::WorkspacesList {
                search: None,
                status: Some(Status::Suspended),
                limit: 5,
            })
        );
        assert!(
            parse(
                "workspaces",
                Some("list"),
                (None, None),
                None,
                &[("--status", "x")]
            )
            .is_err()
        );
        assert!(
            parse(
                "workspaces",
                Some("list"),
                (None, None),
                None,
                &[("--limit", "0")]
            )
            .is_err()
        );
    }

    #[test]
    fn cancel_deletion_is_for_unsuspend() {
        assert_eq!(
            parse(
                "workspaces",
                Some("unsuspend"),
                (Some("acme"), None),
                None,
                &[("--cancel-deletion", "")]
            ),
            Ok(PlatformCommand::WorkspacesSuspend {
                workspace: "acme".to_owned(),
                suspend: false,
                cancel_deletion: true,
            })
        );
        assert!(
            parse(
                "workspaces",
                Some("suspend"),
                (Some("acme"), None),
                None,
                &[("--cancel-deletion", "")]
            )
            .is_err()
        );
    }
}
