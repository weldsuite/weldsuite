//! The analytics tools (ADR EVT-023, phase 8 of
//! `weldsuite-documentation/plans/app-analytics.md`): the business numbers
//! of WeldSuite's apps from the same metric catalogue as each app's
//! Analytics page and the MCP server's tools of the same names. The model
//! shows a series with `show_chart` and totals with `show_stats`
//! (AGENT-017).
//!
//! When a person drives the turn (a chat, an approval, their assistant) the
//! numbers are that person's, by each app's own access rule, with the agent's
//! grants narrowed to theirs and their member denies applied, as on the
//! app's Analytics page: a sales rep asking a workspace agent gets their own
//! deals, not the team's. An agent
//! running on its own (a routine, an event) counts the whole workspace of the
//! apps it holds `<app>:analytics:read` for, as a workspace API key does.

use serde_json::{Value, json};
use weldsuite_analytics::{AnalyticsError, MetricAsk, MetricsRequest, Via};
use weldsuite_db::{PgPool, TenantPermissionQueries};
use weldsuite_insights_domain::{self as insights, App, Asker};
use weldsuite_permissions::{Grants, resolve_effective_permissions};

use super::{ToolContext, ToolError, ToolSpec, effective_agent_permissions};

const APPS: [&str; 16] = [
    "weldcrm",
    "weldmail",
    "weldstash",
    "weldforms",
    "weldsign",
    "weldcommerce",
    "weldreach",
    "weldhr",
    "weldads",
    "weldcall",
    "weldmeet",
    "weldcalendar",
    "weldmerge",
    "weldknow",
    "weldchat",
    "welddata",
];

pub(super) fn specs() -> Vec<ToolSpec> {
    vec![
        ToolSpec {
            id: "analytics.list_metrics",
            name: "list_analytics_metrics",
            description: "List the business numbers WeldSuite's apps count (WeldCRM, WeldMail, WeldStash, WeldForms, WeldSign, WeldCommerce, WeldReach, WeldHR, WeldAds, WeldCall, WeldMeet, WeldCalendar, WeldMerge, WeldKnow, WeldChat, WeldData) that you may read: \
each metric's id, what it counts, its kind (count, money, ratio, duration), how it can be grouped (by day, week or month, or by a dimension such as owner or warehouse) \
and filtered. Call it to pick a metric for get_analytics_metric.",
            required_permissions: &["analytics:read"],
            parameters: json!({
                "type": "object",
                "properties": {
                    "app": { "type": "string", "enum": APPS, "description": "Only this app's metrics; every app you may read when left out" },
                },
            }),
        },
        ToolSpec {
            id: "analytics.get_metric",
            name: "get_analytics_metric",
            description: "Get one metric of a WeldSuite app for a date range, counted in the workspace's time zone over the records the person you work for can see: \
its total with the change against the previous period of the same length, a series (groupBy day, week or month) or a breakdown (groupBy one of the metric's dimensions). \
Metric ids come from list_analytics_metrics. Money is in minor units per currency. Show a series with show_chart and totals with show_stats.",
            required_permissions: &["analytics:read"],
            parameters: json!({
                "type": "object",
                "properties": {
                    "metric": { "type": "string", "minLength": 1, "maxLength": 100, "description": "The metric's id, e.g. crm.won_value" },
                    "range": { "type": "string", "maxLength": 40, "description": "A preset (today, yesterday, last_7_days, last_30_days, last_90_days, this_month, last_month, this_quarter, this_year, last_year, all_time, …) or YYYY-MM-DD..YYYY-MM-DD; last_30_days when left out" },
                    "compare": { "type": "boolean", "description": "Also the previous period, for the change (default true)" },
                    "groupBy": { "type": "string", "maxLength": 64, "description": "day, week or month for a series, or one of the metric's dimensions for a breakdown" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 100, "description": "At most this many rows in a breakdown (default 10)" },
                    "filters": {
                        "type": "object",
                        "additionalProperties": { "type": "string", "maxLength": 100 },
                        "description": "Narrows the metric, e.g. { \"pipelineId\": \"…\" }; each metric lists the filters it takes",
                    },
                },
                "required": ["metric"],
            }),
        },
    ]
}

