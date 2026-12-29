//! What WeldPanel's HTTP tests share: the panel routers mounted as the
//! server mounts them (`rust/bins/weldsuite/src/routes/mod.rs`, `fn panel`),
//! with the session, tenant and permission layers a request carries there,
//! and doubles for what the routes write to and read from:
//!
//! - an in-memory cache (Valkey on the cluster): the registry records the
//!   collector reads, query results, the install check's stamp;
//! - a bus that records the entity events the mutations publish;
//! - an analytics engine with canned rows ([`FakeEngine`]);
//! - an in-memory project state ([`FakeProjectState`]): people, the live
//!   view, groups and the erased ids;
//! - an in-memory replays bucket.
//!
//! The permission refusals and the validation run without a database. The
//! rest runs on the real schema when `WELDSUITE_TEST_TENANT_URL` and
//! `WELDSUITE_TEST_MASTER_URL` are set (built by `scripts/rust-test-db.ts`;
//! CI's `Rust · checks (test)` sets both) and returns early otherwise. The
//! databases are shared: tests create rows with fresh ids and names and
//! assume nothing about what else is there.

#![allow(
    dead_code,
    unreachable_pub,
    reason = "each test binary uses part of the shared harness"
)]

use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{HeaderMap, Request, StatusCode, header};
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_panel::project_state::{
    DeleteGroupInput, EraseInput, Erasure, Group, GroupOpsInput, GroupOpsResult, GroupsPage,
    Identified, IdentifyInput, ListGroupsInput, ListPeopleInput, Live, LiveTouch,
    PanelProjectState, PeopleOpsInput, PeoplePage, Person, ProjectRef,
};
use weldsuite_panel::{AnalyticsSql, PanelState};
use weldsuite_panel_domain::query::{EngineError, PanelSqlQuery, PanelSqlResult};
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};
use weldsuite_ports::{
    BoxFuture, Cache, DynCache, DynEventBus, DynFileStore, MemoryCache, MemoryFileStore, PortError,
    RecordingEventBus,
};

pub(crate) use weldsuite_catalogs::permission_keys as keys;

/// The signed-in member, unless a test picks another.
pub(crate) const USER: &str = "user_panel_test";

/// Every `panel_*` permission (and `people:read`, which the WeldCRM person
/// card's route also asks for).
pub(crate) const ALL: &[&str] = &[
    keys::PANEL_PROJECTS_READ,
    keys::PANEL_PROJECTS_CREATE,
    keys::PANEL_PROJECTS_UPDATE,
    keys::PANEL_PROJECTS_DELETE,
    keys::PANEL_PROJECTS_MANAGE,
    keys::PANEL_REPORTS_READ,
    keys::PANEL_REPORTS_CREATE,
    keys::PANEL_REPORTS_UPDATE,
    keys::PANEL_REPORTS_DELETE,
    keys::PANEL_PEOPLE_READ,
    keys::PANEL_PEOPLE_DELETE,
    keys::PANEL_RECORDINGS_READ,
    keys::PEOPLE_READ,
];

/// A member's permissions are only what the test hands it: no member,
/// role or team rows are read.
struct NoQueries;

impl PermissionQueries for NoQueries {
    type Error = String;

    fn get_member(
        &self,
        _user_id: &str,
    ) -> impl Future<Output = Result<Option<MemberRow>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_role_permissions(
        &self,
        _role_id: &str,
    ) -> impl Future<Output = Result<Option<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_team_permissions(
        &self,
        _member_id: &str,
    ) -> impl Future<Output = Result<Vec<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(Vec::new()))
    }
}

// ---------------------------------------------------------------------------
// Databases
// ---------------------------------------------------------------------------

/// A pool that never connects: the permission checks and the validation
/// answer before any query.
pub(crate) fn lazy_pool() -> PgPool {
    sqlx::postgres::PgPoolOptions::new()
        .acquire_timeout(std::time::Duration::from_millis(200))
        .connect_lazy("postgres://nobody@127.0.0.1:1/none")
        .expect("lazy pool")
}

