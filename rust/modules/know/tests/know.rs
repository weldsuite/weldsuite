//! WeldKnow through its router: who gets into which teamspace, the page tree
//! (order, moves, the trash) and a page's history. Needs the migrated tenant
//! database (`WELDSUITE_TEST_TENANT_URL`); returns early without it.

use serde_json::{Value, json};
use weldsuite_know::KnowState;
use weldsuite_testkit::{Api, Events, Person, gate, id_of, tenant_db};

const EDITOR: [&str; 4] = [
    "knowledge:read",
    "knowledge:create",
    "knowledge:update",
    "knowledge:delete",
];

struct Know {
    events: Events,
    owner: Person,
    api: Api,
}

/// Someone who may do everything but `knowledge:manage`, with their routes.
async fn know() -> Option<Know> {
    let db = tenant_db()?;
    let events = Events::new();
    let owner = Person::new(&db);
    // Teamspaces are shared with members of the workspace only.
    owner.join().await;
    let api = api(&events, &owner.holding(&EDITOR));
    Some(Know { events, owner, api })
}

fn api(events: &Events, person: &Person) -> Api {
    let state = KnowState {
        events: events.publisher(),
        collab: None,
    };
    person.calls(weldsuite_know::router(state, &gate()))
}

impl Know {
    /// A colleague with the same permissions, and their routes.
    async fn colleague(&self) -> (Person, Api) {
        let person = self.owner.colleague();
        person.join().await;
        let api = api(&self.events, &person.holding(&EDITOR));
        (person, api)
    }

    async fn space(&self, visibility: &str) -> String {
        let body = json!({ "name": "Handbook", "visibility": visibility });
        id_of(&self.api.create("/spaces", body).await)
    }

    async fn page(&self, space: &str, parent: Option<&str>, title: &str) -> String {
        let body = json!({ "spaceId": space, "parentId": parent, "title": title });
        id_of(&self.api.create("/pages", body).await)
    }

    /// The space's tree as (title, parent, position), in the sidebar's order.
    async fn tree(&self, space: &str) -> Vec<(String, Value, i64)> {
        let rows = self.api.get(&format!("/pages/tree?spaceId={space}")).await;
        rows.as_array()
            .expect("a tree")
            .iter()
            .map(|row| {
                (
                    row["title"].as_str().expect("a title").to_owned(),
                    row["parentId"].clone(),
                    row["position"].as_i64().expect("a position"),
                )
            })
            .collect()
    }
}

fn titles(tree: &[(String, Value, i64)]) -> Vec<&str> {
    tree.iter().map(|(title, _, _)| title.as_str()).collect()
}

fn message(answer: &Value) -> &str {
    answer["error"]["message"].as_str().unwrap_or_default()
}

#[tokio::test]
async fn every_route_needs_its_permission() {
    let Some(know) = know().await else { return };
    api(&know.events, &know.owner.holding(&["knowledge:read"]))
        .refuses(&[
            ("POST", "/spaces"),
            ("PATCH", "/spaces/x"),
            ("DELETE", "/spaces/x"),
            ("POST", "/pages"),
            ("PATCH", "/pages/x"),
            ("DELETE", "/pages/x"),
            ("PUT", "/pages/x/content"),
            ("POST", "/pages/x/move"),
            ("POST", "/pages/x/restore"),
            ("POST", "/pages/x/versions"),
            ("POST", "/pages/x/versions/y/restore"),
        ])
        .await;
    api(&know.events, &know.owner)
        .refuses(&[
            ("GET", "/spaces"),
            ("GET", "/teammates"),
            ("GET", "/pages/tree"),
            ("GET", "/pages/x"),
            ("GET", "/trash"),
            ("GET", "/favorites"),
            ("GET", "/pages/x/versions"),
            ("POST", "/spaces/x/join"),
        ])
        .await;
}

