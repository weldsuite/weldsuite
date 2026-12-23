//! The catalogs the backend shares with the rest of WeldSuite, as Rust types.
//! `build.rs` turns `rust/catalogs/*.json` into the constants below.
//!
//! The ones the frontends also use keep their source of truth in TypeScript:
//! `pnpm rust:catalogs` exports them, and CI fails when the export is stale.
//! The ones only the backend used are edited in the JSON since the TypeScript
//! backend was deleted (ADR OPS-025).
//!
//! | Module | Source |
//! |---|---|
//! | [`entity_events`] | `packages/core/entity-events/src/events/` |
//! | [`permission_keys`], [`permissions()`] | `packages/core/permissions/src/{catalog,apps}.ts` |
//! | [`app_store()`] | `packages/core/permissions/src/app-store.ts` |
//! | [`flags`] | `packages/core/feature-flags/src/flags.ts` |
//! | [`api_modules()`] | `rust/catalogs/api-modules.json` |
//! | [`FIRST_PARTY_ORIGINS`] | `rust/catalogs/first-party-origins.json` |

use std::collections::BTreeMap;
use std::sync::LazyLock;

use serde::Deserialize;

include!(concat!(env!("OUT_DIR"), "/origins.rs"));

/// Entity events: one constant per `entity_type:action` pair
/// (`CUSTOMER_CREATED`), and [`entity_events::ALL`] for runtime checks.
pub mod entity_events {
    /// One entity event name, `customer:created` on the wire.
    #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
    pub struct EventName {
        pub entity_type: &'static str,
        pub action: &'static str,
    }

    impl EventName {
        /// `customer:created`, the wire format.
        pub fn wire(&self) -> String {
            format!("{}:{}", self.entity_type, self.action)
        }

        /// `customer.created`, the format of agent subscriptions and workflow
        /// triggers.
        pub fn dotted(&self) -> String {
            format!("{}.{}", self.entity_type, self.action)
        }
    }

    include!(concat!(env!("OUT_DIR"), "/entity_events.rs"));

    /// Whether `entity_type` is in the catalog (`isKnownEntityType`, without
    /// the runtime custom-object types).
    pub fn is_known_entity_type(entity_type: &str) -> bool {
        ALL.iter().any(|(known, _)| *known == entity_type)
    }

    /// Whether `action` is in the catalog for `entity_type` (`isKnownAction`).
    pub fn is_known_action(entity_type: &str, action: &str) -> bool {
        ALL.iter()
            .find(|(known, _)| *known == entity_type)
            .is_some_and(|(_, actions)| actions.contains(&action))
    }
}

/// Permission keys: one constant per key (`LEADS_READ` = `"leads:read"`) and
/// [`permission_keys::ALL`].
pub mod permission_keys {
    include!(concat!(env!("OUT_DIR"), "/permission_keys.rs"));
}

/// Feature flags with their type and the default used when the flag service
/// can't answer.
pub mod flags {
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub struct BoolFlag {
        pub key: &'static str,
        pub default: bool,
    }

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub struct StringFlag {
        pub key: &'static str,
        pub default: &'static str,
    }

    #[derive(Debug, Clone, Copy, PartialEq)]
    pub struct NumberFlag {
        pub key: &'static str,
        pub default: f64,
    }

    /// A JSON flag; `default_json` is the default, serialised.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub struct JsonFlag {
        pub key: &'static str,
        pub default_json: &'static str,
    }

    /// A flag of any type, as [`ALL`] lists them: what `weldsuite admin
    /// flags` checks a key and a value against.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub struct Definition {
        pub key: &'static str,
        /// `boolean`, `string`, `number` or `json`, as the catalog names it.
        pub kind: &'static str,
        /// The default, serialised as JSON.
        pub default_json: &'static str,
    }

    include!(concat!(env!("OUT_DIR"), "/flags.rs"));
}

/// One permission in the catalog.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Permission {
    pub key: String,
    pub label: String,
    pub description: Option<String>,
}

