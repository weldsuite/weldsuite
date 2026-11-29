//! The ported `/api` routes, by object, as the workers organise them. Paths,
//! bodies, status codes and messages are the TypeScript routes'; the
//! conformance suite (`rust/conformance/suites.json`) runs their tests here.
//!
//! Core routes live in this crate; a ported `weld*` module is its own crate
//! under `rust/modules/` and is mounted at its path prefix.

mod access_requests;
mod agent_modules;
pub(crate) mod books;
mod feature_flags;
mod host;
pub(crate) mod integrations;
pub(crate) mod mail_domains;
mod me;
pub(crate) mod personal;

use std::sync::{Arc, OnceLock};

use axum::Router;
use axum::routing::{get, patch, post};
use weldsuite_ports::{DynCache, MemoryCache};

use crate::server::AppState;

/// Every ported route, relative to `/api`.
#[allow(clippy::too_many_lines)] // one block per mounted module or core area
pub(crate) fn api(state: &AppState) -> Router<AppState> {
    let router = Router::new()
        .route("/me/permissions", get(me::permissions))
        .route("/feature-flags", get(feature_flags::list))
        .route("/access-requests", post(access_requests::create))
        .route(
            "/access-requests/me/pending",
            get(access_requests::my_pending),
        )
        .route(
            "/access-requests/{id}",
            patch(access_requests::resolve).route_layer(state.permissions.require(["team:update"])),
        );
    // Core: WeldObjects, custom fields, object templates and grid views
    // (P4, sub-phase 4e). Served wherever core is marked ported, like every
    // core area below.
    let router = if mounts("core") {
        let objects = weldsuite_core_objects::CoreObjectsState {
            events: state.infra.events.clone(),
        };
        let gate = &state.permissions;
        router
            .nest(
                "/custom-objects",
                weldsuite_core_objects::custom_objects_router(objects.clone(), gate),
            )
            .nest(
                "/objects",
                weldsuite_core_objects::objects_router(objects.clone(), gate),
            )
            .nest(
                "/related",
                weldsuite_core_objects::related_router(objects.clone(), gate),
            )
            .nest(
                "/custom-fields",
                weldsuite_core_objects::custom_fields_router(objects.clone(), gate),
            )
            .nest(
                "/object-templates",
                weldsuite_core_objects::object_templates_router(objects.clone(), gate),
            )
            .nest(
                "/grid-views",
                weldsuite_core_objects::grid_views_router(objects, gate),
            )
            .nest(
                "/asset-sources",
                weldsuite_core_objects::asset_sources_router(asset_sources_state(state), gate),
            )
    } else {
        router
    };
    let router = core_team(router, state);
    let router = core_platform(router, state);
    // Plan billing on Mollie (ADR BILL-014): app-api's `/api/billing`, only
    // where `BILLING_PROVIDER=mollie` turns it on.
    let router = match crate::billing::billing_state(state) {
        Some(billing) if mounts("core") => router.nest(
            "/billing",
            weldsuite_core_billing::router(billing, &state.permissions),
        ),
        _ => router,
    };
    let router = core_apps(router, state);
    let router = core_integrations(router, state);
    let router = if mounts("docs") {
        let docs = weldsuite_docs::DocsState {
            events: state.infra.events.clone(),
            files: file_stores(state),
            collab: crate::collab::rooms(state),
        };
        router.nest("/docs", weldsuite_docs::router(docs, &state.permissions))
    } else {
        router
    };
    let router = if mounts("sheets") {
        let sheets = weldsuite_sheets::SheetsState {
            events: state.infra.events.clone(),
            files: file_stores(state),
            collab: crate::collab::rooms(state),
        };
        router.nest(
            "/sheets",
            weldsuite_sheets::router(sheets, &state.permissions),
        )
    } else {
        router
    };
    let router = if mounts("board") {
        let board = weldsuite_board::BoardState {
            events: state.infra.events.clone(),
            files: file_stores(state),
            collab: crate::collab::rooms(state),
            // Conformance: the test's fetch stub, through the request.
            links: if cfg!(feature = "conformance") {
                None
            } else {
                board_links()
            },
            ai: state.ai.clone(),
            master: Some(state.workspaces.master().clone()),
        };
        router.nest(
            "/boards",
            weldsuite_board::router(board, &state.permissions),
        )
    } else {
        router
    };
    let router = if mounts("know") {
        let know = weldsuite_know::KnowState {
            events: state.infra.events.clone(),
        };
        router.nest(
            "/knowledge",
            weldsuite_know::router(know, &state.permissions),
        )
    } else {
        router
    };
    let router = if mounts("sign") {
        let sign = sign_state(state);
        // The finalize job runs where the jobs adapter calls it: in this
        // process, or from Restate through this pod's jobs endpoint.
        state
            .infra
            .job_registry
            .register(weldsuite_sign::FinalizeJob {
                tenants: Arc::new(crate::cron::WorkspaceTenants(Arc::clone(&state.workspaces))),
                master: state.workspaces.master().clone(),
                services: sign.services(),
            });
        router.nest("/sign", weldsuite_sign::router(sign, &state.permissions))
    } else {
        router
    };
    let router = crm(router, state);
    let router = connect(router, state);
    let router = ads(router, state);
    let router = social(router, state);
    let router = call(router, state);
    let router = meet(router, state);
    let router = reach(router, state);
    let router = data(router, state);
    let router = calendar(router, state);
    let router = chat(router, state);
    let router = desk(router, state);
    let router = flow(router, state);
    let router = hr(router, state);
    let router = stash(router, state);
    let router = commerce(router, state);
    let router = books::api(router, state);
    let router = host::api(router, state);
    let router = panel(router, state);
    let router = merge(router, state);
    let router = forms(router, state);
    let router = agent(router, state);
    let router = if mounts("pass") {
        router.nest(
            "/weldpass",
            weldsuite_pass::router(pass_state(state.trusted_proxies), &state.permissions),
        )
    } else {
        router
    };
    let router = if mounts("mail") {
        // Scheduled sends: the delayed delivery job (SendScheduledEmailWorkflow).
        state
            .infra
            .job_registry
            .register(weldsuite_mail::scheduled::SendScheduledEmailJob {
                state: mail_state(state),
                tenants: mail_tenants(state),
            });
        router.merge(weldsuite_mail::router(
            mail_state(state),
            &state.permissions,
        ))
    } else {
        router
    };
    // The outbound review runs wherever customer mail is sent from.
    mail_outbound_review(state);
    core_files(router, state)
}

/// WeldStash (`weldsuite-stash`): stash-api's routes at their own prefixes
/// (`/warehouses`, `/inventory`, `/pick-lists`, …), once the module is
/// marked ported (always in conformance builds). `/products`, which
/// stash-api serves on Global, is [`commerce`]'s on this backend.
fn stash(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("stash") {
        return router;
    }
    let stash = weldsuite_stash::StashState {
        events: state.infra.events.clone(),
        // The Odoo RFQ push; conformance builds take the test's bridge per request.
        http: (!cfg!(feature = "conformance"))
            .then(|| {
                weldsuite_adapters_oss::ReqwestOutbound::new(std::time::Duration::from_secs(15))
                    .ok()
            })
            .flatten()
            .map(|client| weldsuite_ports::OutboundHttp(Arc::new(client))),
    };
    // Replenishment: the planning run where the jobs adapter calls it, and
    // what its routes need beyond the stash state (the due index of the
    // nightly runs, the jobs port).
    state
        .infra
        .job_registry
        .register(weldsuite_stash::replenishment::ReplenishmentRunJob {
            tenants: tenant_databases(state),
            events: state.infra.events.clone(),
            notifier: weldsuite_notifications::Notifier {
                realtime: state.infra.realtime.clone(),
                ..weldsuite_notifications::Notifier::default()
            },
        });
    let replenishment = weldsuite_stash::replenishment::Services {
        master: Some(state.workspaces.master().clone()),
        jobs: Some(Arc::clone(&state.infra.jobs)),
    };
    // Carrier shipping: the master database (credits, the rate card, the
    // tracking due index) and the private store (labels).
    let shipping = weldsuite_stash::shipping::Services {
        master: Some(state.workspaces.master().clone()),
        files: state.infra.files.clone(),
    };
    // On the stash routes only (not a fallback the merge could pick up).
    router.merge(
        weldsuite_stash::router(stash, &state.permissions)
            .route_layer(axum::Extension(replenishment))
            .route_layer(axum::Extension(shipping)),
    )
}

/// WeldCommerce (`weldsuite-commerce`), rebuilt in Rust only (ADR COM-009):
/// its routes at their own prefixes (`/commerce`, `/products`,
/// `/categories`), once the module is marked ported (always in conformance
/// builds). There is no TypeScript worker, so no conformance suite, except
/// for `/products`: stash-api serves it on Global, and its "stash: products"
/// suite runs against this crate.
fn commerce(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("commerce") {
        return router;
    }
    let commerce = weldsuite_commerce::CommerceState {
        mail: state.infra.mail.clone(),
        events: state.infra.events.clone(),
        http: shared_outbound(),
        payments: commerce_payments(state),
        online_store: crate::storefront::online_store(state),
    };
    // The master database holds the storefront key registry (conformance
    // builds have none: the key routes answer 503 there).
    let api = weldsuite_commerce::router(commerce, &state.permissions);
    let api = if cfg!(feature = "conformance") {
        api
    } else {
        api.layer(axum::Extension(weldsuite_commerce::StorefrontRegistry(
            state.workspaces.master().clone(),
        )))
    };
    router.merge(api)
}

/// WeldCRM (`weldsuite-crm`): crm-api's routes at their own prefixes
/// (`/companies`, `/leads`, …), once the module is marked ported.
fn crm(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("crm") {
        return router;
    }
    let services = weldsuite_crm::CrmServices {
        events: state.infra.events.clone(),
        realtime: state.infra.realtime.clone(),
        files: file_stores(state),
        cache: state.infra.cache.clone(),
        jobs: Some(Arc::clone(&state.infra.jobs)),
        env: Arc::new(weldsuite_crm::env_from_process()),
    };
    // Sequence runs, where the jobs adapter calls them. Customer mail goes
    // through WeldMail's relay and ledgers ([`mail_outbound`], MAIL-010);
    // without `MAIL_SMTP_URL` a send step fails as crm-api does without
    // `SEND_EMAIL`.
    state
        .infra
        .job_registry
        .register(weldsuite_crm::ExecuteSequenceJob {
            tenants: tenant_databases(state),
            outbound: deployment_outbound(state),
            master: Some(state.workspaces.master().clone()),
            cache: state.infra.cache.clone(),
            realtime: state.infra.realtime.clone(),
        });
    router.merge(weldsuite_crm::router(
        weldsuite_crm::CrmState {
            services,
            chat_api: record_chat_binding(state),
        },
        &state.permissions,
    ))
}

/// crm-api's `CHAT_API` binding for the company and person chats
/// (`/api/companies/:id/chat/*`, `/api/people/:id/chat/*`): WeldChat's
/// `/api/chat-entity-channels` router in this process, which the forwarded
/// request reaches with the session, tenant database and permissions it came
/// with. None where chat isn't served, and in conformance builds, whose crm
/// tests run without the binding (503, as crm-api answers without it).
pub(crate) fn record_chat_binding(state: &AppState) -> Option<weldsuite_crm::ServiceBinding> {
    if cfg!(feature = "conformance") || !mounts("chat") {
        return None;
    }
    let chats: Router = Router::new().nest(
        "/api/chat-entity-channels",
        weldsuite_chat::record_chats(chat_state(state), &state.permissions),
    );
    Some(Arc::new(move |request| {
        use tower::ServiceExt;
        let chats = chats.clone();
        Box::pin(async move {
            match chats.oneshot(request).await {
                Ok(response) => response,
                Err(never) => match never {},
            }
        })
    }))
}

/// WeldAds (`weldsuite-ads`): ads-api's `/api/ad-accounts`,
/// `/api/ad-campaigns` and `/api/ad-connections`.
fn ads(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("ads") {
        return router;
    }
    router.merge(weldsuite_ads::router(ads_state(state), &state.permissions))
}

/// WeldConnect (`weldsuite-connect`): connect-api's routes at their own
/// prefixes (`/workflows`, `/workflow-executions`, …), once the module is
/// marked ported.
fn connect(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("connect") {
        return router;
    }
    // Workflow runs (`EXECUTE_WORKFLOW`), where the jobs adapter calls them;
    // a `workflow_complete` chain starts the next run on the same jobs.
    let jobs = Arc::clone(&state.infra.jobs);
    state
        .infra
        .job_registry
        .register(weldsuite_connect::engine::ExecuteWorkflowJob {
            deps: weldsuite_connect::engine::EngineDeps {
                tenants: tenant_databases(state),
                realtime: state.infra.realtime.clone(),
                // Workflows call URLs their authors choose.
                http: connect_http(),
                // Expo push for the actions' notifications (chat mentions,
                // task assignments, inbox notices); none in conformance builds.
                push_http: (!cfg!(feature = "conformance"))
                    .then(shared_outbound)
                    .flatten(),
                runs: Some(Arc::new(weldsuite_connect::JobsWorkflowRuns { jobs })),
                env: Arc::new(weldsuite_connect::engine::env_from_process()),
                events: state.infra.events.clone(),
                master: Some(state.workspaces.master().clone()),
                outbound: deployment_outbound(state),
                assignment: Some(desk_assignment_router()),
                merge: integrations::merge_workflow_actions(state),
                // The `ai_generate` / `ai_classify` steps.
                ai: state.ai.clone(),
            },
        });
    // `GITHUB_PROJECT_SYNC` on this deployment's jobs (the integration workers').
    router.merge(integrations::connect_bindings(
        weldsuite_connect::router(connect_state(state), &state.permissions),
        state,
    ))
}

/// WeldConnect's public routes (the workflow webhook receiver at
/// `/api/workflows/webhook/:id`, the GitHub App's install callback, the
/// internal workflow actions). Conformance builds open the test's tenant
/// database for every workspace.
fn connect_public(state: &AppState) -> Router<AppState> {
    if !mounts("connect") {
        return Router::new();
    }
    let router = weldsuite_connect::public_router(connect_state(state)).merge(
        weldsuite_connect::workflow_actions_router(workflow_actions_state(state)),
    );
    #[cfg(feature = "conformance")]
    let router = router.route_layer(axum::middleware::from_fn_with_state(
        Arc::clone(&state.conformance_pools),
        crate::conformance::public_tenant,
    ));
    router
}

/// The integrations (`weldsuite-core-integrations`): connect-api's
/// integration routes (`/integrations`, `/connectors`, `/external-webhooks`,
/// `/github-connections`, `/workflow-integrations`), core platform
/// functionality served wherever core is, whether or not WeldConnect is.
/// The CRM sync starts on this deployment's `CRM_SYNC` job.
fn core_integrations(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("core") {
        return router;
    }
    router.merge(integrations::core_integrations_bindings(
        weldsuite_core_integrations::router(core_integrations_state(state), &state.permissions),
        state,
    ))
}

/// The integrations' public route: WooCommerce's app-auth callback at
/// `/webhooks/woocommerce/auth`. Conformance builds open the test's tenant
/// database for every workspace.
fn core_integrations_public(state: &AppState) -> Router<AppState> {
    if !mounts("core") {
        return Router::new();
    }
    let router = weldsuite_core_integrations::woocommerce_auth_router(
        core_integrations_state(state),
        Some(Arc::clone(&state.workspaces)),
    );
    #[cfg(feature = "conformance")]
    let router = router.route_layer(axum::middleware::from_fn_with_state(
        Arc::clone(&state.conformance_pools),
        crate::conformance::public_tenant,
    ));
    router
}

/// The workspaces' tenant databases, by `workspaces.id` or Clerk org id.
fn workspace_tenants(state: &AppState) -> weldsuite_connect::TenantDatabases {
    let workspaces = Arc::clone(&state.workspaces);
    Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map(|tenant| tenant.db)
                .map_err(|error| error.to_string())
        })
    })
}

/// WeldConnect's internal record actions (`/api/internal/workflow-actions/*`):
/// events, realtime, the master database (the calendar's due index), the
/// workspaces' databases and the env. Conformance builds take the test's
/// env, tenant and master database per request.
fn workflow_actions_state(state: &AppState) -> weldsuite_connect::WorkflowActionsState {
    let conformance = cfg!(feature = "conformance");
    let mut env = std::collections::HashMap::new();
    for name in ["INTERNAL_API_SECRET", "PERMISSIONS_APP_ENFORCE"] {
        if let Ok(value) = std::env::var(name) {
            env.insert(name.to_owned(), value);
        }
    }
    weldsuite_connect::WorkflowActionsState {
        events: state.infra.events.clone(),
        realtime: state.infra.realtime.clone(),
        // Expo push for the chat mentions and task assignments; none in
        // conformance builds.
        push_http: (!conformance).then(shared_outbound).flatten(),
        master: (!conformance).then(|| state.workspaces.master().clone()),
        tenants: Some(workspace_tenants(state)),
        env: Arc::new(env),
    }
}

