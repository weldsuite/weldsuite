//! WeldSocial through its router: accounts, campaigns, media and the team
//! (each made, listed, changed and removed), a post's way through approval,
//! and the workspace's settings. Needs the migrated tenant database
//! (`WELDSUITE_TEST_TENANT_URL`); returns early without it. What an edit does
//! to an approved post is in `post_updates.rs`.

use serde_json::{Value, json};
use weldsuite_social::SocialState;
use weldsuite_testkit::{Api, Events, Person, gate, id_of, tenant_db};

const ALL: [&str; 11] = [
    "posts:read",
    "posts:create",
    "posts:update",
    "posts:delete",
    "campaigns:read",
    "campaigns:create",
    "campaigns:update",
    "campaigns:delete",
    "accounts:read",
    "accounts:update",
    "analytics:read",
];

struct Social {
    events: Events,
    person: Person,
    api: Api,
}

fn social() -> Option<Social> {
    let db = tenant_db()?;
    let events = Events::new();
    let person = Person::new(&db);
    let api = api(&events, &person.holding(&ALL));
    Some(Social {
        events,
        person,
        api,
    })
}

fn api(events: &Events, person: &Person) -> Api {
    let state = SocialState {
        events: events.publisher(),
        publishing: None,
    };
    person.calls(weldsuite_social::router(state, &gate()))
}

impl Social {
    /// A row made at `path`, changed, removed, and gone; each step publishes
    /// the `entity`'s event named in `actions`.
    async fn lives(
        &self,
        path: &str,
        body: Value,
        change: Value,
        entity: &str,
        actions: [&str; 3],
    ) {
        self.events.take().await;
        let [created, updated, deleted] = actions.map(|action| format!("{entity}.{action}"));
        let id = id_of(&self.api.create(path, body).await);
        assert_eq!(self.events.names().await, [created]);
        let row = format!("{path}/{id}");
        self.api.patch(&row, change.clone()).await;
        let stored = self.api.get(&row).await;
        for (key, value) in change.as_object().expect("a change") {
            assert_eq!(&stored[key], value, "{path}: {key}");
        }
        assert_eq!(self.events.names().await, [updated]);
        self.api.delete(&row).await;
        assert_eq!(self.events.names().await, [deleted]);
        self.api.expect(404, "GET", &row, Value::Null).await;
        self.api.expect(404, "PATCH", &row, change).await;
        self.api.expect(404, "DELETE", &row, Value::Null).await;
    }

    async fn submitted(&self, post: Value) -> (String, String) {
        let post = id_of(&self.api.create("/social-posts", post).await);
        let approval = self
            .api
            .create("/social-approvals", json!({ "postId": post }))
            .await;
        (post, id_of(&approval))
    }

    async fn post(&self, id: &str) -> Value {
        self.api.get(&format!("/social-posts/{id}")).await
    }
}

#[tokio::test]
async fn every_route_needs_its_permission() {
    let Some(social) = social() else { return };
    api(&social.events, &social.person.holding(&["posts:read"]))
        .refuses(&[
            ("POST", "/social-posts"),
            ("PATCH", "/social-posts/x"),
            ("DELETE", "/social-posts/x"),
            ("POST", "/social-approvals"),
            ("POST", "/social-approvals/x/approve"),
            ("POST", "/social-approvals/x/reject"),
            ("POST", "/social-media"),
            ("POST", "/social-team-members"),
            ("GET", "/social-campaigns"),
            ("POST", "/social-campaigns"),
            ("GET", "/social-analytics/stats"),
            ("GET", "/social-settings"),
            ("PUT", "/social-settings"),
        ])
        .await;
    api(&social.events, &social.person)
        .refuses(&[("GET", "/social-posts"), ("GET", "/social-accounts")])
        .await;
}