/// The real tenant and master schemas, or `None` to skip.
pub(crate) fn databases() -> Option<(PgPool, PgPool)> {
    let (Ok(tenant), Ok(master)) = (
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
    ) else {
        eprintln!("WELDSUITE_TEST_TENANT_URL or WELDSUITE_TEST_MASTER_URL not set; skipping");
        return None;
    };
    Some((
        master_pool(&tenant, 4).expect("tenant pool"),
        master_pool(&master, 4).expect("master pool"),
    ))
}

/// A value no other test (or run) uses.
pub(crate) fn fresh(prefix: &str) -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("clock")
        .as_nanos();
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{prefix}{nanos:x}{n}")
}

// ---------------------------------------------------------------------------
// The analytics engine
// ---------------------------------------------------------------------------

type Answer = Box<dyn Fn(&PanelSqlQuery) -> Result<Vec<Value>, String> + Send + Sync>;

/// The analytics engine: every statement the compiler sends is kept, and
/// answered by the queued answers in order, then by the default (no rows,
/// unless [`FakeEngine::answer_with`] says otherwise).
#[derive(Default)]
pub(crate) struct FakeEngine {
    queries: Mutex<Vec<PanelSqlQuery>>,
    queued: Mutex<VecDeque<Result<Vec<Value>, String>>>,
    default: Mutex<Option<Answer>>,
}

impl FakeEngine {
    /// The next statement answers `rows`.
    pub(crate) fn push_rows(&self, rows: Vec<Value>) {
        lock(&self.queued).push_back(Ok(rows));
    }

    /// The next statement fails (the route answers 502).
    pub(crate) fn push_failure(&self, message: &str) {
        lock(&self.queued).push_back(Err(message.to_owned()));
    }

    /// Statements nothing is queued for are answered by `answer`.
    pub(crate) fn answer_with(
        &self,
        answer: impl Fn(&PanelSqlQuery) -> Result<Vec<Value>, String> + Send + Sync + 'static,
    ) {
        *lock(&self.default) = Some(Box::new(answer));
    }

    /// Every statement run so far.
    pub(crate) fn queries(&self) -> Vec<PanelSqlQuery> {
        lock(&self.queries).clone()
    }

    pub(crate) fn query_count(&self) -> usize {
        lock(&self.queries).len()
    }
}

impl AnalyticsSql for FakeEngine {
    fn execute(&self, query: PanelSqlQuery) -> BoxFuture<'_, Result<PanelSqlResult, EngineError>> {
        let answer = lock(&self.queued).pop_front().unwrap_or_else(|| {
            lock(&self.default)
                .as_ref()
                .map_or_else(|| Ok(Vec::new()), |answer| answer(&query))
        });
        lock(&self.queries).push(query);
        Box::pin(async move {
            answer
                .map(|rows| PanelSqlResult {
                    rows,
                    bytes_scanned: None,
                })
                .map_err(EngineError::from)
        })
    }
}

// ---------------------------------------------------------------------------
// The project state
// ---------------------------------------------------------------------------

/// What [`FakeProjectState`] holds and was asked.
#[derive(Default)]
pub(crate) struct StateData {
    pub(crate) people: Vec<Person>,
    pub(crate) groups: Vec<Group>,
    pub(crate) group_types: Vec<String>,
    pub(crate) erased: Vec<String>,
    pub(crate) identified_users: bool,
    pub(crate) live: Option<Live>,
    /// Every call, as `(method, project id, input)`.
    pub(crate) calls: Vec<(String, String, Value)>,
}

/// The `PanelProject` state in memory. Fails every call while `failing`.
#[derive(Default)]
pub(crate) struct FakeProjectState {
    pub(crate) data: Mutex<StateData>,
    pub(crate) failing: std::sync::atomic::AtomicBool,
}

/// Groups a project may hold types of (`MAX_GROUP_TYPES`).
const MAX_GROUP_TYPES: usize = 5;

impl FakeProjectState {
    pub(crate) fn with(&self, change: impl FnOnce(&mut StateData)) {
        change(&mut lock(&self.data));
    }

