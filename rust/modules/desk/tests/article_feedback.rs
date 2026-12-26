//! `POST /api/articles/{id}/feedback`: a teammate's "Was this article
//! helpful?" answer, on the real tenant schema.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early.

use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt as _;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys as perm;
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_desk::DeskState;
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_mail_domain::outbound::OutboundBindings;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};

const WORKSPACE: &str = "org_article_feedback";
const USER: &str = "user_article_feedback";

/// A draft (the help center's own route refuses it), and a deleted article.
const FIXTURES: &str = "
delete from helpdesk_articles where id in ('art_feedback_draft', 'art_feedback_gone');
insert into helpdesk_articles (id, updated_at, deleted_at, title, slug, content, author_id, status, helpful_count, not_helpful_count)
values
    ('art_feedback_draft', '2026-01-02', null, 'Returns', 'returns-feedback', 'Text', 'user_article_feedback', 'draft', 3, null),
    ('art_feedback_gone', '2026-01-02', now(), 'Gone', 'gone-feedback', 'Text', 'user_article_feedback', 'published', 0, 0);
";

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

/// What the desk routes share, without the outside services: no realtime,
/// buckets, mail, workflow engine or push.
fn state() -> DeskState {
    DeskState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        realtime: None,
        files: None,
        cache: None,
        mail: None,
        workflow: Arc::new(weldsuite_desk_domain::workflow::Unavailable),
        http: None,
        push_http: None,
        outbound: OutboundBindings::default(),
        master: None,
        assignment: None,
        ai: None,
    }
}

/// `/api` with desk-api's routes behind the session, tenant and permission
/// layers, for a teammate who may read articles.
fn app(db: PgPool) -> Router {
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: [perm::ARTICLES_READ].map(str::to_owned).to_vec(),
        ..ResolvedPermissions::default()
    };
    Router::new()
        .nest("/api", weldsuite_desk::router(state(), &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some(WORKSPACE.to_owned()),
                    session_id: "sess_article_feedback".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_article_feedback".to_owned(),
                    clerk_org_id: Some(WORKSPACE.to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                request.extensions_mut().insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    USER.to_owned(),
                ));
                next.run(request)
            },
        ))
}

fn tenant() -> Option<PgPool> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return None;
    };
    Some(master_pool(&url, 2).expect("tenant pool"))
}

async fn call(app: &Router, method: &str, path: &str, body: Option<Value>) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("content-type", "application/json")
        .body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn an_answer_is_counted_on_the_article() {
    let Some(db) = tenant() else {
        return;
    };
    sqlx::raw_sql(FIXTURES)
        .execute(&db)
        .await
        .expect("fixtures");
    let app = app(db);
    let path = "/api/articles/art_feedback_draft";
    let feedback = "/api/articles/art_feedback_draft/feedback";
    let (_, before) = call(&app, "GET", path, None).await;

    let (status, yes) = call(&app, "POST", feedback, Some(json!({ "helpful": true }))).await;
    assert_eq!(status, StatusCode::OK, "{yes}");
    assert_eq!(
        yes["data"],
        json!({ "helpfulCount": 4, "notHelpfulCount": 0 })
    );
    let (_, no) = call(&app, "POST", feedback, Some(json!({ "helpful": false }))).await;
    assert_eq!(
        no["data"],
        json!({ "helpfulCount": 4, "notHelpfulCount": 1 })
    );

    // A reload shows it, and answering isn't an edit.
    let (_, after) = call(&app, "GET", path, None).await;
    assert_eq!(after["data"]["helpfulCount"], 4);
    assert_eq!(after["data"]["notHelpfulCount"], 1);
    assert_eq!(after["data"]["updatedAt"], before["data"]["updatedAt"]);

    let (status, _) = call(&app, "POST", feedback, Some(json!({ "helpful": "yes" }))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let gone = "/api/articles/art_feedback_gone/feedback";
    let (status, _) = call(&app, "POST", gone, Some(json!({ "helpful": true }))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
