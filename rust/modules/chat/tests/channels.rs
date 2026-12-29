//! Channels and messages over their routes: who sees, joins and runs a
//! channel, who may change a message, and that each step asks its permission
//! and publishes its event.

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use serde_json::{Value, json};
use weldsuite_chat::ChatState;
use weldsuite_testkit::{Api, Events, Person, gate, id_of, tenant_db};

/// What a member of the workspace holds in chat.
const MEMBER: [&str; 8] = [
    "channels:read",
    "channels:create",
    "channels:update",
    "channels:delete",
    "messages:read",
    "messages:create",
    "messages:update",
    "messages:delete",
];

struct Chat {
    events: Events,
    owner: Person,
    api: Api,
}

impl Chat {
    async fn new() -> Option<Self> {
        let events = Events::new();
        let owner = Person::new(&tenant_db()?);
        owner.join().await;
        let api = calls(&events, &owner.holding(&MEMBER));
        Some(Self { events, owner, api })
    }

    /// Someone else in the workspace with the same permissions.
    async fn colleague(&self) -> (Person, Api) {
        let colleague = self.owner.colleague();
        colleague.join().await;
        let api = calls(&self.events, &colleague.holding(&MEMBER));
        (colleague, api)
    }

    /// A new channel of the owner.
    async fn channel(&self, kind: &str) -> String {
        let body = json!({ "name": fresh("channel"), "type": kind });
        id_of(&self.api.create("/channels", body).await)
    }
}

fn calls(events: &Events, person: &Person) -> Api {
    let state = ChatState {
        events: events.publisher(),
        realtime: None,
        cache: None,
        files: None,
        jobs: None,
        unpin_jobs: false,
        http: None,
        presence: None,
        env: Arc::new(HashMap::new()),
        video: None,
        leave_meetings: None,
        ring_jobs: false,
        tenants: None,
        ai: None,
    };
    let gate = gate();
    let routes: Router = Router::new()
        .nest("/channels", weldsuite_chat::channels(state.clone(), &gate))
        .nest("/messages", weldsuite_chat::messages(state, &gate));
    person.calls(routes)
}

/// A name no other test uses.
fn fresh(name: &str) -> String {
    weldsuite_kit::generate_id(name)
}

async fn post(api: &Api, channel: &str, content: &str) -> String {
    let body = json!({ "channelId": channel, "content": content });
    id_of(&api.create("/messages", body).await)
}

/// The ids of the channel's messages, newest first.
async fn messages(api: &Api, channel: &str) -> Vec<String> {
    ids(&api.get(&format!("/channels/{channel}/messages")).await["messages"])
}

/// The ids of `rows`.
fn ids(rows: &Value) -> Vec<String> {
    rows.as_array().expect("rows").iter().map(id_of).collect()
}

#[tokio::test]
async fn a_channel_is_made_changed_archived_and_deleted() {
    let Some(chat) = Chat::new().await else {
        return;
    };
    let name = fresh("team");
    let body = json!({ "name": name, "description": "Ours" });
    let id = id_of(&chat.api.create("/channels", body.clone()).await);
    assert_eq!(chat.events.names().await, ["chat_channel.created"]);
    // Its name is taken.
    chat.api.expect(409, "POST", "/channels", body).await;

    let path = format!("/channels/{id}");
    chat.api
        .patch(&path, json!({ "topic": "Lunch", "description": null }))
        .await;
    assert_eq!(chat.events.names().await, ["chat_channel.updated"]);
    let channel = chat.api.get(&path).await;
    assert_eq!(channel["topic"], "Lunch");
    assert_eq!(channel["description"], Value::Null);
    let members = channel["members"].as_array().expect("members");
    let owner = members.iter().find(|m| m["userId"] == chat.owner.user_id());
    assert_eq!(owner.expect("the owner")["role"], "owner");

    let archived = chat.api.patch(&path, json!({ "isArchived": true })).await;
    assert_eq!(archived["isArchived"], true);
    assert_eq!(chat.events.names().await, ["chat_channel.archived"]);

    chat.api.delete(&path).await;
    assert_eq!(chat.events.names().await, ["chat_channel.deleted"]);
    chat.api.expect(404, "GET", &path, Value::Null).await;
    let left = chat.api.get(&format!("/channels?search={name}")).await;
    assert_eq!(ids(&left), Vec::<String>::new());
}