/// The internal integration routes (`X-Internal-Secret`), which share their
/// paths with the member routes: the server sends a request there ahead of
/// the session when `is_internal_integrations_call` says so. `None` while
/// core is not mounted. Conformance builds give them what the test shares,
/// its tenant database included.
pub(crate) fn core_integrations_internal(state: &AppState) -> Option<Router<AppState>> {
    if !mounts("core") {
        return None;
    }
    let router = weldsuite_core_integrations::internal_router(core_integrations_state(state));
    #[cfg(feature = "conformance")]
    let router = router
        .route_layer(axum::middleware::from_fn_with_state(
            Arc::clone(&state.conformance_pools),
            crate::conformance::public_tenant,
        ))
        .route_layer(axum::middleware::from_fn_with_state(
            Arc::clone(&state.conformance_pools),
            crate::conformance::public,
        ));
    Some(router)
}

/// The integrations' handle for a cron run (no `AppState`): the same as
/// [`core_integrations_state`], with the process's infra.
pub(crate) fn cron_core_integrations_state(
    infra: &crate::infra::Infra,
    workspaces: &Arc<weldsuite_db::Workspaces>,
    environment: &str,
) -> weldsuite_core_integrations::IntegrationsState {
    let opener = Arc::clone(workspaces);
    let tenants: weldsuite_core_integrations::TenantDatabases =
        Arc::new(move |reference: String| {
            let workspaces = Arc::clone(&opener);
            Box::pin(async move {
                workspaces
                    .tenant(&reference)
                    .await
                    .map(|tenant| tenant.db)
                    .map_err(|error| error.to_string())
            })
        });
    let mut env = weldsuite_core_integrations::env_from_process();
    env.insert("ENVIRONMENT".to_owned(), environment.to_owned());
    weldsuite_core_integrations::IntegrationsState {
        events: infra.events.clone(),
        cache: infra.cache.clone(),
        master: Some(workspaces.master().clone()),
        // Connectors call store and server URLs members type.
        http: connect_http(),
        tenants: Some(tenants),
        env: Arc::new(env),
        webhooks: integrations_webhook_http(),
        storage: infra.public_files.clone(),
        connector_edition: "kubernetes",
    }
}

/// The integrations' handle on the app: events, the cache (OAuth states,
/// the webhook registry's), the master database, third-party HTTP, the
/// workspaces' tenant databases, the outbound webhooks' client and the
/// files store. Conformance builds take the test's KV, master database,
/// fetch stub and buckets per request.
pub(crate) fn core_integrations_state(
    state: &AppState,
) -> weldsuite_core_integrations::IntegrationsState {
    static ENV: OnceLock<Arc<std::collections::HashMap<String, String>>> = OnceLock::new();
    let conformance = cfg!(feature = "conformance");
    weldsuite_core_integrations::IntegrationsState {
        events: state.infra.events.clone(),
        cache: if conformance {
            None
        } else {
            state.infra.cache.clone()
        },
        master: (!conformance).then(|| state.workspaces.master().clone()),
        // Connectors call store and server URLs members type.
        http: if conformance { None } else { connect_http() },
        tenants: Some(workspace_tenants(state)),
        env: Arc::clone(ENV.get_or_init(|| {
            let mut env = weldsuite_core_integrations::env_from_process();
            env.insert("ENVIRONMENT".to_owned(), state.environment.clone());
            Arc::new(env)
        })),
        webhooks: if conformance {
            None
        } else {
            integrations_webhook_http()
        },
        storage: if conformance {
            None
        } else {
            state.infra.public_files.clone()
        },
        // Conformance compares the catalog with Global's, which hides Odoo.
        connector_edition: if conformance { "global" } else { "kubernetes" },
    }
}

/// WeldConnect's handle on the app: events, the cache (the webhook
/// registry's), the master database, third-party HTTP, the jobs runs start
/// on and the workspaces' tenant databases. Conformance builds take the
/// test's KV, master database, fetch stub and Workflow binding per request.
pub(crate) fn connect_state(state: &AppState) -> weldsuite_connect::ConnectState {
    static ENV: OnceLock<Arc<std::collections::HashMap<String, String>>> = OnceLock::new();
    let conformance = cfg!(feature = "conformance");
    weldsuite_connect::ConnectState {
        events: state.infra.events.clone(),
        cache: if conformance {
            None
        } else {
            state.infra.cache.clone()
        },
        master: (!conformance).then(|| state.workspaces.master().clone()),
        http: if conformance { None } else { shared_outbound() },
        jobs: (!conformance).then(|| Arc::clone(&state.infra.jobs)),
        tenants: Some(workspace_tenants(state)),
        env: Arc::clone(ENV.get_or_init(|| {
            let mut env = weldsuite_connect::env_from_process();
            env.insert("ENVIRONMENT".to_owned(), state.environment.clone());
            Arc::new(env)
        })),
        trusted_proxies: state.trusted_proxies,
        // "Generate with AI"; a conformance request carries the test's own.
        ai: state.ai.clone(),
    }
}

/// The outbound webhooks' HTTP client, for the test delivery of
/// `/api/external-webhooks/:id/test` (`WEBHOOK_ALLOW_PRIVATE_NETWORKS` as
/// `weldsuite consume` reads it: private addresses are refused unless set).
pub(crate) fn integrations_webhook_http() -> Option<Arc<dyn weldsuite_subscribers::DeliveryAttempts>>
{
    static HTTP: OnceLock<Option<Arc<dyn weldsuite_subscribers::DeliveryAttempts>>> =
        OnceLock::new();
    HTTP.get_or_init(|| {
        let allow_private =
            std::env::var("WEBHOOK_ALLOW_PRIVATE_NETWORKS").is_ok_and(|value| value == "true");
        match weldsuite_subscribers::WebhookHttp::new(allow_private) {
            Ok(http) => Some(Arc::new(http) as Arc<dyn weldsuite_subscribers::DeliveryAttempts>),
            Err(error) => {
                tracing::error!(%error, "integrations: the webhook HTTP client could not be built");
                None
            }
        }
    })
    .clone()
}

/// WeldAds' handle on the app: events, the cache its OAuth state lives in,
/// the master database (the ad sync index) and Meta's API. Conformance
/// builds take the test's KV, master database and fetch stub per request.
fn ads_state(state: &AppState) -> weldsuite_ads::AdsState {
    static HTTP: OnceLock<Option<weldsuite_ports::OutboundHttp>> = OnceLock::new();
    let conformance = cfg!(feature = "conformance");
    weldsuite_ads::AdsState {
        events: state.infra.events.clone(),
        // Without Valkey the OAuth state lives in this process (one replica's worth).
        cache: (!conformance).then(|| upload_token_cache(state)),
        master: (!conformance).then(|| state.workspaces.master().clone()),
        http: if conformance {
            None
        } else {
            HTTP.get_or_init(|| {
                weldsuite_adapters_oss::ReqwestOutbound::new(std::time::Duration::from_secs(30))
                    .ok()
                    .map(|client| weldsuite_ports::OutboundHttp(Arc::new(client)))
            })
            .clone()
        },
    }
}

/// What WeldPanel's API routes share (`weldsuite-panel`), for the member
/// routes and the public share routes alike.
fn panel_state(state: &AppState) -> weldsuite_panel::PanelState {
    let conformance = cfg!(feature = "conformance");
    weldsuite_panel::PanelState {
        events: state.infra.events.clone(),
        // The collector reads the cache; without Valkey it lives in this
        // process (one replica's worth), as upload tokens do.
        cache: (!conformance).then(|| upload_token_cache(state)),
        master: (!conformance).then(|| state.workspaces.master().clone()),
        collector_url: std::env::var("PANEL_COLLECTOR_URL")
            .ok()
            .filter(|url| !url.is_empty()),
        // Conformance builds run the test's Basin and `PANEL_PROJECT`, per request.
        sql: state.panel_sql.clone().filter(|_| !conformance),
        // The tenant tables and the live view (`crate::panel_project`);
        // conformance builds run the test's `PANEL_PROJECT`, per request.
        project_state: state.panel_project_state.clone().filter(|_| !conformance),
        // Global's replays bucket inside the panel bucket; conformance
        // builds use the test's `PANEL_REPLAYS`, per request.
        replays: state
            .infra
            .panel_files
            .clone()
            .filter(|_| !conformance)
            .map(|bucket| {
                Arc::new(weldsuite_panel::PanelBucketReplays::new(bucket))
                    as Arc<dyn weldsuite_ports::DynFileStore>
            }),
        // A comment's in-app notification. The conformance tests mock
        // `createAndDeliverNotification`, so the Worker publishes nothing
        // there; conformance builds write the notification without the publish.
        realtime: state.infra.realtime.clone().filter(|_| !conformance),
        // Public share links open their workspace here; conformance builds
        // take the test's lookup from the request.
        tenants: (!conformance).then(|| {
            Arc::new(crate::cron::WorkspaceTenants(Arc::clone(&state.workspaces)))
                as Arc<dyn weldsuite_panel::WorkspaceTenants>
        }),
        trusted_proxies: state.trusted_proxies,
        // AI summaries and root-cause narratives; conformance builds take
        // the request's (the test's mock model, or off).
        ai: state.ai.clone(),
        // Overage is charged where plans are billed (`billing`); the
        // worker's tests charge, so conformance builds do.
        bill_overage: state.edition.plan_billing || conformance,
        // The usage notices to a workspace's owners. The worker's tests bind
        // no mail (`SEND_EMAIL`), so panel-api sends none there, and
        // conformance builds neither.
        mail: state.infra.mail.clone().filter(|_| !conformance),
    }
}

/// WeldPanel's projects with their custom domains, and the alerts,
/// subscriptions and exports (`crate::panel_monitor`).
fn panel_monitor(
    router: Router<AppState>,
    state: &AppState,
    panel: &weldsuite_panel::PanelState,
) -> Router<AppState> {
    let monitor = crate::panel_monitor::monitor_state(state, panel.clone());
    let gate = &state.permissions;
    router
        .nest(
            "/panel/projects",
            weldsuite_panel::router(panel.clone(), gate)
                .merge(weldsuite_panel::domains_router(monitor.clone(), gate)),
        )
        .nest(
            "/panel/alerts",
            weldsuite_panel::alerts_router(monitor.clone(), gate),
        )
        .nest(
            "/panel/subscriptions",
            weldsuite_panel::subscriptions_router(monitor.clone(), gate),
        )
        .nest(
            "/panel/exports",
            weldsuite_panel::exports_router(monitor, gate),
        )
}

/// WeldPanel (`weldsuite-panel`): panel-api's `/api/panel/projects` (with
/// their secret keys), `/api/panel/query`, `/api/panel/lexicon` and the saved
/// objects: reports, dashboards, cohorts, annotations, comments, custom
/// events, computed properties, path rules, group types, metric trees and
/// share links; and the visitor routes: people (with erasure), groups,
/// sessions and recordings (with AI summaries), heatmaps and the live view;
/// and the analysis routes: root cause and AI themes (`/panel/insights`),
/// metric tree values and usage; and the monitoring routes: alerts,
/// subscriptions, exports and custom domains ([`panel_monitor`]).
fn panel(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("panel") {
        return router;
    }
    let panel = panel_state(state);
    let gate = &state.permissions;
    panel_monitor(router, state, &panel)
        .nest(
            "/panel/query",
            weldsuite_panel::query_router(panel.clone(), gate),
        )
        .nest(
            "/panel/lexicon",
            weldsuite_panel::lexicon_router(panel.clone(), gate),
        )
        .nest(
            "/panel/reports",
            weldsuite_panel::reports_router(panel.clone(), gate),
        )
        .nest(
            "/panel/dashboards",
            weldsuite_panel::dashboards_router(panel.clone(), gate),
        )
        .nest(
            "/panel/cohorts",
            weldsuite_panel::cohorts_router(panel.clone(), gate),
        )
        .nest(
            "/panel/annotations",
            weldsuite_panel::annotations_router(panel.clone(), gate),
        )
        .nest(
            "/panel/comments",
            weldsuite_panel::comments_router(panel.clone(), gate),
        )
        .nest(
            "/panel/custom-events",
            weldsuite_panel::custom_events_router(panel.clone(), gate),
        )
        .nest(
            "/panel/computed-properties",
            weldsuite_panel::computed_properties_router(panel.clone(), gate),
        )
        .nest(
            "/panel/path-rules",
            weldsuite_panel::path_rules_router(panel.clone(), gate),
        )
        .nest(
            "/panel/group-types",
            weldsuite_panel::group_types_router(panel.clone(), gate),
        )
        .nest(
            "/panel/metric-trees",
            weldsuite_panel::metric_trees_router(panel.clone(), gate),
        )
        .nest(
            "/panel/share-links",
            weldsuite_panel::share_links_router(panel.clone(), gate),
        )
        // People (with erasure), groups, recordings, heatmaps and live.
        .nest(
            "/panel/people",
            weldsuite_panel::people_router(panel.clone(), gate),
        )
        .nest(
            "/panel/groups",
            weldsuite_panel::groups_router(panel.clone(), gate),
        )
        .nest(
            "/panel/sessions",
            weldsuite_panel::sessions_router(panel.clone(), gate),
        )
        .nest(
            "/panel/heatmaps",
            weldsuite_panel::heatmaps_router(panel.clone(), gate),
        )
        .nest(
            "/panel/live",
            weldsuite_panel::live_router(panel.clone(), gate),
        )
        // Root cause, AI themes, metric tree values and usage.
        .nest(
            "/panel/insights",
            weldsuite_panel::insights_router(panel.clone(), gate),
        )
        .nest(
            "/panel/metric-tree-values",
            weldsuite_panel::metric_tree_values_router(panel.clone(), gate),
        )
        .nest("/panel/usage", weldsuite_panel::usage_router(panel, gate))
}

/// WeldPanel's read API for other services (`/internal/panel/v1`,
/// panel-api's `PanelApiInternal` entrypoint): trusted by topology, so never
/// on the server's listener; its callers run it in process
/// (`weldsuite_panel::internal_v1_router`). Conformance builds serve it for
/// the worker's tests, with the test's workspace lookup and bindings; and
/// the usage settlement `PanelUsage` posts to (`/internal/panel/usage/settle`,
/// which `weldsuite cron panel-usage` runs in process), only to a call that
/// carries the test's context, as only the entrypoint serves it: the
/// worker's public fetch handler answers it as an unknown path.
#[cfg(feature = "conformance")]
fn panel_internal_conformance(state: &AppState) -> Router<AppState> {
    if !mounts("panel") {
        return Router::new();
    }
    Router::new()
        .nest(
            "/internal/panel/v1",
            weldsuite_panel::internal_v1_router(panel_state(state), &state.permissions),
        )
        .nest(
            "/internal/panel/usage",
            weldsuite_panel::internal_usage_router(panel_state(state)).route_layer(
                axum::middleware::from_fn(crate::conformance::internal_entrypoint_only),
            ),
        )
}

/// WeldForms (`weldsuite-forms`): forms-api's `/api/forms`, with the
/// `forms.process-response` job registered where the jobs adapter runs it.
fn forms(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("forms") {
        return router;
    }
    let forms = forms_state(state);
    state
        .infra
        .job_registry
        .register(weldsuite_forms::ProcessResponseJob {
            tenants: Arc::new(crate::cron::WorkspaceTenants(Arc::clone(&state.workspaces))),
            state: forms.clone(),
            request: http::Extensions::new(),
            steps: weldsuite_forms::process_steps(),
        });
    router.nest("/forms", weldsuite_forms::router(forms, &state.permissions))
}

/// WeldForms' handle on the app: the master database, the buckets, the
/// cache (Valkey, else this process), the jobs, system mail, Turnstile over
/// HTTP and the workspaces behind public links. Conformance builds take the
/// test's databases, buckets, KV, Workflow binding and fetch stub per request.
pub(crate) fn forms_state(state: &AppState) -> weldsuite_forms::FormsState {
    let conformance = cfg!(feature = "conformance");
    weldsuite_forms::FormsState {
        events: state.infra.events.clone(),
        master: (!conformance).then(|| state.workspaces.master().clone()),
        files: file_stores(state),
        cache: (!conformance).then(|| upload_token_cache(state)),
        jobs: Some(Arc::clone(&state.infra.jobs)),
        realtime: state.infra.realtime.clone(),
        mail: state.infra.mail.clone(),
        http: (!conformance).then(forms_http).flatten(),
        tenants: (!conformance).then(|| {
            Arc::new(crate::cron::WorkspaceTenants(Arc::clone(&state.workspaces)))
                as Arc<dyn weldsuite_forms::TenantResolver>
        }),
        // The outbound guard's ledgers (codes count against the workspace).
        outbound: deployment_outbound(state),
        env: Arc::new(weldsuite_forms::env_from_process()),
        local_cache: Arc::default(),
        ai: state.ai.clone(),
        domains: crate::forms_domains::custom_domains(),
    }
}

/// WeldForms' HTTP client (Turnstile's siteverify), made once per process:
/// public addresses only.
fn forms_http() -> Option<weldsuite_ports::OutboundHttp> {
    static HTTP: OnceLock<Option<weldsuite_ports::OutboundHttp>> = OnceLock::new();
    HTTP.get_or_init(|| {
        weldsuite_adapters_oss::ReqwestOutbound::public_only(std::time::Duration::from_secs(10))
            .ok()
            .map(|client| weldsuite_ports::OutboundHttp(Arc::new(client)))
    })
    .clone()
}

/// WeldForms' respondent side at `/public/forms` (ADR FORMS-002): outside
/// the member pipeline, behind the portal's key; served with the forms
/// module. Conformance builds take the test's databases, env, buckets, KV,
/// Workflow binding and fetch stub from its context.
pub(crate) fn forms_public(state: &AppState) -> Router<AppState> {
    if !mounts("forms") {
        return Router::new();
    }
    let router = weldsuite_forms::public_router(forms_state(state));
    #[cfg(feature = "conformance")]
    let router = router.layer(axum::middleware::from_fn_with_state(
        Arc::clone(&state.conformance_pools),
        crate::conformance::forms_public,
    ));
    router
}

