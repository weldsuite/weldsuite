//! `/api/panel/crm-links` (ADR PANEL-017): which WeldCRM record a tracked
//! user or group belongs with, and the other way round, what a WeldCRM
//! person's users and a company's groups did.
//!
//!   GET    /profile?projectId&kind&groupType&key → the record, how it was found, a turned-down match
//!   PUT    /profile                              → links the profile to a record
//!   POST   /profile/reject                       → turns the automatic match down
//!   DELETE /profile?projectId&kind&groupType&key → removes the link or the rejection (204)
//!   GET    /people/:crmPersonId                  → the person's users, with recent events and recordings
//!   GET    /people/:crmPersonId/usage?timezone   → what each of them did per day ([`crate::crm_person_usage`])
//!   GET    /companies/:crmCompanyId?days         → the company's groups, with their activity
//!
//! A profile's record is its `linked` row in `panel_crm_links`; else its
//! automatic match ([`crate::crm_match`]), unless a `rejected` row names that
//! record. A linked record that was deleted counts as no row. The WeldCRM
//! side reads the same rule backwards: the profiles linked to the record,
//! plus the profiles whose own automatic match it is.
//!
//! The profile routes need `panel_people:read`; changing a link also needs
//! `people:update` (a user) or `companies:update` (a group) and a record the
//! caller can see. The WeldCRM routes open like the person card did:
//! `panel_people:read` or the WeldCRM read permission, recordings only with
//! `panel_recordings:read`. A change publishes `panel_crm_link.*` with ids
//! only: the user id, group key and properties stay off the bus (EVT-005).

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use sea_orm::sea_query::{Expr, OnConflict, SimpleExpr};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::{
    EventName, PANEL_CRM_LINK_CREATED, PANEL_CRM_LINK_DELETED, PANEL_CRM_LINK_UPDATED,
};
use weldsuite_catalogs::permission_keys::PANEL_RECORDINGS_READ;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::{ApiError, Data, NoContent};
use weldsuite_panel_domain::query::Runner;
use weldsuite_permissions::Permissions;
use weldsuite_schema::tenant::{panel_crm_links as links, panel_group_types, panel_groups};
use weldsuite_zod::{Hook, Keys, N, S, Z};

use crate::crm_match::{
    self, CrmKind, CrmRecord, CrmScope, Found, crm_scope, escape_like, load_record, match_company,
    match_person, match_value, may_link,
};
use crate::group_types::default_names;
use crate::groups::{group_activity_queries, group_dto, require_project};
use crate::people::{card_activity, events_from};
use crate::project_state::{Group, PanelProjectState, Person, ProjectRef};
use crate::projects::live_project_names;
use crate::query::QueryDeps;
use crate::recordings::{Failure, iso_of, js_number, number_of, session_context, text_of};
use crate::schemas_gen::PANEL_GROUP_TYPE;
use crate::{Caller, PanelState, unexpected};

/// Projects a WeldCRM record's activity is looked up in, oldest first.
pub(crate) const MAX_PROJECTS: usize = 25;
/// Tracked users shown on a WeldCRM person, most recently seen first.
const MAX_PEOPLE: usize = 10;
/// Groups shown on a WeldCRM company, most recently seen first.
const MAX_GROUPS: usize = 10;
/// Groups of one type whose match property mentions the company, checked one by one.
const GROUP_CANDIDATES: u64 = 100;
/// Members and recent events per group on a company.
const GROUP_ROWS: usize = 10;

const LINKED: &str = "linked";
const REJECTED: &str = "rejected";

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

const PROJECT_ID: Z = Z::Str(&[S::Min(1, None), S::Max(30, None)]);
const KIND: Z = Z::Enum(&["person", "group"], None);
const KEY: Z = Z::Str(&[S::Min(1, None), S::Max(255, None)]);
const CRM_ID: Z = Z::Str(&[S::Min(1, None), S::Max(30, None)]);

/// `checkProfile`: a group names its type, a user has none; a group key has
/// no control characters.
fn check_profile(value: Option<&Value>, hook: &mut Hook) {
    let Some(value) = value else {
        return;
    };
    let kind = value.get("kind").and_then(Value::as_str);
    let has_type = value.get("groupType").is_some_and(|t| !t.is_null());
    if kind == Some("group") && !has_type {
        hook.fail_at(&[json!("groupType")], "A group needs its type");
    }
    if kind == Some("person") && has_type {
        hook.fail_at(&[json!("groupType")], "Only a group has a type");
    }
    if kind == Some("group")
        && let Some(key) = value.get("key").and_then(Value::as_str)
        && !key
            .chars()
            .all(|c| u32::from(c) >= 0x20 && u32::from(c) != 0x7f)
    {
        hook.fail_at(&[json!("key")], "Not a valid group key");
    }
}

/// `panelCrmProfileQuerySchema`.
const PROFILE_QUERY: Z = Z::Refine(
    &Z::Obj(
        &[
            ("projectId", PROJECT_ID),
            ("kind", KIND),
            ("groupType", Z::Opt(&PANEL_GROUP_TYPE)),
            ("key", KEY),
        ],
        Keys::Strip,
    ),
    check_profile,
);

/// `panelCrmLinkSchema`.
const LINK_BODY: Z = Z::Refine(
    &Z::Obj(
        &[
            ("projectId", PROJECT_ID),
            ("kind", KIND),
            ("groupType", Z::Opt(&PANEL_GROUP_TYPE)),
            ("key", KEY),
            ("crmId", CRM_ID),
        ],
        Keys::Strip,
    ),
    check_profile,
);

/// `panelCrmCompanyActivityQuerySchema`.
const COMPANY_QUERY: Z = Z::Obj(
    &[(
        "days",
        Z::Def(
            &Z::CoerceNum(&[
                N::Int(None),
                N::Min(7.0, true, None),
                N::Max(365.0, true, None),
            ]),
            "30",
        ),
    )],
    Keys::Strip,
);

// ---------------------------------------------------------------------------
// Profiles and rows
// ---------------------------------------------------------------------------

/// A tracked user or a group.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum PanelKind {
    Person,
    Group,
}

impl PanelKind {
    fn parse(text: &str) -> Self {
        if text == "group" {
            Self::Group
        } else {
            Self::Person
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Person => "person",
            Self::Group => "group",
        }
    }

    /// The WeldCRM side it links to.
    fn crm(self) -> CrmKind {
        match self {
            Self::Person => CrmKind::Person,
            Self::Group => CrmKind::Company,
        }
    }