#[tokio::test]
async fn a_private_space_is_made_once_and_only_its_owner_sees_it() {
    let Some(know) = know().await else { return };
    let personal = |spaces: Value| -> Vec<Value> {
        spaces
            .as_array()
            .expect("spaces")
            .iter()
            .filter(|space| space["kind"] == "personal")
            .cloned()
            .collect()
    };
    know.api.get("/spaces").await;
    let mine = personal(know.api.get("/spaces").await);
    assert_eq!(mine.len(), 1, "opening the app twice makes one space");
    assert_eq!(mine[0]["ownerId"], know.owner.user_id());

    let space = id_of(&mine[0]);
    let page = know.page(&space, None, "Diary").await;
    let admin = api(
        &know.events,
        &know
            .owner
            .colleague()
            .holding(&["knowledge:read", "knowledge:manage"]),
    );
    for path in [format!("/pages/{page}"), format!("/spaces/{space}/members")] {
        admin.expect(404, "GET", &path, Value::Null).await;
    }
    let refused = know
        .api
        .expect(403, "DELETE", &format!("/spaces/{space}"), Value::Null)
        .await;
    assert_eq!(
        message(&refused),
        "Your private space cannot be renamed, shared or deleted."
    );
}

#[tokio::test]
async fn visibility_decides_who_gets_in() {
    let Some(know) = know().await else { return };
    let (_, visitor) = know.colleague().await;
    let (open, closed, private) = (
        know.space("open").await,
        know.space("closed").await,
        know.space("private").await,
    );
    assert_eq!(
        know.events.names().await,
        ["knowledge_space.created"; 3],
        "one event each"
    );
    let page_in = async |space: &str| know.page(space, None, "Welcome").await;
    let (open_page, closed_page) = (page_in(&open).await, page_in(&closed).await);

    // Open: read it, join to write.
    visitor.get(&format!("/pages/{open_page}")).await;
    let title = json!({ "title": "Hello" });
    let edit = format!("/pages/{open_page}");
    visitor.expect(403, "PATCH", &edit, title.clone()).await;
    let joined = visitor
        .expect(200, "POST", &format!("/spaces/{open}/join"), Value::Null)
        .await;
    assert_eq!(joined["data"]["role"], "editor");
    assert_eq!(visitor.patch(&edit, title).await["title"], "Hello");

    // Closed: known, but not readable or joinable.
    visitor
        .expect(404, "GET", &format!("/pages/{closed_page}"), Value::Null)
        .await;
    visitor
        .expect(403, "POST", &format!("/spaces/{closed}/join"), Value::Null)
        .await;

    // Private: not known at all.
    visitor
        .expect(404, "POST", &format!("/spaces/{private}/join"), Value::Null)
        .await;
    let seen = visitor.get("/spaces").await;
    let shows = |id: &str| {
        seen.as_array()
            .expect("spaces")
            .iter()
            .any(|space| space["id"] == id)
    };
    assert!(shows(&open) && shows(&closed) && !shows(&private));
}

#[tokio::test]
async fn owners_run_the_membership_and_one_always_stays() {
    let Some(know) = know().await else { return };
    let (robin, robins) = know.colleague().await;
    let space = know.space("closed").await;
    let members = format!("/spaces/{space}/members");
    know.events.take().await;

    let add = |role: &str| json!({ "userId": robin.user_id(), "role": role });
    know.api.create(&members, add("viewer")).await;
    assert_eq!(know.events.names().await, ["knowledge_space_member.added"]);
    know.api.expect(400, "POST", &members, add("boss")).await;
    let stranger = json!({ "userId": "user_nobody", "role": "viewer" });
    know.api.expect(404, "POST", &members, stranger).await;

    // A viewer reads; adding someone again changes their role.
    let page = json!({ "spaceId": space });
    robins.expect(403, "POST", "/pages", page.clone()).await;
    know.api.expect(200, "POST", &members, add("editor")).await;
    robins.create("/pages", page).await;
    robins.expect(403, "POST", &members, add("owner")).await;

    let leave = format!("/spaces/{space}/leave");
    let refused = know.api.expect(409, "POST", &leave, Value::Null).await;
    assert!(message(&refused).contains("only owner"), "{refused}");
    let path = format!("{members}/{}", robin.user_id());
    know.api.patch(&path, json!({ "role": "owner" })).await;
    know.api.call("POST", &leave, Value::Null).await;
    let left = robins.get(&members).await;
    assert_eq!(left.as_array().map(Vec::len), Some(1), "{left}");
    assert_eq!(left[0]["userId"], robin.user_id());
}