/// A permission object (`leads`, `team`, …) and its permissions.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct PermissionObject {
    pub key: String,
    pub label: String,
    pub permissions: Vec<Permission>,
}

/// A system role (`OWNER`, `ADMIN`, `MEMBER`, `VIEWER`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemRole {
    pub name: String,
    pub description: String,
    pub is_system: bool,
    /// Plain or app-qualified keys; `*` grants everything.
    pub permissions: Vec<String>,
}

/// An app and the permission objects its screens use (`PERMISSION_APPS`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct PermissionApp {
    pub code: String,
    pub label: String,
    pub objects: Vec<String>,
}

/// `permissions.json`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionCatalog {
    pub objects: Vec<PermissionObject>,
    /// Keyed by role code: `OWNER`, `ADMIN`, `MEMBER`, `VIEWER`.
    pub system_roles: BTreeMap<String, SystemRole>,
    /// The fixed access of a member with `memberType = 'EMPLOYEE'`.
    pub employee_member_permissions: Vec<String>,
    pub apps: Vec<PermissionApp>,
    /// Old and alternative app codes (`crm`, `wms`, …) → canonical code
    /// (`APP_CODE_ALIASES`).
    pub app_code_aliases: BTreeMap<String, String>,
}

/// One App Store listing (`APP_STORE` in
/// `packages/core/permissions/src/app-store.ts`). The store is code: what it
/// lists, and every word and flag of a listing, changes in that file.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreApp {
    pub code: String,
    pub name: String,
    pub description: String,
    /// A lucide icon name.
    pub icon: String,
    pub category: String,
    pub path: String,
    pub overview: String,
    pub features: Vec<String>,
    pub how_it_works: Vec<StoreAppStep>,
    pub version: String,
    pub provider: String,
    pub verified: bool,
    /// An ISO date (`2024-02-12`).
    pub released_at: String,
    pub website_url: Option<String>,
    pub documentation_url: Option<String>,
    pub contact_url: Option<String>,
    /// On request only: staff approve a workspace before it can install the
    /// app (WeldReach, ADR REACH-003).
    #[serde(default)]
    pub requires_approval: bool,
    /// Listed as a beta.
    #[serde(default)]
    pub beta: bool,
    /// The gallery at the top of the app's page, in order.
    #[serde(default)]
    pub screenshots: Vec<StoreScreenshot>,
}

/// One picture of a listing's gallery, served by the platform from
/// `apps/web/platform/public` (`url` is `/app-store/<code>/<n>.webp`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct StoreScreenshot {
    pub url: String,
    pub alt: String,
}

/// One step of a listing's "How it works".
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, serde::Serialize)]
pub struct StoreAppStep {
    pub title: String,
    pub description: String,
}

/// One API module and the paths it owns (`API_MODULES`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiModule {
    pub id: String,
    /// Worker folder under `apps/workers/`, and the hostname prefix.
    pub worker: String,
    /// Service binding app-api forwards through.
    pub binding: String,
    pub dev_port: u16,
    /// Whole-segment path prefixes; the longest match wins.
    pub prefixes: Vec<String>,
    /// Apps whose licence opens the module; `None` = never gated.
    pub apps: Option<Vec<String>>,
    /// Ported to Rust: the Kubernetes editions serve it (`RUST_PORTED_MODULES`).
    pub rust: bool,
    /// Built only in Rust, with no TypeScript worker to check it against
    /// (`RUST_ONLY_MODULES`, ADR COM-009).
    pub rust_only: bool,
}

/// `record-chat.json`: a record's chat opens to the apps of the record's
/// module too.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct RecordChat {
    /// `/api/chat-entity-channels/`.
    pub prefix: String,
    /// Entity type → owning module id.
    pub owners: BTreeMap<String, String>,
}

static PERMISSIONS: LazyLock<PermissionCatalog> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../catalogs/permissions.json"))
        .expect("permissions.json matches PermissionCatalog (checked by the tests)")
});

static RECORD_CHAT: LazyLock<RecordChat> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../catalogs/record-chat.json"))
        .expect("record-chat.json matches RecordChat (checked by the tests)")
});