    /// How its automatic match finds a record.
    fn automatic(self) -> Source {
        match self {
            Self::Person => Source::Email,
            Self::Group => Source::Property,
        }
    }
}

/// One tracked profile: a user (`group_type` empty, `key` the user id) or a group.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub(crate) struct ProfileId {
    pub(crate) project_id: String,
    pub(crate) kind: PanelKind,
    pub(crate) group_type: String,
    pub(crate) key: String,
}

impl ProfileId {
    pub(crate) fn person(project_id: &str, user_id: &str) -> Self {
        Self {
            project_id: project_id.to_owned(),
            kind: PanelKind::Person,
            group_type: String::new(),
            key: user_id.to_owned(),
        }
    }

    pub(crate) fn group(project_id: &str, group_type: &str, key: &str) -> Self {
        Self {
            project_id: project_id.to_owned(),
            kind: PanelKind::Group,
            group_type: group_type.to_owned(),
            key: key.to_owned(),
        }
    }

    fn of_row(row: &links::Model) -> Self {
        Self {
            project_id: row.project_id.clone(),
            kind: PanelKind::parse(&row.panel_kind),
            group_type: row.group_type.clone(),
            key: row.panel_key.clone(),
        }
    }

    /// From a parsed `projectId`, `kind`, `groupType` and `key`.
    fn parsed(body: &Map<String, Value>) -> Self {
        let text = |key: &str| {
            body.get(key)
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned()
        };
        let kind = PanelKind::parse(&text("kind"));
        Self {
            project_id: text("projectId"),
            kind,
            group_type: if kind == PanelKind::Group {
                text("groupType")
            } else {
                String::new()
            },
            key: text("key"),
        }
    }
}

/// How a profile came to its record.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Source {
    Manual,
    Email,
    Property,
}

impl Source {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Manual => "manual",
            Self::Email => "email",
            Self::Property => "property",
        }
    }
}

/// This profile's rows (there is at most one).
fn profile_filter(workspace_id: &str, profile: &ProfileId) -> Condition {
    Condition::all()
        .add(links::Column::WorkspaceId.eq(workspace_id))
        .add(links::Column::ProjectId.eq(profile.project_id.as_str()))
        .add(links::Column::PanelKind.eq(profile.kind.as_str()))
        .add(links::Column::GroupType.eq(profile.group_type.as_str()))
        .add(links::Column::PanelKey.eq(profile.key.as_str()))
}

async fn stored_row(
    db: &PgPool,
    workspace_id: &str,
    profile: &ProfileId,
) -> Result<Option<links::Model>, DbErr> {
    links::Entity::find()
        .filter(profile_filter(workspace_id, profile))
        .one(&orm(db))
        .await
}

/// The rows of some profiles of one kind (and type) in one project, by key.
async fn stored_rows(
    db: &PgPool,
    workspace_id: &str,
    project_id: &str,
    kind: PanelKind,
    group_type: &str,
    keys: &[String],
) -> Result<HashMap<String, links::Model>, DbErr> {
    if keys.is_empty() {
        return Ok(HashMap::new());
    }
    let rows = links::Entity::find()
        .filter(links::Column::WorkspaceId.eq(workspace_id))
        .filter(links::Column::ProjectId.eq(project_id))
        .filter(links::Column::PanelKind.eq(kind.as_str()))
        .filter(links::Column::GroupType.eq(group_type))
        .filter(links::Column::PanelKey.is_in(keys.iter().map(String::as_str)))
        .all(&orm(db))
        .await?;
    Ok(rows
        .into_iter()
        .map(|row| (row.panel_key.clone(), row))
        .collect())
}

/// The profiles linked to a WeldCRM record.
async fn linked_to(
    db: &PgPool,
    workspace_id: &str,
    kind: CrmKind,
    crm_id: &str,
) -> Result<Vec<links::Model>, DbErr> {
    links::Entity::find()
        .filter(links::Column::WorkspaceId.eq(workspace_id))
        .filter(links::Column::CrmKind.eq(kind.as_str()))
        .filter(links::Column::CrmId.eq(crm_id))
        .filter(links::Column::Status.eq(LINKED))
        .order_by_asc(links::Column::CreatedAt)
        .all(&orm(db))
        .await
}

/// Whether a stored row leaves the automatic match to `crm_id` standing: no
/// row, or a rejection of another record.
fn lets_match(row: Option<&links::Model>, crm_id: &str) -> bool {
    match row {
        None => true,
        Some(row) => row.status == REJECTED && row.crm_id != crm_id,
    }
}

/// Erasure: the rows of these user ids (and anonymous ids) go with them. No
/// event: the user id never went on the bus.
pub(crate) async fn forget_people(
    db: &PgPool,
    workspace_id: &str,
    project_id: &str,
    ids: &[String],
) -> Result<u64, DbErr> {
    if ids.is_empty() {
        return Ok(0);
    }
    let deleted = links::Entity::delete_many()
        .filter(links::Column::WorkspaceId.eq(workspace_id))
        .filter(links::Column::ProjectId.eq(project_id))
        .filter(links::Column::PanelKind.eq(PanelKind::Person.as_str()))
        .filter(links::Column::PanelKey.is_in(ids.iter().map(String::as_str)))
        .exec(&orm(db))
        .await?;
    Ok(deleted.rows_affected)
}

/// A deleted group's row goes with it.
pub(crate) async fn forget_group(
    db: &PgPool,
    workspace_id: &str,
    project_id: &str,
    group_type: &str,
    group_key: &str,
) -> Result<u64, DbErr> {
    let deleted = links::Entity::delete_many()
        .filter(profile_filter(
            workspace_id,
            &ProfileId::group(project_id, group_type, group_key),
        ))
        .exec(&orm(db))
        .await?;
    Ok(deleted.rows_affected)
}

// ---------------------------------------------------------------------------
// Resolving a profile's record
// ---------------------------------------------------------------------------

/// A profile's record and how it was found, and a turned-down match.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Resolved {
    pub(crate) record: Option<CrmRecord>,
    source: Option<Source>,
    rejected: Option<CrmRecord>,
}

impl Resolved {
    fn to_json(&self, can_edit: bool) -> Value {
        json!({
            "record": self.record.as_ref().map(CrmRecord::to_json),
            "source": self.source.map(Source::as_str),
            "rejected": self.rejected.as_ref().map(CrmRecord::to_json),
            "canEdit": can_edit,
        })
    }
}

