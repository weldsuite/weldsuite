//! Every app's analytics behind one door (ADR EVT-023, phase 8 of
//! `weldsuite-documentation/plans/app-analytics.md`).
//!
//! Each app keeps its metric catalogue in its own domain crate and serves
//! its overview page from its own module. The public API (`/v1/analytics`),
//! the MCP server (through `/v1`) and WeldAgent ask across apps, so they come
//! here: [`App`] lists the apps that have a catalogue, and [`metrics`] and
//! [`overview`] answer an [`Asker`] by that app's own access rule, so a
//! member gets the numbers the app's page shows them.
//!
//! WeldInsights' dashboard does not come through here: the browser calls
//! each app's `POST /api/<app>-analytics/metrics` with `headlines: true`.

use serde_json::{Value, json};
use weldsuite_ads_domain::analytics::{self as ads, AdsAnalytics};
use weldsuite_analytics::{
    AccessScope, AnalyticsApp, AnalyticsError, AppContext, MetricsRequest, MetricsResponse,
    OverviewResponse, Served, Via,
};
use weldsuite_calendar_domain::analytics::{self as calendar, CalendarAnalytics};
use weldsuite_call_domain::analytics::{self as call, CallAnalytics};
use weldsuite_catalogs::permission_keys::{
    ABSENCES_READ, ACTIVITIES_READ, ACTIVITIES_SCOPE_ALL, AD_CAMPAIGNS_READ, BOOKINGS_READ,
    BOOKINGS_SCOPE_ALL, EMPLOYEES_READ, EVENTS_READ, FORM_RESPONSES_READ, FORMS_MANAGE,
    KNOWLEDGE_READ, LEADS_SCOPE_ALL, LEAVE_READ, MEETINGS_READ, MEETINGS_SCOPE_ALL,
    MERGE_ISSUES_READ, MERGE_PULL_REQUESTS_READ, MESSAGES_READ, OPPORTUNITIES_SCOPE_ALL,
    ORDERS_READ, PROSPECTS_READ, REACH_CAMPAIGNS_READ, SIGN_ENVELOPES_MANAGE,
};
use weldsuite_chat_domain::analytics::{self as chat, ChatAnalytics};
use weldsuite_commerce_domain::analytics::{self as commerce, CommerceAnalytics};
use weldsuite_crm_domain::analytics::{self as crm, CrmAnalytics, SeeAll};
use weldsuite_data_domain::analytics::{self as data, DataAnalytics};
use weldsuite_db::PgPool;
use weldsuite_forms_domain::analytics::{self as forms, FormsAccess, FormsAnalytics};
use weldsuite_hr_domain::analytics::{self as hr, HrAnalytics};
use weldsuite_know_domain::analytics::{self as know, KnowAnalytics};
use weldsuite_legal_entities::EntityScopeCondition;
use weldsuite_mail_domain::access::MailPrincipal;
use weldsuite_mail_domain::analytics::{self as mail, MailAnalytics};
use weldsuite_meet_domain::analytics::{self as meet, MeetAnalytics};
use weldsuite_merge_domain::analytics::{self as merge, MergeAnalytics};
use weldsuite_permissions::{Grants, ResolvedPermissions, has_app_permission};
use weldsuite_reach_domain::analytics::{self as reach, ReachAnalytics};
use weldsuite_sign_domain::analytics::{self as sign, SignAnalytics};
use weldsuite_stash_domain::analytics::{self as stash, StashAnalytics};

/// An app with a metric catalogue.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum App {
    Crm,
    Mail,
    Stash,
    Forms,
    Sign,
    Commerce,
    Reach,
    Hr,
    Ads,
    Call,
    Meet,
    Calendar,
    Merge,
    Know,
    Chat,
    Data,
}

impl App {
    /// Every app with a catalogue, in the order WeldInsights lists them.
    pub const ALL: [Self; 16] = [
        Self::Crm,
        Self::Mail,
        Self::Stash,
        Self::Forms,
        Self::Sign,
        Self::Commerce,
        Self::Reach,
        Self::Hr,
        Self::Ads,
        Self::Call,
        Self::Meet,
        Self::Calendar,
        Self::Merge,
        Self::Know,
        Self::Chat,
        Self::Data,
    ];

