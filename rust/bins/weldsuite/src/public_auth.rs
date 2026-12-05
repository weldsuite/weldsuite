//! The `auth` block `/config.json` sends with an OIDC provider (ADR SEC-012,
//! self-hosted plan E2): what the platform and the mobile apps sign in with
//! (`packages/clients/app-api-client/src/schemas/runtime-config.ts`).
//!
//! | Field | Claim mode (Zitadel) | Header mode (WeldID, a customer's own provider) |
//! |---|---|---|
//! | `scopes` | `openid profile email offline_access urn:zitadel:iam:org:projects:roles` | `openid profile email offline_access` |
//! | `audienceScope` | `urn:zitadel:iam:org:project:id:{audience}:aud` | `null` (none) |
//! | `organizationScope` | `urn:zitadel:iam:org:roles:id:{orgId}` | `null` (none: switching workspace never signs in again) |
//! | `accountUrl` | `null` | WeldID: `{issuer}/account`; otherwise `null` |
//! | `identityProvider` | `null` | WeldID: `weldid`; otherwise `null` |
//! | `workspaceSource` | `claim` | `header`: every request names its workspace in `X-Weld-Workspace` |
//! | `orgClaim` | `OIDC_ORG_CLAIM` | `null`: no claim names the workspace |
//!
//! Either mode: `clientId`, `mobileClientId`, `desktopClientId` and
//! `extensionClientId` are the platform's, the mobile apps', the desktop
//! app's and the WeldPass browser extension's clients (`OIDC_WEB_CLIENT_ID`,
//! `OIDC_MOBILE_CLIENT_ID`, `OIDC_DESKTOP_CLIENT_ID`,
//! `OIDC_EXTENSION_CLIENT_ID`).
//!
//! The claim mode values are the ones the clients used before the server
//! sent any (`DEFAULT_OIDC_SCOPES`, `ZITADEL_AUDIENCE_SCOPE` and
//! `ZITADEL_ORG_ROLES_SCOPE` in `oidc-claims.ts`), so a Zitadel install signs
//! in as before. `null` means "no such scope"; a client that finds the field
//! missing falls back to Zitadel's.
//!
//! Each of `scopes`, `audienceScope`, `organizationScope` and `accountUrl`
//! is the mode's default unless the operator sets it ([`ScopeSettings`]):
//! a customer's own provider may need its own, such as Microsoft Entra ID's
//! `api://{audience}/access_as_user` for the API's access token.

use serde_json::{Value, json};
use weldsuite_auth::{OidcSettings, WorkspaceSource};

/// The scopes every OIDC sign-in asks for.
pub(crate) const OIDC_SCOPES: [&str; 4] = ["openid", "profile", "email", "offline_access"];
/// Zitadel's scope for the project roles claim, which names the workspaces.
pub(crate) const ZITADEL_ROLES_SCOPE: &str = "urn:zitadel:iam:org:projects:roles";
/// Zitadel's scope that puts the project (the audience) in `aud`.
pub(crate) const ZITADEL_AUDIENCE_SCOPE: &str = "urn:zitadel:iam:org:project:id:{audience}:aud";
/// Zitadel's scope that narrows the roles claim to the active workspace.
pub(crate) const ZITADEL_ORGANIZATION_SCOPE: &str = "urn:zitadel:iam:org:roles:id:{orgId}";

/// A scope template the block sends: the mode's default, none, or the
/// operator's own.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) enum ScopeTemplate {
    /// Unset: the mode's default (see the module docs).
    #[default]
    Default,
    /// `none`: no such scope.
    None,
    /// The operator's template.
    Set(String),
}

impl ScopeTemplate {
    /// Unset or empty: the default; `none`: no such scope; else the template.
    fn parse(value: Option<String>) -> Self {
        match value.as_deref().map(str::trim) {
            None | Some("") => Self::Default,
            Some(value) if value.eq_ignore_ascii_case("none") => Self::None,
            Some(value) => Self::Set(value.to_owned()),
        }
    }

    /// The field's value, with `default` for the mode's.
    fn value(&self, default: Option<&str>) -> Value {
        match self {
            Self::Default => default.map_or(Value::Null, |scope| json!(scope)),
            Self::None => Value::Null,
            Self::Set(scope) => json!(scope),
        }
    }
}