/// The automatic match of `value` (a user's email, a group's match-property
/// value).
async fn automatic(
    db: &PgPool,
    kind: PanelKind,
    value: &str,
    scope: &CrmScope,
) -> Result<Option<CrmRecord>, DbErr> {
    match kind {
        PanelKind::Person => match_person(db, value, scope).await,
        PanelKind::Group => match_company(db, value, scope).await,
    }
}

/// The profile's record as the caller may see it (`scope` `None`: they see
/// no record of that kind). `match_with` is what the automatic match reads.
pub(crate) async fn resolve(
    caller: &Caller,
    profile: &ProfileId,
    match_with: Option<&str>,
    scope: Option<&CrmScope>,
) -> Result<Resolved, DbErr> {
    resolve_in(&caller.db, &caller.workspace_id, profile, match_with, scope).await
}

/// [`resolve`] without a caller.
async fn resolve_in(
    db: &PgPool,
    workspace_id: &str,
    profile: &ProfileId,
    match_with: Option<&str>,
    scope: Option<&CrmScope>,
) -> Result<Resolved, DbErr> {
    let crm = profile.kind.crm();
    let row = stored_row(db, workspace_id, profile).await?;
    if let Some(row) = row.as_ref().filter(|row| row.status == LINKED) {
        match load_record(db, crm, &row.crm_id, scope).await? {
            Found::Visible(record) => {
                return Ok(Resolved {
                    record: Some(record),
                    source: Some(Source::Manual),
                    rejected: None,
                });
            }
            Found::Hidden => return Ok(Resolved::default()),
            // A record that was deleted leaves the automatic match.
            Found::Gone => {}
        }
    }
    let (Some(scope), Some(value)) = (scope, match_with) else {
        return Ok(Resolved::default());
    };
    let Some(found) = automatic(db, profile.kind, value, scope).await? else {
        return Ok(Resolved::default());
    };
    if row
        .as_ref()
        .is_some_and(|row| row.status == REJECTED && row.crm_id == found.id)
    {
        return Ok(Resolved {
            record: None,
            source: None,
            rejected: Some(found),
        });
    }
    Ok(Resolved {
        record: Some(found),
        source: Some(profile.kind.automatic()),
        rejected: None,
    })
}

/// The project state, or the 503 of an install without one.
pub(crate) fn require_state(
    caller: &Caller,
    state: &PanelState,
) -> Result<Arc<dyn PanelProjectState>, Failure> {
    caller
        .project_state(state)
        .ok_or_else(|| Failure::unavailable("People are not configured here"))
}

/// The group type's match property, if it has one.
async fn match_property(
    db: &PgPool,
    project_id: &str,
    group_type: &str,
) -> Result<Option<String>, DbErr> {
    Ok(panel_group_types::Entity::find()
        .select_only()
        .column(panel_group_types::Column::CrmMatchProperty)
        .filter(panel_group_types::Column::ProjectId.eq(project_id))
        .filter(panel_group_types::Column::GroupType.eq(group_type))
        .into_tuple::<Option<String>>()
        .one(&orm(db))
        .await?
        .flatten())
}

/// What the automatic match reads for a profile: a user's email, a group's
/// match-property value. `Ok(None)` for a user the project state does not
/// know; `Some(None)` when there is nothing to match on.
async fn profile_match_value(
    db: &PgPool,
    workspace_id: &str,
    project_state: &dyn PanelProjectState,
    profile: &ProfileId,
) -> Result<Option<Option<String>>, Failure> {
    let project = ProjectRef {
        workspace_id,
        project_id: &profile.project_id,
    };
    match profile.kind {
        PanelKind::Person => Ok(project_state
            .get_person(project, &profile.key)
            .await?
            .map(|person| person.email)),
        PanelKind::Group => {
            let property = match_property(db, &profile.project_id, &profile.group_type);
            let group = project_state.get_group(project, &profile.group_type, &profile.key);
            let (property, group) = futures_util::join!(property, group);
            let value = match (property?, group?) {
                (Some(property), Some(group)) => match_value(&group.properties, &property),
                _ => None,
            };
            Ok(Some(value))
        }
    }
}

/// The WeldCRM record a profile belongs with, whoever may see it: for the
/// usage check ([`crate::monitor`]) and an erasure, which no member asks for.
pub(crate) async fn record_of(
    db: &PgPool,
    workspace_id: &str,
    project_state: &dyn PanelProjectState,
    profile: &ProfileId,
) -> Result<Option<CrmRecord>, Failure> {
    let match_with = profile_match_value(db, workspace_id, project_state, profile)
        .await?
        .flatten();
    let everyone = CrmScope::everything();
    let resolved = resolve_in(
        db,
        workspace_id,
        profile,
        match_with.as_deref(),
        Some(&everyone),
    )
    .await?;
    Ok(resolved.record)
}

/// The project's group types that can lead to a WeldCRM company: with a
/// match property, or with a group someone linked.
pub(crate) async fn linkable_group_types(
    db: &PgPool,
    workspace_id: &str,
    project_id: &str,
) -> Result<Vec<String>, DbErr> {
    let conn = &orm(db);
    let mut types: Vec<String> = panel_group_types::Entity::find()
        .select_only()
        .column(panel_group_types::Column::GroupType)
        .filter(panel_group_types::Column::ProjectId.eq(project_id))
        .filter(panel_group_types::Column::CrmMatchProperty.is_not_null())
        .into_tuple()
        .all(conn)
        .await?;
    let linked: Vec<String> = links::Entity::find()
        .select_only()
        .distinct()
        .column(links::Column::GroupType)
        .filter(links::Column::WorkspaceId.eq(workspace_id))
        .filter(links::Column::ProjectId.eq(project_id))
        .filter(links::Column::PanelKind.eq(PanelKind::Group.as_str()))
        .filter(links::Column::Status.eq(LINKED))
        .into_tuple()
        .all(conn)
        .await?;
    types.extend(linked);
    types.sort();
    types.dedup();
    Ok(types)
}

/// The group profile's WeldCRM company (`crmCompany`), as [`resolve`] finds it.
pub(crate) async fn group_company(
    caller: &Caller,
    project_id: &str,
    group_type: &str,
    group_key: &str,
    match_with: Option<&str>,
    scope: Option<&CrmScope>,
) -> Result<Option<Value>, DbErr> {
    let profile = ProfileId::group(project_id, group_type, group_key);
    let resolved = resolve(caller, &profile, match_with, scope).await?;
    Ok(resolved
        .record
        .map(|record| json!({ "id": record.id, "name": record.name, "domain": record.domain })))
}

// ---------------------------------------------------------------------------
// Profile routes
// ---------------------------------------------------------------------------