    pub fn analytics(self) -> AnalyticsApp {
        match self {
            Self::Crm => crm::APP,
            Self::Mail => mail::APP,
            Self::Stash => stash::APP,
            Self::Forms => forms::APP,
            Self::Sign => sign::APP,
            Self::Commerce => commerce::APP,
            Self::Reach => reach::APP,
            Self::Hr => hr::APP,
            Self::Ads => ads::APP,
            Self::Call => call::APP,
            Self::Meet => meet::APP,
            Self::Calendar => calendar::APP,
            Self::Merge => merge::APP,
            Self::Know => know::APP,
            Self::Chat => chat::APP,
            Self::Data => data::APP,
        }
    }

    /// The permission app code: `weldcrm`.
    pub fn code(self) -> &'static str {
        self.analytics().code
    }

    /// The app named by its code (`weldcrm`) or its metric prefix (`crm`),
    /// in any case.
    pub fn find(name: &str) -> Option<Self> {
        let name = name.trim().to_ascii_lowercase();
        Self::ALL.into_iter().find(|app| {
            let analytics = app.analytics();
            analytics.code == name || analytics.prefix == name
        })
    }

    /// The app a metric id (`crm.won_value`) belongs to.
    pub fn of_metric(id: &str) -> Option<Self> {
        let (prefix, _) = id.split_once('.')?;
        Self::ALL
            .into_iter()
            .find(|app| app.analytics().prefix == prefix)
    }

    /// The app's catalogue as JSON (`analyticsMetricSchema` per metric):
    /// what each metric counts, its groupings and filters.
    pub fn catalogue(self) -> Value {
        match self {
            Self::Crm => catalogue_json::<CrmAnalytics>(),
            Self::Mail => catalogue_json::<MailAnalytics>(),
            Self::Stash => catalogue_json::<StashAnalytics>(),
            Self::Forms => catalogue_json::<FormsAnalytics>(),
            Self::Sign => catalogue_json::<SignAnalytics>(),
            Self::Commerce => catalogue_json::<CommerceAnalytics>(),
            Self::Reach => catalogue_json::<ReachAnalytics>(),
            Self::Hr => catalogue_json::<HrAnalytics>(),
            Self::Ads => catalogue_json::<AdsAnalytics>(),
            Self::Call => catalogue_json::<CallAnalytics>(),
            Self::Meet => catalogue_json::<MeetAnalytics>(),
            Self::Calendar => catalogue_json::<CalendarAnalytics>(),
            Self::Merge => catalogue_json::<MergeAnalytics>(),
            Self::Know => catalogue_json::<KnowAnalytics>(),
            Self::Chat => catalogue_json::<ChatAnalytics>(),
            Self::Data => catalogue_json::<DataAnalytics>(),
        }
    }

    /// The ids of its headline metrics, what WeldInsights shows of it.
    pub fn headlines(self) -> Vec<&'static str> {
        match self {
            Self::Crm => headline_ids::<CrmAnalytics>(),
            Self::Mail => headline_ids::<MailAnalytics>(),
            Self::Stash => headline_ids::<StashAnalytics>(),
            Self::Forms => headline_ids::<FormsAnalytics>(),
            Self::Sign => headline_ids::<SignAnalytics>(),
            Self::Commerce => headline_ids::<CommerceAnalytics>(),
            Self::Reach => headline_ids::<ReachAnalytics>(),
            Self::Hr => headline_ids::<HrAnalytics>(),
            Self::Ads => headline_ids::<AdsAnalytics>(),
            Self::Call => headline_ids::<CallAnalytics>(),
            Self::Meet => headline_ids::<MeetAnalytics>(),
            Self::Calendar => headline_ids::<CalendarAnalytics>(),
            Self::Merge => headline_ids::<MergeAnalytics>(),
            Self::Know => headline_ids::<KnowAnalytics>(),
            Self::Chat => headline_ids::<ChatAnalytics>(),
            Self::Data => headline_ids::<DataAnalytics>(),
        }
    }

    /// `{ app, metrics }`: the app's code and its catalogue.
    pub fn listing(self) -> Value {
        json!({ "app": self.code(), "metrics": self.catalogue() })
    }
}

fn catalogue_json<Ctx: AppContext>() -> Value {
    Ctx::catalogue().json()
}

