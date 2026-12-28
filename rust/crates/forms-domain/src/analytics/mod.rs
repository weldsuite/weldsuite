//! WeldForms' analytics (ADR EVT-023, `weldsuite-documentation/plans/app-analytics.md`,
//! phase 6): the metrics of its Analytics overview, on the shared
//! `weldsuite-analytics` crate, read live from the tenant database.
//!
//! | Metric | What it measures |
//! |---|---|
//! | `forms.responses` | Completed responses submitted in the range |
//! | `forms.started` | Responses started in the range |
//! | `forms.completion_rate` | Of the responses started in the range, the share completed |
//! | `forms.time_to_complete` | How long the completed responses started in the range took |
//!
//! Decided with the app's owner on 2026-12-21: **the completion rate and the
//! time to complete follow each form's Insights tab exactly**
//! (`GET /forms/{id}/insights`), so the overview and the Insights tab agree.
//! That makes them cohorts of the responses *started* in the range:
//!
//! - **Started** is the Insights `starts`: the responses (a row exists once a
//!   respondent saved progress or submitted) with `started_at` in the range.
//! - **Completion rate** is Insights' `completionRate`: of those started
//!   responses, the ones that are completed, wherever and whenever they were
//!   submitted. With no starts there is no rate.
//! - **Time to complete** is Insights' `averageDurationMs` and its median:
//!   the `duration_ms` of the completed responses started in the range, in
//!   whole seconds.
//! - **Responses** is the one number counted by when the answer came in: the
//!   completed responses with `submitted_at` in the range. It differs from
//!   the Insights `completions` (also a started-in-range cohort) only for
//!   responses that were started and submitted in different periods.
//!
//! **Numbers follow access**: a number counts only the forms whose responses
//! the caller may read ([`scope`]): `forms:manage` and a workspace API key
//! see every form, anyone else the forms open to the workspace, their own, and
//! those they hold an editor or results role on; without
//! `form_responses:read` nothing. It is the rule of the member routes
//! (`weldsuite-forms`, `access::relation_to`).
//!
//! The counts are grouped in SQL, as a form can hold many responses; buckets
//! are cut in the workspace's time zone (`Bucket::sql_trunc`). Every forms
//! timestamp is a `timestamptz`.

mod responses;

use std::sync::LazyLock;

use async_trait::async_trait;
use jiff::Timestamp;
use jiff::civil::Date;
use jiff::tz::TimeZone;
use sea_orm::sea_query::{Expr, Func, Query};
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect};
use time::OffsetDateTime;
use weldsuite_analytics::metric::OverviewLayout;
use weldsuite_analytics::{AccessScope, AnalyticsApp, AppContext, Catalogue, RowAccess, Via};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{form_access, form_responses, forms};

/// WeldForms as an analytics app: `weldforms:analytics:read`, metrics
/// `forms.*`.
pub const APP: AnalyticsApp = AnalyticsApp::new("weldforms", "forms");

/// The overview page at `/weldforms/analytics`.
pub const LAYOUT: OverviewLayout = OverviewLayout {
    kpis: &[
        responses::RESPONSES.id,
        responses::STARTED.id,
        responses::COMPLETION_RATE.id,
        responses::TIME_TO_COMPLETE.id,
    ],
    series: &[responses::RESPONSES.id, responses::STARTED.id],
    breakdowns: &[
        (responses::RESPONSES.id, "form"),
        (responses::COMPLETION_RATE.id, "form"),
        (responses::TIME_TO_COMPLETE.id, "form"),
        (responses::RESPONSES.id, "source"),
    ],
    breakdown_limit: 10,
};

/// What the forms metrics read with: the tenant database.
#[derive(Debug, Clone)]
pub struct FormsAnalytics {
    pub db: PgPool,
}

impl FormsAnalytics {
    pub fn new(db: PgPool) -> Self {
        Self { db }
    }
}

/// What the caller's permissions give: `form_responses:read` and
/// `forms:manage`, as the member routes check them.
#[derive(Debug, Clone, Copy)]
pub struct FormsAccess {
    pub read_responses: bool,
    pub manage: bool,
}

/// The rows a caller sees when no form lookup is needed: nothing without
/// `form_responses:read`, everything with `forms:manage` or without a user (a
/// workspace API key sees the whole workspace). `None`: the user's forms are
/// to be looked up ([`readable_form_ids`]).
fn rows_without_lookup(user_id: Option<&str>, access: FormsAccess) -> Option<RowAccess> {
    if !access.read_responses {
        Some(RowAccess::Nothing)
    } else if access.manage || user_id.is_none() {
        Some(RowAccess::All)
    } else {
        None
    }
}