/// A failure as the response a route answers.
fn failed(failure: Failure) -> Response {
    failure.into_response()
}

/// The profile's view: record, source, rejection, and whether the caller may change it.
async fn profile_view(
    caller: &Caller,
    permissions: &Permissions,
    project_state: &dyn PanelProjectState,
    profile: &ProfileId,
) -> Result<Option<Value>, Failure> {
    let crm = profile.kind.crm();
    let Some(match_with) =
        profile_match_value(&caller.db, &caller.workspace_id, project_state, profile).await?
    else {
        return Ok(None);
    };
    let scope = crm_scope(caller, permissions, crm);
    let resolved = resolve(caller, profile, match_with.as_deref(), scope.as_ref()).await?;
    let can_edit = scope.is_some() && may_link(permissions, crm);
    Ok(Some(resolved.to_json(can_edit)))
}

/// The checks every profile route makes: a workspace, a live project.
async fn open_profile(caller: &Caller, profile: &ProfileId) -> Result<(), Box<Response>> {
    if caller.workspace_id.is_empty() {
        return Err(Box::new(ApiError::org_required().into_response()));
    }
    require_project(caller, &profile.project_id).await
}

/// The canonical profile: a user by its user id (an anonymous id finds the
/// user it is linked to); a group as asked. `None`: no such user.
async fn canonical(
    caller: &Caller,
    project_state: &dyn PanelProjectState,
    profile: ProfileId,
) -> Result<Option<ProfileId>, Failure> {
    if profile.kind == PanelKind::Group {
        return Ok(Some(profile));
    }
    let person = project_state
        .get_person(
            ProjectRef {
                workspace_id: &caller.workspace_id,
                project_id: &profile.project_id,
            },
            &profile.key,
        )
        .await?;
    Ok(person.map(|person| ProfileId::person(&profile.project_id, &person.user_id)))
}

fn not_found(profile: &ProfileId) -> Response {
    let key = Some(profile.key.as_str());
    match profile.kind {
        PanelKind::Person => ApiError::not_found("Person", key),
        PanelKind::Group => ApiError::not_found("Group", key),
    }
    .into_response()
}

/// `GET /profile`.
pub(crate) async fn profile(
    State(state): State<PanelState>,
    caller: Caller,
    permissions: Permissions,
    RawQuery(raw): RawQuery,
) -> Response {
    let parsed = match weldsuite_zod::query(&PROFILE_QUERY, raw.as_deref()) {
        Ok(parsed) => parsed,
        Err(response) => return response,
    };
    let asked = ProfileId::parsed(&parsed.body);
    if let Err(response) = open_profile(&caller, &asked).await {
        return *response;
    }
    let project_state = match require_state(&caller, &state) {
        Ok(project_state) => project_state,
        Err(failure) => return failed(failure),
    };
    let found = async {
        let Some(profile) = canonical(&caller, project_state.as_ref(), asked.clone()).await? else {
            return Ok(None);
        };
        profile_view(&caller, &permissions, project_state.as_ref(), &profile).await
    };
    match found.await {
        Ok(Some(view)) => Data(view).into_response(),
        Ok(None) => not_found(&asked),
        Err(failure) => failed(failure),
    }
}

/// `{ id, projectId, panelKind, crmKind, crmId, status }`: never the user
/// id, the group key or properties.
fn event_data(row: &links::Model) -> Value {
    json!({
        "id": row.id,
        "projectId": row.project_id,
        "panelKind": row.panel_kind,
        "crmKind": row.crm_kind,
        "crmId": row.crm_id,
        "status": row.status,
    })
}

fn publish(caller: &Caller, state: &PanelState, event: EventName, row: &links::Model) {
    caller.publish(state, event, &row.id, &event_data(row));
}

/// Writes the profile's row (`linked` or `rejected` of `crm_id`) and
/// publishes it: `created`, or `updated` when the profile had a row.
async fn write_row(
    caller: &Caller,
    state: &PanelState,
    profile: &ProfileId,
    crm_id: &str,
    status: &str,
) -> Result<links::Model, DbErr> {
    let before = stored_row(&caller.db, &caller.workspace_id, profile).await?;
    if let Some(same) = before
        .as_ref()
        .filter(|row| row.crm_id == crm_id && row.status == status)
    {
        return Ok(same.clone());
    }
    let row = links::ActiveModel {
        id: Set(weldsuite_kit::id::generate_id("pncl")),
        workspace_id: Set(caller.workspace_id.clone()),
        project_id: Set(profile.project_id.clone()),
        panel_kind: Set(profile.kind.as_str().to_owned()),
        group_type: Set(profile.group_type.clone()),
        panel_key: Set(profile.key.clone()),
        crm_kind: Set(profile.kind.crm().as_str().to_owned()),
        crm_id: Set(crm_id.to_owned()),
        status: Set(status.to_owned()),
        created_by: Set(caller.user_id.clone()),
        ..Default::default()
    };
    links::Entity::insert(row)
        .on_conflict(
            OnConflict::columns([
                links::Column::WorkspaceId,
                links::Column::ProjectId,
                links::Column::PanelKind,
                links::Column::GroupType,
                links::Column::PanelKey,
            ])
            .update_columns([
                links::Column::CrmId,
                links::Column::Status,
                links::Column::CreatedBy,
            ])
            .value(links::Column::UpdatedAt, Expr::current_timestamp())
            .to_owned(),
        )
        .exec_without_returning(&orm(&caller.db))
        .await?;
    let Some(row) = stored_row(&caller.db, &caller.workspace_id, profile).await? else {
        return Err(DbErr::RecordNotFound(
            "the link row after its upsert".to_owned(),
        ));
    };
    let event = if before.is_some() {
        PANEL_CRM_LINK_UPDATED
    } else {
        PANEL_CRM_LINK_CREATED
    };
    publish(caller, state, event, &row);
    if status == LINKED {
        crate::monitor::watch_usage(caller, state, &profile.project_id).await;
    }
    Ok(row)
}

