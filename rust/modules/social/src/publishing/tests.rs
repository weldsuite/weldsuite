//! Connecting and publishing against stand-ins for the networks. Runs on the
//! real tenant schema when `WELDSUITE_TEST_TENANT_URL` is set and returns
//! early otherwise. The database is shared, so every post and account is
//! named by a fresh id.

use std::sync::Mutex;

use sea_orm::EntityTrait;
use serde_json::json;
use weldsuite_db::{orm, utc_timestamp};
use weldsuite_events::{EntityEventPublisher, EventContext, EventSource, TaskTracker};
use weldsuite_kit::generate_id;
use weldsuite_ports::{BoxFuture, DynOutboundHttp, PortError};
use weldsuite_schema::tenant::enums::{SocialAccountStatus, SocialPostStatus};
use weldsuite_schema::tenant::{social_accounts, social_posts};

use super::*;

type Answer = Box<dyn Fn(&HttpRequest) -> Option<HttpResponse> + Send + Sync>;

/// A network that answers from a function and keeps what it was sent.
struct Network {
    answer: Answer,
    seen: Mutex<Vec<HttpRequest>>,
}

impl DynOutboundHttp for Network {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        let answer = (self.answer)(&request);
        self.seen.lock().expect("seen").push(request);
        Box::pin(std::future::ready(
            answer.ok_or_else(|| PortError::backend("no answer")),
        ))
    }
}

impl Network {
    fn new(
        answer: impl Fn(&HttpRequest) -> Option<HttpResponse> + Send + Sync + 'static,
    ) -> Arc<Self> {
        Arc::new(Self {
            answer: Box::new(answer),
            seen: Mutex::default(),
        })
    }

    /// The bodies sent to addresses that contain `part`.
    fn bodies(&self, part: &str) -> Vec<String> {
        self.seen
            .lock()
            .expect("seen")
            .iter()
            .filter(|request| request.url.contains(part))
            .map(|request| {
                String::from_utf8_lossy(request.body.as_deref().unwrap_or_default()).into_owned()
            })
            .collect()
    }
}

fn ok(body: &Value) -> HttpResponse {
    HttpResponse::new(200, body.to_string().into_bytes())
}

struct Bench {
    db: PgPool,
    publishing: Publishing,
    network: Arc<Network>,
    events: EntityEventPublisher,
    ctx: EventContext,
}

async fn bench(network: Arc<Network>) -> Option<Bench> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return None;
    };
    let db = PgPool::connect(&url).await.expect("tenant database");
    let keys = || AppKeys {
        id: "app".to_owned(),
        secret: "secret".to_owned(),
    };
    Some(Bench {
        publishing: Publishing {
            keyring: Keyring {
                v1: None,
                v2: Some("33".repeat(32)),
            },
            public_url: "https://app.example.eu".to_owned(),
            app_url: "https://app.example.eu".to_owned(),
            state_secret: "state".to_owned(),
            meta: Some(keys()),
            linkedin: Some(keys()),
            http: OutboundHttp(network.clone()),
            media_http: OutboundHttp(network.clone()),
            master: db.clone(),
        },
        db,
        network,
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        ctx: EventContext::new("ws_test", "system", EventSource::System),
    })
}

impl Bench {
    /// A connected account, since four hours ago.
    async fn account(&self, platform: SocialPlatform) -> String {
        let found = Found {
            platform,
            id: generate_id("net"),
            name: "Shop".to_owned(),
            username: None,
            profile_url: None,
            avatar_url: None,
            tokens: Tokens {
                access: "token".to_owned(),
                refresh: None,
                expires_at: None,
            },
        };
        let (id, _) = connect::store(&self.db, &self.publishing.keyring, &found, "user_1")
            .await
            .expect("stored");
        let since = OffsetDateTime::now_utc() - Duration::hours(4);
        let metadata = json!({ "connectedAt": weldsuite_events::iso_timestamp(since) });
        social_accounts::Entity::update(social_accounts::ActiveModel {
            id: sea_orm::ActiveValue::Unchanged(id.clone()),
            metadata: sea_orm::ActiveValue::Set(Some(metadata)),
            ..Default::default()
        })
        .exec(&orm(&self.db))
        .await
        .expect("connected earlier");
        id
    }