static API_MODULES: LazyLock<Vec<ApiModule>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../catalogs/api-modules.json"))
        .expect("api-modules.json matches ApiModule (checked by the tests)")
});

static APP_STORE: LazyLock<Vec<StoreApp>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../catalogs/app-store.json"))
        .expect("app-store.json matches StoreApp (checked by the tests)")
});

/// `core-platform-prefixes.json` (`CORE_PLATFORM_PREFIXES`): the integration
/// prefixes, core platform and never licence-gated (ADR INT-014), though the
/// `connect` entry still owns them for Global's routing.
static CORE_PLATFORM_PREFIXES: LazyLock<Vec<String>> = LazyLock::new(|| {
    serde_json::from_str(include_str!(
        "../../../catalogs/core-platform-prefixes.json"
    ))
    .expect("core-platform-prefixes.json is a list of prefixes (checked by the tests)")
});

/// The permission catalog: objects, system roles, the employee member set and
/// the app registry.
pub fn permissions() -> &'static PermissionCatalog {
    &PERMISSIONS
}

/// The App Store's listings, in the order the store shows them.
pub fn app_store() -> &'static [StoreApp] {
    &APP_STORE
}

/// The App Store's listing of `code`, if it lists the app.
pub fn store_app(code: &str) -> Option<&'static StoreApp> {
    app_store().iter().find(|app| app.code == code)
}

/// Every API module, `core` first.
pub fn api_modules() -> &'static [ApiModule] {
    &API_MODULES
}

/// The module with this id.
pub fn api_module(id: &str) -> Option<&'static ApiModule> {
    api_modules().iter().find(|module| module.id == id)
}

/// The apps that open a path for a licensed workspace (`licenceAppsForPath`);
/// `None` when it is never gated: core paths, WeldAgent, and the integration
/// paths, whose owning prefix (longest match) is a core platform prefix.
pub fn licence_apps_for_path(path: &str) -> Option<Vec<&'static str>> {
    if owning_prefix(path).is_some_and(|(prefix, _)| CORE_PLATFORM_PREFIXES.contains(prefix)) {
        return None;
    }
    let apps: Vec<&'static str> = find_module_for_path(path)
        .apps
        .as_ref()?
        .iter()
        .map(String::as_str)
        .collect();
    let Some(rest) = path.strip_prefix(RECORD_CHAT.prefix.as_str()) else {
        return Some(apps);
    };
    let entity = rest.split(['/', '?']).next().unwrap_or("");
    let Some(owner) = RECORD_CHAT.owners.get(entity).and_then(|id| api_module(id)) else {
        return Some(apps);
    };
    let mut merged = apps;
    for app in owner.apps.iter().flatten() {
        if !merged.contains(&app.as_str()) {
            merged.push(app.as_str());
        }
    }
    Some(merged)
}

/// The app a licensed workspace lacks for `path` (`missingLicensedAppForPath`):
/// `None` when allowed, else the owning module's own app.
pub fn missing_licensed_app_for_path<S: AsRef<str>>(
    path: &str,
    licensed_apps: &[S],
) -> Option<&'static str> {
    let apps = licence_apps_for_path(path)?;
    let licensed = |code: &&str| licensed_apps.iter().any(|app| app.as_ref() == *code);
    if apps.iter().any(licensed) {
        None
    } else {
        apps.first().copied()
    }
}