/// WeldAgent (`weldsuite-agent`): agent-api's `/api/weldagent`, `/api/ai-models`
/// and `/api/chat-agent`, once the module is marked ported (always in
/// conformance builds). Without AI the routes that run the model answer 503
/// `ai_unavailable`.
fn agent(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("agent") {
        return router;
    }
    // The spreadsheet, board and WeldMerge tools reach their modules in process.
    agent_modules::install(state);
    // The jobs chat-api enqueues (`chat-room`) and the dispatchers start.
    state
        .infra
        .job_registry
        .register(weldsuite_agent::rooms::WeldAgentJob {
            tenants: Arc::new(weldsuite_subscribers::WorkspaceTenants::new(Arc::clone(
                &state.workspaces,
            ))),
            ai: agent_ai(state),
            env: agent_state(state).run_env(),
        });
    router.merge(weldsuite_agent::router(
        agent_state(state),
        &state.permissions,
    ))
}

/// WeldAgent's handle on the app: events, the install's AI, and what this
/// edition has (the sandbox and web grants when the install has a sandbox,
/// `SANDBOX_ENABLED`). Conformance builds behave like Global: the Claude
/// model ids and the sandbox grants.
pub(crate) fn agent_state(state: &AppState) -> weldsuite_agent::AgentState {
    let conformance = cfg!(feature = "conformance");
    weldsuite_agent::AgentState {
        events: state.infra.events.clone(),
        ai: agent_ai(state),
        sandbox: conformance || state.sandboxes.is_some(),
        global: conformance,
        sandboxes: state.sandboxes.clone(),
        default_model: if conformance {
            weldsuite_agent::agents::GLOBAL_DEFAULT_MODEL
        } else {
            weldsuite_agent::agents::POLICY_DEFAULT_MODEL
        }
        .to_owned(),
        master: (!conformance).then(|| state.workspaces.master().clone()),
        realtime: state.infra.realtime.clone(),
        // Expo push for room replies ("replied to you", mentions) and the
        // ticket tools' notices; conformance builds send none.
        push_http: (!conformance).then(shared_outbound).flatten(),
    }
}

/// The install's AI for WeldAgent (`AppState::ai`); `None` with AI off, and
/// the model routes answer 503.
fn agent_ai(state: &AppState) -> Option<weldsuite_ai::Ai> {
    state.ai.clone()
}

/// WeldMerge (`weldsuite-merge`): merge-api's `/api/merge`.
fn merge(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("merge") {
        return router;
    }
    router.nest(
        "/merge",
        weldsuite_merge::router(merge_state(state), &state.permissions),
    )
}

/// WeldMerge's handle on the app: GitHub over HTTP with the App's id and key
/// from the process environment, and the workspaces' tenants for its GitHub
/// event intake. Conformance builds take the test's env and HTTP per request.
pub(crate) fn merge_state(state: &AppState) -> weldsuite_merge::MergeState {
    let conformance = cfg!(feature = "conformance");
    let workspaces = Arc::clone(&state.workspaces);
    weldsuite_merge::MergeState {
        events: state.infra.events.clone(),
        env: Arc::new(weldsuite_merge::env_from_process()),
        http: (!conformance).then(merge_http).flatten(),
        tenants: (!conformance).then(|| {
            Arc::new(move |reference: String| {
                let workspaces = Arc::clone(&workspaces);
                Box::pin(async move {
                    workspaces
                        .tenant(&reference)
                        .await
                        .map_err(|error| error.to_string())
                }) as weldsuite_ports::BoxFuture<'static, _>
            }) as weldsuite_merge::TenantResolver
        }),
        // The provider index; conformance builds take the test's master database.
        master: (!conformance).then(|| state.workspaces.master().clone()),
        // The OAuth state: Valkey, or this process without it (one replica's
        // worth). Conformance builds take the test's KV.
        cache: (!conformance).then(|| upload_token_cache(state)),
        // WeldChat posts (R1b): conformance records the publishes.
        realtime: state.infra.realtime.clone(),
        // Expo push for the WeldChat posts' mentions; none in conformance.
        push_http: (!conformance).then(shared_outbound).flatten(),
        // A release's notes by email: WeldMail's relay and ledgers.
        mail: deployment_outbound(state),
        // A release's notes, written by the install's AI.
        ai: state.ai.clone(),
    }
}

/// WeldMerge's HTTP client, made once per process. A member chooses the host
/// of a self-managed GitLab (and it is reused by every later sync), so the
/// client connects only to public addresses: the pod sits next to the
/// cluster's own services. `MERGE_ALLOW_PRIVATE_NETWORKS=true` lifts that for
/// a self-hosted install whose GitLab is on its own network.
pub(crate) fn merge_http() -> Option<weldsuite_ports::OutboundHttp> {
    static HTTP: OnceLock<Option<weldsuite_ports::OutboundHttp>> = OnceLock::new();
    HTTP.get_or_init(|| {
        let timeout = std::time::Duration::from_secs(15);
        let allow_private =
            std::env::var("MERGE_ALLOW_PRIVATE_NETWORKS").is_ok_and(|value| value == "true");
        let client = if allow_private {
            weldsuite_adapters_oss::ReqwestOutbound::new(timeout)
        } else {
            weldsuite_adapters_oss::ReqwestOutbound::public_only(timeout)
        };
        client
            .ok()
            .map(|client| weldsuite_ports::OutboundHttp(Arc::new(client)))
    })
    .clone()
}

/// The Odoo connector's HTTP client, made once per process. A member chooses
/// the Odoo host (and every later sync and RFQ push reuses it), so the
/// client connects only to public addresses: the pod sits next to the
/// cluster's own services. `ODOO_ALLOW_PRIVATE_NETWORKS=true` lifts that for
/// a self-hosted install whose Odoo is on its own network.
pub(crate) fn odoo_http() -> Option<weldsuite_ports::OutboundHttp> {
    static HTTP: OnceLock<Option<weldsuite_ports::OutboundHttp>> = OnceLock::new();
    HTTP.get_or_init(|| {
        let timeout = std::time::Duration::from_secs(30);
        let allow_private =
            std::env::var("ODOO_ALLOW_PRIVATE_NETWORKS").is_ok_and(|value| value == "true");
        let client = if allow_private {
            weldsuite_adapters_oss::ReqwestOutbound::new(timeout)
        } else {
            weldsuite_adapters_oss::ReqwestOutbound::public_only(timeout)
        };
        client
            .ok()
            .map(|client| weldsuite_ports::OutboundHttp(Arc::new(client)))
    })
    .clone()
}

/// Sends every Odoo request through [`odoo_http`] (built on the first): the
/// connector syncs, credential tests and catch-up probes (the core
/// integrations) and WeldStash's RFQ push, whichever module's HTTP client
/// they hold. A client that could
/// not be built leaves Odoo unreachable, never on the unrestricted one.
/// Conformance builds keep the test's fetch stub.
pub(crate) fn install_odoo_http() {
    if cfg!(feature = "conformance") {
        return;
    }
    weldsuite_connect::install_odoo_transport(odoo_http);
}

/// WeldMerge's public routes (`/public/merge/github/setup`, the GitHub App's
/// setup redirect, trusted by its signed state). Conformance builds open the
/// test's tenant database for the workspace the state names.
fn merge_public(state: &AppState) -> Router<AppState> {
    if !mounts("merge") {
        return Router::new();
    }
    let router = weldsuite_merge::public_router(merge_state(state));
    #[cfg(feature = "conformance")]
    let router = router.route_layer(axum::middleware::from_fn_with_state(
        Arc::clone(&state.conformance_pools),
        crate::conformance::public_tenant,
    ));
    router
}

/// WeldMerge's GitHub event intake (`/internal/github-event`, merge-api's
/// `MergeInternal` entrypoint): trusted by topology, so never on the
/// server's listener. Conformance builds serve it for the worker's tests,
/// with the test's tenant database.
#[cfg(feature = "conformance")]
fn merge_internal_conformance(state: &AppState) -> Router<AppState> {
    if !mounts("merge") {
        return Router::new();
    }
    Router::new()
        .nest(
            "/internal",
            weldsuite_merge::internal_router(merge_state(state)),
        )
        .route_layer(axum::middleware::from_fn_with_state(
            Arc::clone(&state.conformance_pools),
            crate::conformance::public_tenant,
        ))
}

/// WeldPanel's public collector (panel-ingest on Global): under
/// `/public/panel`, and at the root of every host, outside the server's
/// first-party CORS (it answers any origin itself). Event rows go to the
/// events stream on the bus, recording chunks to the panel bucket and their
/// rows to the state stream, the day's salt, counts and rate limits to the
/// cache. Conformance builds take the test's bindings.
pub(crate) fn panel_collector(state: &AppState) -> Router {
    if !mounts("panel") {
        return Router::new();
    }
    let conformance = cfg!(feature = "conformance");
    let cache = (!conformance).then(|| upload_token_cache(state));
    // Conformance builds write to the test's streams and bucket only (per request).
    let bus = state.infra.events.bus().filter(|_| !conformance);
    let ports = weldsuite_panel::RequestCollector {
        salt: cache.clone().map(|cache| {
            Arc::new(weldsuite_panel::CacheSalt::new(cache)) as Arc<dyn weldsuite_panel::SaltSource>
        }),
        usage: cache.clone().map(|cache| {
            Arc::new(weldsuite_panel::CacheUsage::new(cache))
                as Arc<dyn weldsuite_panel::UsageCounter>
        }),
        sink: bus.map(|bus| {
            Arc::new(weldsuite_panel::BusSink::new(
                Arc::clone(bus),
                state.infra.panel_events_subject.clone(),
            )) as Arc<dyn weldsuite_panel::EventSink>
        }),
        chunks: bus.map(|bus| {
            Arc::new(weldsuite_panel::BusSink::replay_chunks(
                Arc::clone(bus),
                weldsuite_adapters_oss::PANEL_REPLAYS_SUBJECT,
            )) as Arc<dyn weldsuite_panel::EventSink>
        }),
        // Global's replays bucket, inside the panel bucket.
        replays: state
            .infra
            .panel_files
            .clone()
            .filter(|_| !conformance)
            .map(|bucket| {
                Arc::new(weldsuite_panel::PanelBucketReplays::new(bucket))
                    as Arc<dyn weldsuite_ports::DynFileStore>
            }),
        limits: cache.clone().map(|cache| {
            Arc::new(weldsuite_panel::CacheRateLimiter::new(cache))
                as Arc<dyn weldsuite_panel::RateLimiter>
        }),
        // The project state's collector side (`crate::panel_project`):
        // operations on NATS, the live view in Valkey; conformance builds
        // run the test's `PANEL_PROJECT`, per request.
        project_state: state.panel_collector_state.clone().filter(|_| !conformance),
    };
    let bundle = |variable: &str, default: &str| {
        std::env::var(variable)
            .ok()
            .filter(|path| !path.is_empty())
            .unwrap_or_else(|| default.to_owned())
    };
    let bundles = if conformance {
        weldsuite_panel::Bundles::default()
    } else {
        weldsuite_panel::Bundles::load(
            &bundle("PANEL_SDK_FILE", "/srv/panel/panel.global.js"),
            &bundle("PANEL_RECORDER_FILE", "/srv/panel/panel-recorder.global.js"),
            &bundle("PANEL_VITALS_FILE", "/srv/panel/panel-vitals.global.js"),
        )
    };
    // Visitor geo only where analytics is on (the panel bucket): elsewhere
    // the rows are never written, and the database costs about 125 MB a pod.
    let geoip = if conformance || state.infra.panel_files.is_none() {
        None
    } else {
        panel_geoip()
    };
    let collector = weldsuite_panel::CollectorState::new(
        state.infra.events.clone(),
        cache,
        (!conformance).then(|| state.workspaces.master().clone()),
        ports,
        state.environment.clone(),
        bundles,
        state.trusted_proxies,
    )
    .with_geoip(geoip);
    // panel-api's public share routes (`/public/panel/share`) sit beside the
    // collector's, outside `api_cors()`: they answer CORS themselves.
    let prefixed = weldsuite_panel::collector::router(collector.clone())
        .merge(weldsuite_panel::public_share_router(panel_state(state)));
    #[cfg(feature = "conformance")]
    let prefixed = prefixed.layer(axum::middleware::from_fn_with_state(
        Arc::clone(&state.conformance_pools),
        crate::conformance::public,
    ));
    Router::new()
        .nest("/public/panel", prefixed)
        .merge(weldsuite_panel::collector::root_router(collector))
}

/// The image's copy of DB-IP's IP to City Lite (CC BY 4.0), the default of
/// `PANEL_GEOIP_FILE`.
const PANEL_GEOIP_FILE: &str = "/srv/geoip/dbip-city-lite.mmdb";

/// The collector's geo database: the MaxMind DB file `PANEL_GEOIP_FILE`
/// names (a City layout: DB-IP's City Lite, MaxMind's GeoLite2 or GeoIP2
/// City), the image's DB-IP file by default, none with `off`. Without one,
/// events that come without a proxy's geo headers have no country, region
/// or city.
fn panel_geoip() -> Option<weldsuite_panel::GeoDatabase> {
    let configured = std::env::var("PANEL_GEOIP_FILE")
        .ok()
        .map(|path| path.trim().to_owned())
        .filter(|path| !path.is_empty());
    if configured.as_deref() == Some("off") {
        tracing::info!("PANEL_GEOIP_FILE is off: WeldPanel looks no visitor up");
        return None;
    }
    let path = configured.as_deref().unwrap_or(PANEL_GEOIP_FILE);
    match weldsuite_panel::GeoDatabase::open(path) {
        Ok(database) => {
            tracing::info!("WeldPanel visitor geo: {} ({path})", database.describe());
            Some(database)
        }
        Err(error) => {
            tracing::warn!(
                "WeldPanel visitor geo is off: {path}: {error}. Events without a proxy's geo headers get no country, region or city"
            );
            None
        }
    }
}

/// WeldSocial (`weldsuite-social`): social-api's `/api/social-*`.
fn social(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("social") {
        return router;
    }
    router.merge(weldsuite_social::router(
        social_state(state),
        &state.permissions,
    ))
}

/// WeldCall (`weldsuite-call`): call-api's `/api/calls`,
/// `/api/call-intelligence`, `/api/desk/phone`, `/api/porting` and
/// `/api/telephony`.
fn call(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("call") {
        return router;
    }
    router.merge(weldsuite_call::router(
        call_state(state),
        &state.permissions,
    ))
}

/// call-api's routes ahead of the session: billing-worker's phone-number
/// fulfilment (`/api/internal/telephony`) and the Telnyx webhook
/// (`/public/webhooks/telnyx`). Conformance builds open the test's tenant
/// database for every workspace.
fn call_public(state: &AppState) -> Router<AppState> {
    if !mounts("call") {
        return Router::new();
    }
    let router = weldsuite_call::public_router(call_state(state));
    #[cfg(feature = "conformance")]
    let router = router.route_layer(axum::middleware::from_fn_with_state(
        Arc::clone(&state.conformance_pools),
        crate::conformance::public_tenant,
    ));
    router
}

/// WeldCall's handle on the app: events, the master database, Telnyx over
/// the shared HTTP client, the `STORAGE` bucket, realtime and the
/// workspaces' tenant databases. Conformance builds take the test's per
/// request.
fn call_state(state: &AppState) -> weldsuite_call::CallState {
    let conformance = cfg!(feature = "conformance");
    let workspaces = Arc::clone(&state.workspaces);
    let tenants: weldsuite_call::TenantDatabases = Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map(|tenant| tenant.db)
                .map_err(|error| error.to_string())
        })
    });
    weldsuite_call::CallState {
        events: state.infra.events.clone(),
        master: (!conformance).then(|| state.workspaces.master().clone()),
        http: if conformance { None } else { shared_outbound() },
        storage: if conformance {
            None
        } else {
            state.infra.public_files.clone()
        },
        realtime: state.infra.realtime.clone(),
        tenants: Some(tenants),
        cache: (!conformance).then(|| state.infra.cache.clone()).flatten(),
        assignment: (!conformance).then(desk_assignment_router),
    }
}

/// WeldReach (`weldsuite-reach`): reach-api's `/api/reach/*`, behind the
/// `weldreach` app-access gate.
fn reach(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("reach") {
        return router;
    }
    router.nest(
        "/reach",
        weldsuite_reach::router(reach_state(state), &state.permissions),
    )
}

/// Mailpool's webhook (`/public/reach/webhooks/mailpool`), ahead of the
/// session; served with the reach module. Conformance builds open the
/// test's tenant database for every workspace.
fn reach_public(state: &AppState) -> Router<AppState> {
    if !mounts("reach") {
        return Router::new();
    }
    let router = weldsuite_reach::public_router(reach_state(state));
    #[cfg(feature = "conformance")]
    let router = router.route_layer(axum::middleware::from_fn_with_state(
        Arc::clone(&state.conformance_pools),
        crate::conformance::public_tenant,
    ));
    router
}