    /// The calls made so far, by method name.
    pub(crate) fn calls_of(&self, method: &str) -> Vec<(String, Value)> {
        lock(&self.data)
            .calls
            .iter()
            .filter(|(name, _, _)| name == method)
            .map(|(_, project, input)| (project.clone(), input.clone()))
            .collect()
    }

    /// How many calls were made so far.
    pub(crate) fn call_count(&self) -> usize {
        lock(&self.data).calls.len()
    }

    fn call<T: Send + 'static>(
        &self,
        method: &str,
        project: ProjectRef<'_>,
        input: Value,
        answer: impl FnOnce(&mut StateData) -> T,
    ) -> BoxFuture<'static, Result<T, PortError>> {
        let result = if self.failing.load(Ordering::Relaxed) {
            Err(PortError::backend("the project state is set to fail"))
        } else {
            let mut data = lock(&self.data);
            data.calls
                .push((method.to_owned(), project.project_id.to_owned(), input));
            Ok(answer(&mut data))
        };
        Box::pin(std::future::ready(result))
    }
}

fn to_json(value: &impl serde::Serialize) -> Value {
    serde_json::to_value(value).unwrap_or(Value::Null)
}

impl PanelProjectState for FakeProjectState {
    fn identify<'a>(
        &'a self,
        project: ProjectRef<'a>,
        input: &'a IdentifyInput,
    ) -> BoxFuture<'a, Result<Identified, PortError>> {
        self.call("identify", project, to_json(input), |data| {
            data.identified_users = true;
            Identified { linked: true }
        })
    }

    fn apply_people_ops<'a>(
        &'a self,
        project: ProjectRef<'a>,
        input: &'a PeopleOpsInput,
    ) -> BoxFuture<'a, Result<(), PortError>> {
        self.call("apply_people_ops", project, to_json(input), |_| ())
    }

    fn touch_live<'a>(
        &'a self,
        project: ProjectRef<'a>,
        touches: &'a [LiveTouch],
    ) -> BoxFuture<'a, Result<(), PortError>> {
        self.call("touch_live", project, to_json(&touches), |_| ())
    }

    fn get_person<'a>(
        &'a self,
        project: ProjectRef<'a>,
        user_id_or_anon_id: &'a str,
    ) -> BoxFuture<'a, Result<Option<Person>, PortError>> {
        self.call("get_person", project, json!(user_id_or_anon_id), |data| {
            data.people
                .iter()
                .find(|person| {
                    person.user_id == user_id_or_anon_id
                        || person.anon_ids.iter().any(|id| id == user_id_or_anon_id)
                })
                .cloned()
        })
    }

    fn list_people<'a>(
        &'a self,
        project: ProjectRef<'a>,
        input: &'a ListPeopleInput,
    ) -> BoxFuture<'a, Result<PeoplePage, PortError>> {
        self.call("list_people", project, to_json(input), |data| {
            let people: Vec<Person> = data
                .people
                .iter()
                .filter(|person| {
                    input.search.as_deref().is_none_or(|search| {
                        person.user_id.contains(search)
                            || person.email.as_deref().is_some_and(|e| e.contains(search))
                    })
                })
                .cloned()
                .collect();
            PeoplePage {
                total_count: people.len() as u64,
                people,
                cursor: None,
            }
        })
    }

    fn find_by_email<'a>(
        &'a self,
        project: ProjectRef<'a>,
        email: &'a str,
    ) -> BoxFuture<'a, Result<Vec<Person>, PortError>> {
        self.call("find_by_email", project, json!(email), |data| {
            data.people
                .iter()
                .filter(|person| {
                    person
                        .email
                        .as_deref()
                        .is_some_and(|e| e.eq_ignore_ascii_case(email))
                })
                .cloned()
                .collect()
        })
    }

    fn live<'a>(&'a self, project: ProjectRef<'a>) -> BoxFuture<'a, Result<Live, PortError>> {
        self.call("live", project, Value::Null, |data| {
            data.live.clone().unwrap_or(Live {
                visitors: 0,
                visitors_30m: 0,
                per_minute: Vec::new(),
                sessions: Vec::new(),
            })
        })
    }

    fn erase<'a>(
        &'a self,
        project: ProjectRef<'a>,
        input: &'a EraseInput,
    ) -> BoxFuture<'a, Result<Erasure, PortError>> {
        self.call("erase", project, to_json(input), |data| {
            let target = input.user_id_or_anon_id.as_str();
            let found = data.people.iter().position(|person| {
                person.user_id == target || person.anon_ids.iter().any(|id| id == target)
            });
            let erasure = match found {
                Some(index) => {
                    let person = data.people.remove(index);
                    let mut ids = vec![person.user_id.clone()];
                    ids.extend(person.anon_ids);
                    Erasure {
                        user_id: Some(person.user_id),
                        erased_ids: ids,
                    }
                }
                None => Erasure {
                    user_id: None,
                    erased_ids: vec![target.to_owned()],
                },
            };
            data.erased.extend(erasure.erased_ids.iter().cloned());
            erasure
        })
    }

    fn erased_ids<'a>(
        &'a self,
        project: ProjectRef<'a>,
    ) -> BoxFuture<'a, Result<Vec<String>, PortError>> {
        self.call("erased_ids", project, Value::Null, |data| {
            data.erased.clone()
        })
    }

    fn has_identified_users<'a>(
        &'a self,
        project: ProjectRef<'a>,
    ) -> BoxFuture<'a, Result<bool, PortError>> {
        self.call("has_identified_users", project, Value::Null, |data| {
            data.identified_users
        })
    }

    fn clear_erased<'a>(
        &'a self,
        project: ProjectRef<'a>,
        ids: &'a [String],
    ) -> BoxFuture<'a, Result<(), PortError>> {
        self.call("clear_erased", project, json!(ids), |data| {
            data.erased.retain(|id| !ids.contains(id));
        })
    }

    fn apply_group_ops<'a>(
        &'a self,
        project: ProjectRef<'a>,
        input: &'a GroupOpsInput,
    ) -> BoxFuture<'a, Result<GroupOpsResult, PortError>> {
        self.call("apply_group_ops", project, to_json(input), |data| {
            GroupOpsResult {
                applied: input.ops.len() as u64,
                dropped: 0,
                types: data.group_types.clone(),
            }
        })
    }

    fn ensure_group_types<'a>(
        &'a self,
        project: ProjectRef<'a>,
        types: &'a [String],
    ) -> BoxFuture<'a, Result<Vec<String>, PortError>> {
        self.call("ensure_group_types", project, json!(types), |data| {
            for group_type in types {
                if !data.group_types.contains(group_type)
                    && data.group_types.len() < MAX_GROUP_TYPES
                {
                    data.group_types.push(group_type.clone());
                }
            }
            data.group_types.clone()
        })
    }

    fn group_types<'a>(
        &'a self,
        project: ProjectRef<'a>,
    ) -> BoxFuture<'a, Result<Vec<String>, PortError>> {
        self.call("group_types", project, Value::Null, |data| {
            data.group_types.clone()
        })
    }

    fn release_group_type<'a>(
        &'a self,
        project: ProjectRef<'a>,
        group_type: &'a str,
    ) -> BoxFuture<'a, Result<(), PortError>> {
        self.call("release_group_type", project, json!(group_type), |data| {
            data.group_types.retain(|t| t != group_type);
        })
    }

    fn get_group<'a>(
        &'a self,
        project: ProjectRef<'a>,
        group_type: &'a str,
        group_key: &'a str,
    ) -> BoxFuture<'a, Result<Option<Group>, PortError>> {
        self.call(
            "get_group",
            project,
            json!([group_type, group_key]),
            |data| {
                data.groups
                    .iter()
                    .find(|g| g.group_type == group_type && g.group_key == group_key)
                    .cloned()
            },
        )
    }

    fn list_groups<'a>(
        &'a self,
        project: ProjectRef<'a>,
        input: &'a ListGroupsInput,
    ) -> BoxFuture<'a, Result<GroupsPage, PortError>> {
        self.call("list_groups", project, to_json(input), |data| {
            let groups: Vec<Group> = data
                .groups
                .iter()
                .filter(|g| g.group_type == input.group_type)
                .cloned()
                .collect();
            GroupsPage {
                total_count: groups.len() as u64,
                groups,
                cursor: None,
            }
        })
    }

    fn delete_group<'a>(
        &'a self,
        project: ProjectRef<'a>,
        input: &'a DeleteGroupInput,
    ) -> BoxFuture<'a, Result<bool, PortError>> {
        self.call("delete_group", project, to_json(input), |data| {
            let before = data.groups.len();
            data.groups
                .retain(|g| !(g.group_type == input.group_type && g.group_key == input.group_key));
            data.groups.len() != before
        })
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