    async fn post(
        &self,
        targets: &[&str],
        released: bool,
        ago: Duration,
        media: &[&str],
    ) -> String {
        use sea_orm::ActiveValue::Set;
        let id = generate_id("spo");
        let now = weldsuite_db::utc_now();
        let metadata = if released {
            json!({ "release": { "by": "user_1", "at": "2026-01-01T00:00:00.000Z" } })
        } else {
            json!({})
        };
        social_posts::Entity::insert(social_posts::ActiveModel {
            id: Set(id.clone()),
            created_at: Set(now),
            updated_at: Set(now),
            content: Set("Hello".to_owned()),
            target_account_ids: Set(json!(targets)),
            media_ids: Set(Some(json!(media))),
            status: Set(SocialPostStatus::Scheduled),
            scheduled_at: Set(Some(weldsuite_db::utc_timestamp(
                OffsetDateTime::now_utc() - ago,
            ))),
            metadata: Set(Some(metadata)),
            created_by_user_id: Set("user_1".to_owned()),
            ..Default::default()
        })
        .exec_without_returning(&orm(&self.db))
        .await
        .expect("post");
        id
    }

    /// Runs, and says when to look again.
    async fn run(&self) -> Option<OffsetDateTime> {
        sweep::Run {
            publishing: &self.publishing,
            db: &self.db,
            events: &self.events,
            ctx: &self.ctx,
        }
        .workspace(OffsetDateTime::now_utc())
        .await
        .expect("run")
        .0
    }

    async fn read(&self, id: &str) -> social_posts::Model {
        social_posts::Entity::find_by_id(id)
            .one(&orm(&self.db))
            .await
            .expect("read")
            .expect("post")
    }

    async fn account_row(&self, id: &str) -> social_accounts::Model {
        social_accounts::Entity::find_by_id(id)
            .one(&orm(&self.db))
            .await
            .expect("read")
            .expect("account")
    }
}

/// One test for all runs: a run takes every due post of the database.
#[tokio::test]
async fn due_posts_go_out_once() {
    let network = Network::new(|request| {
        if request.url.contains("/rest/posts") {
            let mut answer = HttpResponse::new(201, Vec::new());
            answer
                .headers
                .push(("x-restli-id".to_owned(), "urn:li:share:9".to_owned()));
            return Some(answer);
        }
        let body = String::from_utf8_lossy(request.body.as_deref().unwrap_or_default());
        if body.contains("message=Hello") {
            return Some(ok(&json!({ "id": "1_2" })));
        }
        None
    });
    let Some(b) = bench(network).await else {
        return;
    };
    let page = b.account(SocialPlatform::Facebook).await;
    let company = b.account(SocialPlatform::Linkedin).await;
    let instagram = b.account(SocialPlatform::Instagram).await;
    let minute = Duration::minutes(1);

    let sent = b.post(&[&page, &company], true, minute, &[]).await;
    let planned_by_agent = b.post(&[&page], false, minute, &[]).await;
    let late = b.post(&[&page], true, Duration::minutes(61), &[]).await;
    let before_connecting = b.post(&[&page], true, Duration::hours(5), &[]).await;
    let ahead = b.post(&[&page], true, -minute, &[]).await;
    let by_hand = b.post(&["sac_by_hand"], true, minute, &[]).await;
    let half = b.post(&[&page, &instagram], true, minute, &[]).await;
    b.run().await;

    let post = b.read(&sent).await;
    assert_eq!(post.status, SocialPostStatus::Published);
    assert!(post.published_at.is_some());
    let results = post.platform_content.expect("results");
    assert_eq!(results[0]["publishedUrl"], "https://www.facebook.com/1_2");
    assert_eq!(results[1]["platformPostId"], "urn:li:share:9");

    let post = b.read(&planned_by_agent).await;
    assert_eq!(post.status, SocialPostStatus::Failed);
    assert_eq!(post.last_publish_error.as_deref(), Some("needs_release"));
    for untouched in [&before_connecting, &ahead, &by_hand] {
        assert_eq!(b.read(untouched).await.status, SocialPostStatus::Scheduled);
    }
    let post = b.read(&late).await;
    assert_eq!(post.status, SocialPostStatus::Failed);
    assert_eq!(post.last_publish_error.as_deref(), Some("too_late"));

    let post = b.read(&half).await;
    assert_eq!(post.status, SocialPostStatus::Failed);
    assert_eq!(post.last_publish_error.as_deref(), Some("image_required"));
    let results = post.platform_content.expect("results");
    assert_eq!(results[0]["status"], "published");
    assert_eq!(results[1]["error"], "image_required");

    // Planned again: the Page that has the post is not sent it twice.
    let pages = b.network.bodies("/feed").len();
    social_posts::Entity::update(social_posts::ActiveModel {
        id: sea_orm::ActiveValue::Unchanged(half.clone()),
        status: sea_orm::ActiveValue::Set(SocialPostStatus::Scheduled),
        ..Default::default()
    })
    .exec(&orm(&b.db))
    .await
    .expect("planned again");
    b.run().await;
    assert_eq!(b.network.bodies("/feed").len(), pages);
    assert_eq!(b.read(&half).await.status, SocialPostStatus::Failed);

    // A Page whose token was taken back asks to be connected again.
    let refusing = Network::new(|_| {
        let body = json!({ "error": { "code": 190, "message": "expired" } });
        Some(HttpResponse::new(400, body.to_string().into_bytes()))
    });
    let c = Bench {
        publishing: Publishing {
            http: OutboundHttp(refusing.clone()),
            ..b.publishing.clone()
        },
        network: refusing,
        db: b.db.clone(),
        events: b.events.clone(),
        ctx: b.ctx.clone(),
    };
    let refused = c.post(&[&page], true, minute, &[]).await;
    c.run().await;
    let post = c.read(&refused).await;
    assert_eq!(post.last_publish_error.as_deref(), Some("reconnect"));
    assert_eq!(
        c.account_row(&page).await.status,
        SocialAccountStatus::PendingReauth
    );

    let died = looks_again(&b, &page, &ahead).await;
    clean(
        &b,
        &[&ahead, &before_connecting, &by_hand, &died],
        &[&page, &company, &instagram],
    )
    .await;
}