/// Paths a module shares with other apps that are one app's own on a plan: the
/// prefix, its app, and whether reading it stays open. The apps of a module
/// (`api-modules.json`) say who may call it at all, and WeldMail, WeldCalendar
/// and WeldChat need contacts and tasks; without this table a plan with those
/// apps would open WeldCRM's sales pipeline, WeldFlow's projects and
/// WeldConnect's workflows too. A partner's licence keeps the wider rule.
///
/// A path not listed stays shared: companies, people, lists, activities,
/// tasks. WeldBoard, WeldMail and WeldForms list projects to link to.
const PLAN_OWN_PREFIXES: [(&str, &str, bool); 27] = [
    ("/api/crm-analytics", "weldcrm", false),
    ("/api/customer-sequences", "weldcrm", false),
    ("/api/leads", "weldcrm", false),
    ("/api/opportunities", "weldcrm", false),
    ("/api/pipeline-field-visibility", "weldcrm", false),
    ("/api/pipeline-stages", "weldcrm", false),
    ("/api/pipelines", "weldcrm", false),
    ("/api/sequences", "weldcrm", false),
    ("/api/approvals", "weldflow", false),
    ("/api/capacity", "weldflow", false),
    ("/api/goals", "weldflow", false),
    ("/api/milestones", "weldflow", false),
    ("/api/project-analytics", "weldflow", false),
    ("/api/projects", "weldflow", true),
    ("/api/sprints", "weldflow", false),
    ("/api/time-entries", "weldflow", false),
    ("/api/workflow-builder", "weldconnect", false),
    ("/api/workflow-dashboard", "weldconnect", false),
    ("/api/workflow-executions", "weldconnect", false),
    ("/api/workflow-integrations", "weldconnect", false),
    ("/api/workflow-schedules", "weldconnect", false),
    ("/api/workflow-templates", "weldconnect", false),
    ("/api/workflow-triggers", "weldconnect", false),
    ("/api/workflow-variables", "weldconnect", false),
    ("/api/workflow-versions", "weldconnect", false),
    ("/api/workflow-webhooks", "weldconnect", false),
    ("/api/workflows", "weldconnect", false),
];

/// The app a workspace limited to its plan's apps lacks for `path`: the
/// licence rule ([`missing_licensed_app_for_path`]), and for a path that is
/// one app's own ([`PLAN_OWN_PREFIXES`]) that app. `write` is a request that
/// changes something.
pub fn missing_plan_app_for_path<S: AsRef<str>>(
    path: &str,
    write: bool,
    plan_apps: &[S],
) -> Option<&'static str> {
    if let Some(missing) = missing_licensed_app_for_path(path, plan_apps) {
        return Some(missing);
    }
    PLAN_OWN_PREFIXES
        .iter()
        .find(|(prefix, app, reads_open)| {
            path.strip_prefix(prefix)
                .is_some_and(|rest| rest.is_empty() || rest.starts_with(['/', '?']))
                && (write || !reads_open)
                && !plan_apps.iter().any(|own| own.as_ref() == *app)
        })
        .map(|(_, app, _)| *app)
}

/// The module that owns `path` (`findModuleForPath`): longest whole-segment
/// prefix wins, and anything unclaimed belongs to `core`.
///
/// # Panics
///
/// Never with the exported catalog, which always has a `core` module.
pub fn find_module_for_path(path: &str) -> &'static ApiModule {
    owning_prefix(path).map_or_else(
        || {
            api_modules()
                .iter()
                .find(|m| m.id == "core")
                .expect("the catalog has a core module")
        },
        |(_, module)| module,
    )
}

