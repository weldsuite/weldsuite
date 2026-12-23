//! What a workspace's billing mode, licence and partner allow
//! (`computeWorkspaceRestrictions` in `worker-kit/src/read-only.ts`), under
//! the install's own licence (ADR OPS-028): an install-wide ceiling above
//! every workspace.

/// Why a workspace may only be read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReadOnlyReason {
    /// The partner is suspended (unpaid statement): 403 `WORKSPACE_READ_ONLY`.
    PartnerSuspended,
    /// The licence is not active: 403 `WORKSPACE_READ_ONLY`.
    LicenceInactive,
    /// The tenant database is being moved: 503 `WORKSPACE_MOVING`.
    DatabaseMove,
    /// The install's licence expired past its grace (ADR OPS-028): 403
    /// `WORKSPACE_READ_ONLY`.
    InstallLicenceExpired,
}

impl ReadOnlyReason {
    /// The wire value: `partner_suspended`, `licence_inactive`,
    /// `database_move`, `install_licence_expired`.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::PartnerSuspended => "partner_suspended",
            Self::LicenceInactive => "licence_inactive",
            Self::DatabaseMove => "database_move",
            Self::InstallLicenceExpired => "install_licence_expired",
        }
    }

    /// From [`ReadOnlyReason::as_str`].
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "partner_suspended" => Some(Self::PartnerSuspended),
            "licence_inactive" => Some(Self::LicenceInactive),
            "database_move" => Some(Self::DatabaseMove),
            "install_licence_expired" => Some(Self::InstallLicenceExpired),
            _ => None,
        }
    }
}

/// The words a refused write carries: the `message` of the 403
/// `WORKSPACE_READ_ONLY` body (`workspaceReadOnlyBody`) or of the 503
/// `WORKSPACE_MOVING` one (`workspaceMovingBody`). No reason reads as an
/// inactive licence, as in `workspaceReadOnlyBody`. WeldAgent's module tools
/// hand it to the model, as the internal routes' error answers do.
pub fn read_only_message(reason: Option<ReadOnlyReason>) -> &'static str {
    match reason {
        Some(ReadOnlyReason::DatabaseMove) => {
            "This workspace is being moved to a new database. Try again in a minute."
        }
        Some(ReadOnlyReason::PartnerSuspended) => {
            "This workspace is read-only because the account that manages it is suspended. You can view and export your data."
        }
        Some(ReadOnlyReason::InstallLicenceExpired) => {
            "This workspace is read-only because the licence of this WeldSuite install has expired. You can view and export your data."
        }
        Some(ReadOnlyReason::LicenceInactive) | None => {
            "This workspace is read-only because its licence is not active. You can view and export your data."
        }
    }
}

/// The outcome of [`compute_workspace_restrictions`].
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct WorkspaceRestrictions {
    /// App codes the workspace is licensed for; `None` = every app.
    pub licensed_apps: Option<Vec<String>>,
    /// The workspace's plan lists its apps, so `licensed_apps` is what the
    /// plan includes: a refusal is 403 `APP_NOT_IN_PLAN`, which a bigger plan
    /// lifts, instead of `APP_NOT_LICENSED`.
    pub plan_limited: bool,
    pub read_only: bool,
    pub read_only_reason: Option<ReadOnlyReason>,
}

/// What the install's licence puts above every workspace
/// (`crate::install_licence`); no licence is no ceiling.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct InstallCeiling {
    /// App codes the install's licence covers; `None` = every app.
    pub apps: Option<Vec<String>>,
    /// The licence expired past its grace: every workspace is read-only.
    pub read_only: bool,
}

/// The master-DB facts the restrictions are computed from.
#[derive(Debug, Clone, Default)]
pub struct RestrictionInput<'a> {
    pub billing_mode: Option<&'a str>,
    /// `workspace_licences.status` and `allowed_apps`, for a partner workspace.
    pub licence: Option<(&'a str, &'a [String])>,
    pub partner_status: Option<&'a str>,
    /// The apps a direct workspace's plan lets it use (`plan_apps`); `None`
    /// = every app.
    pub plan_apps: Option<&'a [String]>,
    /// A database move in a write-blocking status.
    pub database_move_in_progress: bool,
    /// The install's licence; `None` is the community edition.
    pub install: Option<&'a InstallCeiling>,
}