/// Nothing is sent any more: when a run says to look again. Returns the post
/// it leaves behind.
async fn looks_again(b: &Bench, page: &str, ahead: &str) -> String {
    // At the next planned post, or when the claim of a run that died is stuck.
    let next = b.run().await.map(utc_timestamp);
    assert_eq!(next, b.read(ahead).await.scheduled_at);
    let died = b.post(&[page], true, Duration::minutes(1), &[]).await;
    let attempt = utc_timestamp(OffsetDateTime::now_utc() - Duration::seconds(20 * 60 - 30));
    social_posts::Entity::update(social_posts::ActiveModel {
        id: sea_orm::ActiveValue::Unchanged(died.clone()),
        status: sea_orm::ActiveValue::Set(SocialPostStatus::Publishing),
        last_publish_attempt_at: sea_orm::ActiveValue::Set(Some(attempt)),
        ..Default::default()
    })
    .exec(&orm(&b.db))
    .await
    .expect("claimed");
    let next = b.run().await.map(utc_timestamp);
    assert_eq!(next, Some(attempt + Duration::minutes(20)));
    died
}

/// Leaves the shared database without posts and accounts that stay due.
async fn clean(b: &Bench, posts: &[&str], accounts: &[&str]) {
    use sea_orm::{ColumnTrait, QueryFilter};
    social_posts::Entity::delete_many()
        .filter(social_posts::Column::Id.is_in(posts.iter().copied()))
        .exec(&orm(&b.db))
        .await
        .expect("posts removed");
    social_accounts::Entity::delete_many()
        .filter(social_accounts::Column::Id.is_in(accounts.iter().copied()))
        .exec(&orm(&b.db))
        .await
        .expect("accounts removed");
}

#[tokio::test]
async fn instagram_prepares_a_carousel_and_publishes_it() {
    let network = Network::new(|request| {
        let url = request.url.as_str();
        if url.ends_with("/media") {
            Some(ok(&json!({ "id": "prepared" })))
        } else if url.contains("status_code") {
            Some(ok(&json!({ "status_code": "FINISHED" })))
        } else if url.ends_with("/media_publish") {
            Some(ok(&json!({ "id": "77" })))
        } else {
            Some(ok(
                &json!({ "permalink": "https://www.instagram.com/p/x/" }),
            ))
        }
    });
    let picture = Picture {
        url: "https://files.example.eu/a.jpg".to_owned(),
        mime: "image/jpeg".to_owned(),
        alt: None,
    };
    let outgoing = Outgoing {
        text: "Hello".to_owned(),
        pictures: vec![picture.clone(), picture],
    };
    let http = OutboundHttp(network.clone());
    let posted = meta::publish_instagram(&http, "5", "token", &outgoing)
        .await
        .expect("posted");
    assert_eq!(
        posted.url.as_deref(),
        Some("https://www.instagram.com/p/x/")
    );
    let prepared = network.bodies("/5/media");
    assert_eq!(prepared.len(), 4);
    assert!(prepared[2].contains("children=prepared%2Cprepared"));
    assert_eq!(prepared[3], "creation_id=prepared");
}