/// The caller of a forms metric: the forms whose responses `user_id` may
/// read. That is the member routes' rule (`relation_to` with
/// `form_permissions(..).read_responses`): a form open to the workspace, one
/// the user owns, or one whose access list gives them the editor or results
/// role.
pub async fn scope(
    db: &PgPool,
    workspace_id: impl Into<String>,
    user_id: Option<String>,
    via: Via,
    access: FormsAccess,
) -> Result<AccessScope, DbErr> {
    let rows = if let Some(rows) = rows_without_lookup(user_id.as_deref(), access) {
        rows
    } else {
        let user = user_id.as_deref().unwrap_or_default();
        RowAccess::Within(readable_form_ids(db, user).await?.into_iter().collect())
    };
    Ok(AccessScope::new(workspace_id, user_id, via, rows))
}

/// The ids of the forms whose responses `user_id` may read, `forms:manage`
/// aside: open to the workspace, owned by them, or on their access list as an
/// editor or for results.
async fn readable_form_ids(db: &PgPool, user_id: &str) -> Result<Vec<String>, DbErr> {
    let listed = Query::select()
        .column(form_access::Column::FormId)
        .from(form_access::Entity)
        .and_where(form_access::Column::UserId.eq(user_id))
        .and_where(form_access::Column::Role.is_in(["editor", "results"]))
        .to_owned();
    forms::Entity::find()
        .select_only()
        .column(forms::Column::Id)
        .filter(
            Condition::any()
                .add(forms::Column::Access.eq("workspace"))
                .add(forms::Column::OwnerUserId.eq(user_id))
                .add(forms::Column::Id.in_subquery(listed)),
        )
        .into_tuple()
        .all(&orm(db))
        .await
}

static CATALOGUE: LazyLock<Catalogue<FormsAnalytics>> = LazyLock::new(|| {
    Catalogue::new(
        APP,
        vec![
            Box::new(responses::Responses),
            Box::new(responses::Started),
            Box::new(responses::CompletionRate),
            Box::new(responses::TimeToComplete),
        ],
    )
    .expect("WeldForms' analytics catalogue is valid")
});

/// WeldForms' metric catalogue. Its test checks it, so a mistake fails CI
/// rather than the first request.
pub fn catalogue() -> &'static Catalogue<FormsAnalytics> {
    &CATALOGUE
}

/// What the shared serving code asks of the app
/// ([`weldsuite_analytics::Served`]).
#[async_trait]
impl AppContext for FormsAnalytics {
    fn catalogue() -> &'static Catalogue<Self> {
        catalogue()
    }

    fn layout() -> &'static OverviewLayout {
        &LAYOUT
    }

    fn db(&self) -> &PgPool {
        &self.db
    }

    async fn earliest_day(&self, zone: &TimeZone) -> Result<Option<Date>, DbErr> {
        earliest_day(&self.db, zone).await
    }
}

/// The first day of the oldest response in `zone`, where `all_time` starts;
/// `None` when there are none.
pub async fn earliest_day(db: &PgPool, zone: &TimeZone) -> Result<Option<Date>, DbErr> {
    let first: Option<Option<OffsetDateTime>> = form_responses::Entity::find()
        .select_only()
        .expr(Func::min(Expr::col(form_responses::Column::StartedAt)))
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(first.flatten().and_then(|at| {
        Timestamp::from_nanosecond(at.unix_timestamp_nanos())
            .ok()
            .map(|at| at.to_zoned(zone.clone()).date())
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_catalogue_and_its_layout_are_valid() {
        let catalogue = catalogue();
        assert_eq!(catalogue.len(), 4);
        catalogue.check_layout(&LAYOUT).expect("a valid layout");
        let headlines: Vec<&str> = catalogue.headlines().map(|spec| spec.id).collect();
        assert_eq!(
            headlines,
            [
                "forms.responses",
                "forms.completion_rate",
                "forms.time_to_complete"
            ]
        );
        for spec in catalogue.specs() {
            assert!(spec.description.ends_with('.'), "{}", spec.id);
            assert!(spec.takes_dimension("form"), "{}", spec.id);
            assert!(spec.takes_filter("formId"), "{}", spec.id);
        }
        assert!(
            catalogue
                .get("forms.responses")
                .expect("responses")
                .spec()
                .takes_dimension("source")
        );
        assert_eq!(APP.permission(), "weldforms:analytics:read");
    }

    #[test]
    fn who_sees_which_rows_without_a_lookup() {
        let access = |read_responses, manage| FormsAccess {
            read_responses,
            manage,
        };
        assert_eq!(
            rows_without_lookup(Some("usr_1"), access(false, true)),
            Some(RowAccess::Nothing)
        );
        assert_eq!(
            rows_without_lookup(None, access(false, false)),
            Some(RowAccess::Nothing)
        );
        assert_eq!(
            rows_without_lookup(Some("usr_1"), access(true, true)),
            Some(RowAccess::All)
        );
        assert_eq!(
            rows_without_lookup(None, access(true, false)),
            Some(RowAccess::All)
        );
        assert_eq!(
            rows_without_lookup(Some("usr_1"), access(true, false)),
            None
        );
    }
}