/// `PUT /profile` (`linked`) and `POST /profile/reject` (`rejected`).
async fn change(
    state: &PanelState,
    caller: &Caller,
    permissions: &Permissions,
    headers: &HeaderMap,
    body: &Bytes,
    status: &str,
) -> Response {
    let parsed = match weldsuite_zod::json(&LINK_BODY, headers, body) {
        Ok(parsed) => parsed,
        Err(response) => return response,
    };
    let asked = ProfileId::parsed(&parsed.body);
    let crm_id = parsed.text("crmId").unwrap_or_default().to_owned();
    let crm = asked.kind.crm();
    let scope = crm_scope(caller, permissions, crm);
    if scope.is_none() || !may_link(permissions, crm) {
        return ApiError::forbidden().into_response();
    }
    if let Err(response) = open_profile(caller, &asked).await {
        return *response;
    }
    let project_state = match require_state(caller, state) {
        Ok(project_state) => project_state,
        Err(failure) => return failed(failure),
    };
    let profile = match canonical(caller, project_state.as_ref(), asked.clone()).await {
        Ok(Some(profile)) => profile,
        Ok(None) => return not_found(&asked),
        Err(failure) => return failed(failure),
    };
    match load_record(&caller.db, crm, &crm_id, scope.as_ref()).await {
        Ok(Found::Visible(_)) => {}
        Ok(Found::Hidden | Found::Gone) => {
            let id = Some(crm_id.as_str());
            return match crm {
                CrmKind::Person => ApiError::not_found("Person", id),
                CrmKind::Company => ApiError::not_found("Company", id),
            }
            .into_response();
        }
        Err(error) => return unexpected(&error, "load the CRM record"),
    }
    if let Err(error) = write_row(caller, state, &profile, &crm_id, status).await {
        return unexpected(&error, "write the CRM link");
    }
    match profile_view(caller, permissions, project_state.as_ref(), &profile).await {
        Ok(Some(view)) => Data(view).into_response(),
        Ok(None) => not_found(&asked),
        Err(failure) => failed(failure),
    }
}

/// `PUT /profile`.
pub(crate) async fn link(
    State(state): State<PanelState>,
    caller: Caller,
    permissions: Permissions,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    change(&state, &caller, &permissions, &headers, &body, LINKED).await
}

/// `POST /profile/reject`.
pub(crate) async fn reject(
    State(state): State<PanelState>,
    caller: Caller,
    permissions: Permissions,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    change(&state, &caller, &permissions, &headers, &body, REJECTED).await
}

/// `DELETE /profile`: the link or the rejection goes; 204 whether or not
/// there was one.
pub(crate) async fn clear(
    State(state): State<PanelState>,
    caller: Caller,
    permissions: Permissions,
    RawQuery(raw): RawQuery,
) -> Response {
    let parsed = match weldsuite_zod::query(&PROFILE_QUERY, raw.as_deref()) {
        Ok(parsed) => parsed,
        Err(response) => return response,
    };
    let asked = ProfileId::parsed(&parsed.body);
    let crm = asked.kind.crm();
    if crm_scope(&caller, &permissions, crm).is_none() || !may_link(&permissions, crm) {
        return ApiError::forbidden().into_response();
    }
    if let Err(response) = open_profile(&caller, &asked).await {
        return *response;
    }
    // An erased user has no row left, so the key is taken as asked (an
    // anonymous id resolves to its user when the state still knows it).
    let profile = match caller.project_state(&state) {
        Some(project_state) => {
            match canonical(&caller, project_state.as_ref(), asked.clone()).await {
                Ok(found) => found.unwrap_or(asked),
                Err(failure) => return failed(failure),
            }
        }
        None => asked,
    };
    let removed = async {
        let Some(row) = stored_row(&caller.db, &caller.workspace_id, &profile).await? else {
            return Ok::<_, DbErr>(());
        };
        links::Entity::delete_by_id(row.id.clone())
            .exec(&orm(&caller.db))
            .await?;
        publish(&caller, &state, PANEL_CRM_LINK_DELETED, &row);
        Ok(())
    };
    match removed.await {
        Ok(()) => NoContent.into_response(),
        Err(error) => unexpected(&error, "remove the CRM link"),
    }
}

// ---------------------------------------------------------------------------
// A WeldCRM person's tracked users
// ---------------------------------------------------------------------------

/// A tracked user of a WeldCRM person.
pub(crate) struct FoundPerson {
    pub(crate) project_id: String,
    pub(crate) person: Person,
    pub(crate) source: Source,
}

/// The tracked users of a WeldCRM person: linked ones, then those whose
/// automatic match the person is, most recently seen first.
pub(crate) async fn people_of(
    caller: &Caller,
    project_state: &dyn PanelProjectState,
    projects: &[(String, String)],
    crm_person: &CrmRecord,
    scope: &CrmScope,
) -> Result<Vec<FoundPerson>, Failure> {
    let workspace_id = caller.workspace_id.as_str();
    let live: HashSet<&str> = projects.iter().map(|(id, _)| id.as_str()).collect();
    let mut found: Vec<FoundPerson> = Vec::new();
    let mut seen: HashSet<ProfileId> = HashSet::new();

    for row in linked_to(&caller.db, workspace_id, CrmKind::Person, &crm_person.id).await? {
        if !live.contains(row.project_id.as_str()) {
            continue;
        }
        let project = ProjectRef {
            workspace_id,
            project_id: &row.project_id,
        };
        if let Some(person) = project_state.get_person(project, &row.panel_key).await?
            && seen.insert(ProfileId::person(&row.project_id, &person.user_id))
        {
            found.push(FoundPerson {
                project_id: row.project_id.clone(),
                person,
                source: Source::Manual,
            });
        }
    }

    let emails = crm_match::person_emails(&caller.db, &crm_person.id).await?;
    // Whose automatic match each address is, asked once per address.
    let mut owner_of: HashMap<String, Option<String>> = HashMap::new();
    for (project_id, _) in projects {
        let project = ProjectRef {
            workspace_id,
            project_id,
        };
        let mut candidates: Vec<Person> = Vec::new();
        for email in &emails {
            for person in project_state.find_by_email(project, email).await? {
                if !candidates.iter().any(|c| c.user_id == person.user_id) {
                    candidates.push(person);
                }
            }
        }
        let keys: Vec<String> = candidates.iter().map(|p| p.user_id.clone()).collect();
        let rows = stored_rows(
            &caller.db,
            workspace_id,
            project_id,
            PanelKind::Person,
            "",
            &keys,
        )
        .await?;
        for person in candidates {
            let profile = ProfileId::person(project_id, &person.user_id);
            if seen.contains(&profile) || !lets_match(rows.get(&person.user_id), &crm_person.id) {
                continue;
            }
            let Some(email) = person.email.clone() else {
                continue;
            };
            let owner = if let Some(known) = owner_of.get(&email) {
                known.clone()
            } else {
                let found = match_person(&caller.db, &email, scope)
                    .await?
                    .map(|record| record.id);
                owner_of.insert(email.clone(), found.clone());
                found
            };
            if owner.as_deref() == Some(crm_person.id.as_str()) {
                seen.insert(profile);
                found.push(FoundPerson {
                    project_id: project_id.clone(),
                    person,
                    source: Source::Email,
                });
            }
        }
    }
    found.sort_by(|a, b| b.person.last_seen.cmp(&a.person.last_seen));
    found.truncate(MAX_PEOPLE);
    Ok(found)
}