/// Direct workspaces may use the apps their plan lists, or every app when it
/// lists none. A partner workspace may use the apps
/// in its licence (none without a licence row, failing closed) and is
/// read-only while its partner is suspended or its licence is not active.
/// The install's licence narrows every workspace's apps to the ones it
/// covers, and once it expired past its grace makes every workspace
/// read-only, ahead of the partner's reasons. A database move outranks them
/// all: the answer is "try again".
pub fn compute_workspace_restrictions(input: &RestrictionInput<'_>) -> WorkspaceRestrictions {
    let mut restrictions = if input.billing_mode == Some("partner") {
        let reason = if input.partner_status == Some("suspended") {
            Some(ReadOnlyReason::PartnerSuspended)
        } else if input.licence.map(|(status, _)| status) != Some("active") {
            Some(ReadOnlyReason::LicenceInactive)
        } else {
            None
        };
        WorkspaceRestrictions {
            licensed_apps: Some(
                input
                    .licence
                    .map(|(_, apps)| apps.to_vec())
                    .unwrap_or_default(),
            ),
            plan_limited: false,
            read_only: reason.is_some(),
            read_only_reason: reason,
        }
    } else {
        WorkspaceRestrictions {
            licensed_apps: input.plan_apps.map(<[String]>::to_vec),
            plan_limited: input.plan_apps.is_some(),
            ..WorkspaceRestrictions::default()
        }
    };
    if let Some(install) = input.install {
        if let Some(covered) = &install.apps {
            restrictions.licensed_apps = Some(match restrictions.licensed_apps.take() {
                Some(own) => own
                    .into_iter()
                    .filter(|app| covered.contains(app))
                    .collect(),
                None => covered.clone(),
            });
        }
        if install.read_only {
            restrictions.read_only = true;
            restrictions.read_only_reason = Some(ReadOnlyReason::InstallLicenceExpired);
        }
    }
    if input.database_move_in_progress {
        restrictions.read_only = true;
        restrictions.read_only_reason = Some(ReadOnlyReason::DatabaseMove);
    }
    restrictions
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refusal_words_follow_the_reason() {
        assert!(read_only_message(Some(ReadOnlyReason::PartnerSuspended)).contains("suspended"));
        assert!(read_only_message(Some(ReadOnlyReason::LicenceInactive)).contains("licence"));
        assert_eq!(
            read_only_message(None),
            read_only_message(Some(ReadOnlyReason::LicenceInactive))
        );
        assert!(read_only_message(Some(ReadOnlyReason::DatabaseMove)).contains("moved"));
        assert!(
            read_only_message(Some(ReadOnlyReason::InstallLicenceExpired))
                .contains("licence of this WeldSuite install")
        );
        for reason in [
            ReadOnlyReason::PartnerSuspended,
            ReadOnlyReason::LicenceInactive,
            ReadOnlyReason::DatabaseMove,
            ReadOnlyReason::InstallLicenceExpired,
        ] {
            assert_eq!(ReadOnlyReason::parse(reason.as_str()), Some(reason));
        }
        assert_eq!(ReadOnlyReason::parse("other"), None);
    }

    #[test]
    fn the_install_licence_is_a_ceiling() {
        let crm = ["weldcrm".to_owned()];
        let crm_and_desk = ["weldcrm".to_owned(), "welddesk".to_owned()];
        let install = InstallCeiling {
            apps: Some(crm_and_desk.to_vec()),
            read_only: false,
        };
        // Every app, unexpired: nothing changes.
        let open = InstallCeiling::default();
        assert_eq!(
            compute_workspace_restrictions(&RestrictionInput {
                install: Some(&open),
                ..RestrictionInput::default()
            }),
            WorkspaceRestrictions::default()
        );
        // A direct workspace gets the install's apps.
        let direct = compute_workspace_restrictions(&RestrictionInput {
            install: Some(&install),
            ..RestrictionInput::default()
        });
        assert_eq!(direct.licensed_apps, Some(crm_and_desk.to_vec()));
        assert!(!direct.read_only);
        // A partner workspace gets what both licences cover.
        let books_and_crm = ["weldbooks".to_owned(), "weldcrm".to_owned()];
        let partner = compute_workspace_restrictions(&RestrictionInput {
            billing_mode: Some("partner"),
            licence: Some(("active", &books_and_crm)),
            install: Some(&install),
            ..RestrictionInput::default()
        });
        assert_eq!(partner.licensed_apps, Some(crm.to_vec()));
        assert!(!partner.read_only);
        // Past grace: read-only, ahead of a suspended partner…
        let expired = InstallCeiling {
            apps: None,
            read_only: true,
        };
        let suspended = compute_workspace_restrictions(&RestrictionInput {
            billing_mode: Some("partner"),
            licence: Some(("active", &crm)),
            partner_status: Some("suspended"),
            install: Some(&expired),
            ..RestrictionInput::default()
        });
        assert_eq!(
            suspended.read_only_reason,
            Some(ReadOnlyReason::InstallLicenceExpired)
        );
        assert_eq!(suspended.licensed_apps, Some(crm.to_vec()));
        // …but behind a database move.
        let moving = compute_workspace_restrictions(&RestrictionInput {
            database_move_in_progress: true,
            install: Some(&expired),
            ..RestrictionInput::default()
        });
        assert_eq!(moving.read_only_reason, Some(ReadOnlyReason::DatabaseMove));
    }

    #[test]
    fn a_plan_limits_a_direct_workspace_to_its_apps() {
        let mail = ["weldmail".to_owned()];
        let direct = compute_workspace_restrictions(&RestrictionInput {
            billing_mode: Some("direct"),
            plan_apps: Some(&mail),
            ..RestrictionInput::default()
        });
        assert_eq!(direct.licensed_apps, Some(mail.to_vec()));
        assert!(direct.plan_limited);
        assert!(!direct.read_only);
        // A partner's licence decides on its own.
        let crm = ["weldcrm".to_owned()];
        let partner = compute_workspace_restrictions(&RestrictionInput {
            billing_mode: Some("partner"),
            licence: Some(("active", &crm)),
            plan_apps: Some(&mail),
            ..RestrictionInput::default()
        });
        assert_eq!(partner.licensed_apps, Some(crm.to_vec()));
        assert!(!partner.plan_limited);
    }

    #[test]
    fn partner_rules() {
        let apps = ["weldcrm".to_owned()];
        assert_eq!(
            compute_workspace_restrictions(&RestrictionInput::default()),
            WorkspaceRestrictions::default()
        );
        let active = compute_workspace_restrictions(&RestrictionInput {
            billing_mode: Some("partner"),
            licence: Some(("active", &apps)),
            ..RestrictionInput::default()
        });
        assert_eq!(active.licensed_apps, Some(apps.to_vec()));
        assert!(!active.read_only);

        let no_licence = compute_workspace_restrictions(&RestrictionInput {
            billing_mode: Some("partner"),
            ..RestrictionInput::default()
        });
        assert_eq!(no_licence.licensed_apps, Some(Vec::new()));
        assert_eq!(
            no_licence.read_only_reason,
            Some(ReadOnlyReason::LicenceInactive)
        );

        let suspended = compute_workspace_restrictions(&RestrictionInput {
            billing_mode: Some("partner"),
            licence: Some(("active", &apps)),
            partner_status: Some("suspended"),
            ..RestrictionInput::default()
        });
        assert_eq!(
            suspended.read_only_reason,
            Some(ReadOnlyReason::PartnerSuspended)
        );

        let moving = compute_workspace_restrictions(&RestrictionInput {
            database_move_in_progress: true,
            ..RestrictionInput::default()
        });
        assert_eq!(moving.licensed_apps, None);
        assert_eq!(moving.read_only_reason, Some(ReadOnlyReason::DatabaseMove));
    }
}