#[tokio::test]
async fn pages_are_added_at_the_end_and_moved_with_their_sub_pages() {
    let Some(know) = know().await else { return };
    let space = know.space("open").await;
    let first = know.page(&space, None, "First").await;
    let second = know.page(&space, None, "Second").await;
    let child = know.page(&space, Some(&first), "Child").await;
    let grandchild = know.page(&space, Some(&child), "Grandchild").await;
    let tree = know.tree(&space).await;
    let top: Vec<_> = tree
        .iter()
        .filter(|(_, parent, _)| parent.is_null())
        .collect();
    assert_eq!(top.len(), 2);
    assert!(top[0].0 == "First" && top[0].2 < top[1].2, "{tree:?}");
    know.events.take().await;

    let to = |page: &str| format!("/pages/{page}/move");
    for parent in [&first, &grandchild] {
        let refused = know
            .api
            .expect(400, "POST", &to(&first), json!({ "parentId": parent }))
            .await;
        assert!(message(&refused).contains("under itself"), "{refused}");
    }
    let moved = know
        .api
        .expect(200, "POST", &to(&child), json!({ "parentId": second }))
        .await;
    assert_eq!(moved["data"]["parentId"], second.as_str());
    assert_eq!(know.events.names().await, ["knowledge_page.moved"]);

    // To another teamspace: the sub-pages come along.
    let other = know.space("open").await;
    let refused = know
        .api
        .expect(
            400,
            "POST",
            &to(&child),
            json!({ "parentId": first, "spaceId": other }),
        )
        .await;
    assert_eq!(
        message(&refused),
        "Parent page belongs to a different space"
    );
    know.api
        .expect(
            200,
            "POST",
            &to(&child),
            json!({ "parentId": null, "spaceId": other }),
        )
        .await;
    assert_eq!(titles(&know.tree(&space).await), ["First", "Second"]);
    let mut there = know.tree(&other).await;
    there.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(titles(&there), ["Child", "Grandchild"]);
    assert_eq!(there[1].1, child.as_str());
}

#[tokio::test]
async fn deleting_a_page_takes_its_sub_pages_and_restoring_brings_them_back() {
    let Some(know) = know().await else { return };
    let space = know.space("open").await;
    let root = know.page(&space, None, "Root").await;
    let child = know.page(&space, Some(&root), "Child").await;
    know.page(&space, Some(&child), "Grandchild").await;
    know.events.take().await;

    know.api.delete(&format!("/pages/{root}")).await;
    assert_eq!(know.events.names().await, ["knowledge_page.deleted"]);
    assert_eq!(know.tree(&space).await.len(), 0);
    let trash = know.api.get("/trash").await;
    let trashed = trash
        .as_array()
        .expect("the trash")
        .iter()
        .filter(|page| page["spaceId"] == space.as_str())
        .count();
    assert_eq!(trashed, 3);

    // The child without its parent: at the top, with its own sub-page.
    let restore = |page: &str| format!("/pages/{page}/restore");
    let restored = know
        .api
        .expect(200, "POST", &restore(&child), Value::Null)
        .await;
    assert_eq!(restored["data"]["parentId"], Value::Null);
    assert_eq!(know.events.names().await, ["knowledge_page.restored"]);
    let mut tree = know.tree(&space).await;
    tree.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(titles(&tree), ["Child", "Grandchild"]);
    know.api
        .expect(404, "POST", &restore(&child), Value::Null)
        .await;

    know.api.delete(&format!("/spaces/{space}")).await;
    let refused = know
        .api
        .expect(409, "POST", &restore(&root), Value::Null)
        .await;
    assert!(message(&refused).contains("no longer exists"), "{refused}");
}