/// The WeldCRM person and what the caller may see of people, or the answer to
/// give instead: 404 for a person they cannot see.
pub(crate) async fn open_crm_person(
    caller: &Caller,
    permissions: &Permissions,
    id: &str,
) -> Result<(CrmRecord, CrmScope), Box<Response>> {
    if caller.workspace_id.is_empty() {
        return Err(Box::new(ApiError::org_required().into_response()));
    }
    let not_found = || Box::new(ApiError::not_found("Person", Some(id)).into_response());
    let Some(scope) = crm_scope(caller, permissions, CrmKind::Person) else {
        return Err(not_found());
    };
    match load_record(&caller.db, CrmKind::Person, id, Some(&scope)).await {
        Ok(Found::Visible(record)) => Ok((record, scope)),
        Ok(Found::Hidden | Found::Gone) => Err(not_found()),
        Err(error) => Err(Box::new(unexpected(&error, "load the CRM person"))),
    }
}

/// `GET /people/:crmPersonId`.
pub(crate) async fn person_activity(
    State(state): State<PanelState>,
    caller: Caller,
    permissions: Permissions,
    Path(crm_person_id): Path<String>,
) -> Response {
    let (crm_person, scope) = match open_crm_person(&caller, &permissions, &crm_person_id).await {
        Ok(opened) => opened,
        Err(response) => return *response,
    };
    let include_sessions = permissions.has_any(&[PANEL_RECORDINGS_READ]);
    let deps = QueryDeps::new(&caller, &state);
    let answer = async {
        let project_state = require_state(&caller, &state)?;
        let mut projects = live_project_names(&caller.db).await?;
        projects.truncate(MAX_PROJECTS);
        let names: HashMap<String, String> = projects.iter().cloned().collect();
        let found = people_of(
            &caller,
            project_state.as_ref(),
            &projects,
            &crm_person,
            &scope,
        )
        .await?;
        let cards = futures_util::future::join_all(found.iter().map(|entry| {
            let deps = &deps;
            let caller = &caller;
            let names = &names;
            async move {
                let (recent_events, sessions) = match card_activity(
                    caller,
                    deps,
                    &entry.project_id,
                    &entry.person,
                    include_sessions,
                )
                .await
                {
                    Ok(activity) => activity,
                    Err(error) => {
                        tracing::warn!(
                            project = entry.project_id.as_str(),
                            ?error,
                            "[panel-api] activity for a WeldCRM person failed"
                        );
                        (Vec::new(), Vec::new())
                    }
                };
                json!({
                    "projectId": entry.project_id,
                    "projectName": names.get(&entry.project_id),
                    "source": entry.source.as_str(),
                    "person": serde_json::to_value(&entry.person).unwrap_or(Value::Null),
                    "recentEvents": recent_events,
                    "sessions": sessions,
                })
            }
        }))
        .await;
        Ok::<_, Failure>(json!({ "people": cards }))
    };
    match answer.await {
        Ok(body) => Data(body).into_response(),
        Err(failure) => failed(failure),
    }
}

// ---------------------------------------------------------------------------
// A WeldCRM company's groups
// ---------------------------------------------------------------------------

/// A group type of a live project: its singular name and match property.
struct TypeRow {
    project_id: String,
    group_type: String,
    name: String,
    match_property: Option<String>,
}

async fn type_rows(db: &PgPool, project_ids: &[String]) -> Result<Vec<TypeRow>, DbErr> {
    if project_ids.is_empty() {
        return Ok(Vec::new());
    }
    let rows: Vec<(String, String, String, Option<String>)> = panel_group_types::Entity::find()
        .select_only()
        .columns([
            panel_group_types::Column::ProjectId,
            panel_group_types::Column::GroupType,
            panel_group_types::Column::NameSingular,
            panel_group_types::Column::CrmMatchProperty,
        ])
        .filter(panel_group_types::Column::ProjectId.is_in(project_ids.iter().map(String::as_str)))
        .order_by_asc(panel_group_types::Column::ProjectId)
        .order_by_asc(panel_group_types::Column::GroupType)
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows
        .into_iter()
        .map(|(project_id, group_type, name, match_property)| TypeRow {
            project_id,
            group_type,
            name,
            match_property,
        })
        .collect())
}

/// `lower(properties ->> property)`.
fn property_text(property: &str) -> SimpleExpr {
    Expr::cust_with_values(
        "lower(btrim(\"panel_groups\".\"properties\" ->> $1))",
        [property],
    )
}

/// Groups of one type whose match property mentions one of the company's
/// domains or is one of its names, most recently seen first: the candidates
/// whose own match is then checked.
async fn candidate_groups(
    caller: &Caller,
    project_id: &str,
    group_type: &str,
    property: &str,
    keys: &crm_match::CompanyKeys,
) -> Result<Vec<(String, Map<String, Value>)>, DbErr> {
    let mut mentions = Condition::any();
    for domain in &keys.domains {
        mentions = mentions.add(sea_orm::ExprTrait::like(
            property_text(property),
            format!("%{}%", escape_like(domain)),
        ));
    }
    for name in &keys.names {
        mentions = mentions.add(sea_orm::ExprTrait::eq(
            property_text(property),
            name.as_str(),
        ));
    }
    let rows: Vec<(String, Value)> = panel_groups::Entity::find()
        .select_only()
        .columns([
            panel_groups::Column::GroupKey,
            panel_groups::Column::Properties,
        ])
        .filter(panel_groups::Column::WorkspaceId.eq(caller.workspace_id.as_str()))
        .filter(panel_groups::Column::ProjectId.eq(project_id))
        .filter(panel_groups::Column::GroupType.eq(group_type))
        .filter(mentions)
        .order_by_desc(panel_groups::Column::LastSeen)
        .limit(GROUP_CANDIDATES)
        .into_tuple()
        .all(&orm(&caller.db))
        .await?;
    Ok(rows
        .into_iter()
        .map(|(key, properties)| match properties {
            Value::Object(map) => (key, map),
            _ => (key, Map::new()),
        })
        .collect())
}