/// The agent's grants, narrowed to the person it works for, with that
/// person's denies: a deny always wins, as on the app's Analytics page.
fn grants(ctx: &ToolContext, denies: Vec<String>) -> Grants {
    Grants {
        permissions: effective_agent_permissions(
            &ctx.agent_permissions,
            ctx.actor_permissions.as_deref(),
        ),
        denies,
    }
}

/// The member denies of the person the agent works for. `actor_permissions`
/// are a member's grants with their denies kept apart, so the denies are
/// read here, when the tool runs. Nobody drives an unattended run.
async fn denies(db: &PgPool, person: Option<&str>) -> Result<Vec<String>, ToolError> {
    let Some(user_id) = person else {
        return Ok(Vec::new());
    };
    let queries = TenantPermissionQueries::new(db.clone());
    Ok(resolve_effective_permissions(&queries, user_id)
        .await?
        .denies)
}

/// Whose numbers: the person driving the turn, else nobody (the workspace).
fn person(ctx: &ToolContext) -> Option<&str> {
    match (&ctx.row_scope, &ctx.actor_permissions) {
        (Some(scope), _) => Some(scope.user_id.as_str()),
        (None, Some(_)) => Some(ctx.actor_user_id.as_str()),
        (None, None) => None,
    }
}

fn asker<'a>(ctx: &'a ToolContext, grants: &'a Grants) -> Asker<'a> {
    Asker {
        db: &ctx.db,
        master: ctx.master.as_ref(),
        workspace_id: &ctx.workspace_id,
        user_id: person(ctx),
        grants: Some(grants),
        via: Via::Agent,
    }
}

/// A refusal the model can act on (an unknown metric, a grouping it doesn't
/// take); a database failure is the tool's.
fn refusal(error: AnalyticsError) -> Result<Value, ToolError> {
    match error {
        AnalyticsError::Database(error) => Err(error.into()),
        other => Ok(json!({ "error": other.message(), "code": other.code() })),
    }
}

fn text(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(str::to_owned)
}

pub(super) async fn execute(ctx: &ToolContext, id: &str, args: &Value) -> Result<Value, ToolError> {
    let grants = grants(ctx, denies(&ctx.db, person(ctx)).await?);
    answer(ctx, &grants, id, args).await
}