#[tokio::test]
async fn accounts_campaigns_media_and_the_team_are_kept() {
    let Some(social) = social() else { return };
    let account = json!({
        "platform": "linkedin",
        "platformAccountId": weldsuite_kit::generate_id("li"),
        "name": "Company page",
    });
    let actions = ["created", "updated", "deleted"];
    social
        .lives(
            "/social-accounts",
            account,
            json!({ "name": "Main page" }),
            "social_account",
            actions,
        )
        .await;
    social
        .lives(
            "/social-campaigns",
            json!({ "name": "Launch" }),
            json!({ "name": "Relaunch", "status": "active" }),
            "social_campaign",
            actions,
        )
        .await;
    social
        .lives(
            "/social-media",
            json!({ "fileName": "clip.MP4", "url": "https://cdn.example.test/clip.mp4" }),
            json!({ "altText": "A clip" }),
            "social_media",
            actions,
        )
        .await;
    social
        .lives(
            "/social-team-members",
            json!({ "userId": weldsuite_kit::generate_id("user") }),
            json!({ "role": "manager" }),
            "social_team_member",
            ["added", "updated", "removed"],
        )
        .await;
}

#[tokio::test]
async fn an_account_never_shows_its_tokens() {
    let Some(social) = social() else { return };
    let body = json!({
        "platform": "linkedin",
        "platformAccountId": weldsuite_kit::generate_id("li"),
        "name": "Company page",
        "accessToken": "secret-access",
        "refreshToken": "secret-refresh",
    });
    let id = id_of(&social.api.create("/social-accounts", body).await);
    let one = social.api.get(&format!("/social-accounts/{id}")).await;
    let list = social.api.get("/social-accounts?limit=100").await;
    assert_eq!(one["connectedByUserId"], social.person.user_id());
    for answer in [one, list, json!(social.events.take().await)] {
        assert!(!answer.to_string().contains("secret-"), "{answer}");
    }
}

#[tokio::test]
async fn media_gets_its_type_from_its_name() {
    let Some(social) = social() else { return };
    for (name, kind, mime) in [
        ("clip.MP4", "video", "video/mp4"),
        ("wave.gif", "gif", "image/gif"),
        ("photo.jpeg", "image", "image/jpeg"),
    ] {
        let id = id_of(
            &social
                .api
                .create("/social-media", json!({ "fileName": name }))
                .await,
        );
        let media = social.api.get(&format!("/social-media/{id}")).await;
        assert_eq!(media["mediaType"], kind, "{name}");
        assert_eq!(media["mimeType"], mime, "{name}");
        assert_eq!(media["status"], "uploading", "no url yet");
        assert_eq!(media["uploadedByUserId"], social.person.user_id());
    }
}

#[tokio::test]
async fn a_removed_team_member_can_be_added_again() {
    let Some(social) = social() else { return };
    let member = json!({ "userId": weldsuite_kit::generate_id("user"), "role": "admin" });
    let id = id_of(
        &social
            .api
            .create("/social-team-members", member.clone())
            .await,
    );
    let row = format!("/social-team-members/{id}");
    social.api.delete(&row).await;
    let body = json!({ "userId": member["userId"] });
    social.api.create("/social-team-members", body).await;
    let again = social.api.get(&row).await;
    assert_eq!(again["role"], "contributor", "not the old role");
}

#[tokio::test]
async fn posts_are_listed_by_campaign_and_paged() {
    let Some(social) = social() else { return };
    let campaign = id_of(
        &social
            .api
            .create("/social-campaigns", json!({ "name": "Launch" }))
            .await,
    );
    let mut posts = Vec::new();
    for status in ["draft", "draft", "scheduled"] {
        let body = json!({ "content": "Hi", "status": status, "campaignId": campaign });
        posts.push(id_of(&social.api.create("/social-posts", body).await));
        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    }
    posts.reverse();

    let list = format!("/social-posts?campaignId={campaign}");
    let mut seen = Vec::new();
    let mut path = format!("{list}&limit=2");
    loop {
        let page = social.api.expect(200, "GET", &path, Value::Null).await;
        assert_eq!(page["pagination"]["totalCount"], 3);
        seen.extend(page["data"].as_array().expect("posts").iter().map(id_of));
        let Some(cursor) = page["pagination"]["cursor"].as_str() else {
            break;
        };
        path = format!("{list}&limit=2&cursor={cursor}");
    }
    assert_eq!(seen, posts, "newest first, each once");
    let drafts = social.api.get(&format!("{list}&status=draft")).await;
    assert_eq!(drafts.as_array().map(Vec::len), Some(2));
}