/// WeldReach's handle on the app: events, the master database (app access,
/// routes, the warmup pool, the due index), Mailpool and DNS-over-HTTPS,
/// the files (raw replies), the field keys and the workspaces' tenant
/// databases. Conformance builds take the test's per request.
fn reach_state(state: &AppState) -> weldsuite_reach::ReachState {
    let conformance = cfg!(feature = "conformance");
    let master = state.workspaces.master().clone();
    weldsuite_reach::ReachState {
        events: state.infra.events.clone(),
        master: (!conformance).then(|| master.clone()),
        http: if conformance { None } else { shared_outbound() },
        files: if conformance {
            None
        } else {
            file_stores(state)
        },
        keyring: weldsuite_db::Keyring {
            v1: std::env::var("DATABASE_ENCRYPTION_KEY")
                .ok()
                .filter(|k| !k.is_empty()),
            v2: std::env::var("DATABASE_ENCRYPTION_KEY_V2")
                .ok()
                .filter(|k| !k.is_empty()),
        },
        smtp: Some(Arc::new(weldsuite_reach::LettreSmtp)),
        access_gate: (!conformance).then(|| {
            Arc::new(weldsuite_pipeline::AppAccessGate::new(
                master,
                weldsuite_reach::weldsuite_reach_domain::schemas::WELDREACH_APP_CODE,
            ))
        }),
        tenants: Some(tenant_databases(state)),
        // With plans billed through Mollie, inboxes ride on the plan's charge
        // (ADR BILL-014); otherwise they are provisioned unbilled.
        inbox_billing: crate::billing::billing_state(state).map(|billing| {
            crate::billing::reach_inbox_billing(billing, Arc::clone(&state.workspaces))
        }),
    }
}

/// WeldData (`weldsuite-data`): data-api's `/api/welddata`,
/// `/api/enrich-fields` and `/api/enrichments`, and the
/// `data.welddata-enrich` job its column runs start.
fn data(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("data") {
        return router;
    }
    let http = shared_outbound();
    // Enrichment runs, where the jobs adapter calls them. The phone finder
    // reads company websites on public addresses only.
    match weldsuite_data::PublicPages::new() {
        Ok(pages) => state
            .infra
            .job_registry
            .register(weldsuite_data::WelddataEnrichJob {
                tenants: tenant_databases(state),
                http: http
                    .clone()
                    .unwrap_or_else(|| weldsuite_ports::OutboundHttp(Arc::new(NoOutbound))),
                pages: Arc::new(pages),
                keys: weldsuite_data::ActionKeys {
                    findymail_api_key: std::env::var("FINDYMAIL_API_KEY").ok(),
                    prospeo_api_key: std::env::var("PROSPEO_API_KEY").ok(),
                },
                ai: state.ai.clone(),
                master: Some(state.workspaces.master().clone()),
            }),
        Err(error) => tracing::error!(%error, "welddata: no HTTP client for the phone finder"),
    }
    let conformance = cfg!(feature = "conformance");
    let data = weldsuite_data::DataState {
        events: state.infra.events.clone(),
        cache: if conformance {
            None
        } else {
            state.infra.cache.clone()
        },
        http: if conformance { None } else { http },
        jobs: if conformance {
            None
        } else {
            Some(Arc::clone(&state.infra.jobs))
        },
    };
    router.merge(weldsuite_data::router(data, &state.permissions))
}

/// The HTTP client for hosts a workspace chooses (30 s): WeldConnect's
/// workflow steps (HTTP Request, webhooks, the providers) and the
/// connectors whose store or server URL a member types (WooCommerce,
/// Shopify, MCP servers). It connects only to public addresses, on every
/// redirect too, so a workflow can't reach the cluster's own services
/// (Restate, NATS, the cloud's metadata endpoint) by a service name, a DNS
/// name for a private address or a redirect. `CONNECT_ALLOW_PRIVATE_NETWORKS=true`
/// lifts that for a self-hosted install that automates its own network.
pub(crate) fn connect_http() -> Option<weldsuite_ports::OutboundHttp> {
    static HTTP: OnceLock<Option<weldsuite_ports::OutboundHttp>> = OnceLock::new();
    HTTP.get_or_init(|| {
        let timeout = std::time::Duration::from_secs(30);
        let allow_private =
            std::env::var("CONNECT_ALLOW_PRIVATE_NETWORKS").is_ok_and(|value| value == "true");
        let client = if allow_private {
            weldsuite_adapters_oss::ReqwestOutbound::new(timeout)
        } else {
            weldsuite_adapters_oss::ReqwestOutbound::public_only(timeout)
        };
        client
            .ok()
            .map(|client| weldsuite_ports::OutboundHttp(Arc::new(client)))
    })
    .clone()
}

/// The third-party HTTP client the ported modules share (30 s), or none
/// when it cannot be built. Never for a URL a workspace chooses: that is
/// [`connect_http`].
pub(crate) fn shared_outbound() -> Option<weldsuite_ports::OutboundHttp> {
    static HTTP: OnceLock<Option<weldsuite_ports::OutboundHttp>> = OnceLock::new();
    HTTP.get_or_init(|| {
        weldsuite_adapters_oss::ReqwestOutbound::new(std::time::Duration::from_secs(30))
            .ok()
            .map(|client| weldsuite_ports::OutboundHttp(Arc::new(client)))
    })
    .clone()
}

/// What the asset register's device import calls Microsoft through
/// (`ASSET_IMPORT_REQUEST_TIMEOUT_MS`, 20 s): it follows no redirect, as the
/// worker's `redirect: 'manual'`, so the Graph token never reaches another
/// host. None when it cannot be built.
pub(crate) fn asset_import_http() -> Option<weldsuite_ports::OutboundHttp> {
    static HTTP: OnceLock<Option<weldsuite_ports::OutboundHttp>> = OnceLock::new();
    HTTP.get_or_init(|| {
        weldsuite_adapters_oss::ReqwestOutbound::without_redirects(std::time::Duration::from_secs(
            20,
        ))
        .ok()
        .map(|client| weldsuite_ports::OutboundHttp(Arc::new(client)))
    })
    .clone()
}

/// `keyringFromEnv(env)`: the field-encryption keys of the process.
pub(crate) fn field_keyring() -> weldsuite_db::Keyring {
    let key = |name: &str| std::env::var(name).ok().filter(|key| !key.is_empty());
    weldsuite_db::Keyring {
        v1: key("DATABASE_ENCRYPTION_KEY"),
        v2: key("DATABASE_ENCRYPTION_KEY_V2"),
    }
}

/// What `/api/asset-sources` works with (`weldsuite-core-objects`): the due
/// index in the master database, Microsoft's HTTP client and the field keys.
/// Conformance builds take the test's per request.
fn asset_sources_state(state: &AppState) -> weldsuite_core_objects::AssetSourcesState {
    let conformance = cfg!(feature = "conformance");
    weldsuite_core_objects::AssetSourcesState {
        events: state.infra.events.clone(),
        master: (!conformance).then(|| state.workspaces.master().clone()),
        http: if conformance {
            None
        } else {
            asset_import_http()
        },
        keyring: field_keyring(),
    }
}

/// No HTTP client: every call fails like a `fetch` that can't connect.
struct NoOutbound;

impl weldsuite_ports::DynOutboundHttp for NoOutbound {
    fn send(
        &self,
        _request: weldsuite_ports::HttpRequest,
    ) -> weldsuite_ports::BoxFuture<
        '_,
        Result<weldsuite_ports::HttpResponse, weldsuite_ports::PortError>,
    > {
        Box::pin(std::future::ready(Err(
            weldsuite_ports::PortError::backend("no outbound HTTP client"),
        )))
    }
}

/// PostPeer's delivery webhook (`/public/social/postpeer/webhook`), ahead of
/// the session; served with the social module. Conformance builds open the
/// test's tenant database for every workspace.
fn social_public(state: &AppState) -> Router<AppState> {
    if !mounts("social") {
        return Router::new();
    }
    let router = weldsuite_social::public_router(social_state(state));
    #[cfg(feature = "conformance")]
    let router = router.route_layer(axum::middleware::from_fn_with_state(
        Arc::clone(&state.conformance_pools),
        crate::conformance::public_tenant,
    ));
    router
}

/// WeldSocial's handle on the app: events, the cache (the webhook's legacy
/// post mapping), the master database (credits and the PostPeer post
/// index), PostPeer's API and the workspaces' tenant databases. Conformance
/// builds take the test's KV, master database and fetch stub per request.
fn social_state(state: &AppState) -> weldsuite_social::SocialState {
    static HTTP: OnceLock<Option<weldsuite_ports::OutboundHttp>> = OnceLock::new();
    let conformance = cfg!(feature = "conformance");
    let workspaces = Arc::clone(&state.workspaces);
    let tenants: weldsuite_social::TenantDatabases = Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map(|tenant| tenant.db)
                .map_err(|error| error.to_string())
        })
    });
    weldsuite_social::SocialState {
        events: state.infra.events.clone(),
        cache: if conformance {
            None
        } else {
            state.infra.cache.clone()
        },
        master: (!conformance).then(|| state.workspaces.master().clone()),
        http: if conformance {
            None
        } else {
            HTTP.get_or_init(|| {
                weldsuite_adapters_oss::ReqwestOutbound::new(std::time::Duration::from_secs(30))
                    .ok()
                    .map(|client| weldsuite_ports::OutboundHttp(Arc::new(client)))
            })
            .clone()
        },
        tenants: Some(tenants),
    }
}

/// WeldMeet (`weldsuite-meet`): meet-api's `/api/meetings`,
/// `/api/meeting-sessions`, `/api/meeting-messages`, `/api/meeting-waitlist`
/// and `/api/transcriptions`.
fn meet(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("meet") {
        return router;
    }
    let meet = meet_state(state);
    // `MEETING_AI` (transcribe afterwards, summaries) runs as a job on the
    // install's AI; conformance builds take the test's Workflow fakes.
    if meet.workflows.ai.is_some() {
        state
            .infra
            .job_registry
            .register(weldsuite_meet::MeetingAiJob {
                state: meet.clone(),
            });
    }
    router.merge(weldsuite_meet::router(meet, &state.permissions))
}

/// The video provider's webhooks (`/api/webhooks/cloudflare-realtime`,
/// `/api/webhooks/livekit`) and the tokenized recording stream
/// (`/public/meeting-recordings`), ahead of the session; served with the
/// meet module. Conformance builds open the test's tenant database (or its
/// databases by workspace) for every workspace.
fn meet_public(state: &AppState) -> Router<AppState> {
    if !mounts("meet") {
        return Router::new();
    }
    let router = weldsuite_meet::public_router(meet_state(state));
    #[cfg(feature = "conformance")]
    let router = router.route_layer(axum::middleware::from_fn_with_state(
        Arc::clone(&state.conformance_pools),
        crate::conformance::meet_public,
    ));
    router
}

/// The video provider WeldMeet's sessions and WeldChat's calls share
/// (`VIDEO_PROVIDER`, `LIVEKIT_*`, `CF_REALTIME_*`:
/// `weldsuite_video_rooms::from_env`), built once. Conformance builds have
/// none: they use `RealtimeKit` with the test's credentials per request.
fn video_rooms() -> Option<Arc<dyn weldsuite_video_rooms::DynVideoRooms>> {
    static VIDEO: OnceLock<Arc<dyn weldsuite_video_rooms::DynVideoRooms>> = OnceLock::new();
    if cfg!(feature = "conformance") {
        return None;
    }
    Some(Arc::clone(VIDEO.get_or_init(|| {
        weldsuite_video_rooms::from_env(
            |name| std::env::var(name).ok(),
            shared_outbound()
                .unwrap_or_else(|| weldsuite_ports::OutboundHttp(Arc::new(NoOutbound))),
        )
    })))
}

/// WeldMeet's handle on the app: events, the cache (webhook mappings,
/// recording tokens), the master database (credits, the AI price list), the
/// realtime publisher, the video provider (`VIDEO_PROVIDER`, `LIVEKIT_*`,
/// `CF_REALTIME_*`: `weldsuite_video_rooms::from_env`), invitation mail,
/// the public bucket (avatars) and the workspaces' tenant databases. The
/// Kubernetes editions have no recordings bucket (recordings and transcripts
/// are unavailable features there); of the worker's Workflows only
/// `MEETING_AI` runs, as `weldsuite_meet::MeetingAiJob` on the install's AI
/// (`AppState::ai`), ready for the day recordings exist. Conformance builds
/// take the test's KV, master database, fetch stub, buckets and Workflow
/// fakes per request.
fn meet_state(state: &AppState) -> weldsuite_meet::MeetState {
    let conformance = cfg!(feature = "conformance");
    let http = shared_outbound();
    let video = video_rooms();
    let workspaces = Arc::clone(&state.workspaces);
    let tenants: weldsuite_meet::TenantDatabases = Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map(|tenant| tenant.db)
                .map_err(|error| error.to_string())
        })
    });
    let livekit = match (
        std::env::var("LIVEKIT_API_KEY")
            .ok()
            .filter(|k| !k.is_empty()),
        std::env::var("LIVEKIT_API_SECRET")
            .ok()
            .filter(|s| !s.is_empty()),
    ) {
        (Some(api_key), Some(api_secret)) => Some(weldsuite_meet::LiveKitKeys {
            api_key,
            api_secret,
        }),
        _ => None,
    };
    let ai = state.ai.clone().filter(weldsuite_ai::Ai::enabled);
    weldsuite_meet::MeetState {
        events: state.infra.events.clone(),
        // Without Valkey, recording tokens and webhook mappings live in this
        // process (one replica's worth).
        cache: (!conformance).then(|| upload_token_cache(state)),
        master: (!conformance).then(|| state.workspaces.master().clone()),
        realtime: state.infra.realtime.clone(),
        video,
        http: if conformance { None } else { http },
        outbound: deployment_outbound(state),
        files: if conformance {
            None
        } else {
            file_stores(state)
        },
        recordings: None,
        workflows: weldsuite_meet::MeetWorkflows {
            ai: (!conformance && ai.is_some()).then(|| {
                Arc::new(weldsuite_meet::JobsMeetingAi(Arc::clone(&state.infra.jobs)))
                    as Arc<dyn weldsuite_meet::MeetWorkflow>
            }),
            ..weldsuite_meet::MeetWorkflows::default()
        },
        tenants: Some(tenants),
        livekit,
        ai,
    }
}

/// WeldMail's handle on the app: databases, cache, files, jobs, system mail,
/// and the customer-mail transport and outbound ledgers ([`mail_outbound`]).
pub(crate) fn mail_state(state: &AppState) -> weldsuite_mail::MailState {
    static ENV: OnceLock<Arc<std::collections::HashMap<String, String>>> = OnceLock::new();
    weldsuite_mail::MailState {
        events: state.infra.events.clone(),
        master: Some(state.workspaces.master().clone()),
        cache: state.infra.cache.clone(),
        outbound: mail_outbound(state).0.clone(),
        files: file_stores(state),
        jobs: Some(Arc::clone(&state.infra.jobs)),
        system_mail: state.infra.mail.clone(),
        // Expo push; conformance builds take the test's bridge per request.
        http: (!cfg!(feature = "conformance"))
            .then(|| {
                weldsuite_adapters_oss::ReqwestOutbound::new(std::time::Duration::from_secs(15))
                    .ok()
            })
            .flatten()
            .map(|client| weldsuite_ports::OutboundHttp(Arc::new(client))),
        doh: Some(weldsuite_mail::send::reqwest_doh()),
        domains: mail_domains::mail_domains(),
        workspace_tenants: Some(mail_workspace_tenants(state)),
        // `/api/mail-ai` (feature `mail`); conformance requests carry their own.
        ai: state.ai.clone(),
        env: Arc::clone(ENV.get_or_init(|| Arc::new(weldsuite_mail::env_from_process()))),
    }
}

/// The customer-mail bindings the modules that send for a workspace (CRM
/// sequences, Calendar invitations, Desk replies) use outside a request:
/// WeldMail's relay and ledgers ([`mail_outbound`]). Conformance builds keep
/// none here, so a test that binds no `SEND_EMAIL` / `OUTBOUND_LEDGER` gets
/// what the worker does without them; a test that binds them reaches the
/// module through the request's `RequestOutbound`.
fn deployment_outbound(state: &AppState) -> weldsuite_mail_domain::outbound::OutboundBindings {
    if cfg!(feature = "conformance") {
        weldsuite_mail_domain::outbound::OutboundBindings::default()
    } else {
        mail_outbound(state).0.clone()
    }
}

/// Customer mail and the outbound guard's ledgers, made once per process
/// (ADR MAIL-010):
///
/// - `MAIL_SMTP_URL`: the relay customer mail goes through, under its own
///   identity (not `SMTP_URL`, which is system mail's). Unset: sends answer
///   503, as the workers do without `SEND_EMAIL`.
/// - the ledgers on Valkey (`VALKEY_URL`, keys under
///   `VALKEY_LEDGER_PREFIX`, default `weldsuite:outbound:`), or in this
///   process without it (one replica's worth); `MAIL_DAILY_QUOTA` arms the
///   platform budget (`CF_EMAIL_DAILY_QUOTA` on Global).
/// - an in-process backstop (30 sends a minute per sender) for when the
///   ledgers can't be reached.
///
/// - with AI, the templates the ledgers queue for the abuse review go to the
///   `mail.outbound-review` job ([`mail_outbound_review`]); without it they
///   stay unclassified, as on Global without the gateway.
///
/// Conformance builds take the test's bindings per request instead.
pub(crate) fn mail_outbound(
    state: &AppState,
) -> &'static (
    weldsuite_mail_domain::outbound::OutboundBindings,
    Arc<weldsuite_mail_domain::outbound::StoreLedger>,
) {
    let reviews = (!cfg!(feature = "conformance") && state.ai.is_some()).then(|| {
        Arc::new(weldsuite_mail::review::JobsReviewQueue {
            jobs: Arc::clone(&state.infra.jobs),
        }) as Arc<dyn weldsuite_mail_domain::outbound::ReviewQueue>
    });
    mail_outbound_with(state.workspaces.master(), &state.infra.flags, reviews)
}