fn headline_ids<Ctx: AppContext>() -> Vec<&'static str> {
    Ctx::catalogue().headlines().map(|spec| spec.id).collect()
}

/// Who asks, and through what.
#[derive(Debug, Clone, Copy)]
pub struct Asker<'a> {
    /// The workspace's tenant database.
    pub db: &'a PgPool,
    /// The master database, for the plan's analytics allowances; without
    /// one, the free plan's.
    pub master: Option<&'a PgPool>,
    pub workspace_id: &'a str,
    /// The member the numbers are for. `None` for a workspace API key, an
    /// app install token or an agent that runs on its own: the whole
    /// workspace (in WeldMail, its shared mailboxes).
    pub user_id: Option<&'a str>,
    /// What the caller holds: a member's effective permissions, an agent's
    /// grants. `None` for a key whose scopes were already the check (a
    /// workspace key, an app install token).
    pub grants: Option<&'a Grants>,
    pub via: Via,
}

impl Asker<'_> {
    /// Does the caller hold `key` in `app` (always, without grants)?
    fn holds(&self, key: &str, app: App) -> bool {
        self.grants
            .is_none_or(|grants| has_app_permission(grants, key, Some(app.code())))
    }

    /// May they read `app`'s analytics (`<app>:analytics:read`)?
    pub fn may_read(&self, app: App) -> bool {
        self.holds(&app.analytics().permission(), app)
    }

    /// The apps whose analytics they may read.
    pub fn readable(&self) -> impl Iterator<Item = App> + '_ {
        App::ALL.into_iter().filter(|app| self.may_read(*app))
    }

    /// Whether every record of `app` counts for them: with its `scope:all`
    /// key, or for a caller without a user.
    fn sees_all(&self, key: &str, app: App) -> bool {
        self.user_id.is_none() || self.holds(key, app)
    }

    fn owner(&self) -> Option<String> {
        self.user_id.map(str::to_owned)
    }

    /// `ctx`'s metrics for this caller.
    fn served<Ctx>(&self, (ctx, scope): (Ctx, AccessScope)) -> Served<Ctx> {
        Served {
            ctx,
            scope,
            master: self.master.cloned(),
        }
    }

    /// WeldCRM: everything of a record type they have `scope:all` for, else
    /// their own; a caller without a user sees it all.
    fn crm(&self) -> (CrmAnalytics, AccessScope) {
        let all = |key: &str| self.sees_all(key, App::Crm);
        let see_all = SeeAll {
            deals: all(OPPORTUNITIES_SCOPE_ALL),
            leads: all(LEADS_SCOPE_ALL),
            activities: all(ACTIVITIES_SCOPE_ALL),
        };
        (
            CrmAnalytics::new(self.db.clone(), see_all),
            CrmAnalytics::scope(self.workspace_id, self.owner(), self.via, see_all),
        )
    }

    /// WeldMail: the mailboxes they may open; a caller without a user, the
    /// shared ones.
    async fn mail(&self) -> Result<(MailAnalytics, AccessScope), AnalyticsError> {
        let principal = self.user_id.map_or(MailPrincipal::Workspace, |user| {
            MailPrincipal::User(user.to_owned())
        });
        let scope = MailAnalytics::scope(self.db, self.workspace_id, &principal, self.via).await?;
        Ok((MailAnalytics::new(self.db.clone()), scope))
    }

    /// WeldStash: no record is kept from anyone who may open the app.
    fn stash(&self) -> (StashAnalytics, AccessScope) {
        (
            StashAnalytics::new(self.db.clone()),
            stash::scope(self.workspace_id, self.owner(), self.via),
        )
    }

    /// WeldForms: the forms whose responses they may read.
    async fn forms(&self) -> Result<(FormsAnalytics, AccessScope), AnalyticsError> {
        let access = FormsAccess {
            read_responses: self.holds(FORM_RESPONSES_READ, App::Forms),
            manage: self.holds(FORMS_MANAGE, App::Forms),
        };
        let scope =
            forms::scope(self.db, self.workspace_id, self.owner(), self.via, access).await?;
        Ok((FormsAnalytics::new(self.db.clone()), scope))
    }

    /// WeldSign: every request with `sign_envelopes:manage`, else the ones
    /// they sent.
    fn sign(&self) -> (SignAnalytics, AccessScope) {
        let see_all = self.holds(SIGN_ENVELOPES_MANAGE, App::Sign);
        (
            SignAnalytics::new(self.db.clone()),
            sign::scope(self.workspace_id, self.owner(), self.via, see_all),
        )
    }

    /// WeldCommerce: every order to whoever may read orders.
    fn commerce(&self) -> (CommerceAnalytics, AccessScope) {
        (
            CommerceAnalytics {
                db: self.db.clone(),
                orders: self.holds(ORDERS_READ, App::Commerce),
            },
            commerce::scope(self.workspace_id, self.owner(), self.via),
        )
    }

    /// WeldReach: no record is kept from anyone who may open the app.
    fn reach(&self) -> (ReachAnalytics, AccessScope) {
        (
            ReachAnalytics {
                db: self.db.clone(),
                campaigns: self.holds(REACH_CAMPAIGNS_READ, App::Reach),
            },
            reach::scope(self.workspace_id, self.owner(), self.via),
        )
    }

    /// WeldHR: the employees of the legal entities where they act with their
    /// workspace role, and the records they may read of them; a caller
    /// without a user, every entity's.
    async fn hr(&self) -> Result<(HrAnalytics, AccessScope), AnalyticsError> {
        let entities = match (self.user_id, self.grants) {
            (Some(user), Some(grants)) => {
                let permissions = ResolvedPermissions {
                    permissions: grants.permissions.clone(),
                    denies: grants.denies.clone(),
                    ..ResolvedPermissions::default()
                };
                hr::entities_of(self.db, user, permissions).await?
            }
            // Someone whose permissions we don't know: nobody's records.
            (Some(_), None) => EntityScopeCondition::Nothing,
            (None, _) => EntityScopeCondition::All,
        };
        let ctx = HrAnalytics {
            db: self.db.clone(),
            entities,
            employees: self.holds(EMPLOYEES_READ, App::Hr),
            absences: self.holds(ABSENCES_READ, App::Hr),
            leave: self.holds(LEAVE_READ, App::Hr),
        };
        let scope = ctx.scope(self.workspace_id, self.owner(), self.via);
        Ok((ctx, scope))
    }

    /// WeldAds: every campaign to whoever may read campaigns.
    fn ads(&self) -> (AdsAnalytics, AccessScope) {
        (
            AdsAnalytics {
                db: self.db.clone(),
                campaigns: self.holds(AD_CAMPAIGNS_READ, App::Ads),
            },
            ads::scope(self.workspace_id, self.owner(), self.via),
        )
    }

    /// WeldCall: every call with `activities:scope:all`, else the ones in
    /// their own history.
    fn call(&self) -> (CallAnalytics, AccessScope) {
        let see_all = self.sees_all(ACTIVITIES_SCOPE_ALL, App::Call);
        (
            CallAnalytics {
                db: self.db.clone(),
                calls: self.holds(ACTIVITIES_READ, App::Call),
            },
            call::scope(self.workspace_id, self.owner(), self.via, see_all),
        )
    }

    /// WeldMeet: every meeting with `meetings:scope:all`, else the ones they
    /// organize.
    fn meet(&self) -> (MeetAnalytics, AccessScope) {
        let see_all = self.sees_all(MEETINGS_SCOPE_ALL, App::Meet);
        (
            MeetAnalytics {
                db: self.db.clone(),
                meetings: self.holds(MEETINGS_READ, App::Meet),
            },
            meet::scope(self.workspace_id, self.owner(), self.via, see_all),
        )
    }

    /// WeldCalendar: every booking with `bookings:scope:all`, else those on
    /// their own pages; the events of the calendars they see.
    fn calendar(&self) -> (CalendarAnalytics, AccessScope) {
        let see_all = self.sees_all(BOOKINGS_SCOPE_ALL, App::Calendar);
        (
            CalendarAnalytics {
                db: self.db.clone(),
                bookings: self.holds(BOOKINGS_READ, App::Calendar),
                events: self.holds(EVENTS_READ, App::Calendar),
                calendars: self.owner(),
            },
            calendar::scope(self.workspace_id, self.owner(), self.via, see_all),
        )
    }

    /// WeldMerge: every pull request and issue to whoever may read them.
    fn merge(&self) -> (MergeAnalytics, AccessScope) {
        (
            MergeAnalytics {
                db: self.db.clone(),
                pull_requests: self.holds(MERGE_PULL_REQUESTS_READ, App::Merge),
                issues: self.holds(MERGE_ISSUES_READ, App::Merge),
            },
            merge::scope(self.workspace_id, self.owner(), self.via),
        )
    }

    /// WeldKnow: the pages of the spaces they may read; a caller without a
    /// user, the open teamspaces'.
    async fn know(&self) -> Result<(KnowAnalytics, AccessScope), AnalyticsError> {
        let scope = know::scope(self.db, self.workspace_id, self.owner(), self.via).await?;
        let ctx = KnowAnalytics {
            db: self.db.clone(),
            pages: self.holds(KNOWLEDGE_READ, App::Know),
        };
        Ok((ctx, scope))
    }

    /// WeldChat: the conversations it lists for them; a caller without a
    /// user, the public channels.
    async fn chat(&self) -> Result<(ChatAnalytics, AccessScope), AnalyticsError> {
        let messages = self.holds(MESSAGES_READ, App::Chat);
        let ctx = ChatAnalytics::load(self.db.clone(), self.user_id, None, messages)
            .await
            .map_err(AnalyticsError::Database)?;
        let scope = chat::scope(self.workspace_id, self.owner(), self.via);
        Ok((ctx, scope))
    }

    /// WeldData: every lead to whoever may read leads.
    fn data(&self) -> (DataAnalytics, AccessScope) {
        (
            DataAnalytics {
                db: self.db.clone(),
                leads: self.holds(PROSPECTS_READ, App::Data),
            },
            data::scope(self.workspace_id, self.owner(), self.via),
        )
    }
}