// ---------------------------------------------------------------------------
// The app
// ---------------------------------------------------------------------------

/// How a [`TestApp`] is put together; [`panel`] starts one.
pub(crate) struct Builder {
    db: PgPool,
    master: Option<PgPool>,
    permissions: Vec<String>,
    user: String,
    workspace_id: String,
    cache: Option<Arc<MemoryCache>>,
    engine: Option<Arc<FakeEngine>>,
    project_state: Option<Arc<FakeProjectState>>,
    replays: Option<Arc<MemoryFileStore>>,
    with_engine: bool,
    with_project_state: bool,
    with_cache: bool,
    collector_url: Option<String>,
}

/// The panel routes over the tenant database `db`, for a member holding
/// every `panel_*` permission, in a workspace of its own.
pub(crate) fn panel(db: PgPool) -> Builder {
    Builder {
        db,
        master: None,
        permissions: ALL.iter().map(|p| (*p).to_owned()).collect(),
        user: USER.to_owned(),
        workspace_id: fresh("ws_panel_"),
        cache: None,
        engine: None,
        project_state: None,
        replays: None,
        with_engine: true,
        with_project_state: true,
        with_cache: true,
        collector_url: Some("https://collect.example.test".to_owned()),
    }
}

impl Builder {
    /// The member holds only `permissions`.
    #[must_use]
    pub(crate) fn permissions(mut self, permissions: &[&str]) -> Self {
        self.permissions = permissions.iter().map(|p| (*p).to_owned()).collect();
        self
    }