/// The outbound abuse review (`mail.outbound-review`, feature `mail-review`
/// on the install provider): the job [`mail_outbound`]'s ledgers queue
/// templates to, registered when the install has AI.
fn mail_outbound_review(state: &AppState) {
    if cfg!(feature = "conformance") {
        return;
    }
    let Some(ai) = state.ai.clone() else {
        return;
    };
    let ledger = Arc::clone(&mail_outbound(state).1);
    state
        .infra
        .job_registry
        .register(weldsuite_mail::review::OutboundReviewJob {
            ledger: ledger as Arc<dyn weldsuite_mail_domain::outbound::OutboundLedger>,
            classifier: Arc::new(weldsuite_mail::review::AiTemplateClassifier {
                ai: Some(ai),
                master: Some(state.workspaces.master().clone()),
            }),
        });
}

/// [`mail_outbound`] from its parts, for processes without an [`AppState`]
/// (the `desk-sla-sweep` cron's escalation notices). Queues no reviews.
pub(crate) fn mail_outbound_for(
    master: &weldsuite_db::PgPool,
    flags: &Arc<dyn weldsuite_ports::DynFlagSource>,
) -> &'static (
    weldsuite_mail_domain::outbound::OutboundBindings,
    Arc<weldsuite_mail_domain::outbound::StoreLedger>,
) {
    mail_outbound_with(master, flags, None)
}

/// [`mail_outbound`], made by the first caller in the process.
fn mail_outbound_with(
    master: &weldsuite_db::PgPool,
    flags: &Arc<dyn weldsuite_ports::DynFlagSource>,
    reviews: Option<Arc<dyn weldsuite_mail_domain::outbound::ReviewQueue>>,
) -> &'static (
    weldsuite_mail_domain::outbound::OutboundBindings,
    Arc<weldsuite_mail_domain::outbound::StoreLedger>,
) {
    use weldsuite_mail_domain::outbound::{
        LedgerDeps, OutboundBindings, StoreLedger, WindowBackstop, clock,
    };
    static OUTBOUND: OnceLock<(OutboundBindings, Arc<StoreLedger>)> = OnceLock::new();
    OUTBOUND.get_or_init(|| {
        let read = |name: &str| std::env::var(name).ok().filter(|v| !v.trim().is_empty());
        let transport = read("MAIL_SMTP_URL").and_then(|url| {
            weldsuite_adapters_oss::SmtpMailTransport::from_url(&url)
                .inspect_err(|error| tracing::error!(%error, "MAIL_SMTP_URL is not a relay URL"))
                .ok()
        });
        if transport.is_none() {
            tracing::warn!("MAIL_SMTP_URL is not set: customer mail cannot be sent");
        }
        let store: Arc<dyn weldsuite_ports::LedgerStore> = match read("VALKEY_URL").map(|url| {
            weldsuite_adapters_oss::ValkeyLedgerStore::from_url(
                &url,
                read("VALKEY_LEDGER_PREFIX").unwrap_or_else(|| "weldsuite:outbound:".to_owned()),
            )
        }) {
            Some(Ok(store)) => Arc::new(store),
            Some(Err(error)) => {
                tracing::error!(%error, "VALKEY_URL: the outbound ledgers stay in this process");
                Arc::new(weldsuite_ports::MemoryLedgerStore::new())
            }
            None => Arc::new(weldsuite_ports::MemoryLedgerStore::new()),
        };
        let ledger = Arc::new(StoreLedger::new(LedgerDeps {
            store,
            master: Some(master.clone()),
            flags: Some(Arc::clone(flags)),
            reviews,
            daily_quota: read("MAIL_DAILY_QUOTA")
                .and_then(|v| v.parse().ok())
                .filter(|q| *q > 0),
            clock: clock::system_clock(),
        }));
        let bindings = OutboundBindings {
            transport: transport.map(|t| Arc::new(t) as Arc<dyn weldsuite_ports::MailTransport>),
            ledger: Some(
                Arc::clone(&ledger) as Arc<dyn weldsuite_mail_domain::outbound::OutboundLedger>
            ),
            platform: Some(ledger.platform()),
            backstop: Some(Arc::new(WindowBackstop::default())),
        };
        (bindings, ledger)
    })
}

/// WeldCalendar (`weldsuite-calendar`): calendar-api's `/api/booking-pages`,
/// `/api/bookings`, `/api/calendar-events`, `/api/calendars` and
/// `/api/working-hours`.
fn calendar(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("calendar") {
        return router;
    }
    router.merge(weldsuite_calendar::router(
        calendar_state(state),
        &state.permissions,
    ))
}

/// WeldCalendar's handle on the app: events, Google's API, the master
/// database (the re-plan due index) and the env it reads.
pub(crate) fn calendar_state(state: &AppState) -> weldsuite_calendar::CalendarState {
    static GOOGLE: OnceLock<Arc<dyn weldsuite_calendar::GoogleHttp>> = OnceLock::new();
    let mut env = std::collections::HashMap::new();
    env.insert("ENVIRONMENT".to_owned(), state.environment.clone());
    for name in [
        "APP_URL",
        "GOOGLE_CALENDAR_CLIENT_ID",
        "GOOGLE_CALENDAR_CLIENT_SECRET",
    ] {
        if let Ok(value) = std::env::var(name) {
            env.insert(name.to_owned(), value);
        }
    }
    weldsuite_calendar::CalendarState {
        events: state.infra.events.clone(),
        google: Some(Arc::clone(GOOGLE.get_or_init(|| {
            Arc::new(weldsuite_calendar::ReqwestGoogle::default())
        }))),
        // Conformance builds use the test's master database only, as the
        // worker uses its `SCHEDULE_INDEX` only when the test binds one.
        master: (!cfg!(feature = "conformance")).then(|| state.workspaces.master().clone()),
        env: Arc::new(env),
        // Attendee mail goes through WeldMail's relay and ledgers
        // ([`deployment_outbound`]); conformance takes the test's.
        outbound: deployment_outbound(state),
        cache: state.infra.cache.clone(),
    }
}

/// WeldDesk (`weldsuite-desk`): desk-api's paths under `/api`
/// (`/tickets`, `/conversations`, `/desk/*`, `/helpdesk-*`, …), merged at
/// their own prefixes as the worker mounts them.
fn desk(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("desk") {
        return router;
    }
    // ConversationWorkflow runs (`helpdesk-workflow-worker`), where the jobs
    // adapter calls them.
    state
        .infra
        .job_registry
        .register(weldsuite_desk_domain::workflow::ConversationWorkflowJob {
            deps: weldsuite_desk_domain::workflow::EngineDeps {
                tenants: tenant_databases(state),
                realtime: state.infra.realtime.clone(),
                http: Some(desk_http()),
                discord_bot_token: std::env::var("DISCORD_BOT_TOKEN")
                    .ok()
                    .filter(|token| !token.trim().is_empty()),
            },
        });
    router.merge(weldsuite_desk::router(
        desk_state(state),
        &state.permissions,
    ))
}

/// WeldDesk's routes ahead of the session (desk-api mounts them above
/// `apiAuth()`): the Discord and Slack OAuth callbacks
/// (`/api/integrations/helpdesk/*`) and the public help center
/// (`/public/helpcenter/*`). Served with the desk module. Conformance builds
/// open the test's tenant database for every workspace.
fn desk_public(state: &AppState) -> Router<AppState> {
    if !mounts("desk") {
        return Router::new();
    }
    let router =
        weldsuite_desk::public_router(desk_state(state), Some(Arc::clone(&state.workspaces)));
    #[cfg(feature = "conformance")]
    let router = router.route_layer(axum::middleware::from_fn_with_state(
        Arc::clone(&state.conformance_pools),
        crate::conformance::public_tenant,
    ));
    router
}

/// WeldDesk's helpdesk widget API (`weldsuite-desk-widget`, the
/// `helpdesk-widget-api` worker on Global): the public webchat API a site's
/// widget calls with its widget id, at `/public/helpdesk-widget`. Served with
/// the desk module, and merged outside the server's first-party CORS, as it
/// answers CORS for any origin itself. Conformance builds give it what the
/// test shares and open the test's tenant database for every workspace.
pub(crate) fn desk_widget(state: &AppState) -> Router {
    if !mounts("desk") {
        return Router::new();
    }
    let realtime = state.realtime.clone();
    let widget = weldsuite_desk_widget::router(weldsuite_desk_widget::WidgetState {
        events: state.infra.events.clone(),
        realtime: state.infra.realtime.clone(),
        files: file_stores(state),
        cache: state.infra.cache.clone(),
        mail: state.infra.mail.clone(),
        // Expo push for "new conversation" / "replied"; none in conformance builds.
        push_http: (!cfg!(feature = "conformance"))
            .then(shared_outbound)
            .flatten(),
        master: Some(state.workspaces.master().clone()),
        workspaces: Some(Arc::clone(&state.workspaces)),
        // The helpdesk widget tests bind no `WORKFLOW_WORKER`: conformance
        // builds pick locally, as the worker does then.
        assignment: (!cfg!(feature = "conformance")).then(desk_assignment_router),
        settings: Arc::new(weldsuite_desk_widget::Settings {
            environment: state.environment.clone(),
            token_secret: state.widget_token_secret.as_deref().map(str::to_owned),
            public_storage_url: state.files_public_url.as_deref().map(str::to_owned),
            realtime_url: Arc::new(move |headers| realtime.url(headers)),
            trusted_proxies: state.trusted_proxies,
        }),
    });
    // Layers, not route layers: the widget's own 404 runs its middleware too.
    #[cfg(feature = "conformance")]
    let widget = widget
        .layer(axum::middleware::from_fn_with_state(
            Arc::clone(&state.conformance_pools),
            crate::conformance::public_tenant,
        ))
        .layer(axum::middleware::from_fn_with_state(
            Arc::clone(&state.conformance_pools),
            crate::conformance::public,
        ));
    Router::new().nest("/public/helpdesk-widget", widget)
}

/// WeldCommerce's public storefront API (`/storefront/v1`, ADR COM-011):
/// the catalogue, carts and checkout of a sales channel, authenticated by the
/// channel's key (`wcp_`/`wcs_`) and answering CORS per key itself, so it is
/// merged outside the server's first-party CORS, like the widget.
pub(crate) fn commerce_storefront(state: &AppState) -> Router {
    if !mounts("commerce") {
        return Router::new();
    }
    weldsuite_commerce::storefront::storefront_router(
        weldsuite_commerce::storefront::StorefrontState {
            mail: state.infra.mail.clone(),
            events: state.infra.events.clone(),
            http: shared_outbound(),
            master: state.workspaces.master().clone(),
            workspaces: Arc::clone(&state.workspaces),
            cache: state.infra.cache.clone(),
            trusted_proxies: state.trusted_proxies,
            payments: commerce_payments(state),
            hosting: crate::storefront::online_store(state),
        },
    )
    // The online store (storefronts plan): the deploy-key upload of shops
    // merchants build (`/storefront-deploy/v1`, a CLI or CI) and the
    // storefront renderer's reads (`/public/storefront`, with its secret).
    .merge(crate::storefront::deploy_routes(state))
    .nest_service(
        "/public/storefront",
        crate::storefront::renderer_routes(state),
    )
}

/// WeldCommerce's payments settings (ADR COM-013), from the install's
/// config: the keys that open stored Mollie credentials, the public URL
/// Mollie's webhook and the OAuth callback are on, the Mollie Connect app
/// (`MOLLIE_CONNECT_CLIENT_ID` and `MOLLIE_CONNECT_CLIENT_SECRET`; without
/// them OAuth is unavailable and a merchant connects with an API key), and
/// WeldBooks for invoices and credit notes.
fn commerce_payments(state: &AppState) -> weldsuite_commerce::PaymentsConfig {
    let env = |name: &str| std::env::var(name).ok().filter(|v| !v.trim().is_empty());
    let public_url = env("CONNECTOR_WEBHOOK_BASE_URL")
        .or_else(|| env("WEBHOOK_BASE_URL"))
        .or_else(|| env("PUBLIC_URL"));
    let connect = env("MOLLIE_CONNECT_CLIENT_ID")
        .zip(env("MOLLIE_CONNECT_CLIENT_SECRET"))
        .map(|(id, secret)| weldsuite_mollie::connect::ConnectApp::new(&id, &secret));
    weldsuite_commerce::PaymentsConfig {
        keyring: weldsuite_db::Keyring {
            v1: env("DATABASE_ENCRYPTION_KEY"),
            v2: env("DATABASE_ENCRYPTION_KEY_V2"),
        },
        app_url: env("PUBLIC_APP_URL").or_else(|| public_url.clone()),
        public_url,
        connect,
        state_secret: env("CLERK_SECRET_KEY").or_else(|| env("INTERNAL_API_SECRET")),
        invoicing: Some(Arc::new(weldsuite_books_sales::CommerceInvoicing::new(
            books::books_state(state),
        ))),
        ..weldsuite_commerce::PaymentsConfig::default()
    }
}

/// Mollie's webhook and the OAuth callback of WeldCommerce's payments, ahead
/// of the session (ADR COM-013): the webhook has no credential and reads the
/// payment back from Mollie, the callback carries a signed state.
fn commerce_public(state: &AppState) -> Router<AppState> {
    if !mounts("commerce") {
        return Router::new();
    }
    Router::new().merge(weldsuite_commerce::payments_public_router(
        weldsuite_commerce::PaymentsPublicState {
            events: state.infra.events.clone(),
            http: shared_outbound(),
            master: state.workspaces.master().clone(),
            workspaces: Arc::clone(&state.workspaces),
            payments: commerce_payments(state),
        },
    ))
}

/// WeldDesk's handle on the app, with the helpdesk workflow engine in this
/// process (`HELPDESK_WORKFLOW` on Global). Conformance builds answer as the
/// worker does without the binding: the desk tests bind none.
fn desk_state(state: &AppState) -> weldsuite_desk::DeskState {
    let workflow: weldsuite_desk_domain::workflow::DynWorkflowEngine =
        if cfg!(feature = "conformance") {
            Arc::new(weldsuite_desk_domain::workflow::Unavailable)
        } else {
            Arc::new(weldsuite_desk_domain::workflow::InProcessEngine::new(
                tenant_databases(state),
                Arc::clone(&state.infra.jobs),
            ))
        };
    weldsuite_desk::DeskState {
        events: state.infra.events.clone(),
        realtime: state.infra.realtime.clone(),
        files: file_stores(state),
        cache: state.infra.cache.clone(),
        mail: state.infra.mail.clone(),
        workflow,
        http: Some(desk_http()),
        // Expo push for ticket notifications; conformance builds send none,
        // as desk-api's tests bind no push.
        push_http: (!cfg!(feature = "conformance"))
            .then(shared_outbound)
            .flatten(),
        // Email replies go through WeldMail's relay and ledgers
        // ([`deployment_outbound`]); conformance takes the test's.
        outbound: deployment_outbound(state),
        master: Some(state.workspaces.master().clone()),
        assignment: (!cfg!(feature = "conformance")).then(desk_assignment_router),
        ai: state.ai.clone(),
    }
}

/// WeldFlow (`weldsuite-flow`): flow-api's prefixes, and the
/// `flow.import-tasks` job.
fn flow(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("flow") {
        return router;
    }
    let flow = flow_state(state);
    state
        .infra
        .job_registry
        .register(weldsuite_flow::ImportTasksJob {
            tenants: Some(flow_tenants(state)),
            storage: state.infra.public_files.clone(),
        });
    weldsuite_flow::routers(&flow, &state.permissions)
        .into_iter()
        .fold(router, |router, (prefix, routes)| {
            router.nest(prefix, routes)
        })
}

/// WeldFlow's client portal API at `/public/project-portal` (FLOW-020): no
/// session, flow-api mounts it above `apiAuth()`. Served with the flow module.
/// The portal slice adds the workspace and portal-session resolution, and the
/// conformance session and tenant layers (`crate::conformance::public_session`,
/// `crate::conformance::public_tenant`).
fn flow_public(state: &AppState) -> Router<AppState> {
    if !mounts("flow") {
        return Router::new();
    }
    let portal = weldsuite_flow::public_router(flow_state(state), portal_state(state));
    #[cfg(feature = "conformance")]
    let portal = portal
        .layer(axum::middleware::from_fn(
            crate::conformance::public_session,
        ))
        .layer(axum::middleware::from_fn_with_state(
            Arc::clone(&state.conformance_pools),
            crate::conformance::public_tenant,
        ));
    Router::new().nest("/public/project-portal", portal)
}

/// What the client portal shares beyond the flow state: the workspace cache,
/// system mail, the rate-limit counters (on the shared cache's atomic
/// counters), the master database and the workspace directory. Conformance
/// builds take the test's cache and limiter, and open the test's tenant, per
/// request instead.
fn portal_state(state: &AppState) -> weldsuite_flow::PortalState {
    let conformance = cfg!(feature = "conformance");
    weldsuite_flow::PortalState {
        cache: if conformance {
            None
        } else {
            state.infra.cache.clone()
        },
        mail: state.infra.mail.clone(),
        limiter: if conformance {
            None
        } else {
            state.infra.cache.clone().map(|cache| {
                Arc::new(weldsuite_kit::portal::rate_limit::CacheRateLimitCounters::new(cache))
                    as Arc<dyn weldsuite_kit::portal::rate_limit::RateLimitCounters>
            })
        },
        master: (!conformance).then(|| state.workspaces.master().clone()),
        workspaces: Some(Arc::clone(&state.workspaces)),
        env: Arc::new(std::collections::HashMap::from([(
            "ENVIRONMENT".to_owned(),
            state.environment.clone(),
        )])),
    }
}