/// The keys of one type's groups whose automatic match is the company, and
/// that no stored row takes away from it.
async fn matched_groups(
    caller: &Caller,
    kind: &TypeRow,
    property: &str,
    keys: &crm_match::CompanyKeys,
    company: &CrmRecord,
    scope: &CrmScope,
    owner_of: &mut HashMap<String, Option<String>>,
) -> Result<Vec<String>, DbErr> {
    let candidates =
        candidate_groups(caller, &kind.project_id, &kind.group_type, property, keys).await?;
    let candidate_keys: Vec<String> = candidates.iter().map(|(key, _)| key.clone()).collect();
    let rows = stored_rows(
        &caller.db,
        &caller.workspace_id,
        &kind.project_id,
        PanelKind::Group,
        &kind.group_type,
        &candidate_keys,
    )
    .await?;
    let mut matched = Vec::new();
    for (key, properties) in candidates {
        if !lets_match(rows.get(&key), &company.id) {
            continue;
        }
        let Some(value) = match_value(&properties, property) else {
            continue;
        };
        let owner = if let Some(known) = owner_of.get(&value) {
            known.clone()
        } else {
            let found = match_company(&caller.db, &value, scope)
                .await?
                .map(|record| record.id);
            owner_of.insert(value.clone(), found.clone());
            found
        };
        if owner.as_deref() == Some(company.id.as_str()) {
            matched.push(key);
        }
    }
    Ok(matched)
}

/// A group of a WeldCRM company, before its activity is read.
struct FoundGroup {
    profile: ProfileId,
    type_name: String,
    group: Option<Group>,
    source: Source,
}

/// The groups of a WeldCRM company: linked ones, then those whose automatic
/// match the company is.
async fn groups_of(
    caller: &Caller,
    project_state: &dyn PanelProjectState,
    projects: &[(String, String)],
    company: &CrmRecord,
    scope: &CrmScope,
) -> Result<Vec<FoundGroup>, Failure> {
    let workspace_id = caller.workspace_id.as_str();
    let project_ids: Vec<String> = projects.iter().map(|(id, _)| id.clone()).collect();
    let types = type_rows(&caller.db, &project_ids).await?;
    let type_name = |project_id: &str, group_type: &str| {
        types
            .iter()
            .find(|t| t.project_id == project_id && t.group_type == group_type)
            .map_or_else(|| default_names(group_type).0, |t| t.name.clone())
    };
    let mut found: Vec<FoundGroup> = Vec::new();
    let mut seen: HashSet<ProfileId> = HashSet::new();

    for row in linked_to(&caller.db, workspace_id, CrmKind::Company, &company.id).await? {
        if !project_ids.contains(&row.project_id) {
            continue;
        }
        let profile = ProfileId::of_row(&row);
        let group = project_state
            .get_group(
                ProjectRef {
                    workspace_id,
                    project_id: &row.project_id,
                },
                &row.group_type,
                &row.panel_key,
            )
            .await?;
        if seen.insert(profile.clone()) {
            found.push(FoundGroup {
                type_name: type_name(&row.project_id, &row.group_type),
                profile,
                group,
                source: Source::Manual,
            });
        }
    }

    let keys = crm_match::company_keys(&caller.db, &company.id).await?;
    if keys.domains.is_empty() && keys.names.is_empty() {
        return Ok(found);
    }
    // Whose automatic match each value is, asked once per value.
    let mut owner_of: HashMap<String, Option<String>> = HashMap::new();
    for kind in &types {
        let Some(property) = kind.match_property.as_deref() else {
            continue;
        };
        let matched =
            matched_groups(caller, kind, property, &keys, company, scope, &mut owner_of).await?;
        for key in matched {
            let profile = ProfileId::group(&kind.project_id, &kind.group_type, &key);
            if !seen.insert(profile.clone()) {
                continue;
            }
            let group = project_state
                .get_group(
                    ProjectRef {
                        workspace_id,
                        project_id: &kind.project_id,
                    },
                    &kind.group_type,
                    &key,
                )
                .await?;
            found.push(FoundGroup {
                profile,
                type_name: kind.name.clone(),
                group,
                source: Source::Property,
            });
        }
    }
    let last_seen = |entry: &FoundGroup| {
        entry
            .group
            .as_ref()
            .map(|group| group.last_seen.clone())
            .unwrap_or_default()
    };
    found.sort_by_key(|entry| std::cmp::Reverse(last_seen(entry)));
    found.truncate(MAX_GROUPS);
    Ok(found)
}

/// One group's activity in the window: count, members and recent events,
/// and its DTO (from the events when there is no profile).
async fn group_activity(
    deps: &QueryDeps,
    entry: &FoundGroup,
    days: i64,
) -> Result<(Value, Value), Failure> {
    let ProfileId {
        project_id,
        group_type,
        key,
        ..
    } = &entry.profile;
    let ctx = session_context(deps, project_id, Map::new()).await?;
    let engine = deps.engine()?;
    let rows = Runner::new(&engine)
        .run(&group_activity_queries(&ctx, group_type, key, days)?)
        .await?;
    let empty = Vec::new();
    let event_rows = rows.first().unwrap_or(&empty);
    let stat = rows.get(1).and_then(|rows| rows.first());
    let member_rows = rows.get(2).unwrap_or(&empty);
    let stat_of = |name: &str| stat.and_then(|row| row.get(name));
    // A group with no events in the window has no first or last time there.
    let seen_at = |name: &str| {
        stat_of(name)
            .filter(|value| !value.is_null())
            .map(|value| iso_of(Some(value)))
            .transpose()
    };
    let mut recent_events = events_from(event_rows)?;
    recent_events.truncate(GROUP_ROWS);
    let mut members = Vec::new();
    for row in member_rows.iter().take(GROUP_ROWS) {
        let distinct_id = text_of(row.get("person"));
        if !distinct_id.is_empty() {
            members.push(json!({
                "distinctId": distinct_id,
                "lastSeen": iso_of(row.get("last_seen"))?,
                "eventCount": js_number(number_of(row.get("n"))),
            }));
        }
    }
    let group = match &entry.group {
        Some(group) => group_dto(group),
        None => json!({
            "groupType": group_type,
            "groupKey": key,
            "name": null,
            "properties": {},
            "firstSeen": seen_at("first_seen")?,
            "lastSeen": seen_at("last_seen")?,
        }),
    };
    let activity = json!({
        "eventCount": js_number(number_of(stat_of("n"))),
        "memberCount": js_number(number_of(stat_of("members"))),
        "members": members,
        "recentEvents": recent_events,
    });
    Ok((group, activity))
}