    /// Another member signs in.
    #[must_use]
    pub(crate) fn user(mut self, user: &str) -> Self {
        user.clone_into(&mut self.user);
        self
    }

    /// The master database (the project and key registries).
    #[must_use]
    pub(crate) fn master(mut self, master: PgPool) -> Self {
        self.master = Some(master);
        self
    }

    /// This cache (the collector's, to read what the routes write).
    #[must_use]
    pub(crate) fn cache(mut self, cache: Arc<MemoryCache>) -> Self {
        self.cache = Some(cache);
        self
    }

    /// The same workspace, cache, engine, project state and bucket as
    /// `other`: a second member of its workspace.
    #[must_use]
    pub(crate) fn like(mut self, other: &TestApp) -> Self {
        self.master.clone_from(&other.master);
        self.workspace_id.clone_from(&other.workspace_id);
        self.cache = Some(Arc::clone(&other.cache));
        self.engine = Some(Arc::clone(&other.engine));
        self.project_state = Some(Arc::clone(&other.project_state));
        self.replays = Some(Arc::clone(&other.replays));
        self
    }

    /// No analytics engine: queries answer 503.
    #[must_use]
    pub(crate) fn without_engine(mut self) -> Self {
        self.with_engine = false;
        self
    }

    /// No project state: queries and the visitor routes answer 503.
    #[must_use]
    pub(crate) fn without_project_state(mut self) -> Self {
        self.with_project_state = false;
        self
    }

    /// No cache.
    #[must_use]
    pub(crate) fn without_cache(mut self) -> Self {
        self.with_cache = false;
        self
    }

