//! WeldKnow's assistant through its router: answers with the pages they came
//! from, what somebody tells it, questions between colleagues, what it finds
//! in meetings and projects, and taking things back. A fake provider answers
//! for the model. Needs the migrated tenant database
//! (`WELDSUITE_TEST_TENANT_URL`); returns early without it. The database is
//! shared, so every test works in teamspaces of its own.

#![allow(
    clippy::disallowed_methods,
    reason = "meetings, projects and members are written in SQL"
)]

use serde_json::{Value, json};
use weldsuite_ai::config::Endpoint;
use weldsuite_ai::{Ai, AiConfig, FakeProvider, ProviderId};
use weldsuite_know::KnowState;
use weldsuite_know::assistant::Services;
use weldsuite_testkit::{Api, Events, Person, gate, id_of, tenant_db};

const EDITOR: [&str; 7] = [
    "knowledge:read",
    "knowledge:create",
    "knowledge:update",
    "knowledge:delete",
    "meetings:read",
    "projects:read",
    "tickets:read",
];

struct Know {
    db: weldsuite_db::PgPool,
    events: Events,
    owner: Person,
    fake: FakeProvider,
    api: Api,
}

fn ai(fake: &FakeProvider) -> Ai {
    let config = AiConfig {
        default_provider: Some(ProviderId::Mistral),
        mistral: Endpoint {
            base_url: "https://api.mistral.ai/v1".to_owned(),
            api_key: Some("key".to_owned()),
        },
        ..AiConfig::default()
    };
    Ai::fake(config, fake.clone())
}

fn api(events: &Events, person: &Person, ai: Option<Ai>) -> Api {
    let state = KnowState {
        events: events.publisher(),
        collab: None,
    };
    person.calls(
        weldsuite_know::router(state, &gate())
            .layer(axum::Extension(Services { ai, master: None })),
    )
}

async fn know() -> Option<Know> {
    let db = tenant_db()?;
    let events = Events::new();
    let owner = Person::new(&db);
    owner.join().await;
    let fake = FakeProvider::new();
    let api = api(&events, &owner.holding(&EDITOR), Some(ai(&fake)));
    Some(Know {
        db,
        events,
        owner,
        fake,
        api,
    })
}

/// `POST` of something that answers rather than makes a row.
async fn post(api: &Api, path: &str, body: Value) -> Value {
    api.expect(200, "POST", path, body).await["data"].clone()
}

/// The last thing a model was sent, without its instructions.
fn sent(fake: &FakeProvider) -> String {
    let calls = fake.calls();
    let body = &calls.last().expect("a call").body;
    body["messages"]
        .as_array()
        .and_then(|messages| messages.last())
        .map(|message| message["content"].to_string())
        .unwrap_or_default()
}

impl Know {
    /// What the model answers next. A vector for the search comes before it.
    fn next(&self, answer: &Value) {
        let _ = self
            .fake
            .clone()
            .reply_embeddings(vec![vec![0.1; 1024]])
            .reply_json(answer);
    }

    fn say(&self, answer: &Value) {
        let _ = self.fake.clone().reply_json(answer);
    }

    /// A teamspace only the owner is in, whose pages answer the team.
    async fn space(&self) -> String {
        let body = json!({ "name": "Workshop", "visibility": "private" });
        let id = id_of(&self.api.create("/spaces", body).await);
        let manager = api(
            &self.events,
            &self.owner.holding(&["knowledge:read", "knowledge:manage"]),
            None,
        );
        manager
            .patch(
                "/assistant/settings",
                json!({ "spaces": { (id.as_str()): { "team": true, "customers": false } } }),
            )
            .await;
        id
    }