/// `app`'s metrics for `asker` ([`Served`]), as `$served` in `$answer`: each
/// app has its own context type.
macro_rules! with_app {
    ($asker:expr, $app:expr, $served:ident => $answer:expr) => {{
        if !$asker.may_read($app) {
            return Err(AnalyticsError::Forbidden);
        }
        macro_rules! answer {
            ($caller:expr) => {{
                let $served = $asker.served($caller);
                $answer
            }};
        }
        match $app {
            App::Crm => answer!($asker.crm()),
            App::Mail => answer!($asker.mail().await?),
            App::Stash => answer!($asker.stash()),
            App::Forms => answer!($asker.forms().await?),
            App::Sign => answer!($asker.sign()),
            App::Commerce => answer!($asker.commerce()),
            App::Reach => answer!($asker.reach()),
            App::Hr => answer!($asker.hr().await?),
            App::Ads => answer!($asker.ads()),
            App::Call => answer!($asker.call()),
            App::Meet => answer!($asker.meet()),
            App::Calendar => answer!($asker.calendar()),
            App::Merge => answer!($asker.merge()),
            App::Know => answer!($asker.know().await?),
            App::Chat => answer!($asker.chat().await?),
            App::Data => answer!($asker.data()),
        }
    }};
}

/// `POST /v1/analytics/query`, MCP's `get_analytics_metric` and WeldAgent's:
/// values of `app`'s metrics for the asker, as its `POST …/metrics` answers
/// them.
pub async fn metrics(
    asker: &Asker<'_>,
    app: App,
    request: &MetricsRequest,
) -> Result<MetricsResponse, AnalyticsError> {
    with_app!(asker, app, served => served.metrics(request).await)
}