/// WeldFlow's handle on the app: events, files, the master database, jobs.
pub(crate) fn flow_state(state: &AppState) -> weldsuite_flow::FlowState {
    weldsuite_flow::FlowState {
        events: state.infra.events.clone(),
        // Conformance builds use only the buckets a test shares (`StorageBuckets`),
        // as a worker without `STORAGE` / `PRIVATE_STORAGE` runs without them.
        files: file_stores(state).filter(|_| !cfg!(feature = "conformance")),
        // Conformance builds have no master database of their own: a test
        // that shares one hands it in per request (`MasterDb`), as the
        // workers write their due index only when bound.
        master: (!cfg!(feature = "conformance")).then(|| state.workspaces.master().clone()),
        jobs: Some(Arc::clone(&state.infra.jobs)),
        public_files_url: state.files_public_url.clone(),
        calendar: Arc::new(weldsuite_flow::calendar::CalendarSync),
        realtime: state.infra.realtime.clone(),
        // Expo push. Conformance builds take the test's bridge per request.
        http: (!cfg!(feature = "conformance"))
            .then(|| {
                weldsuite_adapters_oss::ReqwestOutbound::new(std::time::Duration::from_secs(15))
                    .ok()
            })
            .flatten()
            .map(|client| weldsuite_ports::OutboundHttp(Arc::new(client))),
        // Conformance builds dispatch nothing, as flow-api's tests bind no
        // `GITHUB_PROJECT_OUTBOUND`.
        github_outbound: (!cfg!(feature = "conformance"))
            .then(|| integrations::flow_github_outbound(state)),
        system_mail: state.infra.mail.clone(),
        project_portal_url: state.project_portal_url.clone(),
    }
}

/// WeldHR (`weldsuite-hr`): hr-api's `/api/weldhr`, payroll included,
/// once the module is marked ported (always in conformance builds).
fn hr(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("hr") {
        return router;
    }
    router.nest(
        "/weldhr",
        weldsuite_hr::router(hr_state(state), &state.permissions),
    )
}

/// WeldHR's handle on the app: events, realtime, files, system mail, push,
/// the master database, and WeldBooks for an approved pay run's journal
/// (books-api's `BOOKS_INTERNAL`): in process, on the workspace's own
/// database. Conformance builds take the test's stub per request, and none
/// when the test binds none (the journal is skipped, as the worker does
/// without the binding).
fn hr_state(state: &AppState) -> weldsuite_hr::HrState {
    weldsuite_hr::HrState {
        events: state.infra.events.clone(),
        realtime: state.infra.realtime.clone(),
        // Conformance builds use only the bucket a test shares (`STORAGE`).
        files: file_stores(state).filter(|_| !cfg!(feature = "conformance")),
        // Payroll mail (payslip ready, bank details changed). Conformance builds
        // send none: the worker sends it as raw MIME over the test's `SEND_EMAIL`,
        // which the payroll suites leave unbound (weldsuite-emails' render cases
        // check the templates).
        mail: state
            .infra
            .mail
            .clone()
            .filter(|_| !cfg!(feature = "conformance")),
        // Expo push. Conformance builds take the test's bridge per request.
        http: (!cfg!(feature = "conformance"))
            .then(|| {
                weldsuite_adapters_oss::ReqwestOutbound::new(std::time::Duration::from_secs(15))
                    .ok()
            })
            .flatten()
            .map(|client| weldsuite_ports::OutboundHttp(Arc::new(client))),
        // Conformance builds: the test's master database per request.
        master: (!cfg!(feature = "conformance")).then(|| state.workspaces.master().clone()),
        books: (!cfg!(feature = "conformance")).then(|| {
            Arc::new(weldsuite_hr::InProcessBooks) as Arc<dyn weldsuite_hr::BooksInternal>
        }),
    }
}

/// A workspace's tenant database for WeldFlow's jobs.
fn flow_tenants(state: &AppState) -> weldsuite_flow::TenantDatabases {
    let workspaces = Arc::clone(&state.workspaces);
    Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map(|tenant| tenant.db)
                .map_err(|error| error.to_string())
        })
    })
}

/// WeldPass: the root keys (`WELDPASS_ROOT_KEY`, `WELDPASS_ROOT_KEY_V2`)
/// from the environment and one HTTP client for the deploy targets, made
/// once per process, and `TRUSTED_PROXIES` for the addresses in its trails.
/// Conformance builds take the test's keys and its `fetch` stub per request
/// instead.
fn pass_state(trusted_proxies: usize) -> weldsuite_pass::PassState {
    static STATE: OnceLock<weldsuite_pass::PassState> = OnceLock::new();
    STATE
        .get_or_init(|| {
            let mut state = weldsuite_pass::PassState::from_env();
            state.trusted_proxies = trusted_proxies;
            // The hosted EU install pushes no secrets to Cloudflare or Vercel
            // for now (weldsuite-documentation `plans/weldpass-eu.md`,
            // decision 3); `/config.json` lists `weldpass-sync` as
            // unavailable there. Conformance builds compare with Global's
            // workers, which always sync.
            state.sync = cfg!(feature = "conformance")
                || !crate::edition::sync_off(std::env::var("EDITION").ok().as_deref());
            state
        })
        .clone()
}

/// WeldDesk's `AssignmentRouter` (ADR DESK-005), one per process: its
/// records on Valkey (`VALKEY_URL`, keys under
/// `VALKEY_DESK_ASSIGNMENT_PREFIX`, default `weldsuite:desk-assignment:`),
/// so round robin and recent picks hold across pods; in this process without
/// it (one replica's worth).
pub(crate) fn desk_assignment_router()
-> Arc<weldsuite_desk_domain::assignment_router::AssignmentRouter> {
    static ROUTER: OnceLock<Arc<weldsuite_desk_domain::assignment_router::AssignmentRouter>> =
        OnceLock::new();
    Arc::clone(ROUTER.get_or_init(|| {
        let read = |name: &str| std::env::var(name).ok().filter(|v| !v.trim().is_empty());
        let store: Arc<dyn weldsuite_ports::LedgerStore> = match read("VALKEY_URL").map(|url| {
            weldsuite_adapters_oss::ValkeyLedgerStore::from_url(
                &url,
                read("VALKEY_DESK_ASSIGNMENT_PREFIX")
                    .unwrap_or_else(|| "weldsuite:desk-assignment:".to_owned()),
            )
        }) {
            Some(Ok(store)) => Arc::new(store),
            Some(Err(error)) => {
                tracing::error!(%error, "VALKEY_URL: the desk assignment router stays in this process");
                Arc::new(weldsuite_ports::MemoryLedgerStore::new())
            }
            None => Arc::new(weldsuite_ports::MemoryLedgerStore::new()),
        };
        Arc::new(weldsuite_desk_domain::assignment_router::AssignmentRouter::new(store))
    }))
}

/// WeldDesk's Discord and Slack client, one per process.
fn desk_http() -> weldsuite_desk_domain::http::DynDeskHttp {
    static HTTP: OnceLock<weldsuite_desk_domain::http::DynDeskHttp> = OnceLock::new();
    Arc::clone(HTTP.get_or_init(|| Arc::new(crate::desk_http::ReqwestDeskHttp::default())))
}

/// Core files, drive, search and storage (P4c), with the 30-day purge
/// `DELETE /api/files/:id` starts. Mounted with core, like [`core_team`].
fn core_files(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("core") {
        return router;
    }
    let files = core_files_state(state);
    state
        .infra
        .job_registry
        .register(weldsuite_core_files::TrashPurgeJob::new(
            tenant_databases(state),
            file_stores(state),
        ));
    let gate = &state.permissions;
    router
        .nest(
            "/storage",
            weldsuite_core_files::storage_router(files.clone(), gate),
        )
        .nest(
            "/files",
            weldsuite_core_files::files_router(files.clone(), gate),
        )
        .nest(
            "/folders",
            weldsuite_core_files::folders_router(files.clone(), gate),
        )
        .nest(
            "/drive",
            weldsuite_core_files::drive_router(files.clone(), gate),
        )
        .nest("/search", weldsuite_core_files::search_router(files, gate))
}

/// The routes served before authentication, at their full paths:
/// `/api/storage/upload/:token`, `/api/storage/private/*` and
/// `/api/storage/public/*` (each checks its own credential), the CLI's
/// device login (`/api/cli-auth/device`, `/api/cli-auth/token`) and the
/// WeldApps bundle host (`/public/user-apps/*`). Empty where core is not
/// mounted.
pub(crate) fn public(state: &AppState) -> Router<AppState> {
    let router = public_core(state)
        .merge(desk_public(state))
        .merge(social_public(state))
        .merge(call_public(state))
        .merge(meet_public(state))
        .merge(chat_public(state))
        .merge(reach_public(state))
        .merge(books::public(state))
        .merge(commerce_public(state))
        .merge(host::public(state))
        .merge(flow_public(state))
        .merge(connect_public(state))
        .merge(core_integrations_public(state))
        .merge(merge_public(state))
        // The integration workers' webhook receivers (no module id: always).
        .merge(integrations::public(state));
    #[cfg(feature = "conformance")]
    let router = router
        .merge(merge_internal_conformance(state))
        .merge(panel_internal_conformance(state));
    let router = if mounts("docs") || mounts("sheets") {
        router.merge(crate::collab::public(state))
    } else {
        router
    };
    if mounts("mail") {
        router
            .nest(
                "/internal/outbound",
                weldsuite_mail::internal_outbound_router(mail_state(state)),
            )
            // Haraka's `RCPT TO` check (MAIL-010): the master registry,
            // WeldReach's reply addresses and the DMARC report address,
            // behind `MAIL_INBOUND_SECRET`.
            .nest(
                "/internal/mail-inbound",
                weldsuite_mail_inbound::rcpt::router_with(
                    state.workspaces.master().clone(),
                    state.mail_inbound_secret.as_deref().map(str::to_owned),
                    extra_recipients(state),
                ),
            )
    } else {
        router
    }
}

/// The addresses the RCPT check takes beyond the registry: the DMARC report
/// address (`MAIL_DMARC_REPORTS_ADDRESS`, ADR MAIL-015), which `weldsuite
/// consume` files instead of delivering, and WeldReach's replies.
fn extra_recipients(state: &AppState) -> Option<weldsuite_mail_inbound::rcpt::ExtraRecipients> {
    let read = |name: &str| std::env::var(name).ok();
    let dmarc = mail_domains::dmarc_reports_address(&read);
    let reach = reach_recipients(state);
    if dmarc.is_none() {
        return reach;
    }
    Some(Arc::new(move |address: String| {
        let accept = dmarc
            .as_deref()
            .is_some_and(|ours| address.trim().eq_ignore_ascii_case(ours));
        let reach = reach.clone();
        Box::pin(async move {
            if accept {
                return Ok(true);
            }
            match reach {
                Some(reach) => reach(address).await,
                None => Ok(false),
            }
        })
    }))
}

/// WeldReach's `reply+<token>@REACH_INBOUND_DOMAIN` for the RCPT check:
/// accepted while master `reach_routes` has an active route for the token,
/// so Haraka takes the replies `weldsuite consume` hands to WeldReach.
fn reach_recipients(state: &AppState) -> Option<weldsuite_mail_inbound::rcpt::ExtraRecipients> {
    let domain = std::env::var("REACH_INBOUND_DOMAIN")
        .ok()
        .filter(|d| !d.trim().is_empty() && mounts("reach"))?;
    let master = state.workspaces.master().clone();
    Some(Arc::new(move |address: String| {
        let master = master.clone();
        let domain = domain.clone();
        Box::pin(async move {
            weldsuite_reach::inbound::accepts_recipient(&master, &domain, &address)
                .await
                .map_err(|error| error.to_string())
        })
    }))
}

fn public_core(state: &AppState) -> Router<AppState> {
    if mounts("core") {
        let apps = core_apps_state(state);
        weldsuite_core_files::storage_public_router(core_files_state(state))
            .nest(
                "/api/cli-auth",
                weldsuite_core_apps::cli_auth_public(apps.clone()),
            )
            .nest(
                "/public/user-apps",
                weldsuite_core_apps::public_user_apps(apps),
            )
            // What an invitation link shows before the invitee signs in.
            .nest(
                "/public/invitations",
                weldsuite_core_team::invitations_public(core_team_state(state)),
            )
            .merge(sign_in_public(state))
            .merge(mollie_public(state))
    } else {
        Router::new()
    }
}

/// Mollie's webhook (`/api/webhooks/mollie`) and the pay links
/// (`/public/billing/pay/:token`), ahead of the session. With plan billing
/// on (ADR BILL-014) one webhook settles plan payments and credit top-ups
/// alike; with only the top-up, the top-up's own.
fn mollie_public(state: &AppState) -> Router<AppState> {
    match crate::billing::billing_state(state) {
        Some(billing) => crate::billing::webhook(state, billing.clone())
            .merge(weldsuite_core_billing::public_router(billing)),
        None => credit_top_up_public(state),
    }
}

/// Whether the credit top-up is configured (`MOLLIE_API_KEY`).
pub(crate) fn credit_top_up_configured(state: &AppState) -> bool {
    credit_top_up(state).is_some()
}

/// `/api/sign-in`: the backend of the platform's own sign-in screens on an
/// OIDC provider (`OIDC_SIGN_IN=platform`, ADR SEC-016). Nobody calling it
/// is signed in. Not mounted otherwise: Global signs in on Clerk.
fn sign_in_public(state: &AppState) -> Router<AppState> {
    match &state.sign_in {
        Some(sign_in) => Router::new().nest(
            "/api/sign-in",
            weldsuite_core_signin::router(sign_in.clone()),
        ),
        None => Router::new(),
    }
}

/// The core files state, shared by the authenticated and the public routes.
fn core_files_state(state: &AppState) -> weldsuite_core_files::CoreFilesState {
    weldsuite_core_files::CoreFilesState {
        events: state.infra.events.clone(),
        files: file_stores(state),
        public_files_url: state.files_public_url.clone(),
        storage: weldsuite_core_files::StorageState {
            cache: Some(upload_token_cache(state)),
            verifier: Some(Arc::clone(&state.verifier)),
            signing_key: state.storage_signing_key.clone(),
            environment: Arc::from(state.environment.as_str()),
            jobs: Some(Arc::clone(&state.infra.jobs)),
            serve_public_objects: state.files_public_via_server,
        },
        // Search query understanding and the reindex (ADR AI-012), metered
        // on the master database's wallet; conformance builds take the
        // test's.
        ai: state.ai.clone(),
        master: (!cfg!(feature = "conformance")).then(|| state.workspaces.master().clone()),
    }
}

/// Where upload tokens live: Valkey, or without it one in-process cache for
/// the whole process (enough for a single replica), shared by the route that
/// mints a token and the one that redeems it.
fn upload_token_cache(state: &AppState) -> Arc<dyn DynCache> {
    static LOCAL: OnceLock<Arc<dyn DynCache>> = OnceLock::new();
    state.infra.cache.clone().unwrap_or_else(|| {
        Arc::clone(LOCAL.get_or_init(|| {
            tracing::warn!("VALKEY_URL is not set: upload tokens live in this process only");
            Arc::new(MemoryCache::new())
        }))
    })
}

/// A workspace's tenant database for jobs, which run outside any request.
fn tenant_databases(state: &AppState) -> weldsuite_core_files::TenantDatabases {
    let workspaces = Arc::clone(&state.workspaces);
    Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map(|tenant| tenant.db)
                .map_err(|error| error.to_string())
        })
    })
}

/// WeldSign's handle on the app: databases, files, mail, cache, flags, jobs.
pub(crate) fn sign_state(state: &AppState) -> weldsuite_sign::SignState {
    weldsuite_sign::SignState {
        events: state.infra.events.clone(),
        session_secret: state.sign_session_secret.clone(),
        files: file_stores(state),
        master: Some(state.workspaces.master().clone()),
        mail: state.infra.mail.clone(),
        cache: state.infra.cache.clone(),
        flags: Arc::clone(&state.infra.flags),
        jobs: Some(Arc::clone(&state.infra.jobs)),
        portal_url: state.sign_portal_url.clone(),
        environment: Some(Arc::from(state.environment.as_str())),
        app_url: state.public_app_url.clone(),
        eidas: state.sign_eidas.clone(),
    }
}

/// WeldSign's signer portal at `/public/sign-portal` (ADR FE-017): outside
/// the member pipeline, behind the portal's key; served with the sign
/// module. Conformance builds take the test's databases, KV namespace and
/// Workflow binding from its context.
pub(crate) fn sign_portal(state: &AppState) -> Router<AppState> {
    if !mounts("sign") {
        return Router::new();
    }
    let portal = weldsuite_sign::PortalState::new(
        sign_state(state),
        Some(Arc::clone(&state.workspaces)),
        state.sign_portal_secret.clone(),
    );
    let router = weldsuite_sign::portal_router(portal);
    #[cfg(feature = "conformance")]
    let router = router.layer(axum::middleware::from_fn_with_state(
        Arc::clone(&state.conformance_pools),
        crate::conformance_portal::context,
    ));
    router
}

