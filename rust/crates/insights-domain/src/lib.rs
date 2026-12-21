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

use jiff::Timestamp;
use jiff::civil::Date;
use serde_json::{Value, json};
use weldsuite_analytics::{
    AccessScope, AnalyticsAllowances, AnalyticsApp, AnalyticsError, MetricsRequest,
    MetricsResponse, OverviewResponse, Preset, RangeKey, Run, Via, Window, load_analytics_plan,
    workspace_time_zone,
};
use weldsuite_catalogs::permission_keys::{
    ACTIVITIES_SCOPE_ALL, FORM_RESPONSES_READ, FORMS_MANAGE, LEADS_SCOPE_ALL,
    OPPORTUNITIES_SCOPE_ALL, SIGN_ENVELOPES_MANAGE,
};
use weldsuite_crm_domain::analytics::{self as crm, CrmAnalytics, SeeAll};
use weldsuite_db::PgPool;
use weldsuite_forms_domain::analytics::{self as forms, FormsAccess, FormsAnalytics};
use weldsuite_mail_domain::access::MailPrincipal;
use weldsuite_mail_domain::analytics::{self as mail, MailAnalytics};
use weldsuite_permissions::{Grants, has_app_permission};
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
}

impl App {
    /// Every app with a catalogue, in the order WeldInsights lists them.
    pub const ALL: [Self; 5] = [Self::Crm, Self::Mail, Self::Stash, Self::Forms, Self::Sign];

    pub fn analytics(self) -> AnalyticsApp {
        match self {
            Self::Crm => crm::APP,
            Self::Mail => mail::APP,
            Self::Stash => stash::APP,
            Self::Forms => forms::APP,
            Self::Sign => sign::APP,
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
            Self::Crm => crm::catalogue().json(),
            Self::Mail => mail::catalogue().json(),
            Self::Stash => stash::catalogue().json(),
            Self::Forms => forms::catalogue().json(),
            Self::Sign => sign::catalogue().json(),
        }
    }

    /// The ids of its headline metrics, what WeldInsights shows of it.
    pub fn headlines(self) -> Vec<&'static str> {
        let ids = |specs: &mut dyn Iterator<Item = &'static weldsuite_analytics::MetricSpec>| {
            specs.map(|spec| spec.id).collect::<Vec<_>>()
        };
        match self {
            Self::Crm => ids(&mut crm::catalogue().headlines()),
            Self::Mail => ids(&mut mail::catalogue().headlines()),
            Self::Stash => ids(&mut stash::catalogue().headlines()),
            Self::Forms => ids(&mut forms::catalogue().headlines()),
            Self::Sign => ids(&mut sign::catalogue().headlines()),
        }
    }

    /// `{ app, metrics }`: the app's code and its catalogue.
    pub fn listing(self) -> Value {
        json!({ "app": self.code(), "metrics": self.catalogue() })
    }

    /// The first day of the app's oldest record, where `all_time` starts.
    async fn earliest_day(
        self,
        db: &PgPool,
        zone: &jiff::tz::TimeZone,
    ) -> Result<Option<Date>, AnalyticsError> {
        Ok(match self {
            Self::Crm => crm::earliest_day(db, zone).await?,
            Self::Mail => mail::earliest_day(db, zone).await?,
            Self::Stash => stash::earliest_day(db, zone).await?,
            Self::Forms => forms::earliest_day(db, zone).await?,
            Self::Sign => sign::earliest_day(db, zone).await?,
        })
    }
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

    fn owner(&self) -> Option<String> {
        self.user_id.map(str::to_owned)
    }

    /// The range in the workspace's zone.
    async fn window(
        &self,
        app: App,
        range: Option<&str>,
        compare: bool,
    ) -> Result<Window, AnalyticsError> {
        let range = RangeKey::parse(range)?;
        let zone = workspace_time_zone(self.db).await?;
        let earliest = if range == RangeKey::Preset(Preset::AllTime) {
            app.earliest_day(self.db, &zone).await?
        } else {
            None
        };
        Ok(Window::resolve(
            range,
            zone,
            Timestamp::now(),
            earliest,
            compare,
        ))
    }

    /// The workspace's analytics allowances; the free plan's when the plan
    /// can't be read.
    async fn plan(&self) -> AnalyticsAllowances {
        let free = AnalyticsAllowances {
            history_months: Some(12),
            report_builder: false,
            scheduled_reports: false,
            exports: false,
        };
        let Some(master) = self.master else {
            return free;
        };
        match load_analytics_plan(master, self.workspace_id).await {
            Ok(allowances) => allowances,
            Err(error) => {
                tracing::warn!(%error, "[insights-domain] the plan could not be read; free plan's analytics");
                free
            }
        }
    }

    /// WeldCRM: everything of a record type they have `scope:all` for, else
    /// their own; a caller without a user sees it all.
    fn crm(&self) -> (CrmAnalytics, AccessScope) {
        let all = |key: &str| self.user_id.is_none() || self.holds(key, App::Crm);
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
}