/// `app`'s whole overview page for the asker, as its
/// `GET …/overview` answers it.
pub async fn overview(
    asker: &Asker<'_>,
    app: App,
    range: Option<&str>,
    compare: bool,
) -> Result<OverviewResponse, AnalyticsError> {
    with_app!(asker, app, served => served.overview(range, compare).await)
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use weldsuite_permissions::get_permission_app;

    use super::*;

    fn grants(permissions: &[&str]) -> Grants {
        Grants {
            permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
            denies: Vec::new(),
        }
    }

    /// A pool that never connects: these checks read no database.
    fn lazy_pool() -> PgPool {
        sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://u:p@127.0.0.1:1/db")
            .expect("url")
    }

    fn asker<'a>(db: &'a PgPool, grants: Option<&'a Grants>) -> Asker<'a> {
        Asker {
            db,
            master: None,
            workspace_id: "ws_1",
            user_id: Some("user_1"),
            grants,
            via: Via::ApiKey,
        }
    }

    #[test]
    fn every_app_is_a_registered_app_with_its_own_prefix() {
        let mut prefixes = HashSet::new();
        for app in App::ALL {
            let analytics = app.analytics();
            assert!(
                get_permission_app(analytics.code).is_some(),
                "{} is not in PERMISSION_APPS",
                analytics.code
            );
            assert!(
                prefixes.insert(analytics.prefix),
                "{} twice",
                analytics.prefix
            );
            assert_eq!(App::find(analytics.code), Some(app));
            assert_eq!(App::find(&analytics.prefix.to_uppercase()), Some(app));
        }
        assert_eq!(App::find("weldpanel"), None);
    }

    #[test]
    fn every_catalogue_lists_its_metrics_and_has_headlines() {
        for app in App::ALL {
            let catalogue = app.catalogue();
            let metrics = catalogue.as_array().expect("an array");
            assert!(!metrics.is_empty(), "{app:?} has no metrics");
            for metric in metrics {
                let id = metric["id"].as_str().expect("an id");
                assert_eq!(App::of_metric(id), Some(app), "{id}");
            }
            let headlines = app.headlines();
            assert!(
                (1..=4).contains(&headlines.len()),
                "{app:?} has {} headlines",
                headlines.len()
            );
            assert_eq!(app.listing()["app"], app.code());
        }
        assert_eq!(App::of_metric("nothing"), None);
        assert_eq!(App::of_metric("panel.visits"), None);
    }

    #[tokio::test]
    async fn a_member_reads_the_apps_they_hold_analytics_for() {
        let db = lazy_pool();
        let held = grants(&["weldcrm:analytics:read", "weldsign:analytics:read"]);
        let member = asker(&db, Some(&held));
        assert_eq!(member.readable().collect::<Vec<_>>(), [App::Crm, App::Sign]);
        let request = MetricsRequest {
            range: None,
            compare: None,
            headlines: true,
            metrics: Vec::new(),
        };
        let refused = metrics(&member, App::Stash, &request)
            .await
            .expect_err("no stash analytics");
        assert_eq!(refused.code(), "FORBIDDEN");

        // A workspace key's scope was the check: every app.
        let key = asker(&db, None);
        assert_eq!(key.readable().count(), App::ALL.len());
    }

    #[tokio::test]
    async fn row_rules_follow_each_apps_permissions() {
        let db = lazy_pool();
        let rep = grants(&["weldcrm:analytics:read", "weldsign:analytics:read"]);
        let member = asker(&db, Some(&rep));
        let (_, scope) = member.crm();
        assert_eq!(
            scope.rows,
            weldsuite_analytics::RowAccess::OwnedBy("user_1".to_owned())
        );
        let (_, scope) = member.sign();
        assert!(!scope.sees_all());

        let manager = grants(&[
            "weldcrm:opportunities:scope:all",
            "weldcrm:leads:scope:all",
            "weldcrm:activities:scope:all",
            "weldsign:sign_envelopes:manage",
        ]);
        let member = asker(&db, Some(&manager));
        assert!(member.crm().1.sees_all());
        assert!(member.sign().1.sees_all());

        // Nobody in particular (a workspace key): the whole workspace.
        let key = Asker {
            user_id: None,
            ..asker(&db, None)
        };
        assert!(key.crm().1.sees_all());
        assert!(key.sign().1.sees_all());
        assert!(key.stash().1.sees_all());
        assert!(key.commerce().0.orders);
        assert!(key.ads().0.campaigns);
        let (hr, scope) = key.hr().await.expect("no database is read");
        assert!(hr.employees && hr.absences && hr.leave);
        assert!(scope.sees_all());

        // Analytics alone opens no orders and no campaigns.
        let analyst = grants(&["weldcommerce:analytics:read", "weldads:analytics:read"]);
        let member = asker(&db, Some(&analyst));
        assert!(!member.commerce().0.orders);
        assert!(!member.ads().0.campaigns);
        let seller = grants(&["orders:read"]);
        assert!(asker(&db, Some(&seller)).commerce().0.orders);
    }
}