/// WeldBoard's link previews: public addresses only, each redirect checked
/// by the route (`weldsuite_board::PublicLinks`). Without one, a link card
/// shows just its address.
fn board_links() -> Option<weldsuite_ports::OutboundHttp> {
    match weldsuite_board::PublicLinks::new() {
        Ok(links) => Some(links.outbound()),
        Err(error) => {
            tracing::error!(%error, "board: the link preview client failed to build");
            None
        }
    }
}

/// The private bucket and the legacy public one, when object storage is
/// configured.
fn file_stores(state: &AppState) -> Option<weldsuite_ports::FileStores> {
    state
        .infra
        .files
        .clone()
        .map(|private| weldsuite_ports::FileStores {
            private,
            public: state.infra.public_files.clone(),
        })
}

/// The team and settings routes of the core platform
/// (`weldsuite-core-team`), each at its app-api prefix.
///
/// Mounted wherever core is marked ported (`RUST_PORTED_MODULES` in
/// `packages/core/api-modules`), which needs every core suite to pass with
/// every route covered; conformance builds always mount it.
fn core_team(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("core") {
        return router;
    }
    let team = core_team_state(state);
    let gate = &state.permissions;
    let router = router
        .nest(
            "/team-members",
            weldsuite_core_team::team_members(team.clone(), gate),
        )
        .nest("/roles", weldsuite_core_team::roles(team.clone(), gate))
        .nest("/my-role", weldsuite_core_team::my_role(team.clone(), gate))
        .nest(
            "/member-limits",
            weldsuite_core_team::member_limits(team.clone(), gate),
        )
        .nest(
            "/prepaid-seats",
            weldsuite_core_team::prepaid_seats(team.clone(), gate),
        )
        .nest(
            "/workspace-settings",
            weldsuite_core_team::workspace_settings(team.clone(), gate),
        )
        .nest(
            "/legal-entities",
            weldsuite_core_team::legal_entities(team.clone(), gate),
        )
        .nest(
            "/settings/profile",
            weldsuite_core_team::settings_profile(team.clone(), gate),
        )
        .nest(
            "/user-preferences",
            weldsuite_core_team::user_preferences(team.clone(), gate),
        )
        .nest(
            "/notification-preferences",
            weldsuite_core_team::notification_preferences(team.clone(), gate),
        )
        .nest(
            "/push-tokens",
            weldsuite_core_team::push_tokens(team.clone(), gate),
        )
        .nest(
            "/app-catalog",
            weldsuite_core_team::app_catalog(team.clone(), gate),
        );
    if state.workspace_header.is_some() {
        // Membership mode: listed before a workspace is named (`account`).
        router
    } else {
        router.nest("/workspaces", weldsuite_core_team::workspaces(team, gate))
    }
}

/// The smaller core platform route groups (`weldsuite-core-platform`), each
/// at its app-api prefix: notifications, audit logs and their streams, API
/// keys, the dashboard, credits, support, feature requests, SSO, auth
/// sessions and the app store (P4, sub-phases 4b/4d).
///
/// Mounted with core, like [`core_team`].
fn core_platform(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("core") {
        return router;
    }
    let platform = core_platform_state(state);
    let gate = &state.permissions;
    // `/api/ai-settings` (Rust only): only an install with an AI provider has
    // anything to configure; without one the path is a 404.
    let router = if platform.ai.is_some() {
        router.nest(
            "/ai-settings",
            weldsuite_core_platform::ai_settings(platform.clone(), gate),
        )
    } else {
        router
    };
    router
        // Rust only (ADR OPS-026); enforced on the EU edition, informational
        // elsewhere (the platform shows the page on the EU edition only).
        .nest(
            "/outside-eu-services",
            weldsuite_core_platform::outside_eu(platform.clone(), gate),
        )
        .nest(
            "/notifications",
            weldsuite_core_platform::notifications(platform.clone(), gate),
        )
        .nest(
            "/audit-logs",
            weldsuite_core_platform::audit_logs(platform.clone(), gate),
        )
        .nest(
            "/audit-log-streams",
            weldsuite_core_platform::audit_log_streams(platform.clone(), gate),
        )
        .nest(
            "/api-keys",
            weldsuite_core_platform::api_keys(platform.clone(), gate),
        )
        .nest(
            "/workspace-api-keys",
            weldsuite_core_platform::workspace_api_keys(platform.clone(), gate),
        )
        .nest(
            "/dashboard",
            weldsuite_core_platform::dashboard(platform.clone(), gate),
        )
        .nest(
            "/credits",
            weldsuite_core_platform::credits(platform.clone(), gate),
        )
        .nest(
            "/support",
            weldsuite_core_platform::support(platform.clone(), gate),
        )
        .nest(
            "/feature-requests",
            weldsuite_core_platform::feature_requests(platform.clone(), gate),
        )
        .nest("/sso", weldsuite_core_platform::sso(platform.clone(), gate))
        .nest(
            "/auth-sessions",
            weldsuite_core_platform::auth_sessions(platform.clone(), gate),
        )
        .nest(
            "/appstore",
            weldsuite_core_platform::appstore(platform, gate),
        )
}

/// The core platform routes' handle on the app.
fn core_platform_state(state: &AppState) -> weldsuite_core_platform::CorePlatformState {
    weldsuite_core_platform::CorePlatformState {
        events: state.infra.events.clone(),
        realtime: state.infra.realtime.clone(),
        cache: state.infra.cache.clone(),
        master: state.workspaces.master().clone(),
        // Zitadel when configured; conformance builds take the test's per
        // request.
        identity: state.infra.identity.clone(),
        audit_streams: audit_stream_gateway(),
        top_up: credit_top_up(state),
        ai: state.ai.clone(),
        mail: state.infra.mail.clone(),
        // WeldID's SSO connections (`IDENTITY_PROVIDER=weldid`); never in
        // conformance builds, whose tests are Global's.
        sso: if cfg!(feature = "conformance") {
            None
        } else {
            state.infra.sso.clone()
        },
    }
}

/// Buying credits through Mollie (`MOLLIE_API_KEY`; the `credit-top-up`
/// edition feature, ADR OPS-012), made once per process: Mollie over the
/// shared client, pending checkouts in Valkey (or this process without it),
/// VAT on top and a WeldBooks invoice when plan billing is on.
/// `None` without the key, and in conformance builds, whose tests are
/// Global's (Stripe through billing-worker).
fn credit_top_up(state: &AppState) -> Option<Arc<weldsuite_core_platform::TopUp>> {
    static TOP_UP: OnceLock<Option<Arc<weldsuite_core_platform::TopUp>>> = OnceLock::new();
    if cfg!(feature = "conformance") {
        return None;
    }
    TOP_UP
        .get_or_init(|| {
            match weldsuite_core_platform::TopUpSettings::from_lookup(&|name| {
                std::env::var(name).ok()
            }) {
                Ok(Some(settings)) => {
                    let top_up = weldsuite_core_platform::TopUp::new(
                        &settings,
                        shared_outbound(),
                        Some(upload_token_cache(state)),
                    );
                    // With plan billing on Mollie (ADR BILL-014) a package's
                    // price is before VAT and a paid top-up is invoiced.
                    Some(Arc::new(match crate::billing::billing_state(state) {
                        Some(billing) => {
                            top_up.with_billing(crate::billing::top_up_billing(billing))
                        }
                        None => top_up,
                    }))
                }
                Ok(None) => None,
                // `serve` refuses to start on it (`crate::edition`).
                Err(problem) => {
                    tracing::error!(problem, "credits: no top-up");
                    None
                }
            }
        })
        .clone()
}

/// Mollie's webhook (`/api/webhooks/mollie`), ahead of the session, when the
/// top-up is configured.
fn credit_top_up_public(state: &AppState) -> Router<AppState> {
    let platform = core_platform_state(state);
    if platform.top_up.is_none() {
        return Router::new();
    }
    weldsuite_core_platform::top_up_webhooks(platform)
}

/// Audit log stream delivery for `/api/audit-log-streams`: the URL rules and
/// the test event, over `weldsuite_subscribers::audit_streams`, which
/// `weldsuite consume` delivers the streams with.
struct AuditStreamDelivery {
    /// `WEBHOOK_ALLOW_PRIVATE_NETWORKS`, as `weldsuite consume` reads it:
    /// private addresses are refused unless it is set.
    allow_private: bool,
    /// The process's own client; `None` when it could not be built.
    sender: Option<weldsuite_subscribers::AuditStreamSender>,
}

impl weldsuite_core_platform::AuditStreamGateway for AuditStreamDelivery {
    fn check_url(&self, raw: &str) -> Result<String, String> {
        weldsuite_subscribers::safe_url::check_url(raw, self.allow_private)
            .map(String::from)
            .map_err(str::to_owned)
    }

    fn send_test<'a>(
        &'a self,
        test: weldsuite_core_platform::AuditStreamTest<'a>,
    ) -> weldsuite_ports::BoxFuture<'a, weldsuite_core_platform::AuditStreamTestResult> {
        use weldsuite_core_platform::AuditStreamTestResult;
        Box::pin(async move {
            // The request's outbound HTTP (conformance builds: the test's
            // fetch stub), else the process's client.
            let sender = test
                .http
                .clone()
                .map(weldsuite_subscribers::AuditStreamSender::over)
                .or_else(|| self.sender.clone());
            let Some(sender) = sender else {
                return AuditStreamTestResult {
                    ok: false,
                    status: None,
                    error: Some("Request failed".to_owned()),
                    duration_ms: 0,
                };
            };
            let sent = sender
                .send_test(
                    &weldsuite_subscribers::AuditStreamDestination {
                        kind: test.kind,
                        url: test.url,
                        settings: test.settings,
                    },
                    test.token_encrypted,
                    test.keyring,
                    Some(test.workspace_id),
                    time::OffsetDateTime::now_utc(),
                )
                .await;
            AuditStreamTestResult {
                ok: sent.ok,
                status: sent.status,
                error: sent.error,
                duration_ms: sent.duration_ms,
            }
        })
    }
}

/// The one [`AuditStreamDelivery`] of the process.
fn audit_stream_gateway() -> Arc<dyn weldsuite_core_platform::AuditStreamGateway> {
    static GATEWAY: OnceLock<Arc<AuditStreamDelivery>> = OnceLock::new();
    let gateway = GATEWAY.get_or_init(|| {
        let allow_private =
            std::env::var("WEBHOOK_ALLOW_PRIVATE_NETWORKS").is_ok_and(|value| value == "true");
        let sender = weldsuite_subscribers::AuditStreamSender::new(allow_private)
            .inspect_err(|error| {
                tracing::error!(%error, "core: the audit log stream HTTP client could not be built");
            })
            .ok();
        Arc::new(AuditStreamDelivery {
            allow_private,
            sender,
        })
    });
    Arc::clone(gateway) as Arc<dyn weldsuite_core_platform::AuditStreamGateway>
}

/// The routes that need a session but no workspace (app-api mounts them
/// above its `/api/*` guard): `/api/account`, `/api/invitations`. Relative
/// to `/api`; the server puts only the session layer in front of them.
///
/// Mounted with core, like [`core_team`].
pub(crate) fn account(state: &AppState) -> Router<AppState> {
    let router = onboarding(state);
    // WeldMail's mailbox directory reads every workspace the user belongs to.
    let router = if mounts("mail") {
        router.merge(weldsuite_mail::mailboxes_router(mail_state(state)))
    } else {
        router
    };
    if !mounts("core") {
        return router;
    }
    let team = core_team_state(state);
    let router = router
        .nest(
            "/partner",
            weldsuite_core_onboarding::partner_router(state.workspaces.master().clone()),
        )
        .nest("/account", weldsuite_core_team::account(team.clone()))
        .nest(
            "/invitations",
            weldsuite_core_team::invitations(team.clone()),
        )
        .nest(
            "/auth-desktop",
            weldsuite_core_apps::auth_desktop(core_apps_state(state)),
        );
    if let Some(membership) = &state.workspace_header {
        // Membership mode: the workspace list comes before a workspace is
        // named, and names each by `workspaces.id` (`core_team` leaves it out).
        // The workspace step of an MCP client's sign-in reads the same list
        // (the platform's `/auth/mcp-workspace` page).
        router
            .nest(
                "/workspaces",
                weldsuite_core_team::workspace_directory(team),
            )
            .nest(
                "/mcp/workspace-selections",
                weldsuite_mcp::selection_router(weldsuite_mcp::SelectionState {
                    selections: state.infra.workspace_selections.clone(),
                    membership: Some(membership.clone()),
                }),
            )
    } else {
        router
    }
}

/// `/api/onboarding` (`weldsuite-core-onboarding`, P4 4a): signup and the
/// first workspace. Served in conformance builds, and wherever workspaces
/// can be provisioned (`TENANT_SHARDS` set), which is what signing up on
/// the Kubernetes editions needs; the provisioning job is registered there.
fn onboarding(state: &AppState) -> Router<AppState> {
    let provisioner = state.infra.provisioner.clone();
    if !cfg!(feature = "conformance") && provisioner.is_none() {
        return Router::new();
    }
    let tenants = onboarding_tenants(state);
    let workspace_service = if let (Some(identity), Some(provisioner)) =
        (&state.infra.identity, &provisioner)
    {
        state
            .infra
            .job_registry
            .register(weldsuite_core_onboarding::ProvisionJob::new(
                state.workspaces.master().clone(),
                Arc::clone(provisioner),
                Arc::clone(&tenants),
                Some(Arc::clone(identity)),
            ));
        Some(Arc::new(weldsuite_core_onboarding::WorkspaceService::new(
            state.workspaces.master().clone(),
            Arc::clone(identity),
            Arc::clone(&state.infra.jobs),
            state.infra.cache.clone(),
        )))
    } else {
        if provisioner.is_some() {
            tracing::warn!(
                "TENANT_SHARDS is set but no identity provider is (ZITADEL_API_URL, or IDENTITY_PROVIDER=weldid): signup cannot create workspaces"
            );
        }
        None
    };
    let onboarding = weldsuite_core_onboarding::OnboardingState {
        events: state.infra.events.clone(),
        master: state.workspaces.master().clone(),
        tenants,
        identity: state.infra.identity.clone(),
        mail: state.infra.mail.clone(),
        workspace_service,
        // As the worker with its BOARD_API binding: ported, and its rooms
        // configured (in conformance builds the test's own bindings decide).
        board_offered: !cfg!(feature = "conformance")
            && mounts("board")
            && crate::collab::rooms(state).is_some(),
    };
    Router::new().nest("/onboarding", weldsuite_core_onboarding::router(onboarding))
}

/// A workspace's tenant database for onboarding's job and `/finalize`,
/// which run outside the tenant layer.
fn onboarding_tenants(state: &AppState) -> weldsuite_core_onboarding::TenantDatabases {
    let workspaces = Arc::clone(&state.workspaces);
    Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map(|tenant| tenant.db)
                .map_err(|error| error.to_string())
        })
    })
}

/// WeldApps (`weldsuite-core-apps`): `/api/user-apps` and the CLI login's
/// approval, behind the session and workspace layers.
///
/// Mounted with core, like [`core_team`].
fn core_apps(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("core") {
        return router;
    }
    let apps = core_apps_state(state);
    router
        .nest(
            "/user-apps",
            weldsuite_core_apps::user_apps(apps.clone(), &state.permissions),
        )
        .nest("/cli-auth", weldsuite_core_apps::cli_auth_approve(apps))
}

/// What the WeldApps routers share in the process: the outbound HTTP client,
/// the env settings they read (`EXTERNAL_API_URL`, the bundle signing secret,
/// …) and the app gateway's token cache.
type AppsShared = (
    std::sync::Arc<dyn weldsuite_core_apps::HttpTransport>,
    std::sync::Arc<std::collections::HashMap<String, String>>,
    std::sync::Arc<weldsuite_core_apps::GatewayTokens>,
);

fn apps_shared() -> &'static AppsShared {
    static SHARED: std::sync::OnceLock<AppsShared> = std::sync::OnceLock::new();
    SHARED.get_or_init(|| {
        (
            std::sync::Arc::new(weldsuite_core_apps::ReqwestTransport::new()),
            std::sync::Arc::new(weldsuite_core_apps::CoreAppsState::env_from_process()),
            std::sync::Arc::default(),
        )
    })
}

/// The env settings of the WeldApps routes, for the server's bundle-host
/// guard.
pub(crate) fn apps_env() -> std::sync::Arc<std::collections::HashMap<String, String>> {
    std::sync::Arc::clone(&apps_shared().1)
}

fn core_apps_state(state: &AppState) -> weldsuite_core_apps::CoreAppsState {
    let (http, env, gateway_tokens) = apps_shared();
    weldsuite_core_apps::CoreAppsState {
        events: state.infra.events.clone(),
        master: state.workspaces.master().clone(),
        workspaces: std::sync::Arc::clone(&state.workspaces),
        cache: state.infra.cache.clone(),
        files: file_stores(state),
        // Zitadel when configured; conformance builds take the test's per
        // request.
        identity: state.infra.identity.clone(),
        http: std::sync::Arc::clone(http),
        env: std::sync::Arc::clone(env),
        gateway_tokens: std::sync::Arc::clone(gateway_tokens),
    }
}