/// What the operator set about the scopes a sign-in asks for (self-hosted
/// plan E2); anything unset is the mode's default.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct ScopeSettings {
    /// `OIDC_SCOPES`: every scope, space- or comma-separated; `openid`
    /// among them.
    pub(crate) scopes: Option<Vec<String>>,
    /// `OIDC_AUDIENCE_SCOPE`: the scope that puts the API in the access
    /// token's `aud`, `{audience}` standing for `OIDC_AUDIENCE`'s first
    /// value (Entra ID: `api://{audience}/access_as_user`), or `none`.
    pub(crate) audience_scope: ScopeTemplate,
    /// `OIDC_ORGANIZATION_SCOPE`: the scope that narrows a sign-in to a
    /// workspace, `{orgId}` standing for its organization (claim mode only),
    /// or `none`.
    pub(crate) organization_scope: ScopeTemplate,
    /// `OIDC_ACCOUNT_URL`: where people manage their account at the
    /// provider (Keycloak: `{issuer}/account`).
    pub(crate) account_url: Option<String>,
}

impl ScopeSettings {
    pub(crate) fn from_lookup(
        lookup: &impl Fn(&str) -> Option<String>,
        workspace_source: WorkspaceSource,
        problems: &mut Vec<String>,
    ) -> Self {
        let scopes = lookup("OIDC_SCOPES")
            .map(|value| {
                value
                    .split([' ', ','])
                    .map(str::trim)
                    .filter(|scope| !scope.is_empty())
                    .map(str::to_owned)
                    .collect::<Vec<_>>()
            })
            .filter(|scopes| !scopes.is_empty());
        if scopes
            .as_ref()
            .is_some_and(|scopes| !scopes.iter().any(|scope| scope == "openid"))
        {
            problems.push("OIDC_SCOPES must include openid".to_owned());
        }
        let organization_scope = ScopeTemplate::parse(lookup("OIDC_ORGANIZATION_SCOPE"));
        if let ScopeTemplate::Set(scope) = &organization_scope {
            if workspace_source == WorkspaceSource::Header {
                problems.push(
                    "OIDC_ORGANIZATION_SCOPE is for OIDC_WORKSPACE_SOURCE=claim: in membership mode no scope names the workspace"
                        .to_owned(),
                );
            } else if !scope.contains("{orgId}") {
                problems.push(
                    "OIDC_ORGANIZATION_SCOPE needs {orgId}, where the workspace's organization goes"
                        .to_owned(),
                );
            }
        }
        let account_url = lookup("OIDC_ACCOUNT_URL")
            .map(|url| url.trim().to_owned())
            .filter(|url| !url.is_empty());
        if account_url
            .as_deref()
            .is_some_and(|url| !url.starts_with("https://") && !url.starts_with("http://"))
        {
            problems.push("OIDC_ACCOUNT_URL must be an http(s) URL".to_owned());
        }
        Self {
            scopes,
            audience_scope: ScopeTemplate::parse(lookup("OIDC_AUDIENCE_SCOPE")),
            organization_scope,
            account_url,
        }
    }
}

/// Everything the block says about an OIDC sign-in.
pub(crate) struct OidcClients<'a> {
    pub(crate) settings: &'a OidcSettings,
    /// The operator's scopes, over the mode's defaults.
    pub(crate) scopes: &'a ScopeSettings,
    /// `OIDC_WEB_CLIENT_ID`.
    pub(crate) web_client_id: Option<&'a str>,
    /// `OIDC_MOBILE_CLIENT_ID`.
    pub(crate) mobile_client_id: Option<&'a str>,
    /// `OIDC_DESKTOP_CLIENT_ID`: the desktop app, which signs in through the
    /// system browser with a loopback redirect (RFC 8252).
    pub(crate) desktop_client_id: Option<&'a str>,
    /// `OIDC_EXTENSION_CLIENT_ID`: the WeldPass browser extension, which signs
    /// in from its service worker with a `chromiumapp.org` redirect (ADR
    /// PASS-009).
    pub(crate) extension_client_id: Option<&'a str>,
    /// `OIDC_SIGN_IN=platform`.
    pub(crate) platform_sign_in: bool,
    /// `IDENTITY_PROVIDER=weldid`: WeldID's account pages exist.
    pub(crate) weldid: bool,
}