    pub(crate) fn build(self) -> TestApp {
        let bus = Arc::new(RecordingEventBus::new());
        let tracker = TaskTracker::new();
        let cache = self.cache.unwrap_or_default();
        let engine = self.engine.unwrap_or_default();
        let project_state = self.project_state.unwrap_or_default();
        let replays = self.replays.unwrap_or_default();
        let state = PanelState {
            events: EntityEventPublisher::new(
                Some(Arc::clone(&bus) as Arc<dyn DynEventBus>),
                tracker.clone(),
            ),
            cache: self
                .with_cache
                .then(|| Arc::clone(&cache) as Arc<dyn DynCache>),
            master: self.master.clone(),
            collector_url: self.collector_url,
            sql: self
                .with_engine
                .then(|| Arc::clone(&engine) as Arc<dyn AnalyticsSql>),
            project_state: self
                .with_project_state
                .then(|| Arc::clone(&project_state) as Arc<dyn PanelProjectState>),
            replays: Some(Arc::clone(&replays) as Arc<dyn DynFileStore>),
            realtime: None,
            tenants: None,
            trusted_proxies: 0,
            ai: None,
            bill_overage: false,
            mail: None,
        };
        let router = with_session(
            mount(state),
            self.db,
            &self.workspace_id,
            &self.user,
            &self.permissions,
        );
        TestApp {
            router,
            bus,
            tracker,
            cache,
            engine,
            project_state,
            replays,
            master: self.master,
            workspace_id: self.workspace_id,
            user: self.user,
        }
    }
}

/// The panel routers under `/panel/...`, as `fn panel` in the server nests
/// them under `/api`.
fn mount(state: PanelState) -> Router {
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let gate = &gate;
    Router::new()
        .nest(
            "/panel/projects",
            weldsuite_panel::router(state.clone(), gate),
        )
        .nest(
            "/panel/query",
            weldsuite_panel::query_router(state.clone(), gate),
        )
        .nest(
            "/panel/lexicon",
            weldsuite_panel::lexicon_router(state.clone(), gate),
        )
        .nest(
            "/panel/reports",
            weldsuite_panel::reports_router(state.clone(), gate),
        )
        .nest(
            "/panel/dashboards",
            weldsuite_panel::dashboards_router(state.clone(), gate),
        )
        .nest(
            "/panel/cohorts",
            weldsuite_panel::cohorts_router(state.clone(), gate),
        )
        .nest(
            "/panel/annotations",
            weldsuite_panel::annotations_router(state.clone(), gate),
        )
        .nest(
            "/panel/comments",
            weldsuite_panel::comments_router(state.clone(), gate),
        )
        .nest(
            "/panel/custom-events",
            weldsuite_panel::custom_events_router(state.clone(), gate),
        )
        .nest(
            "/panel/computed-properties",
            weldsuite_panel::computed_properties_router(state.clone(), gate),
        )
        .nest(
            "/panel/path-rules",
            weldsuite_panel::path_rules_router(state.clone(), gate),
        )
        .nest(
            "/panel/group-types",
            weldsuite_panel::group_types_router(state.clone(), gate),
        )
        .nest(
            "/panel/metric-trees",
            weldsuite_panel::metric_trees_router(state.clone(), gate),
        )
        .nest(
            "/panel/share-links",
            weldsuite_panel::share_links_router(state.clone(), gate),
        )
        .nest(
            "/panel/people",
            weldsuite_panel::people_router(state.clone(), gate),
        )
        .nest(
            "/panel/groups",
            weldsuite_panel::groups_router(state.clone(), gate),
        )
        .nest(
            "/panel/crm-links",
            weldsuite_panel::crm_links_router(state.clone(), gate),
        )
        .nest(
            "/panel/sessions",
            weldsuite_panel::sessions_router(state.clone(), gate),
        )
        .nest(
            "/panel/heatmaps",
            weldsuite_panel::heatmaps_router(state.clone(), gate),
        )
        .nest(
            "/panel/live",
            weldsuite_panel::live_router(state.clone(), gate),
        )
        .nest(
            "/panel/insights",
            weldsuite_panel::insights_router(state.clone(), gate),
        )
        .nest(
            "/panel/metric-tree-values",
            weldsuite_panel::metric_tree_values_router(state.clone(), gate),
        )
        .nest("/panel/usage", weldsuite_panel::usage_router(state, gate))
}