    async fn page(&self, space: &str, title: &str, lines: &[&str]) -> String {
        let body = json!({ "spaceId": space, "title": title });
        let id = id_of(&self.api.create("/pages", body).await);
        let blocks: Vec<Value> = lines
            .iter()
            .map(|line| {
                json!({ "type": "paragraph", "content": [
                    { "type": "text", "text": line, "styles": {} }
                ] })
            })
            .collect();
        self.api
            .expect(
                200,
                "PUT",
                &format!("/pages/{id}/content"),
                json!({ "contentJson": blocks, "contentText": lines.join("\n") }),
            )
            .await;
        id
    }

    async fn lines(&self, page: &str) -> Vec<String> {
        let page = self.api.get(&format!("/pages/{page}")).await;
        page["contentJson"]
            .as_array()
            .expect("blocks")
            .iter()
            .map(|block| {
                block["content"].as_str().map_or_else(
                    || {
                        block["content"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .filter_map(|part| part["text"].as_str())
                            .collect()
                    },
                    str::to_owned,
                )
            })
            .collect()
    }

    async fn answer(&self, api: &Api, id: &str, given: Value) -> Value {
        post(api, &format!("/assistant/questions/{id}/answer"), given).await
    }

    async fn sql(&self, sql: &'static str, values: Value) {
        sqlx::query(sql)
            .bind(values)
            .execute(&self.db)
            .await
            .expect(sql);
    }
}

fn message(answer: &Value) -> &str {
    answer["error"]["message"].as_str().unwrap_or_default()
}

#[tokio::test]
async fn every_route_needs_its_permission() {
    let Some(know) = know().await else { return };
    api(&know.events, &know.owner.holding(&["knowledge:read"]), None)
        .refuses(&[
            ("PATCH", "/assistant/settings"),
            ("POST", "/assistant/look"),
            ("POST", "/assistant/read-in"),
            ("POST", "/assistant/tell"),
            ("POST", "/assistant/questions/x/answer"),
            ("POST", "/assistant/done/x/undo"),
            ("POST", "/assistant/pages/x/check"),
            ("DELETE", "/assistant/pages/x/check"),
        ])
        .await;
    api(&know.events, &know.owner, None)
        .refuses(&[
            ("GET", "/assistant/today"),
            ("GET", "/assistant/settings"),
            ("GET", "/assistant/questions"),
            ("GET", "/assistant/questions/x"),
            ("POST", "/assistant/questions"),
            ("GET", "/assistant/done"),
            ("POST", "/assistant/ask"),
            ("GET", "/assistant/search"),
        ])
        .await;
}

#[tokio::test]
async fn an_answer_names_its_pages_and_nothing_else_is_an_answer() {
    let Some(know) = know().await else { return };
    let space = know.space().await;
    let page = know
        .page(
            &space,
            "Smoked zebrawood",
            &["Smoked zebrawood needs four days of oil."],
        )
        .await;
    let ask = async |question: &str| {
        post(&know.api, "/assistant/ask", json!({ "question": question })).await
    };
    know.next(&json!({
        "answered": true,
        "parts": [
            { "text": "Four days.", "pages": [1] },
            { "text": "Most people use linseed oil.", "pages": [] },
        ],
        "next": "Shall I plan it?", "task": "Plan the oiling of zebrawood.",
    }));
    let answer = ask("How long does smoked zebrawood need oil?").await;
    assert_eq!(answer["answered"], true);
    assert_eq!(
        answer["parts"],
        json!([{ "text": "Four days.", "sources": [0] }])
    );
    assert_eq!(answer["sources"][0]["pageId"], page);
    assert_eq!(answer["next"]["label"], "Shall I plan it?");
    assert!(sent(&know.fake).contains("four days of oil"));

    know.next(&json!({ "answered": false, "parts": [], "next": "", "task": "" }));
    let none = ask("What does smoked zebrawood cost?").await;
    assert_eq!(none["answered"], false);
    assert_eq!(none["sources"][0]["pageId"], page, "the closest page");

    know.next(&json!({ "telling": true, "answered": false, "parts": [], "next": "", "task": "" }));
    let told = ask("Smoked zebrawood needs five days from now on").await;
    assert_eq!(told["telling"], true);

    // Somebody outside the teamspace gets neither the answer nor the page.
    let stranger = know.owner.colleague();
    stranger.join().await;
    let calls = know.fake.calls().len();
    let theirs = post(
        &api(&know.events, &stranger.holding(&EDITOR), None),
        "/assistant/ask",
        json!({ "question": "smoked zebrawood oil" }),
    )
    .await;
    assert!(!theirs.to_string().contains(&page), "{theirs}");
    assert_eq!(know.fake.calls().len(), calls);

    let found = know.api.get("/assistant/search?q=zebrawood").await;
    assert_eq!(found[0]["pageId"], page);
    assert_eq!(
        found[0]["passage"],
        "Smoked zebrawood needs four days of oil."
    );
}

#[tokio::test]
async fn told_once_it_changes_both_pages_and_can_be_undone() {
    let Some(know) = know().await else { return };
    let space = know.space().await;
    let prices = know
        .page(
            &space,
            "Quokkavisit prices",
            &["A quokkavisit costs 45 euros.", "Paid in advance."],
        )
        .await;
    let faq = know
        .page(
            &space,
            "Quokkavisit questions",
            &["What is a quokkavisit? 45 euros."],
        )
        .await;
    know.next(&json!({
        "changes": [
            { "line": "p1.1", "text": "A quokkavisit costs 55 euros." },
            { "line": "p2.1", "text": "What is a quokkavisit? 55 euros." },
            { "line": "p9.1", "text": "Nowhere." },
        ],
        "title": "", "body": "", "space": 0,
        "summary": "I change this in two places. Is that right?",
    }));
    let told = post(
        &know.api,
        "/assistant/tell",
        json!({ "text": "A quokkavisit costs 55 euros now" }),
    )
    .await;
    assert_eq!(told["kind"], "tell");
    assert_eq!(told["edits"].as_array().expect("edits").len(), 2, "{told}");
    // Nothing changes before a yes.
    assert_eq!(
        know.lines(&prices).await[0],
        "A quokkavisit costs 45 euros."
    );

    let id = id_of(&told);
    let done = know.answer(&know.api, &id, json!({ "how": "yes" })).await;
    let done = done["doneIds"].as_array().expect("done").clone();
    assert_eq!(done.len(), 2);
    let changed = [
        know.lines(&prices).await.join("|"),
        know.lines(&faq).await.join("|"),
    ];
    assert!(
        changed.iter().all(|text| text.contains("55")),
        "{changed:?}"
    );
    assert!(changed[0].contains("Paid in advance."));
    let again = know
        .api
        .expect(
            409,
            "POST",
            &format!("/assistant/questions/{id}/answer"),
            json!({ "how": "yes" }),
        )
        .await;
    assert_eq!(message(&again), "This question is already answered");

    for row in &done {
        let row = row.as_str().expect("an id");
        post(&know.api, &format!("/assistant/done/{row}/undo"), json!({})).await;
    }
    assert_eq!(
        know.lines(&prices).await[0],
        "A quokkavisit costs 45 euros."
    );
    let versions = know.api.get(&format!("/pages/{prices}/versions")).await;
    assert!(versions.as_array().expect("versions").len() >= 2);
}

#[tokio::test]
async fn a_colleague_answers_what_no_page_says() {
    let Some(know) = know().await else { return };
    let kees = know.owner.colleague();
    kees.join().await;
    let kees_api = api(&know.events, &kees.holding(&EDITOR), Some(ai(&know.fake)));
    let shared = json!({ "name": "Team", "visibility": "closed" });
    let space = id_of(&kees_api.create("/spaces", shared).await);
    let asked = post(
        &know.api,
        "/assistant/questions",
        json!({ "question": "Do we ship to Norway?", "to": kees.user_id() }),
    )
    .await;
    let id = id_of(&asked);
    // It waits for Kees, not for who asked.
    let mine = know.api.get("/assistant/questions").await;
    assert!(!mine.to_string().contains(&id));
    let theirs = kees_api.get("/assistant/questions").await;
    assert_eq!(theirs[0]["id"], id.as_str());
    assert_eq!(theirs[0]["askedBy"], know.owner.user_id());

    know.say(&json!({ "title": "Shipping to Norway", "body": "Yes, in ten days.", "space": 1 }));
    let read = know
        .answer(
            &kees_api,
            &id,
            json!({ "how": "words", "text": "yes takes ten days" }),
        )
        .await;
    assert_eq!(read["status"], "open", "they read the page first");
    assert_eq!(read["page"]["title"], "Shipping to Norway");
    let kept = know
        .answer(&kees_api, &id, json!({ "how": "yes", "spaceId": space }))
        .await;
    let page = kees_api
        .get(&format!(
            "/pages/{}",
            kept["pageId"].as_str().expect("a page")
        ))
        .await;
    assert_eq!(page["title"], "Shipping to Norway");
    let today = know.api.get("/assistant/today").await;
    assert_eq!(today["told"][0]["id"], id.as_str());
    assert_eq!(today["told"][0]["outcome"]["by"], kees.user_id());
    know.answer(&know.api, &id, json!({ "how": "seen" })).await;
    assert_eq!(know.api.get("/assistant/today").await["told"], json!([]));
}

#[tokio::test]
async fn a_look_proposes_what_a_meeting_said_and_only_once() {
    let Some(know) = know().await else { return };
    let space = know.space().await;
    let page = know
        .page(
            &space,
            "Finishing narwhal oak",
            &["Narwhal oak needs three days of oil.", "Then wax."],
        )
        .await;
    let user = know.owner.user_id();
    let meeting = weldsuite_kit::generate_id("mtg");
    know.sql(
        "insert into meetings (id, title, organizer_id) \
         values ($1->>0, 'Workshop week', $1->>1)",
        json!([meeting, user]),
    )
    .await;
    know.sql(
        "insert into meeting_sessions (id, meeting_id, started_by, started_by_name, status, ended_at, participants, summary_text) \
         values ($1->>0, $1->>1, 'x', 'x', 'ended', now(), $1->2, $1->>3)",
        json!([
            weldsuite_kit::generate_id("msn"),
            meeting,
            [{ "userId": user }],
            "Finishing narwhal oak: we decided narwhal oak gets four days of oil from now on."
        ]),
    )
    .await;
    let change = |quote: &str| {
        json!({ "item": 1, "line": "p1.1", "text": "Narwhal oak needs four days of oil.",
            "quote": quote, "question": "Narwhal oak needs four days. Shall I change it?",
            "area": "work" })
    };
    let nothing =
        json!({ "items": [], "title": "", "body": "", "space": 0, "question": "", "area": "work" });
    // One vector per page or meeting it looks up.
    know.next(&json!({
        "changes": [change("the boss said five days"), change("narwhal oak gets four days of oil")],
        "page": nothing,
    }));
    let today = know.api.get("/assistant/today").await;
    assert_eq!(today["lookDue"], true);
    let looked = post(&know.api, "/assistant/look", json!({})).await;
    assert_eq!(looked["looked"], true);
    assert_eq!(looked["found"], 1, "a made up quote is no proof: {looked}");

    let today = know.api.get("/assistant/today").await;
    assert_eq!(today["lookDue"], false);
    let question = &today["questions"][0];
    assert_eq!(question["kind"], "change");
    assert_eq!(question["sources"][0]["title"], "Workshop week");
    assert_eq!(
        question["sources"][0]["url"],
        format!("/weldmeet/{meeting}")
    );
    let again = post(&know.api, "/assistant/look", json!({})).await;
    assert_eq!(again["looked"], false);

    // Somebody changed the line meanwhile, so there is nothing to ask.
    let content = |text: &str| {
        json!({ "contentJson": [{ "type": "paragraph", "content": [
            { "type": "text", "text": text, "styles": {} }] }], "contentText": text })
    };
    let path = format!("/pages/{page}/content");
    know.api
        .expect(200, "PUT", &path, content("Narwhal oak: ask Kees."))
        .await;
    assert_eq!(know.api.get("/assistant/questions").await, json!([]));
    know.api
        .expect(
            200,
            "PUT",
            &path,
            content("Narwhal oak needs three days of oil."),
        )
        .await;
    let id = id_of(&know.api.get("/assistant/questions").await[0]);
    know.answer(&know.api, &id, json!({ "how": "yes" })).await;
    assert_eq!(
        know.lines(&page).await,
        ["Narwhal oak needs four days of oil."]
    );
    let done = know.api.get("/assistant/done").await;
    assert_eq!(done["items"][0]["what"], "page_changed");
    assert_eq!(done["items"][0]["why"], "weldmeet");
    assert_eq!(done["items"][0]["params"]["from"], "Workshop week");
}

#[tokio::test]
async fn a_colleagues_new_number_is_put_on_the_page() {
    let Some(know) = know().await else { return };
    let space = know.space().await;
    let who = weldsuite_kit::generate_id("n");
    let page = know
        .page(
            &space,
            "Who to call",
            &[&format!("Ask Wim {who}, 06 12 34 56 78.")],
        )
        .await;
    know.sql(
        "insert into workspace_members (id, user_id, name, email, phone, status, member_type, updated_at) \
         values ($1->>0, $1->>0, $1->>1, $1->>0 || '@example.test', '+31 6 87654321', 'ACTIVE', 'INTERNAL', now() + interval '1 second')",
        json!([weldsuite_kit::generate_id("wm"), format!("Wim {who}")]),
    )
    .await;
    // Without AI too: it is a fixed rule.
    let plain = api(&know.events, &know.owner.holding(&EDITOR), None);
    let looked = post(&plain, "/assistant/look", json!({})).await;
    assert_eq!(looked["changed"], 1, "{looked}");
    assert_eq!(
        know.lines(&page).await,
        [format!("Ask Wim {who}, +31 6 87654321.")]
    );
}

#[tokio::test]
async fn an_old_page_is_checked_once_in_a_while() {
    let Some(know) = know().await else { return };
    let space = know.space().await;
    let page = know
        .page(&space, "Opening hours", &["We are open from nine to five."])
        .await;
    assert_eq!(know.api.get("/assistant/today").await["check"], Value::Null);
    know.sql(
        "update knowledge_pages set updated_at = now() - interval '300 days' where id = $1->>0",
        json!([page]),
    )
    .await;
    let check = know.api.get("/assistant/today").await["check"].clone();
    assert_eq!(check["pageId"], page);
    assert_eq!(check["line"], "We are open from nine to five.");
    let path = format!("/assistant/pages/{page}/check");
    post(&know.api, &path, json!({})).await;
    assert_eq!(know.api.get("/assistant/today").await["check"], Value::Null);
    know.api.expect(200, "DELETE", &path, Value::Null).await;
    assert_eq!(
        know.api.get("/assistant/today").await["check"]["pageId"],
        page
    );
}

#[tokio::test]
async fn two_pages_that_disagree_wait_for_a_person() {
    let Some(know) = know().await else { return };
    let space = know.space().await;
    let first = know
        .page(
            &space,
            "Axolotl returns",
            &["Axolotl returns within 14 days."],
        )
        .await;
    let second = know
        .page(
            &space,
            "Axolotl service",
            &["Axolotl returns within 30 days."],
        )
        .await;
    // Both pages changed: a vector for each.
    let _ = know
        .fake
        .clone()
        .reply_embeddings(vec![vec![0.1; 1024]])
        .reply_embeddings(vec![vec![0.1; 1024]])
        .reply_json(&json!({
            "a": "p1.1", "b": "p2.1", "question": "What counts for returns?",
            "aText": "A says what B says", "bText": "B says what A says", "area": "customers",
        }));
    let looked = post(&know.api, "/assistant/look", json!({})).await;
    assert_eq!(looked["found"], 1, "{looked}");
    let question = know.api.get("/assistant/questions").await[0].clone();
    assert_eq!(question["kind"], "conflict");
    let id = id_of(&question);
    let refused = know
        .api
        .expect(
            400,
            "POST",
            &format!("/assistant/questions/{id}/answer"),
            json!({ "how": "yes" }),
        )
        .await;
    assert_eq!(
        message(&refused),
        "There is no such answer to this question"
    );
    know.answer(&know.api, &id, json!({ "how": "a" })).await;
    // The newest page is read first: it is page A and stays as it is.
    assert_eq!(
        know.lines(&second).await,
        ["Axolotl returns within 30 days."]
    );
    assert_eq!(know.lines(&first).await, ["B says what A says"]);
}

#[tokio::test]
async fn the_first_day_writes_down_what_it_reads() {
    let Some(know) = know().await else { return };
    let space = know.space().await;
    let user = know.owner.user_id();
    let project = weldsuite_kit::generate_id("prj");
    know.sql(
        "insert into projects (id, created_at, updated_at, name, description, status) \
         values ($1->>0, now(), now(), 'Kitchen Jansen', $1->>1, 'Completed')",
        json!([
            project,
            "Measured in week one, drawn in week two, made in four weeks and placed in two days by Kees."
        ]),
    )
    .await;
    know.sql(
        "insert into project_members (id, project_id, user_id) values ($1->>0, $1->>1, $1->>2)",
        json!([weldsuite_kit::generate_id("pmb"), project, user]),
    )
    .await;
    know.say(&json!({ "pages": [
        { "items": [1], "title": "How a kitchen goes", "body": "Measure, draw, make, place.",
          "space": 1, "question": "Is this how a kitchen goes?" },
        { "items": [7], "title": "Made up", "body": "From nothing.", "space": 1, "question": "?" },
    ] }));
    let read = post(
        &know.api,
        "/assistant/read-in",
        json!({ "sources": ["projects"] }),
    )
    .await;
    assert_eq!(read["read"], 1);
    let questions = read["questions"].as_array().expect("questions");
    assert_eq!(questions.len(), 1, "a page needs something it comes from");
    let id = id_of(&questions[0]);
    let kept = know
        .answer(&know.api, &id, json!({ "how": "yes", "spaceId": space }))
        .await;
    let page = kept["pageId"].as_str().expect("a page");
    assert_eq!(know.lines(page).await, ["Measure, draw, make, place."]);
    // Only this way round: other tests leave open pages in the same database.
    assert_eq!(know.api.get("/assistant/today").await["empty"], false);
    // Taking it back puts it in the trash.
    let row = kept["doneIds"][0].as_str().expect("a row");
    post(&know.api, &format!("/assistant/done/{row}/undo"), json!({})).await;
    know.api
        .expect(404, "GET", &format!("/pages/{page}"), Value::Null)
        .await;
}

/// Mail and the phone read only the teamspaces an admin switched on for customers.
#[tokio::test]
async fn customers_hear_only_what_was_switched_on() {
    let Some(know) = know().await else { return };
    let space = know.space().await;
    let page = know
        .page(&space, "Prices", &["A visit costs quinquaginta euros"])
        .await;
    let heard = async || {
        let found = weldsuite_know_domain::retrieval::for_customers(
            &know.db,
            None,
            "ws_1",
            None,
            "What costs quinquaginta?",
            5,
        )
        .await
        .expect("a search");
        found.iter().any(|found| found.page.id == page)
    };
    assert!(!heard().await);
    let manager = api(
        &know.events,
        &know.owner.holding(&["knowledge:read", "knowledge:manage"]),
        None,
    );
    let customers = async |on: bool| {
        manager
            .patch(
                "/assistant/settings",
                json!({ "spaces": { (space.as_str()): { "team": true, "customers": on } } }),
            )
            .await;
    };
    customers(true).await;
    assert!(heard().await);
    customers(false).await;
    assert!(!heard().await);
}