/// The `auth` block of `/config.json`.
pub(crate) fn oidc_public_auth(clients: &OidcClients<'_>) -> Value {
    let settings = clients.settings;
    let header = settings.workspace_source == WorkspaceSource::Header;
    let scopes: Vec<&str> = match &clients.scopes.scopes {
        Some(scopes) => scopes.iter().map(String::as_str).collect(),
        None if header => OIDC_SCOPES.to_vec(),
        None => OIDC_SCOPES
            .iter()
            .copied()
            .chain([ZITADEL_ROLES_SCOPE])
            .collect(),
    };
    let zitadel_scope = |scope: &'static str| (!header).then_some(scope);
    let account_url = clients.scopes.account_url.clone().or_else(|| {
        clients
            .weldid
            .then(|| format!("{}/account", settings.issuer.trim_end_matches('/')))
    });
    let mut public = json!({
        "provider": "oidc",
        "issuer": settings.issuer,
        "clientId": clients.web_client_id,
        // The mobile apps' native client (weldsuite-documentation/plans/mobile-server-choice.md).
        "mobileClientId": clients.mobile_client_id,
        // The desktop app's native client (apps/desktop/docs/auth-handoff.md).
        "desktopClientId": clients.desktop_client_id,
        // The WeldPass browser extension's client (apps/web/weldpass-extension).
        "extensionClientId": clients.extension_client_id,
        "audience": settings.audiences.first(),
        // Header mode reads no organization claim.
        "orgClaim": (!header).then_some(settings.org_claim.as_str()),
        "scopes": scopes,
        "audienceScope": clients
            .scopes
            .audience_scope
            .value(zitadel_scope(ZITADEL_AUDIENCE_SCOPE)),
        "organizationScope": clients
            .scopes
            .organization_scope
            .value(zitadel_scope(ZITADEL_ORGANIZATION_SCOPE)),
        "accountUrl": account_url,
        // WeldSuite's own provider: the platform says the account lives in
        // WeldID, not with "your organization's identity provider".
        "identityProvider": clients.weldid.then_some("weldid"),
        "workspaceSource": settings.workspace_source.as_str(),
    });
    if clients.platform_sign_in {
        // The platform shows its own sign-in screens (ADR SEC-016).
        public["signIn"] = json!("platform");
    }
    public
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings(source: WorkspaceSource) -> OidcSettings {
        OidcSettings {
            workspace_source: source,
            ..OidcSettings::new("https://auth.eu.example/", vec!["300100".to_owned()])
        }
    }

    #[test]
    fn claim_mode_sends_zitadels_scopes_as_the_clients_default_to() {
        let settings = settings(WorkspaceSource::Claim);
        let public = oidc_public_auth(&OidcClients {
            settings: &settings,
            scopes: &ScopeSettings::default(),
            web_client_id: Some("300300"),
            mobile_client_id: None,
            desktop_client_id: None,
            extension_client_id: None,
            platform_sign_in: true,
            weldid: false,
        });
        assert_eq!(
            public,
            json!({
                "provider": "oidc",
                "issuer": "https://auth.eu.example/",
                "clientId": "300300",
                "mobileClientId": null,
                "desktopClientId": null,
                "extensionClientId": null,
                "audience": "300100",
                "orgClaim": "urn:zitadel:iam:org:id",
                "scopes": ["openid", "profile", "email", "offline_access", "urn:zitadel:iam:org:projects:roles"],
                "audienceScope": "urn:zitadel:iam:org:project:id:{audience}:aud",
                "organizationScope": "urn:zitadel:iam:org:roles:id:{orgId}",
                "accountUrl": null,
                "identityProvider": null,
                "workspaceSource": "claim",
                "signIn": "platform",
            })
        );
    }

    #[test]
    fn weldid_names_no_scopes_beyond_oidcs_and_its_account_pages() {
        let settings = settings(WorkspaceSource::Header);
        let public = oidc_public_auth(&OidcClients {
            settings: &settings,
            scopes: &ScopeSettings::default(),
            web_client_id: Some("weldsuite-web"),
            mobile_client_id: Some("weldsuite-mobile"),
            desktop_client_id: Some("weldsuite-desktop"),
            extension_client_id: Some("weldsuite-extension"),
            platform_sign_in: false,
            weldid: true,
        });
        assert_eq!(
            public["scopes"],
            json!(["openid", "profile", "email", "offline_access"])
        );
        assert_eq!(public["audienceScope"], Value::Null);
        assert_eq!(public["organizationScope"], Value::Null);
        assert_eq!(public["orgClaim"], Value::Null);
        assert_eq!(public["accountUrl"], "https://auth.eu.example/account");
        assert_eq!(public["identityProvider"], "weldid");
        assert_eq!(public["workspaceSource"], "header");
        assert_eq!(public["desktopClientId"], "weldsuite-desktop");
        assert_eq!(public["extensionClientId"], "weldsuite-extension");
        assert!(public.get("signIn").is_none());

        // A customer's own provider in membership mode: no account pages.
        let byo = oidc_public_auth(&OidcClients {
            settings: &settings,
            scopes: &ScopeSettings::default(),
            web_client_id: None,
            mobile_client_id: None,
            desktop_client_id: None,
            extension_client_id: None,
            platform_sign_in: false,
            weldid: false,
        });
        assert_eq!(byo["accountUrl"], Value::Null);
        assert_eq!(byo["identityProvider"], Value::Null);
        assert_eq!(byo["workspaceSource"], "header");
    }

    fn scope_settings(
        vars: &[(&str, &str)],
        source: WorkspaceSource,
    ) -> (ScopeSettings, Vec<String>) {
        let lookup = |name: &str| {
            vars.iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| (*value).to_owned())
        };
        let mut problems = Vec::new();
        let scopes = ScopeSettings::from_lookup(&lookup, source, &mut problems);
        (scopes, problems)
    }

    #[test]
    fn an_operator_sets_the_scopes_a_customers_own_provider_needs() {
        // Microsoft Entra ID: its API's scope puts the app in `aud`.
        let (scopes, problems) = scope_settings(
            &[
                ("OIDC_SCOPES", "openid profile email offline_access"),
                ("OIDC_AUDIENCE_SCOPE", "api://{audience}/access_as_user"),
                ("OIDC_ACCOUNT_URL", "https://myaccount.microsoft.com"),
            ],
            WorkspaceSource::Header,
        );
        assert!(problems.is_empty(), "{problems:?}");
        let settings = settings(WorkspaceSource::Header);
        let public = oidc_public_auth(&OidcClients {
            settings: &settings,
            scopes: &scopes,
            web_client_id: Some("5d8a4f3e-web"),
            mobile_client_id: None,
            desktop_client_id: None,
            extension_client_id: None,
            platform_sign_in: false,
            weldid: false,
        });
        assert_eq!(
            public["scopes"],
            json!(["openid", "profile", "email", "offline_access"])
        );
        assert_eq!(public["audienceScope"], "api://{audience}/access_as_user");
        assert_eq!(public["organizationScope"], Value::Null);
        assert_eq!(public["accountUrl"], "https://myaccount.microsoft.com");

        // Claim mode keeps Zitadel's unless told otherwise, and `none` drops one.
        let (scopes, problems) = scope_settings(
            &[
                ("OIDC_SCOPES", "openid,email"),
                ("OIDC_AUDIENCE_SCOPE", "none"),
            ],
            WorkspaceSource::Claim,
        );
        assert!(problems.is_empty(), "{problems:?}");
        let settings = settings(WorkspaceSource::Claim);
        let public = oidc_public_auth(&OidcClients {
            settings: &settings,
            scopes: &scopes,
            web_client_id: None,
            mobile_client_id: None,
            desktop_client_id: None,
            extension_client_id: None,
            platform_sign_in: false,
            weldid: false,
        });
        assert_eq!(public["scopes"], json!(["openid", "email"]));
        assert_eq!(public["audienceScope"], Value::Null);
        assert_eq!(
            public["organizationScope"],
            "urn:zitadel:iam:org:roles:id:{orgId}"
        );
    }

    #[test]
    fn scope_settings_that_cannot_work_are_refused() {
        let (_, problems) = scope_settings(
            &[
                ("OIDC_SCOPES", "profile email"),
                ("OIDC_ORGANIZATION_SCOPE", "org:{orgId}"),
                ("OIDC_ACCOUNT_URL", "myaccount.microsoft.com"),
            ],
            WorkspaceSource::Header,
        );
        assert_eq!(
            problems,
            [
                "OIDC_SCOPES must include openid",
                "OIDC_ORGANIZATION_SCOPE is for OIDC_WORKSPACE_SOURCE=claim: in membership mode no scope names the workspace",
                "OIDC_ACCOUNT_URL must be an http(s) URL",
            ]
        );
        let (_, problems) = scope_settings(
            &[("OIDC_ORGANIZATION_SCOPE", "urn:example:org")],
            WorkspaceSource::Claim,
        );
        assert_eq!(
            problems,
            ["OIDC_ORGANIZATION_SCOPE needs {orgId}, where the workspace's organization goes"]
        );
    }
}