/// `router` behind what the server's session, tenant and permission layers
/// put on a request.
fn with_session(
    router: Router,
    db: PgPool,
    workspace_id: &str,
    user: &str,
    permissions: &[String],
) -> Router {
    let workspace_id = workspace_id.to_owned();
    let user = user.to_owned();
    let resolved = ResolvedPermissions {
        permissions: permissions.to_vec(),
        ..ResolvedPermissions::default()
    };
    router.layer(axum::middleware::from_fn(
        move |mut request: axum::extract::Request, next: axum::middleware::Next| {
            request.extensions_mut().insert(AuthContext {
                user_id: user.clone(),
                org_id: Some("org_panel_test".to_owned()),
                session_id: "sess_panel_test".to_owned(),
                factor_verification_age: None,
            });
            request.extensions_mut().insert(Tenant {
                workspace_id: workspace_id.clone(),
                clerk_org_id: Some("org_panel_test".to_owned()),
                db: db.clone(),
                suspended: false,
                restrictions: WorkspaceRestrictions::default(),
            });
            request.extensions_mut().insert(Permissions::new(
                resolved.clone(),
                None,
                false,
                user.clone(),
            ));
            next.run(request)
        },
    ))
}

/// A response: status, headers and the body as JSON (a string when it is
/// not JSON, null when empty).
pub(crate) struct Answered {
    pub(crate) status: StatusCode,
    pub(crate) headers: HeaderMap,
    pub(crate) body: Value,
}

/// Sends `request` to `router`.
pub(crate) async fn send(router: &Router, request: Request<Body>) -> Answered {
    let response = router.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    let body = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes)
            .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()))
    };
    Answered {
        status,
        headers,
        body,
    }
}

/// A JSON request.
pub(crate) fn json_request(method: &str, path: &str, body: Option<&Value>) -> Request<Body> {
    let mut request = Request::builder().method(method).uri(path);
    let body = match body {
        Some(body) => {
            request = request.header(header::CONTENT_TYPE, "application/json");
            Body::from(body.to_string())
        }
        None => Body::empty(),
    };
    request.body(body).expect("request")
}

/// The panel routes for one member, and what they wrote.
pub(crate) struct TestApp {
    router: Router,
    pub(crate) bus: Arc<RecordingEventBus>,
    pub(crate) tracker: TaskTracker,
    pub(crate) cache: Arc<MemoryCache>,
    pub(crate) engine: Arc<FakeEngine>,
    pub(crate) project_state: Arc<FakeProjectState>,
    pub(crate) replays: Arc<MemoryFileStore>,
    pub(crate) master: Option<PgPool>,
    pub(crate) workspace_id: String,
    pub(crate) user: String,
}

impl TestApp {
    pub(crate) async fn call(
        &self,
        method: &str,
        path: &str,
        body: Option<&Value>,
    ) -> (StatusCode, Value) {
        let answered = send(&self.router, json_request(method, path, body)).await;
        (answered.status, answered.body)
    }

    /// A request built by the test (headers, a body that isn't JSON).
    pub(crate) async fn send(&self, request: Request<Body>) -> Answered {
        send(&self.router, request).await
    }

    pub(crate) async fn get(&self, path: &str) -> (StatusCode, Value) {
        self.call("GET", path, None).await
    }

    pub(crate) async fn post(&self, path: &str, body: &Value) -> (StatusCode, Value) {
        self.call("POST", path, Some(body)).await
    }

    pub(crate) async fn patch(&self, path: &str, body: &Value) -> (StatusCode, Value) {
        self.call("PATCH", path, Some(body)).await
    }

    pub(crate) async fn put(&self, path: &str, body: &Value) -> (StatusCode, Value) {
        self.call("PUT", path, Some(body)).await
    }