#[tokio::test]
async fn linkedin_is_handed_the_picture_itself() {
    let network = Network::new(|request| {
        let url = request.url.as_str();
        if url.contains("initializeUpload") {
            Some(ok(&json!({ "value": {
                "uploadUrl": "https://www.linkedin.com/dms-uploads/1", "image": "urn:li:image:1",
            }})))
        } else if url.contains("files.example.eu") {
            Some(HttpResponse::new(200, b"picture".to_vec()))
        } else {
            Some(HttpResponse::new(201, Vec::new()))
        }
    });
    let outgoing = Outgoing {
        text: "Hello".to_owned(),
        pictures: vec![Picture {
            url: "https://files.example.eu/a.png".to_owned(),
            mime: "image/png".to_owned(),
            alt: Some("A cat".to_owned()),
        }],
    };
    let http = OutboundHttp(network.clone());
    linkedin::publish(&http, &http, "12", "token", &outgoing)
        .await
        .expect("posted");
    assert_eq!(network.bodies("dms-uploads"), ["picture"]);
    let sent: Value = serde_json::from_str(&network.bodies("/rest/posts")[0]).expect("json");
    assert_eq!(sent["author"], "urn:li:organization:12");
    assert_eq!(sent["content"]["media"]["id"], "urn:li:image:1");
}

#[tokio::test]
async fn connecting_takes_over_the_account_added_by_hand() {
    use sea_orm::ActiveValue::Set;
    let Some(b) = bench(Network::new(|_| None)).await else {
        return;
    };
    let name = generate_id("shop").to_lowercase();
    let id = generate_id("sac");
    let now = weldsuite_db::utc_now();
    social_accounts::Entity::insert(social_accounts::ActiveModel {
        id: Set(id.clone()),
        created_at: Set(now),
        updated_at: Set(now),
        platform: Set(SocialPlatform::Facebook),
        platform_account_id: Set(id.clone()),
        name: Set("Shop".to_owned()),
        username: Set(Some(name.clone())),
        status: Set(SocialAccountStatus::Active),
        connected_by_user_id: Set("user_1".to_owned()),
        ..Default::default()
    })
    .exec_without_returning(&orm(&b.db))
    .await
    .expect("added by hand");
    let found = Found {
        platform: SocialPlatform::Facebook,
        id: generate_id("net"),
        name: "Shop on Facebook".to_owned(),
        username: Some(name.to_uppercase()),
        profile_url: None,
        avatar_url: None,
        tokens: Tokens {
            access: "token".to_owned(),
            refresh: None,
            expires_at: None,
        },
    };
    let keyring = &b.publishing.keyring;
    // The plan's limit is for more accounts, not for connecting this one.
    assert!(connect::is_added(&b.db, &found).await);
    let other = Found {
        id: generate_id("net"),
        username: None,
        ..found.clone()
    };
    assert!(!connect::is_added(&b.db, &other).await);
    let stored = connect::store(&b.db, keyring, &found, "user_2").await;
    assert_eq!(stored, Ok((id.clone(), false)));
    let row = b.account_row(&id).await;
    assert_eq!(row.platform_account_id, found.id);
    // Sealed, and found again by its id on the network.
    assert_ne!(row.access_token.as_deref(), Some("token"));
    let since = connect::connected_at(row.metadata.as_ref()).expect("connected");
    let again = connect::store(&b.db, keyring, &found, "user_2").await;
    assert_eq!(again, Ok((id.clone(), false)));
    let row = b.account_row(&id).await;
    assert_eq!(connect::connected_at(row.metadata.as_ref()), Some(since));
    clean(&b, &[], &[&id]).await;
}