#[tokio::test]
async fn content_is_saved_versioned_and_put_back() {
    let Some(know) = know().await else { return };
    let page = know.page(&know.space("open").await, None, "Notes").await;
    let content = format!("/pages/{page}/content");
    let block = |text: &str| json!([{ "type": "paragraph", "content": text }]);
    let save = |text: &str| json!({ "contentJson": block(text), "contentText": text });
    know.events.take().await;

    know.api.expect(200, "PUT", &content, save("one")).await;
    know.api.expect(200, "PUT", &content, save("two")).await;
    assert_eq!(know.events.names().await, ["knowledge_page.updated"; 2]);
    let versions = format!("/pages/{page}/versions");
    let automatic = know.api.get(&versions).await;
    assert_eq!(
        automatic.as_array().map(Vec::len),
        Some(1),
        "one snapshot per ten minutes"
    );
    assert!(
        automatic[0].get("content").is_none(),
        "a list, not the pages"
    );

    let named = know
        .api
        .create(&versions, json!({ "label": "Final" }))
        .await;
    know.api.expect(200, "PUT", &content, save("three")).await;
    let path = format!("{versions}/{}", id_of(&named));
    assert_eq!(know.api.get(&path).await["content"], block("two"));

    let restored = know
        .api
        .expect(200, "POST", &format!("{path}/restore"), Value::Null)
        .await;
    assert_eq!(restored["data"]["contentJson"], block("two"));
    let history = know.api.get(&versions).await;
    let backup = history
        .as_array()
        .expect("versions")
        .iter()
        .find(|version| version["label"] == "Before restore")
        .expect("what was there is kept");
    let backup = know.api.get(&format!("{versions}/{}", id_of(backup))).await;
    assert_eq!(backup["content"], block("three"));
}

#[tokio::test]
async fn a_locked_page_keeps_its_content() {
    let Some(know) = know().await else { return };
    let page = know.page(&know.space("open").await, None, "Policy").await;
    let path = format!("/pages/{page}");
    let version = know
        .api
        .create(&format!("{path}/versions"), json!({}))
        .await;
    assert_eq!(
        know.api.patch(&path, json!({ "isLocked": true })).await["isLocked"],
        true
    );
    let empty = json!({ "contentJson": [] });
    let content = format!("{path}/content");
    let refused = know.api.expect(409, "PUT", &content, empty.clone()).await;
    assert_eq!(message(&refused), "Page is locked");
    let restore = format!("{path}/versions/{}/restore", id_of(&version));
    know.api.expect(409, "POST", &restore, Value::Null).await;

    know.api.patch(&path, json!({ "isLocked": false })).await;
    know.api.expect(200, "PUT", &content, empty).await;
}

#[tokio::test]
async fn favorites_are_personal_and_hide_what_can_no_longer_be_read() {
    let Some(know) = know().await else { return };
    let (robin, robins) = know.colleague().await;
    let space = know.space("closed").await;
    let page = know.page(&space, None, "Roadmap").await;
    let star = json!({ "pageId": page });
    robins.expect(404, "POST", "/favorites", star.clone()).await;

    let members = format!("/spaces/{space}/members");
    let viewer = json!({ "userId": robin.user_id(), "role": "viewer" });
    know.api.create(&members, viewer).await;
    let added = robins.create("/favorites", star.clone()).await;
    let again = robins.expect(200, "POST", "/favorites", star).await;
    assert_eq!(again["data"]["id"], added["id"], "starred once");
    assert_eq!(robins.get("/favorites").await[0]["title"], "Roadmap");
    assert_eq!(know.api.get("/favorites").await, json!([]));

    know.api
        .delete(&format!("{members}/{}", robin.user_id()))
        .await;
    assert_eq!(robins.get("/favorites").await, json!([]));
    robins.delete(&format!("/favorites/{page}")).await;
}

/// A page that is brought in comes with its content, and is found by it: a
/// table's cells too.
#[tokio::test]
async fn a_page_made_with_content_has_its_text() {
    let Some(know) = know().await else { return };
    let space = know.space("open").await;
    let cell = |text: &str| json!({ "type": "tableCell", "content": [{ "type": "text", "text": text, "styles": {} }] });
    let body = json!({ "spaceId": space, "title": "Prices", "contentJson": [
        { "type": "table", "content": { "type": "tableContent", "rows": [{ "cells": [cell("Oak"), cell("€ 40")] }] } },
    ] });
    let page = know.api.create("/pages", body).await;
    assert_eq!(page["contentText"], "Oak € 40");
}