fn core_team_state(state: &AppState) -> weldsuite_core_team::CoreTeamState {
    weldsuite_core_team::CoreTeamState {
        events: state.infra.events.clone(),
        realtime: state.infra.realtime.clone(),
        cache: state.infra.cache.clone(),
        files: state
            .infra
            .files
            .clone()
            .map(|private| weldsuite_ports::FileStores {
                private,
                public: state.infra.public_files.clone(),
            }),
        master: state.workspaces.master().clone(),
        workspaces: std::sync::Arc::clone(&state.workspaces),
        // Zitadel when configured; conformance builds take the test's per
        // request.
        identity: state.infra.identity.clone(),
        // A plan's member limit only where plans can be bought (Mollie);
        // conformance builds compare with Global, where they always can.
        plan_seat_limits: cfg!(feature = "conformance") || state.edition.plan_billing,
    }
}

/// Whether to serve a module: it is marked ported (`ApiModule.rust`, WP
/// 1.10). Conformance builds serve every module with a crate, so a port is
/// checked against its TypeScript tests before it is marked.
pub(crate) fn mounts(module: &str) -> bool {
    cfg!(feature = "conformance")
        || weldsuite_catalogs::api_modules()
            .iter()
            .any(|m| m.id == module && m.rust)
}

/// WeldChat (`weldsuite-chat`): chat-api's object routes, each at its own
/// prefix, once the module is marked ported (always in conformance builds).
fn chat(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !mounts("chat") {
        return router;
    }
    let chat = chat_state(state);
    // The pin auto-expiry runs where the jobs adapter calls it.
    state
        .infra
        .job_registry
        .register(weldsuite_chat::UnpinExpiredMessageJob {
            tenants: chat_tenants(state),
            realtime: state.infra.realtime.clone(),
        });
    // A DM call nobody answered ends as missed once its ring times out.
    if let Some(video) = chat.video.clone() {
        state
            .infra
            .job_registry
            .register(weldsuite_chat::CallRingTimeoutJob {
                tenants: chat_tenants(state),
                video,
                cache: chat.cache.clone(),
                realtime: state.infra.realtime.clone(),
                notifier: weldsuite_notifications::Notifier {
                    realtime: state.infra.realtime.clone(),
                    presence: chat.presence.clone(),
                    mail: None,
                    http: chat.http.clone(),
                    apns: weldsuite_notifications::ApnsConfig::from_values(
                        chat.env.get("APNS_KEY_ID").map(String::as_str),
                        chat.env.get("APNS_TEAM_ID").map(String::as_str),
                        chat.env.get("APNS_PRIVATE_KEY").map(String::as_str),
                    ),
                },
            });
    }
    let gate = &state.permissions;
    router
        .nest("/chat-calls", weldsuite_chat::calls(chat.clone(), gate))
        .nest(
            "/channel-members",
            weldsuite_chat::channel_members(chat.clone(), gate),
        )
        .nest("/channels", weldsuite_chat::channels(chat.clone(), gate))
        .nest(
            "/chat-activity",
            weldsuite_chat::activity(chat.clone(), gate),
        )
        .nest("/chat-clips", weldsuite_chat::clips(chat.clone(), gate))
        .nest(
            "/chat-directories",
            weldsuite_chat::directories(chat.clone(), gate),
        )
        .nest("/chat-dm", weldsuite_chat::dm(chat.clone(), gate))
        .nest("/chat-search", weldsuite_chat::search(chat.clone(), gate))
        .nest(
            "/chat-messages",
            weldsuite_chat::messages(chat.clone(), gate),
        )
        .nest(
            "/chat-entity-channels",
            weldsuite_chat::record_chats(chat.clone(), gate),
        )
        .nest(
            "/chat-bookmarks",
            weldsuite_chat::bookmarks(chat.clone(), gate),
        )
        .nest("/chat-drafts", weldsuite_chat::drafts(chat.clone(), gate))
        .nest(
            "/chat-sections",
            weldsuite_chat::sections(chat.clone(), gate),
        )
        .nest("/chat-status", weldsuite_chat::status(chat, gate))
}

/// Live presence (`RealtimePublisher#getPresence`): the realtime gateway's
/// state in Valkey, which every pod writes, so a socket on any pod counts;
/// a workspace named by either id is read from its hub, as
/// `/internal/presence` does. None without Valkey (no gateway, nobody is
/// connected), and none in conformance builds: those read the test's
/// `REALTIME` binding through the request, and a worker without the binding
/// reads nobody.
fn live_presence(state: &AppState) -> Option<weldsuite_ports::PresenceReader> {
    if cfg!(feature = "conformance") {
        return None;
    }
    let realtime = state.infra.realtime.clone()?;
    let directory = Arc::new(weldsuite_realtime::DbDirectory::new(Arc::clone(
        &state.workspaces,
    )));
    Some(weldsuite_realtime::GatewayPresence::new(realtime, directory).reader())
}

/// WeldChat's handle on the app: events, realtime, files, jobs, its env.
fn chat_state(state: &AppState) -> weldsuite_chat::ChatState {
    static ENV: std::sync::OnceLock<Arc<std::collections::HashMap<String, String>>> =
        std::sync::OnceLock::new();
    let env = ENV.get_or_init(|| {
        let names = [
            "R2_PUBLIC_URL",
            "PUBLIC_APP_URL",
            "CALL_RING_SECRET",
            "APNS_KEY_ID",
            "APNS_TEAM_ID",
            "APNS_PRIVATE_KEY",
        ];
        Arc::new(
            names
                .iter()
                .filter_map(|name| {
                    std::env::var(name)
                        .ok()
                        .map(|value| ((*name).to_owned(), value))
                })
                .collect(),
        )
    });
    weldsuite_chat::ChatState {
        events: state.infra.events.clone(),
        realtime: state.infra.realtime.clone(),
        // Conformance: the test's KV through the request only, as a worker
        // without the binding has no rate limit or call bookkeeping.
        cache: if cfg!(feature = "conformance") {
            None
        } else {
            state.infra.cache.clone()
        },
        // Conformance: the test's STORAGE bucket through the request only.
        files: if cfg!(feature = "conformance") {
            None
        } else {
            file_stores(state)
        },
        jobs: Some(Arc::clone(&state.infra.jobs)),
        unpin_jobs: !cfg!(feature = "conformance"),
        // Expo and APNs push. Conformance builds take the test's bridge per
        // request instead.
        http: (!cfg!(feature = "conformance"))
            .then(|| {
                weldsuite_adapters_oss::ReqwestOutbound::new(std::time::Duration::from_secs(15))
                    .ok()
            })
            .flatten()
            .map(|client| weldsuite_ports::OutboundHttp(Arc::new(client))),
        presence: live_presence(state),
        env: Arc::clone(env),
        video: video_rooms(),
        leave_meetings: mounts("meet").then(|| meeting_sessions_leaver(state)),
        // The worker's tests mock the ring timeout.
        ring_jobs: !cfg!(feature = "conformance"),
        tenants: Some(chat_tenants(state)),
    }
}

/// WeldMeet's half of "one live call at a time" for WeldChat's calls: the
/// user's other meeting sessions are left with the call request's provider
/// and cache.
fn meeting_sessions_leaver(state: &AppState) -> weldsuite_chat::MeetingSessionsLeaver {
    let meet = meet_state(state);
    Arc::new(move |leave: weldsuite_chat::LeaveMeetings| {
        let meet = meet.clone();
        Box::pin(async move {
            weldsuite_meet::leave_meeting_sessions(
                &meet,
                leave.video,
                leave.cache,
                &leave.db,
                &leave.org_id,
                &leave.user_id,
                leave.triggered_at,
            )
            .await;
        })
    })
}

/// `/public/chat-calls`, ahead of the session (the ring token is the
/// credential). Conformance builds open the test's tenant database.
fn chat_public(state: &AppState) -> Router<AppState> {
    if !mounts("chat") {
        return Router::new();
    }
    let router = Router::new().nest(
        "/public/chat-calls",
        weldsuite_chat::public_calls(chat_state(state)),
    );
    #[cfg(feature = "conformance")]
    let router = router.route_layer(axum::middleware::from_fn_with_state(
        Arc::clone(&state.conformance_pools),
        crate::conformance::meet_public,
    ));
    router
}

/// Another workspace's tenant database and its suspension, for WeldMail's
/// mailbox directory (`/api/mailboxes`).
fn mail_workspace_tenants(state: &AppState) -> weldsuite_mail::WorkspaceTenants {
    let workspaces = Arc::clone(&state.workspaces);
    Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map(|tenant| (tenant.db, tenant.suspended))
                .map_err(|error| error.to_string())
        })
    })
}

/// A workspace's tenant database for WeldMail's scheduled-send job.
fn mail_tenants(state: &AppState) -> weldsuite_mail::scheduled::TenantDatabases {
    let workspaces = Arc::clone(&state.workspaces);
    Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map(|tenant| tenant.db)
                .map_err(|error| error.to_string())
        })
    })
}

/// A workspace's tenant database for WeldChat's jobs.
fn chat_tenants(state: &AppState) -> weldsuite_chat::TenantDatabases {
    let workspaces = Arc::clone(&state.workspaces);
    Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map(|tenant| tenant.db)
                .map_err(|error| error.to_string())
        })
    })
}

/// The public API (`/v1`, external-api), on this host beside `/api`: its own
/// authentication (`wsk_` keys, `wsat_` app tokens), licence gate and rate
/// limit instead of the session pipeline, and CORS for any origin (Hono's
/// `cors()`). Each object group is mounted where its module is
/// (`weldsuite_external_api::router`). Conformance builds take the key's
/// session from the test's context instead, and run the licence gate as the
/// worker's harness does.
pub(crate) fn external_api(state: &AppState) -> Router {
    let external = external_api_state(state);
    let api = weldsuite_external_api::router::<()>(external.clone(), &mounts);
    #[cfg(not(feature = "conformance"))]
    let api = api
        .layer(axum::middleware::from_fn_with_state(
            external.clone(),
            weldsuite_external_api::rate_limit,
        ))
        .layer(axum::middleware::from_fn(
            weldsuite_external_api::licence_gate,
        ))
        .layer(axum::middleware::from_fn_with_state(
            external,
            weldsuite_external_api::authenticate,
        ));
    #[cfg(feature = "conformance")]
    let api = {
        drop(external);
        api.layer(axum::middleware::from_fn(
            weldsuite_external_api::licence_gate,
        ))
        .layer(axum::middleware::from_fn_with_state(
            Arc::clone(&state.conformance_pools),
            crate::conformance::external_api,
        ))
    };
    Router::new().nest("/v1", api).layer(
        tower_http::cors::CorsLayer::new()
            .allow_origin(tower_http::cors::Any)
            .allow_methods([
                http::Method::GET,
                http::Method::HEAD,
                http::Method::PUT,
                http::Method::POST,
                http::Method::DELETE,
                http::Method::PATCH,
            ])
            .allow_headers(tower_http::cors::AllowHeaders::mirror_request()),
    )
}

/// The MCP server (mcp-server): `/mcp` on this host, its tools calling the
/// public API's `/v1` routes in process (`weldsuite_mcp`, design in
/// `rust/docs/mcp-server.md`), and the OAuth discovery documents. The bearer
/// token is checked by the server's session verifier; conformance builds take
/// the member's session from the test's context instead.
pub(crate) fn mcp(state: &AppState) -> Router {
    static ENV: OnceLock<Arc<std::collections::HashMap<String, String>>> = OnceLock::new();
    let v1 = weldsuite_external_api::router::<()>(external_api_state(state), &mounts);
    let env = Arc::clone(ENV.get_or_init(|| Arc::new(weldsuite_mcp::McpState::env_from_process())));
    let issuer = std::env::var("OIDC_ISSUER")
        .ok()
        .filter(|issuer| !issuer.is_empty())
        .or_else(|| {
            std::env::var("CLERK_PUBLISHABLE_KEY")
                .ok()
                .and_then(|key| weldsuite_mcp::auth::clerk_frontend_api_url(&key))
        });
    // `public_auth` is set exactly with `AUTH_PROVIDER=oidc`.
    let discovery =
        state
            .public_auth
            .as_deref()
            .map_or(weldsuite_mcp::auth::Discovery::Clerk, |public| {
                // Membership mode: no organization claim to ask scopes for.
                let header = public
                    .get("workspaceSource")
                    .and_then(serde_json::Value::as_str)
                    == Some("header");
                weldsuite_mcp::auth::Discovery::oidc(
                    public.get("audience").and_then(serde_json::Value::as_str),
                    if header {
                        ""
                    } else {
                        public
                            .get("orgClaim")
                            .and_then(serde_json::Value::as_str)
                            .unwrap_or_default()
                    },
                )
            });
    let auth = env.get("MCP_SERVER_URL").map(|server_url| {
        Arc::new(weldsuite_mcp::McpAuth {
            verifier: Arc::clone(&state.verifier),
            issuer,
            server_url: server_url.clone(),
            outbound: shared_outbound(),
            discovery,
            metadata: weldsuite_mcp::auth::IssuerMetadata::default(),
            // Membership mode: the token's `tenant` claim (chosen while
            // signing in) or the URL names the workspace, checked as the
            // platform's `X-Weld-Workspace` is.
            membership: state.workspace_header.clone(),
            sign_in_asks_workspace: state.workspace_header.is_some()
                && state.infra.workspace_selections.is_some(),
        })
    });
    // OpenAI's domain verification for the ChatGPT plugin directory, on the
    // MCP server's host (`OPENAI_APPS_CHALLENGE`; a 404 without it).
    let challenge = weldsuite_mcp::openai_apps_challenge_router(
        env.get("OPENAI_APPS_CHALLENGE").map(String::as_str),
    );
    let mcp_state = weldsuite_mcp::McpState::new(
        v1,
        state.workspaces.master().clone(),
        Arc::clone(&state.workspaces),
        state.infra.cache.clone(),
        auth.clone(),
        env,
    );
    let endpoint = weldsuite_mcp::router::<()>(mcp_state.clone());
    #[cfg(not(feature = "conformance"))]
    let endpoint = endpoint.layer(axum::middleware::from_fn_with_state(
        mcp_state,
        weldsuite_mcp::auth::authenticate,
    ));
    #[cfg(feature = "conformance")]
    let endpoint = {
        drop(mcp_state);
        endpoint.layer(axum::middleware::from_fn_with_state(
            Arc::clone(&state.conformance_pools),
            crate::conformance::mcp,
        ))
    };
    let router = match auth {
        Some(auth) => endpoint.merge(weldsuite_mcp::well_known_router(auth)),
        None => endpoint,
    };
    let router = router.merge(challenge);
    router.layer(
        tower_http::cors::CorsLayer::new()
            .allow_origin(tower_http::cors::Any)
            .allow_methods([
                http::Method::GET,
                http::Method::HEAD,
                http::Method::PUT,
                http::Method::POST,
                http::Method::DELETE,
                http::Method::PATCH,
            ])
            .allow_headers(tower_http::cors::AllowHeaders::mirror_request()),
    )
}

fn external_api_state(state: &AppState) -> weldsuite_external_api::ExternalApiState {
    static ENV: OnceLock<Arc<std::collections::HashMap<String, String>>> = OnceLock::new();
    static HTTP: OnceLock<Option<weldsuite_ports::OutboundHttp>> = OnceLock::new();
    weldsuite_external_api::ExternalApiState {
        events: state.infra.events.clone(),
        master: state.workspaces.master().clone(),
        workspaces: Arc::clone(&state.workspaces),
        cache: state.infra.cache.clone(),
        public_files: state.infra.public_files.clone(),
        // Conformance tests bring their own buckets (request extensions).
        files: if cfg!(feature = "conformance") {
            None
        } else {
            state.infra.files.clone()
        },
        realtime: state.infra.realtime.clone(),
        // The test env binds no HELPDESK_WORKFLOW: conformance builds pick locally.
        assignment: (!cfg!(feature = "conformance")).then(desk_assignment_router),
        // Conformance tests bring their own outbound bridge (a request extension).
        http: if cfg!(feature = "conformance") {
            None
        } else {
            HTTP.get_or_init(|| {
                weldsuite_adapters_oss::ReqwestOutbound::new(std::time::Duration::from_secs(30))
                    .ok()
                    .map(|client| weldsuite_ports::OutboundHttp(Arc::new(client)))
            })
            .clone()
        },
        env: Arc::clone(ENV.get_or_init(|| {
            Arc::new(weldsuite_external_api::ExternalApiState::env_from_process())
        })),
        // WeldMail's relay and ledgers, as `/api/mail-*` sends through them;
        // conformance tests bring their own (request extensions).
        mail: weldsuite_external_api::MailBindings {
            outbound: deployment_outbound(state),
            doh: Some(weldsuite_mail::send::reqwest_doh()),
        },
        // `/v1/panel` (ADR PANEL-013): WeldPanel's read API, run in process
        // where WeldPanel is served ([`panel_read_api`]).
        panel: panel_read_api(state),
    }
}

/// WeldPanel's read API (`/internal/panel/v1/:workspaceId/*`) for the
/// public API's `/v1/panel` and the MCP server's `weldpanel_*` tools, which
/// run the public API in process. On Global external-api reached panel-api
/// over a service binding; module crates don't depend on each other, so the
/// server hands the router over here: the platform's own read handlers
/// behind the allow-list, with WeldPanel's state and permission gate. Never
/// on the listener. `None` where WeldPanel is not served.
fn panel_read_api(state: &AppState) -> Option<Router> {
    mounts("panel")
        .then(|| weldsuite_panel::internal_v1_router(panel_state(state), &state.permissions))
}