/// The longest whole-segment prefix that claims `path`, with its module;
/// `None` when no module claims it.
fn owning_prefix(path: &str) -> Option<(&'static String, &'static ApiModule)> {
    api_modules()
        .iter()
        .flat_map(|module| module.prefixes.iter().map(move |prefix| (prefix, module)))
        .filter(|(prefix, _)| {
            path.strip_prefix(prefix.as_str())
                .is_some_and(|rest| rest.is_empty() || rest.starts_with(['/', '?']))
        })
        .max_by_key(|(prefix, _)| prefix.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_catalogs_parse() {
        assert_ne!(permissions().objects.len(), 0);
        assert_ne!(app_store().len(), 0);
        assert_eq!(api_modules()[0].id, "core");
    }

    #[test]
    fn the_app_store_lists_each_app_once() {
        let codes: Vec<&str> = app_store().iter().map(|app| app.code.as_str()).collect();
        let unique: std::collections::BTreeSet<&str> = codes.iter().copied().collect();
        assert_eq!(unique.len(), codes.len(), "a code is listed twice");
        assert!(store_app("weldreach").is_some_and(|app| app.requires_approval));
        assert!(store_app("weldcrm").is_some_and(|app| !app.requires_approval));
        assert!(store_app("weldnothing").is_none());
    }

    /// Every listing has a gallery of three or four pictures, numbered from
    /// one, and each picture is in the platform's public folder.
    #[test]
    fn every_listing_has_its_gallery() {
        let public = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../apps/web/platform/public");
        for app in app_store() {
            let count = app.screenshots.len();
            assert!(
                (3..=4).contains(&count),
                "{} has {count} screenshots",
                app.code
            );
            for (index, shot) in app.screenshots.iter().enumerate() {
                let url = format!("/app-store/{}/{}.webp", app.code, index + 1);
                assert_eq!(shot.url, url, "{}'s picture {}", app.code, index + 1);
                assert!(!shot.alt.trim().is_empty(), "{url} has no alt text");
                assert!(public.join(&url[1..]).is_file(), "{url} is missing");
            }
        }
    }

    /// Starter's apps share contacts and tasks with WeldCRM and WeldFlow, not
    /// their pipelines, project planning or workflows.
    #[test]
    fn a_plan_keeps_each_apps_own_paths() {
        let starter = ["weldmail", "weldcalendar", "weldchat", "weldboard"];
        let missing = |path: &str, write: bool| missing_plan_app_for_path(path, write, &starter);
        for path in [
            "/api/people/prs_1",
            "/api/companies",
            "/api/tasks/tsk_1",
            "/api/messages",
        ] {
            assert_eq!(missing(path, true), None, "{path}");
        }
        assert_eq!(missing("/api/opportunities/opp_1", false), Some("weldcrm"));
        assert_eq!(missing("/api/sprints", false), Some("weldflow"));
        assert_eq!(
            missing("/api/workflows?limit=5", false),
            Some("weldconnect")
        );
        assert_eq!(missing("/api/projects", false), None);
        assert_eq!(missing("/api/projects", true), Some("weldflow"));
        assert_eq!(missing("/api/tickets", false), Some("welddesk"));
        // Core paths and WeldAgent are on every plan.
        assert_eq!(missing("/api/me/permissions", true), None);
        // With the app the path is open.
        assert_eq!(
            missing_plan_app_for_path("/api/opportunities", true, &["weldcrm"]),
            None
        );
    }

    /// Every own path belongs to a module that lists its app: a renamed route
    /// must be renamed here.
    #[test]
    fn plan_own_prefixes_are_their_modules_paths() {
        for (prefix, app, _) in PLAN_OWN_PREFIXES {
            let (owner, module) = owning_prefix(prefix).expect(prefix);
            assert_eq!(owner, prefix);
            let apps = module.apps.as_ref().expect(prefix);
            assert_eq!(apps[0], app, "{prefix}");
        }
    }

    #[test]
    fn constants_carry_the_catalog_values() {
        assert_eq!(permission_keys::GENERAL_READ, "general:read");
        assert_eq!(
            entity_events::SIGN_ENVELOPE_COMPLETED.wire(),
            "sign_envelope:completed"
        );
        assert_eq!(
            entity_events::SIGN_ENVELOPE_COMPLETED.dotted(),
            "sign_envelope.completed"
        );
        assert_eq!(flags::WELDMAIL_OUTBOUND_GUARD.default, "shadow");
        assert!(FIRST_PARTY_ORIGINS.contains(&"https://app.weldsuite.eu"));
        assert!(FIRST_PARTY_ORIGINS.contains(&"https://app.weldsuite.org"));
    }

    #[test]
    fn every_catalog_key_has_a_constant() {
        let from_json: Vec<&str> = permissions()
            .objects
            .iter()
            .flat_map(|o| o.permissions.iter().map(|p| p.key.as_str()))
            .collect();
        assert_eq!(from_json, permission_keys::ALL);
    }

    #[test]
    fn the_declared_order_names_every_entity_type_once() {
        let mut order = entity_events::ORDER.to_vec();
        order.sort_unstable();
        let mut all: Vec<&str> = entity_events::ALL.iter().map(|(t, _)| *t).collect();
        all.sort_unstable();
        assert_eq!(order, all);
    }

    #[test]
    fn runtime_event_checks() {
        assert!(entity_events::is_known_entity_type("sign_template"));
        assert!(entity_events::is_known_action("sign_template", "created"));
        assert!(!entity_events::is_known_action("sign_template", "signed"));
        assert!(!entity_events::is_known_entity_type("co_machine"));
    }

    #[test]
    fn system_roles_are_present() {
        let roles = &permissions().system_roles;
        assert_eq!(roles["OWNER"].permissions, vec!["*".to_owned()]);
        for role in ["ADMIN", "MEMBER", "VIEWER"] {
            assert!(roles.contains_key(role), "{role}");
        }
    }

    #[test]
    fn licences_follow_the_owning_module_and_record_chats() {
        let crm = api_module("crm").expect("crm");
        let own = crm.apps.as_ref().expect("gated")[0].clone();
        let path = format!("{}/1", crm.prefixes[0]);
        assert_eq!(missing_licensed_app_for_path(&path, &[own.as_str()]), None);
        assert_eq!(
            missing_licensed_app_for_path::<&str>(&path, &[]),
            Some(own.as_str())
        );
        // Core paths are never gated.
        assert_eq!(licence_apps_for_path("/api/me/permissions"), None);
        // A company's chat also opens to the CRM's apps.
        let chat = licence_apps_for_path("/api/chat-entity-channels/company/c_1").expect("gated");
        assert!(chat.contains(&own.as_str()));
    }

    #[test]
    fn integrations_are_never_licence_gated() {
        let books_only = ["weldbooks"];
        for path in [
            "/api/integrations/connections",
            "/api/connectors/catalog",
            "/api/workflow-integrations",
            "/api/external-webhooks/whk_1",
            "/api/github-connections?workspace=ws_1",
            "/webhooks/woocommerce/return",
        ] {
            assert_eq!(licence_apps_for_path(path), None, "{path}");
            assert_eq!(
                missing_licensed_app_for_path(path, &books_only),
                None,
                "{path}"
            );
        }
        // WeldConnect's own screens still need a licence that opens it.
        assert_eq!(
            missing_licensed_app_for_path("/api/workflows", &books_only),
            Some("weldconnect")
        );
        assert_eq!(
            missing_licensed_app_for_path("/api/workflow-executions/wex_1", &books_only),
            Some("weldconnect")
        );
        // Whole segments only, and a longer prefix of another module wins.
        assert_eq!(find_module_for_path("/api/integrations-x").id, "core");
        assert_eq!(
            missing_licensed_app_for_path("/api/github-project-links", &books_only),
            Some("weldconnect")
        );
        assert_eq!(
            missing_licensed_app_for_path("/api/integrations/helpdesk/slack/callback", &books_only),
            Some("welddesk")
        );
        // Routing is unchanged: the connect entry still owns every one of them.
        let connect = api_module("connect").expect("connect");
        assert!(!CORE_PLATFORM_PREFIXES.is_empty());
        for prefix in CORE_PLATFORM_PREFIXES.iter() {
            assert!(connect.prefixes.contains(prefix), "{prefix}");
            assert_eq!(find_module_for_path(prefix).id, "connect", "{prefix}");
        }
    }

    #[test]
    fn paths_resolve_to_their_module_on_whole_segments() {
        let crm = api_modules()
            .iter()
            .find(|m| m.id == "crm")
            .expect("crm module");
        let prefix = crm.prefixes[0].clone();
        assert_eq!(find_module_for_path(&prefix).id, "crm");
        assert_eq!(find_module_for_path(&format!("{prefix}/123")).id, "crm");
        assert_eq!(find_module_for_path(&format!("{prefix}?limit=5")).id, "crm");
        assert_eq!(
            find_module_for_path(&format!("{prefix}-not-a-segment")).id,
            "core"
        );
        assert_eq!(find_module_for_path("/api/nobody-owns-this").id, "core");
    }
}