/// `GET /companies/:crmCompanyId`.
pub(crate) async fn company_activity(
    State(state): State<PanelState>,
    caller: Caller,
    permissions: Permissions,
    Path(crm_company_id): Path<String>,
    RawQuery(raw): RawQuery,
) -> Response {
    let parsed = match weldsuite_zod::query(&COMPANY_QUERY, raw.as_deref()) {
        Ok(parsed) => parsed,
        Err(response) => return response,
    };
    #[allow(
        clippy::cast_possible_truncation,
        reason = "Zod checked a whole number from 7 to 365"
    )]
    let days = parsed
        .get("days")
        .and_then(Value::as_f64)
        .map_or(30, |days| days as i64);
    if caller.workspace_id.is_empty() {
        return ApiError::org_required().into_response();
    }
    let scope = crm_scope(&caller, &permissions, CrmKind::Company);
    let company = match load_record(
        &caller.db,
        CrmKind::Company,
        &crm_company_id,
        scope.as_ref(),
    )
    .await
    {
        Ok(Found::Visible(record)) => record,
        Ok(Found::Hidden | Found::Gone) => {
            return ApiError::not_found("Company", Some(&crm_company_id)).into_response();
        }
        Err(error) => return unexpected(&error, "load the CRM company"),
    };
    let Some(scope) = scope else {
        return ApiError::not_found("Company", Some(&crm_company_id)).into_response();
    };
    let deps = QueryDeps::new(&caller, &state);
    let answer = async {
        let project_state = require_state(&caller, &state)?;
        let mut projects = live_project_names(&caller.db).await?;
        projects.truncate(MAX_PROJECTS);
        let names: HashMap<String, String> = projects.iter().cloned().collect();
        let found = groups_of(&caller, project_state.as_ref(), &projects, &company, &scope).await?;
        let groups = futures_util::future::join_all(found.iter().map(|entry| {
            let deps = &deps;
            let names = &names;
            async move {
                let project_id = entry.profile.project_id.as_str();
                let (group, activity) = match group_activity(deps, entry, days).await {
                    Ok(activity) => activity,
                    Err(error) => {
                        tracing::warn!(
                            project = project_id,
                            ?error,
                            "[panel-api] activity for a WeldCRM company's group failed"
                        );
                        let group = entry.group.as_ref().map_or_else(
                            || {
                                json!({
                                    "groupType": entry.profile.group_type,
                                    "groupKey": entry.profile.key,
                                    "name": null,
                                    "properties": {},
                                    "firstSeen": null,
                                    "lastSeen": null,
                                })
                            },
                            group_dto,
                        );
                        let activity = json!({
                            "eventCount": 0,
                            "memberCount": 0,
                            "members": [],
                            "recentEvents": [],
                        });
                        (group, activity)
                    }
                };
                let mut out = json!({
                    "projectId": project_id,
                    "projectName": names.get(project_id),
                    "typeName": entry.type_name,
                    "source": entry.source.as_str(),
                    "group": group,
                });
                if let (Some(out), Value::Object(activity)) = (out.as_object_mut(), activity) {
                    out.extend(activity);
                }
                out
            }
        }))
        .await;
        Ok::<_, Failure>(json!({ "days": days, "groups": groups }))
    };
    match answer.await {
        Ok(body) => Data(body).into_response(),
        Err(failure) => failed(failure),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(status: &str, crm_id: &str) -> links::Model {
        let now = time::OffsetDateTime::UNIX_EPOCH;
        links::Model {
            id: "pncl_1".to_owned(),
            workspace_id: "ws_1".to_owned(),
            project_id: "pnp_1".to_owned(),
            panel_kind: "person".to_owned(),
            group_type: String::new(),
            panel_key: "u-ada".to_owned(),
            crm_kind: "person".to_owned(),
            crm_id: crm_id.to_owned(),
            status: status.to_owned(),
            created_by: "user_1".to_owned(),
            created_at: now,
            updated_at: now,
        }
    }

    #[test]
    fn a_row_leaves_only_other_matches_standing() {
        assert!(lets_match(None, "per_1"));
        // Linked elsewhere: the profile is that record's, not this one's.
        assert!(!lets_match(Some(&row(LINKED, "per_2")), "per_1"));
        assert!(!lets_match(Some(&row(LINKED, "per_1")), "per_1"));
        // Turned down: only that record loses the match.
        assert!(!lets_match(Some(&row(REJECTED, "per_1")), "per_1"));
        assert!(lets_match(Some(&row(REJECTED, "per_2")), "per_1"));
    }

    #[test]
    fn a_group_names_its_type_and_a_user_has_none() {
        let parse = |value: Value| weldsuite_zod::parse(&LINK_BODY, &value).map_err(|_| ());
        assert!(
            parse(
                json!({ "projectId": "pnp_1", "kind": "person", "key": "u-ada", "crmId": "per_1" })
            )
            .is_ok()
        );
        assert!(
            parse(json!({ "projectId": "pnp_1", "kind": "group", "groupType": "company", "key": "acme", "crmId": "cmp_1" }))
                .is_ok()
        );
        assert!(
            parse(
                json!({ "projectId": "pnp_1", "kind": "group", "key": "acme", "crmId": "cmp_1" })
            )
            .is_err()
        );
        assert!(
            parse(json!({ "projectId": "pnp_1", "kind": "person", "groupType": "company", "key": "u", "crmId": "per_1" }))
                .is_err()
        );
        assert!(
            parse(json!({ "projectId": "pnp_1", "kind": "group", "groupType": "company", "key": "a\u{7}b", "crmId": "cmp_1" }))
                .is_err()
        );
        assert!(
            parse(json!({ "projectId": "pnp_1", "kind": "group", "groupType": "Bad-Type", "key": "acme", "crmId": "cmp_1" }))
                .is_err()
        );
    }

    #[test]
    fn a_profile_reads_its_kind_and_drops_a_users_type() {
        let body: Map<String, Value> = serde_json::from_value(json!({
            "projectId": "pnp_1", "kind": "group", "groupType": "company", "key": "acme",
        }))
        .expect("an object");
        let profile = ProfileId::parsed(&body);
        assert_eq!(profile.kind, PanelKind::Group);
        assert_eq!(profile.group_type, "company");
        assert_eq!(profile.kind.crm(), CrmKind::Company);

        let body: Map<String, Value> = serde_json::from_value(json!({
            "projectId": "pnp_1", "kind": "person", "key": "u-ada",
        }))
        .expect("an object");
        let profile = ProfileId::parsed(&body);
        assert_eq!(profile.kind, PanelKind::Person);
        assert_eq!(profile.group_type, "");
        assert_eq!(profile.kind.automatic(), Source::Email);
    }
}