#[tokio::test]
async fn an_approved_post_is_scheduled_or_goes_back_to_drafts() {
    let Some(social) = social() else { return };
    for (post, status) in [
        (
            json!({ "content": "Hi", "scheduledAt": "2030-01-04T10:00:00Z" }),
            "scheduled",
        ),
        (json!({ "content": "Hi" }), "draft"),
    ] {
        let (post, approval) = social.submitted(post).await;
        assert_eq!(social.post(&post).await["status"], "pending_approval");
        social.events.take().await;

        let approve = format!("/social-approvals/{approval}/approve");
        let answer = social
            .api
            .expect(200, "POST", &approve, json!({ "decisionNotes": "Nice" }))
            .await;
        assert_eq!(answer["data"]["postStatus"], status);
        let stored = social.post(&post).await;
        assert_eq!(stored["status"], status);
        assert_eq!(stored["approvedByUserId"], social.person.user_id());
        assert_eq!(
            social.events.names().await,
            ["social_approval.updated", "social_post.updated"]
        );
        social.api.expect(409, "POST", &approve, json!({})).await;
    }
    let missing = json!({ "postId": "spo_gone" });
    social
        .api
        .expect(404, "POST", "/social-approvals", missing)
        .await;
}

#[tokio::test]
async fn a_rejected_post_goes_back_to_drafts_with_the_reason() {
    let Some(social) = social() else { return };
    for (query, status) in [("", "rejected"), ("?revision=1", "revision_requested")] {
        let (post, approval) = social.submitted(json!({ "content": "Hi" })).await;
        let path = format!("/social-approvals/{approval}");
        // A decision goes through approve or reject, never through an edit.
        social
            .api
            .call("PATCH", &path, json!({ "status": "approved" }))
            .await;
        assert_eq!(social.api.get(&path).await["status"], "pending");

        let answer = social
            .api
            .expect(
                200,
                "POST",
                &format!("{path}/reject{query}"),
                json!({ "decisionNotes": "Wrong logo" }),
            )
            .await;
        assert_eq!(answer["data"]["status"], status);
        let stored = social.post(&post).await;
        assert_eq!(stored["status"], "draft");
        assert_eq!(stored["rejectionReason"], "Wrong logo");
        assert_eq!(
            stored["rejectedByUserId"].is_null(),
            status == "revision_requested"
        );
        social
            .api
            .expect(409, "POST", &format!("{path}/reject"), json!({}))
            .await;
    }
}

#[tokio::test]
async fn settings_are_merged_per_workspace() {
    let Some(social) = social() else { return };
    let path = "/social-settings";
    let defaults = social.api.get(path).await;
    assert_eq!(defaults["defaultTimezone"], "UTC");
    assert_eq!(defaults["defaultApprovalRequired"], false);

    for change in [
        json!({ "defaultTimezone": "Europe/Amsterdam" }),
        json!({ "defaultApprovalRequired": true }),
    ] {
        social.api.expect(200, "PUT", path, change).await;
        assert_eq!(social.events.names().await, ["social_settings.updated"]);
    }
    let saved = social.api.get(path).await;
    assert_eq!(saved["defaultTimezone"], "Europe/Amsterdam", "kept");
    assert_eq!(saved["defaultApprovalRequired"], true);
    social
        .api
        .expect(
            400,
            "PUT",
            path,
            json!({ "defaultApprovalRequired": "yes" }),
        )
        .await;

    let db = tenant_db().expect("the database");
    let elsewhere = api(&social.events, &Person::new(&db).holding(&ALL));
    assert_eq!(elsewhere.get(path).await, defaults);
}

#[tokio::test]
async fn search_finds_posts_by_their_text() {
    let Some(social) = social() else { return };
    let word = weldsuite_kit::generate_id("w");
    let body = json!({ "content": format!("About {word}") });
    let id = id_of(&social.api.create("/social-posts", body).await);
    let find = format!("/social-analytics/search?q={word}");
    let found = social.api.get(&find).await;
    assert_eq!(found.as_array().map(Vec::len), Some(1));
    assert_eq!(found[0]["id"], id.as_str());
    assert_eq!(found[0]["title"], "Untitled Post");
    social.api.delete(&format!("/social-posts/{id}")).await;
    assert_eq!(social.api.get(&find).await, json!([]));
    assert_eq!(
        social.api.get("/social-analytics/search?q=a").await,
        json!([])
    );
}