    pub(crate) async fn delete(&self, path: &str) -> (StatusCode, Value) {
        self.call("DELETE", path, None).await
    }

    /// The entity events published so far (`{ eventType, entityId, data, … }`),
    /// once every publish has run.
    pub(crate) async fn events(&self) -> Vec<Value> {
        self.tracker.close();
        self.tracker.wait().await;
        self.bus.payloads()
    }

    /// The events of `event_type` (`panel_project:created`) about `entity_id`.
    pub(crate) async fn events_of(&self, event_type: &str, entity_id: &str) -> Vec<Value> {
        self.events()
            .await
            .into_iter()
            .filter(|e| e["eventType"] == event_type && e["entityId"] == entity_id)
            .collect()
    }

    /// A cache entry.
    pub(crate) async fn cached(&self, key: &str) -> Option<String> {
        self.cache.get(key).await.expect("cache read")
    }

    /// A project through the API; its `data`.
    pub(crate) async fn project(&self, body: &Value) -> Value {
        let (status, created) = self.post("/panel/projects", body).await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
        created["data"].clone()
    }

    /// A website project named `name`, its id and token.
    pub(crate) async fn website(&self, name: &str) -> (String, String) {
        let project = self
            .project(&json!({ "name": name, "allowedDomains": ["example.com"] }))
            .await;
        (
            project["id"].as_str().expect("id").to_owned(),
            project["token"].as_str().expect("token").to_owned(),
        )
    }
}

/// The `data` of a 200. The message leaves the path out: it can carry a
/// session id.
pub(crate) async fn read(app: &TestApp, path: &str) -> Value {
    let (status, body) = app.get(path).await;
    assert_eq!(status, StatusCode::OK, "GET answered {status}: {body}");
    body["data"].clone()
}

/// The ids of a list.
pub(crate) fn ids(list: &Value) -> Vec<String> {
    list.as_array()
        .expect("a list")
        .iter()
        .map(|row| row["id"].as_str().unwrap_or_default().to_owned())
        .collect()
}

/// Asserts the `{ error: { code } }` of a refusal.
#[track_caller]
pub(crate) fn assert_error(status: StatusCode, body: &Value, expected: StatusCode, code: &str) {
    assert_eq!(status, expected, "{body}");
    assert_eq!(body["error"]["code"], code, "{body}");
}

/// Asserts a Zod-shaped 400 with an issue at `path` (or under it).
#[track_caller]
pub(crate) fn assert_invalid(status: StatusCode, body: &Value, path: &[&str]) {
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert_eq!(body["success"], false, "{body}");
    assert_eq!(body["error"]["name"], "ZodError", "{body}");
    let issues = issues(body);
    // A segment is a key or an index; `"1"` names index 1.
    let segment = |value: &Value| match value {
        Value::String(key) => key.clone(),
        other => other.to_string(),
    };
    assert!(
        issues.iter().any(|issue| {
            issue["path"].as_array().is_some_and(|p| {
                p.len() >= path.len() && p.iter().zip(path).all(|(got, want)| segment(got) == *want)
            })
        }),
        "no issue at {path:?}: {body}"
    );
}

/// The issues of a Zod-shaped 400 (`{ success: false, error: { issues,
/// name: "ZodError" } }`).
pub(crate) fn issues(body: &Value) -> Vec<Value> {
    body["error"]["issues"]
        .as_array()
        .cloned()
        .unwrap_or_default()
}

/// A person the project state knows.
pub(crate) fn person(user_id: &str, email: Option<&str>, anon_ids: &[&str]) -> Person {
    Person {
        user_id: user_id.to_owned(),
        email: email.map(str::to_owned),
        name: None,
        properties: serde_json::Map::new(),
        anon_ids: anon_ids.iter().map(|id| (*id).to_owned()).collect(),
        first_seen: "2026-11-01T10:00:00.000Z".to_owned(),
        last_seen: "2026-11-27T10:00:00.000Z".to_owned(),
    }
}