async fn answer(
    ctx: &ToolContext,
    grants: &Grants,
    id: &str,
    args: &Value,
) -> Result<Value, ToolError> {
    let asker = asker(ctx, grants);
    match id {
        "analytics.list_metrics" => {
            let apps: Vec<App> = match args.get("app").and_then(Value::as_str) {
                Some(name) => {
                    let Some(app) = App::find(name) else {
                        return Ok(json!({ "error": format!("Unknown app {name}") }));
                    };
                    if !asker.may_read(app) {
                        return Ok(
                            json!({ "error": format!("You may not read {}'s analytics", app.code()) }),
                        );
                    }
                    vec![app]
                }
                None => asker.readable().collect(),
            };
            Ok(json!({ "apps": apps.into_iter().map(App::listing).collect::<Vec<_>>() }))
        }
        "analytics.get_metric" => {
            let metric = text(args, "metric").unwrap_or_default();
            let Some(app) = App::of_metric(&metric) else {
                return refusal(AnalyticsError::UnknownMetric(metric));
            };
            let filters = args
                .get("filters")
                .and_then(Value::as_object)
                .map(|filters| {
                    filters
                        .iter()
                        .filter_map(|(key, value)| {
                            value.as_str().map(|value| (key.clone(), value.to_owned()))
                        })
                        .collect()
                })
                .unwrap_or_default();
            let request = MetricsRequest {
                range: text(args, "range"),
                compare: args.get("compare").and_then(Value::as_bool),
                headlines: false,
                metrics: vec![MetricAsk {
                    id: metric,
                    group_by: text(args, "groupBy"),
                    limit: args.get("limit").and_then(Value::as_i64),
                    filters,
                }],
            };
            match insights::metrics(&asker, app, &request).await {
                Ok(answer) => serde_json::to_value(answer)
                    .map_err(|error| ToolError::Failed(error.to_string())),
                Err(AnalyticsError::Forbidden) => Ok(json!({
                    "error": format!("You may not read {}'s analytics", app.code()),
                })),
                Err(error) => refusal(error),
            }
        }
        other => Err(ToolError::UnknownTool(other.to_owned())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::ToolRowScope;

    fn ctx(grants: &[&str], person: Option<&str>) -> ToolContext {
        ToolContext {
            db: sqlx::postgres::PgPoolOptions::new()
                .connect_lazy("postgres://u:p@127.0.0.1:1/db")
                .expect("url"),
            agent_id: "agt_1".into(),
            actor_user_id: "user_1".into(),
            workspace_id: "ws_1".into(),
            agent_permissions: grants.iter().map(|g| (*g).to_owned()).collect(),
            enabled_tools: Vec::new(),
            user_timezone: None,
            actor_permissions: person.map(|_| grants.iter().map(|g| (*g).to_owned()).collect()),
            actor_can_edit: None,
            row_scope: person.map(|user| ToolRowScope {
                user_id: user.to_owned(),
                all_people: false,
                all_projects: false,
            }),
            events: None,
            sandbox: false,
            channel_id: None,
            conversation_id: None,
            agent_hop: 0,
            max_agent_hops: 2,
            master: None,
            realtime: None,
            push_http: None,
            ai: None,
        }
    }

    /// `execute` once the person's denies are read: these checks read no
    /// database.
    async fn run(ctx: &ToolContext, denies: &[&str], id: &str, args: &Value) -> Value {
        let grants = grants(ctx, denies.iter().map(|d| (*d).to_owned()).collect());
        answer(ctx, &grants, id, args).await.expect("an answer")
    }

    #[tokio::test]
    async fn the_catalogue_lists_the_apps_the_agent_may_read() {
        let ctx = ctx(
            &["weldcrm:analytics:read", "weldstash:analytics:read"],
            Some("user_1"),
        );
        let answer = run(&ctx, &[], "analytics.list_metrics", &json!({})).await;
        let apps: Vec<&str> = answer["apps"]
            .as_array()
            .expect("apps")
            .iter()
            .filter_map(|app| app["app"].as_str())
            .collect();
        assert_eq!(apps, ["weldcrm", "weldstash"]);

        let refused = run(
            &ctx,
            &[],
            "analytics.list_metrics",
            &json!({ "app": "weldmail" }),
        )
        .await;
        assert!(refused["error"].is_string(), "{refused}");
    }

    #[tokio::test]
    async fn a_metric_of_an_app_it_may_not_read_is_refused_before_any_query() {
        let ctx = ctx(&["weldcrm:analytics:read"], Some("user_1"));
        let refused = run(
            &ctx,
            &[],
            "analytics.get_metric",
            &json!({ "metric": "sign.sent", "range": "last_7_days" }),
        )
        .await;
        assert_eq!(
            refused["error"], "You may not read weldsign's analytics",
            "{refused}"
        );
        let unknown = run(
            &ctx,
            &[],
            "analytics.get_metric",
            &json!({ "metric": "nothing" }),
        )
        .await;
        assert_eq!(unknown["code"], "UNKNOWN_METRIC", "{unknown}");
    }

    #[tokio::test]
    async fn the_persons_deny_wins_over_the_agents_grant() {
        let ctx = ctx(&["weldcrm:*", "weldstash:*"], Some("user_rep"));
        let denies = ["weldcrm:analytics:read"];
        let listed = run(&ctx, &denies, "analytics.list_metrics", &json!({})).await;
        let apps: Vec<&str> = listed["apps"]
            .as_array()
            .expect("apps")
            .iter()
            .filter_map(|app| app["app"].as_str())
            .collect();
        assert_eq!(apps, ["weldstash"]);
        let refused = run(
            &ctx,
            &denies,
            "analytics.get_metric",
            &json!({ "metric": "crm.won_value" }),
        )
        .await;
        assert_eq!(
            refused["error"], "You may not read weldcrm's analytics",
            "{refused}"
        );
    }

    #[tokio::test]
    async fn an_unattended_run_reads_no_denies() {
        let ctx = ctx(&["weldcrm:analytics:read"], None);
        assert_eq!(
            denies(&ctx.db, person(&ctx)).await.expect("no query"),
            Vec::<String>::new()
        );
    }

    /// The denies come from the person's membership, as the platform reads
    /// them. Needs `WELDSUITE_TEST_TENANT_URL` (CI sets it); skipped without.
    #[tokio::test]
    #[allow(clippy::disallowed_methods, reason = "test fixtures")]
    async fn the_denies_are_the_persons_membership() {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
            return;
        };
        let db = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy(&url)
            .expect("tenant pool");
        let suffix = weldsuite_kit::id::generate_id("");
        let (rep, owner) = (format!("usr_rep_{suffix}"), format!("usr_own_{suffix}"));
        for (id, user, role, denies) in [
            (
                format!("mem_rep_{suffix}"),
                &rep,
                "MEMBER",
                json!(["weldcrm:opportunities:scope:all"]),
            ),
            (
                format!("mem_own_{suffix}"),
                &owner,
                "OWNER",
                json!(["weldcrm:analytics:read"]),
            ),
        ] {
            sqlx::query(
                "insert into workspace_members (id, user_id, role, status, permission_denies) \
                 values ($1, $2, $3, 'ACTIVE', $4)",
            )
            .bind(id)
            .bind(user)
            .bind(role)
            .bind(denies)
            .execute(&db)
            .await
            .expect("member");
        }
        let (rep_denies, owner_denies) = (
            denies(&db, Some(&rep)).await,
            denies(&db, Some(&owner)).await,
        );
        // The tests share one tenant database: take the members away before
        // any assertion, so later tests that count members never see them.
        sqlx::query("delete from workspace_members where user_id = any($1)")
            .bind([rep.as_str(), owner.as_str()])
            .execute(&db)
            .await
            .expect("members removed");
        assert_eq!(
            rep_denies.expect("denies"),
            ["weldcrm:opportunities:scope:all"]
        );
        assert!(
            owner_denies.expect("denies").is_empty(),
            "the owner is never restricted"
        );
    }

    #[tokio::test]
    async fn the_numbers_are_the_person_driving_the_turn() {
        let mut chat = ctx(&["weldcrm:analytics:read"], None);
        chat.actor_user_id = "user_rep".into();
        assert_eq!(person(&chat), None, "unattended: the workspace");
        chat.actor_permissions = Some(vec!["weldcrm:analytics:read".into()]);
        assert_eq!(
            person(&chat),
            Some("user_rep"),
            "a workspace agent in a chat"
        );
        let assistant = ctx(&["weldcrm:analytics:read"], Some("user_owner"));
        assert_eq!(
            person(&assistant),
            Some("user_owner"),
            "a personal assistant"
        );
    }

    #[test]
    fn the_tools_need_some_apps_analytics() {
        let offered = |grants: &[&str]| {
            let grants: Vec<String> = grants.iter().map(|g| (*g).to_owned()).collect();
            super::super::resolve_agent_tools(&grants, &[], true)
                .iter()
                .filter(|tool| tool.id.starts_with("analytics."))
                .count()
        };
        assert_eq!(offered(&["weldforms:analytics:read"]), 2);
        assert_eq!(offered(&["leads:read"]), 0);
    }
}