/// `POST /v1/analytics/query`, MCP's `get_analytics_metric` and WeldAgent's:
/// values of `app`'s metrics for the asker, as its `POST …/metrics` answers
/// them.
pub async fn metrics(
    asker: &Asker<'_>,
    app: App,
    request: &MetricsRequest,
) -> Result<MetricsResponse, AnalyticsError> {
    if !asker.may_read(app) {
        return Err(AnalyticsError::Forbidden);
    }
    request.check()?;
    let window = asker
        .window(app, request.range.as_deref(), request.compare())
        .await?;
    let plan = asker.plan().await;
    macro_rules! answer {
        ($catalogue:expr, $ctx:expr, $scope:expr) => {
            $catalogue
                .metrics(
                    &Run {
                        ctx: &$ctx,
                        scope: &$scope,
                        window: &window,
                        plan: &plan,
                    },
                    request,
                )
                .await
        };
    }
    match app {
        App::Crm => {
            let (ctx, scope) = asker.crm();
            answer!(crm::catalogue(), ctx, scope)
        }
        App::Mail => {
            let (ctx, scope) = asker.mail().await?;
            answer!(mail::catalogue(), ctx, scope)
        }
        App::Stash => {
            let (ctx, scope) = asker.stash();
            answer!(stash::catalogue(), ctx, scope)
        }
        App::Forms => {
            let (ctx, scope) = asker.forms().await?;
            answer!(forms::catalogue(), ctx, scope)
        }
        App::Sign => {
            let (ctx, scope) = asker.sign();
            answer!(sign::catalogue(), ctx, scope)
        }
    }
}

/// `app`'s whole overview page for the asker, as its
/// `GET …/overview` answers it.
pub async fn overview(
    asker: &Asker<'_>,
    app: App,
    range: Option<&str>,
    compare: bool,
) -> Result<OverviewResponse, AnalyticsError> {
    if !asker.may_read(app) {
        return Err(AnalyticsError::Forbidden);
    }
    let window = asker.window(app, range, compare).await?;
    let plan = asker.plan().await;
    macro_rules! answer {
        ($catalogue:expr, $layout:expr, $ctx:expr, $scope:expr) => {
            $catalogue
                .overview(
                    &Run {
                        ctx: &$ctx,
                        scope: &$scope,
                        window: &window,
                        plan: &plan,
                    },
                    &$layout,
                )
                .await
        };
    }
    match app {
        App::Crm => {
            let (ctx, scope) = asker.crm();
            answer!(crm::catalogue(), crm::LAYOUT, ctx, scope)
        }
        App::Mail => {
            let (ctx, scope) = asker.mail().await?;
            answer!(mail::catalogue(), mail::LAYOUT, ctx, scope)
        }
        App::Stash => {
            let (ctx, scope) = asker.stash();
            answer!(stash::catalogue(), stash::LAYOUT, ctx, scope)
        }
        App::Forms => {
            let (ctx, scope) = asker.forms().await?;
            answer!(forms::catalogue(), forms::LAYOUT, ctx, scope)
        }
        App::Sign => {
            let (ctx, scope) = asker.sign();
            answer!(sign::catalogue(), sign::LAYOUT, ctx, scope)
        }
    }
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
    }
}