#[tokio::test]
async fn a_private_channel_is_only_there_for_its_members() {
    let Some(chat) = Chat::new().await else {
        return;
    };
    let (colleague, api) = chat.colleague().await;
    let channel = chat.channel("private").await;
    let message = post(&chat.api, &channel, "Between us").await;
    chat.events.take().await;

    let path = format!("/channels/{channel}");
    api.expect(404, "GET", &path, Value::Null).await;
    api.expect(400, "POST", &format!("{path}/members/join"), Value::Null)
        .await;
    api.expect(
        403,
        "POST",
        "/messages",
        json!({ "channelId": channel, "content": "Hi" }),
    )
    .await;
    api.expect(
        404,
        "PATCH",
        &format!("/messages/{message}"),
        json!({ "content": "Hi" }),
    )
    .await;
    let mine = api.get("/channels?type=private").await;
    assert_eq!(ids(&mine), Vec::<String>::new());
    assert_eq!(chat.events.names().await, Vec::<String>::new());

    let invite = json!({ "userIds": [colleague.user_id()] });
    chat.api
        .expect(201, "POST", &format!("{path}/members"), invite)
        .await;
    assert_eq!(chat.events.names().await, ["chat_channel.joined"]);
    api.get(&path).await;
    assert_eq!(messages(&api, &channel).await, [message]);
}

#[tokio::test]
async fn members_come_and_go_but_only_the_owner_runs_the_channel() {
    let Some(chat) = Chat::new().await else {
        return;
    };
    // A public channel takes in who is there when it is made: they come later.
    let channel = chat.channel("public").await;
    let (_, api) = chat.colleague().await;
    chat.events.take().await;

    let path = format!("/channels/{channel}");
    let (join, leave) = (
        format!("{path}/members/join"),
        format!("{path}/members/leave"),
    );
    api.create(&join, Value::Null).await;
    assert_eq!(chat.events.names().await, ["chat_channel.joined"]);
    api.expect(200, "POST", &join, Value::Null).await;
    api.expect(403, "PATCH", &path, json!({ "topic": "Mine" }))
        .await;
    api.expect(403, "DELETE", &path, Value::Null).await;
    assert_eq!(chat.events.names().await, Vec::<String>::new());

    api.expect(200, "POST", &leave, Value::Null).await;
    assert_eq!(chat.events.names().await, ["chat_channel.left"]);
    api.expect(400, "POST", &leave, Value::Null).await;
    // The owner hands it over first.
    chat.api.expect(400, "POST", &leave, Value::Null).await;
}

#[tokio::test]
async fn a_message_is_its_authors_to_change_and_the_owners_to_remove() {
    let Some(chat) = Chat::new().await else {
        return;
    };
    // A public channel takes in who is there when it is made: they come later.
    let channel = chat.channel("public").await;
    let (_, api) = chat.colleague().await;
    api.create(&format!("/channels/{channel}/members/join"), Value::Null)
        .await;
    chat.events.take().await;

    let ours = post(&chat.api, &channel, "Lunch at noon").await;
    let theirs = post(&api, &channel, "Make it one").await;
    assert_eq!(
        chat.events.names().await,
        ["chat_message.created", "chat_message.created"]
    );

    let path = format!("/messages/{ours}");
    let edited = chat
        .api
        .patch(&path, json!({ "content": "Lunch at one" }))
        .await;
    assert_eq!(
        (&edited["content"], &edited["isEdited"]),
        (&json!("Lunch at one"), &json!(true))
    );
    assert_eq!(chat.events.names().await, ["chat_message.updated"]);
    api.expect(403, "PATCH", &path, json!({ "content": "No lunch" }))
        .await;
    api.expect(403, "DELETE", &path, Value::Null).await;

    let react = format!("{path}/reactions");
    api.expect(200, "POST", &react, json!({ "emoji": "👍" }))
        .await;
    assert_eq!(chat.events.names().await, ["chat_message.updated"]);

    chat.api.delete(&format!("/messages/{theirs}")).await;
    assert_eq!(chat.events.names().await, ["chat_message.deleted"]);
    assert_eq!(messages(&chat.api, &channel).await, [ours]);
}

#[tokio::test]
async fn each_step_asks_its_permission() {
    let Some(chat) = Chat::new().await else {
        return;
    };
    let channel = chat.channel("public").await;
    let message = format!("/messages/{}", post(&chat.api, &channel, "Hello").await);
    let path = format!("/channels/{channel}");

    let nobody = calls(&chat.events, &chat.owner.holding(&[]));
    nobody
        .refuses(&[("GET", "/channels"), ("GET", &path), ("GET", &message)])
        .await;
    let reader = calls(&chat.events, &chat.owner.holding(&["channels:read"]));
    reader.get(&path).await;
    reader
        .refuses(&[
            ("POST", "/channels"),
            ("PATCH", &path),
            ("DELETE", &path),
            ("POST", "/messages"),
            ("PATCH", &message),
            ("DELETE", &message),
            ("POST", &format!("{message}/reactions")),
        ])
        .await;
}
