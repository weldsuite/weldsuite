//! The numbers of WeldCall, WeldMeet, WeldCalendar, WeldMerge, WeldKnow,
//! WeldChat and WeldData on the real tenant schema, asked as WeldInsights,
//! the public API and the agents ask them: what each metric counts, and whose
//! records a member's permissions let them count.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set and returns early otherwise.
//! The database is shared: each test's rows have ids starting with its own
//! prefix, replaced at its start and removed at its end, and lie in March
//! 2019, where no other test has any.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use serde_json::{Value, json};
use weldsuite_analytics::Via;
use weldsuite_analytics::response::MetricsRequest;
use weldsuite_db::PgPool;
use weldsuite_insights_domain::{App, Asker, metrics, overview};
use weldsuite_permissions::Grants;
use weldsuite_testkit::tenant_db;

const MARCH: &str = "2019-03-01..2019-03-31";

async fn run(db: &PgPool, sql: &'static str) {
    sqlx::raw_sql(sql).execute(db).await.expect("the fixtures");
}

/// A member with exactly `keys`, and `<app>:analytics:read`.
struct Member<'a> {
    db: &'a PgPool,
    id: &'a str,
    app: App,
    grants: Grants,
}

impl<'a> Member<'a> {
    fn new(db: &'a PgPool, id: &'a str, app: App, keys: &[&str]) -> Self {
        let analytics = format!("{}:analytics:read", app.code());
        let keys = keys.iter().map(|key| (*key).to_owned());
        let grants = Grants {
            permissions: keys.chain([analytics]).collect(),
            denies: Vec::new(),
        };
        Self {
            db,
            id,
            app,
            grants,
        }
    }

    async fn ask(&self, ask: Value) -> Value {
        let asker = Asker {
            db: self.db,
            master: None,
            workspace_id: "ws_app_numbers",
            user_id: Some(self.id),
            grants: Some(&self.grants),
            via: Via::Platform,
        };
        let request = json!({ "range": MARCH, "metrics": [ask] });
        let request: MetricsRequest = serde_json::from_value(request).expect("a request");
        let answer = metrics(&asker, self.app, &request).await.expect("answers");
        let answer = serde_json::to_value(answer).expect("json");
        answer["results"][0].clone()
    }

    /// The number of March, short.
    async fn total(&self, id: &str) -> String {
        short(&self.ask(json!({ "id": id })).await["value"])
    }

    /// Each row of the number split by `dimension`: `label value`, sorted.
    async fn by(&self, id: &str, dimension: &str) -> Vec<String> {
        let answer = self.ask(json!({ "id": id, "groupBy": dimension })).await;
        let rows = answer["breakdown"]["rows"]
            .as_array()
            .unwrap_or_else(|| panic!("no breakdown: {answer}"));
        let mut rows: Vec<String> = rows
            .iter()
            .map(|row| {
                let label = row["label"].as_str().expect("a label");
                format!("{label} {}", short(&row["value"]))
            })
            .collect();
        rows.sort();
        rows
    }

    /// Whether the number is refused.
    async fn refused(&self, id: &str) -> bool {
        let answer = self.ask(json!({ "id": id })).await;
        answer["value"].is_null() && !answer["error"].is_null()
    }
}

/// `3` of a count, `1/2` of a share, `120s of 2` of a length (its median)
/// and how many were measured.
fn short(value: &Value) -> String {
    match value["kind"].as_str() {
        Some("count") => value["value"].to_string(),
        Some("ratio") => format!("{}/{}", value["numerator"], value["denominator"]),
        Some("duration") => format!("{}s of {}", value["medianSeconds"], value["count"]),
        _ => panic!("no value: {value}"),
    }
}

const CALL_CLEANUP: &str = r"
delete from voip_calls where id like 'inc\_%';
delete from helpdesk_departments where id like 'inc\_%';
delete from workspace_members where id like 'inc\_%';
";

/// Six calls: answered, placed, gone to voicemail, missed, still going, and
/// one of February.
const CALLS: &str = r"
insert into workspace_members (id, user_id, name) values ('inc_m1', 'inc_ann', 'Ann'), ('inc_m2', 'inc_bob', 'Bob');
insert into helpdesk_departments (id, name) values ('inc_sales', 'Sales');
insert into voip_calls (id, user_id, direction, from_number, to_number, department_id, outcome, initiated_at, queue_entered_at, answered_at, agent_answered_at, ended_at, duration) values
    ('inc_1', 'inc_ann', 'inbound', '1', '2', 'inc_sales', 'answered', '2019-03-02 10:00', '2019-03-02 10:00', '2019-03-02 10:00', '2019-03-02 10:00:30', '2019-03-02 10:03', 150),
    ('inc_2', 'inc_ann', 'outbound', '1', '2', null, null, '2019-03-03 10:00', null, '2019-03-03 10:00', null, '2019-03-03 10:02', 90),
    ('inc_3', 'system', 'inbound', '1', '2', 'inc_sales', 'voicemail', '2019-03-03 11:00', '2019-03-03 11:00', '2019-03-03 11:00', null, '2019-03-03 11:01', 40),
    ('inc_4', 'inc_bob', 'inbound', '1', '2', null, 'missed', '2019-03-04 10:00', null, null, null, '2019-03-04 10:01', 0),
    ('inc_5', 'inc_bob', 'outbound', '1', '2', null, null, '2019-03-05 10:00', null, null, null, null, null),
    ('inc_6', 'inc_ann', 'inbound', '1', '2', null, 'answered', '2019-02-10 10:00', null, '2019-02-10 10:00', null, '2019-02-10 10:09', 540);
";

#[tokio::test]
async fn calls_are_answered_by_a_person_or_missed() {
    let Some(db) = tenant_db() else { return };
    run(&db, CALL_CLEANUP).await;
    run(&db, CALLS).await;
    let keys = ["activities:read", "activities:scope:all"];
    let all = Member::new(&db, "inc_boss", App::Call, &keys);
    assert_eq!(all.total("call.calls").await, "5");
    let before = all.ask(json!({ "id": "call.calls" })).await["previous"].clone();
    assert_eq!(short(&before), "1");
    assert_eq!(all.total("call.talk_minutes").await, "4");
    assert_eq!(all.total("call.call_length").await, "120s of 2");
    assert_eq!(all.total("call.answer_rate").await, "2/4");
    assert_eq!(all.total("call.missed").await, "2");
    assert_eq!(all.total("call.wait_time").await, "30s of 1");
    let by_direction = all.by("call.calls", "direction").await;
    assert_eq!(by_direction, ["inbound 3", "outbound 2"]);
    let by_member = all.by("call.calls", "member").await;
    assert_eq!(by_member, ["Ann 2", "Bob 2", "Not set 1"]);
    let by_department = all.by("call.missed", "department").await;
    assert_eq!(by_department, ["Not set 1", "Sales 1"]);
    let placed = json!({ "id": "call.calls", "filters": { "direction": "outbound" } });
    assert_eq!(short(&all.ask(placed).await["value"]), "2");

    let own = Member::new(&db, "inc_ann", App::Call, &["activities:read"]);
    assert_eq!(own.total("call.calls").await, "2");
    assert_eq!(own.total("call.missed").await, "0");
    let analyst = Member::new(&db, "inc_ann", App::Call, &[]);
    assert!(analyst.refused("call.calls").await);
    run(&db, CALL_CLEANUP).await;
}

const MEET_CLEANUP: &str = r"
delete from meeting_sessions where id like 'inm\_%';
delete from meetings where id like 'inm\_%';
";

/// A meeting held twice, a colleague's that is still going, and a deleted
/// one.
const MEETINGS: &str = r#"
insert into meetings (id, title, organizer_id, deleted_at) values
    ('inm_1', 'Standup', 'inm_ann', null), ('inm_2', 'Review', 'inm_bob', null), ('inm_3', 'Gone', 'inm_ann', '2019-03-20');
insert into meeting_sessions (id, meeting_id, session_type, started_by, started_by_name, started_at, ended_at, duration, participants, recording_status) values
    ('inm_s1', 'inm_1', 'video', 'inm_ann', 'Ann', '2019-03-04 09:00', '2019-03-04 09:30', 1800, '[{"id":"a"},{"id":"b"}]', 'completed'),
    ('inm_s2', 'inm_1', 'video', 'inm_ann', 'Ann', '2019-03-05 09:00', '2019-03-05 09:10', 600, '[{"id":"a"}]', 'deleted'),
    ('inm_s3', 'inm_2', 'audio', 'inm_bob', 'Bob', '2019-03-06 09:00', null, null, '[{"id":"c"}]', null),
    ('inm_s4', 'inm_3', 'video', 'inm_ann', 'Ann', '2019-03-06 09:00', '2019-03-06 10:00', 3600, '[{"id":"a"}]', null);
"#;

#[tokio::test]
async fn a_meeting_counts_each_time_it_is_held() {
    let Some(db) = tenant_db() else { return };
    run(&db, MEET_CLEANUP).await;
    run(&db, MEETINGS).await;
    let keys = ["meetings:read", "meetings:scope:all"];
    let all = Member::new(&db, "inm_boss", App::Meet, &keys);
    assert_eq!(all.total("meet.meetings").await, "3");
    assert_eq!(all.total("meet.minutes").await, "40");
    assert_eq!(all.total("meet.length").await, "1200s of 2");
    assert_eq!(all.total("meet.participants").await, "4");
    assert_eq!(all.total("meet.recorded").await, "1");
    let by_type = all.by("meet.meetings", "meeting_type").await;
    assert_eq!(by_type, ["audio 1", "video 2"]);
    assert_eq!(all.by("meet.meetings", "organizer").await.len(), 2);

    let own = Member::new(&db, "inm_ann", App::Meet, &["meetings:read"]);
    assert_eq!(own.total("meet.meetings").await, "2");
    let analyst = Member::new(&db, "inm_ann", App::Meet, &[]);
    assert!(analyst.refused("meet.meetings").await);
    run(&db, MEET_CLEANUP).await;
}

const CALENDAR_CLEANUP: &str = r"
delete from calendar_bookings where id like 'ina\_%';
delete from calendar_booking_pages where id like 'ina\_%';
delete from calendar_events where id like 'ina\_%';
delete from calendar_shares where id like 'ina\_%';
delete from calendars where id like 'ina\_%';
";

/// Bookings on two people's pages; events in someone's own calendar, in one
/// shared with them, and in one that isn't.
const CALENDARS: &str = r"
insert into calendar_booking_pages (id, name, slug, owner_id, duration, availability) values
    ('ina_p1', 'Intro', 'ina-intro', 'ina_ann', 30, '{}'), ('ina_p2', 'Demo', 'ina-demo', 'ina_bob', 60, '{}');
insert into calendar_bookings (id, booking_page_id, booker_name, booker_email, created_at, start_time, end_time, status, deleted_at) values
    ('ina_b1', 'ina_p1', 'X', 'x@example.com', '2019-03-02', '2019-03-05 09:00', '2019-03-05 09:30', 'confirmed', null),
    ('ina_b2', 'ina_p1', 'X', 'x@example.com', '2019-03-03', '2019-03-06 09:00', '2019-03-06 09:30', 'cancelled', null),
    ('ina_b3', 'ina_p2', 'X', 'x@example.com', '2019-02-20', '2019-03-07 09:00', '2019-03-07 10:00', 'confirmed', null),
    ('ina_b4', 'ina_p1', 'X', 'x@example.com', '2019-03-04', '2019-03-08 09:00', '2019-03-08 09:30', 'confirmed', '2019-03-05');
insert into calendars (id, name, owner_id) values ('ina_c1', 'Mine', 'ina_ann'), ('ina_c2', 'Team', 'ina_bob'), ('ina_c3', 'Private', 'ina_bob');
insert into calendar_shares (id, calendar_id, shared_with_id, shared_by_id) values ('ina_s1', 'ina_c2', 'ina_ann', 'ina_bob');
insert into calendar_events (id, title, type, start_time, end_time, all_day, status, calendar_id, organizer_id) values
    ('ina_e1', 'One', 'meeting', '2019-03-04 09:00', '2019-03-04 10:00', false, 'confirmed', 'ina_c1', 'ina_ann'),
    ('ina_e2', 'Two', 'call', '2019-03-04 09:00', '2019-03-04 09:30', false, 'confirmed', 'ina_c2', 'ina_bob'),
    ('ina_e3', 'Three', 'meeting', '2019-03-04 09:00', '2019-03-04 12:00', false, 'confirmed', 'ina_c3', 'ina_bob'),
    ('ina_e4', 'Fair', 'event', '2019-03-05 00:00', '2019-03-06 00:00', true, 'confirmed', 'ina_c1', 'ina_ann'),
    ('ina_e5', 'Off', 'meeting', '2019-03-05 09:00', '2019-03-05 10:00', false, 'cancelled', 'ina_c1', 'ina_ann');
";

#[tokio::test]
async fn bookings_and_events_follow_the_pages_and_calendars_someone_sees() {
    let Some(db) = tenant_db() else { return };
    run(&db, CALENDAR_CLEANUP).await;
    run(&db, CALENDARS).await;
    let keys = ["bookings:read", "events:read"];
    let own = Member::new(&db, "ina_ann", App::Calendar, &keys);
    assert_eq!(own.total("calendar.bookings").await, "2");
    assert_eq!(own.total("calendar.appointments").await, "1");
    assert_eq!(own.total("calendar.booked_minutes").await, "30");
    assert_eq!(own.total("calendar.cancellation_rate").await, "1/2");
    assert_eq!(own.total("calendar.events").await, "3");
    assert_eq!(own.total("calendar.event_minutes").await, "90");
    let by_calendar = own.by("calendar.events", "calendar").await;
    assert_eq!(by_calendar, ["Mine 2", "Team 1"]);
    let by_type = own.by("calendar.event_minutes", "event_type").await;
    assert_eq!(by_type, ["call 30", "meeting 60"]);

    // Every page's bookings, but still only the calendars they see.
    let keys = ["bookings:read", "bookings:scope:all", "events:read"];
    let all = Member::new(&db, "ina_ann", App::Calendar, &keys);
    let by_page = all.by("calendar.appointments", "booking_page").await;
    assert_eq!(by_page, ["Demo 1", "Intro 1"]);
    assert_eq!(all.by("calendar.appointments", "member").await.len(), 2);
    assert_eq!(all.total("calendar.events").await, "3");

    let booker = Member::new(&db, "ina_ann", App::Calendar, &["bookings:read"]);
    assert_eq!(booker.total("calendar.bookings").await, "2");
    assert!(booker.refused("calendar.events").await);
    run(&db, CALENDAR_CLEANUP).await;
}

const MERGE_CLEANUP: &str = r"
delete from merge_pull_requests where id like 'ing\_%';
delete from merge_repositories where id like 'ing\_%';
delete from merge_issues where id like 'ing\_%';
delete from merge_teams where id like 'ing\_%';
";

/// Pull requests in a connected and in a disconnected repository, and issues
/// in every state.
const MERGES: &str = r"
insert into merge_repositories (id, connection_id, provider, external_id, full_name, created_by_user_id, deleted_at) values
    ('ing_r1', 'ing_c', 'github', 'ing_1', 'acme/shop', 'ing_ann', null), ('ing_r2', 'ing_c', 'github', 'ing_2', 'acme/old', 'ing_ann', now());
insert into merge_pull_requests (id, repository_id, provider, external_id, number, title, state, url, author_login, provider_created_at, provider_updated_at, merged_at) values
    ('ing_p1', 'ing_r1', 'github', '1', 1, 'One', 'merged', 'u', 'ann', '2019-03-01 12:00Z', '2019-03-02 12:00Z', '2019-03-02 12:00Z'),
    ('ing_p2', 'ing_r1', 'github', '2', 2, 'Two', 'open', 'u', 'bob', '2019-03-03 12:00Z', '2019-03-03 12:00Z', null),
    ('ing_p3', 'ing_r2', 'github', '3', 3, 'Three', 'merged', 'u', 'ann', '2019-03-03 12:00Z', '2019-03-03 12:00Z', '2019-03-04 12:00Z');
insert into merge_teams (id, key, name, created_by_user_id) values ('ing_t', 'INGX', 'Web team', 'ing_ann');
insert into merge_issues (id, team_id, number, title, creator_user_id, assignee_user_id, created_at, started_at, completed_at, canceled_at) values
    ('ing_i1', 'ing_t', 1, 'One', 'ing_ann', 'ing_ann', '2019-03-01 12:00Z', '2019-03-02 12:00Z', '2019-03-04 12:00Z', null),
    ('ing_i2', 'ing_t', 2, 'Two', 'ing_ann', null, '2019-03-01 12:00Z', null, '2019-03-05 12:00Z', null),
    ('ing_i3', 'ing_t', 3, 'Three', 'ing_ann', null, '2019-03-01 12:00Z', null, null, '2019-03-05 12:00Z'),
    ('ing_i4', 'ing_t', 4, 'Four', 'ing_ann', null, '2019-03-01 12:00Z', null, null, null);
";

#[tokio::test]
async fn pull_requests_and_issues_count_in_what_is_connected() {
    let Some(db) = tenant_db() else { return };
    run(&db, MERGE_CLEANUP).await;
    run(&db, MERGES).await;
    let keys = ["merge_pull_requests:read", "merge_issues:read"];
    let member = Member::new(&db, "ing_ann", App::Merge, &keys);
    assert_eq!(member.total("merge.opened").await, "2");
    assert_eq!(member.total("merge.merged").await, "1");
    assert_eq!(member.total("merge.time_to_merge").await, "86400s of 1");
    let by_repository = member.by("merge.merged", "repository").await;
    assert_eq!(by_repository, ["acme/shop 1"]);
    let by_author = member.by("merge.opened", "author").await;
    assert_eq!(by_author, ["ann 1", "bob 1"]);
    assert_eq!(member.total("merge.issues_completed").await, "2");
    assert_eq!(member.total("merge.issue_time").await, "172800s of 1");
    // Counted now, so another test's rows can be in the total.
    let open = member.by("merge.open_issues", "team").await;
    assert!(open.contains(&"Web team 1".to_owned()), "{open:?}");
    let open = member.by("merge.open_pull_requests", "repository").await;
    assert!(open.contains(&"acme/shop 1".to_owned()), "{open:?}");

    let reviewer = Member::new(&db, "ing_ann", App::Merge, &["merge_pull_requests:read"]);
    assert_eq!(reviewer.total("merge.merged").await, "1");
    assert!(reviewer.refused("merge.issues_completed").await);
    run(&db, MERGE_CLEANUP).await;
}

const KNOW_CLEANUP: &str = r"
delete from knowledge_page_versions where id like 'ink\_%';
delete from knowledge_pages where id like 'ink\_%';
delete from knowledge_space_members where id like 'ink\_%';
delete from knowledge_spaces where id like 'ink\_%';
";

/// Pages in a space someone is in and in one they are not, one of them in
/// the trash.
const KNOWLEDGE: &str = r"
insert into knowledge_spaces (id, name, kind, visibility) values ('ink_s1', 'Handbook', 'team', 'private'), ('ink_s2', 'Board', 'team', 'private');
insert into knowledge_space_members (id, space_id, user_id, role) values ('ink_m1', 'ink_s1', 'ink_ann', 'member'), ('ink_m2', 'ink_s2', 'ink_bob', 'owner');
insert into knowledge_pages (id, space_id, title, created_by, created_at, updated_at, deleted_at) values
    ('ink_p1', 'ink_s1', 'Leave', 'ink_ann', '2019-03-02', '2019-03-02', null),
    ('ink_p2', 'ink_s1', 'Travel', 'ink_bob', '2019-03-03', now(), null),
    ('ink_p3', 'ink_s1', 'Gone', 'ink_ann', '2019-03-03', '2019-03-03', '2019-03-04'),
    ('ink_p4', 'ink_s2', 'Budget', 'ink_bob', '2019-03-03', '2019-03-03', null);
insert into knowledge_page_versions (id, page_id, content, created_by_id, created_at) values
    ('ink_v1', 'ink_p1', '{}', 'ink_ann', '2019-03-02'), ('ink_v2', 'ink_p1', '{}', 'ink_bob', '2019-03-05'), ('ink_v3', 'ink_p4', '{}', 'ink_bob', '2019-03-05');
";

#[tokio::test]
async fn pages_count_in_the_spaces_someone_reads() {
    let Some(db) = tenant_db() else { return };
    run(&db, KNOW_CLEANUP).await;
    run(&db, KNOWLEDGE).await;
    let ann = Member::new(&db, "ink_ann", App::Know, &["knowledge:read"]);
    assert_eq!(ann.total("know.pages_created").await, "2");
    assert_eq!(ann.total("know.edits").await, "2");
    assert_eq!(ann.by("know.edits", "space").await, ["Handbook 2"]);
    assert_eq!(ann.by("know.edits", "member").await.len(), 2);
    // Counted now, so another test's open space can be in the total.
    let stale = ann.by("know.stale_pages", "space").await;
    assert!(stale.contains(&"Handbook 1".to_owned()), "{stale:?}");
    let pages = ann.by("know.pages", "space").await;
    assert!(pages.contains(&"Handbook 2".to_owned()), "{pages:?}");
    assert!(!pages.contains(&"Board 1".to_owned()), "{pages:?}");

    let bob = Member::new(&db, "ink_bob", App::Know, &["knowledge:read"]);
    assert_eq!(bob.by("know.pages_created", "space").await, ["Board 1"]);
    let analyst = Member::new(&db, "ink_ann", App::Know, &[]);
    assert!(analyst.refused("know.pages").await);
    run(&db, KNOW_CLEANUP).await;
}

const CHAT_CLEANUP: &str = r"
delete from chat_calls where id like 'inh\_%';
delete from chat_messages where id like 'inh\_%';
delete from chat_channel_members where id like 'inh\_%';
delete from chat_channels where id like 'inh\_%';
";

/// A public channel, a direct chat of Ann and Bob, and a private channel of
/// Bob's.
const CHATS: &str = r"
insert into chat_channels (id, name, slug, type) values ('inh_pub', 'general', 'inh-pub', 'public'), ('inh_dm', 'ann-bob', 'inh-dm', 'dm'), ('inh_priv', 'plans', 'inh-priv', 'private');
insert into chat_channel_members (id, channel_id, user_id) values ('inh_m1', 'inh_dm', 'inh_ann'), ('inh_m2', 'inh_dm', 'inh_bob'), ('inh_m3', 'inh_priv', 'inh_bob');
insert into chat_messages (id, channel_id, author_id, author_name, content, type, parent_id, has_attachments, created_at, deleted_at) values
    ('inh_1', 'inh_pub', 'inh_ann', 'Ann', 'hi', 'message', null, false, '2019-03-02', null),
    ('inh_2', 'inh_pub', 'inh_bob', 'Bob', 'hi', 'message', 'inh_1', true, '2019-03-03', null),
    ('inh_3', 'inh_pub', 'inh_bob', 'Bob', 'oops', 'message', null, false, '2019-03-03', '2019-03-03'),
    ('inh_4', 'inh_pub', 'system', 'System', 'joined', 'system', null, false, '2019-03-03', null),
    ('inh_5', 'inh_dm', 'inh_ann', 'Ann', 'psst', 'message', null, false, '2019-03-04', null),
    ('inh_6', 'inh_priv', 'inh_bob', 'Bob', 'secret', 'message', null, false, '2019-03-04', null);
insert into chat_calls (id, channel_id, initiator_id, initiator_name, status, duration, created_at) values
    ('inh_c1', 'inh_dm', 'inh_ann', 'Ann', 'ended', 300, '2019-03-04'), ('inh_c2', 'inh_dm', 'inh_ann', 'Ann', 'missed', 60, '2019-03-04'), ('inh_c3', 'inh_priv', 'inh_bob', 'Bob', 'ended', 900, '2019-03-04');
";

#[tokio::test]
async fn messages_count_in_the_conversations_someone_sees() {
    let Some(db) = tenant_db() else { return };
    run(&db, CHAT_CLEANUP).await;
    run(&db, CHATS).await;
    let ann = Member::new(&db, "inh_ann", App::Chat, &["messages:read"]);
    assert_eq!(ann.total("chat.messages").await, "3");
    assert_eq!(ann.total("chat.replies").await, "1");
    assert_eq!(ann.total("chat.files").await, "1");
    assert_eq!(ann.total("chat.calls").await, "2");
    assert_eq!(ann.total("chat.call_minutes").await, "5");
    let by_channel = ann.by("chat.messages", "channel").await;
    assert_eq!(by_channel, ["Direct messages 1", "general 2"]);
    let by_type = ann.by("chat.messages", "channel_type").await;
    assert_eq!(by_type, ["dm 1", "public 2"]);

    let bob = Member::new(&db, "inh_bob", App::Chat, &["messages:read"]);
    assert_eq!(bob.total("chat.messages").await, "4");
    assert_eq!(bob.total("chat.call_minutes").await, "20");
    let outsider = Member::new(&db, "inh_eve", App::Chat, &["messages:read"]);
    let by_channel = outsider.by("chat.messages", "channel").await;
    assert_eq!(by_channel, ["general 2"]);
    let analyst = Member::new(&db, "inh_ann", App::Chat, &[]);
    assert!(analyst.refused("chat.messages").await);
    run(&db, CHAT_CLEANUP).await;
}

const DATA_CLEANUP: &str = r"
delete from welddata_cells where id like 'ind\_%';
delete from welddata_leads where id like 'ind\_%';
delete from welddata_columns where id like 'ind\_%';
delete from welddata_lists where id like 'ind\_%';
";

/// Four leads on a list, one converted in April, one removed since and one
/// of February, and what was looked up about them.
const LEADS: &str = r"
insert into welddata_lists (id, name) values ('ind_l', 'Bakers');
insert into welddata_columns (id, list_id, name) values ('ind_c', 'ind_l', 'Email'), ('ind_d', 'ind_l', 'Phone');
insert into welddata_leads (id, list_id, kind, industry, added_by, created_at, converted_status, converted_at, deleted_at) values
    ('ind_1', 'ind_l', 'person', 'Food', 'ind_ann', '2019-03-02', 'converted', '2019-04-02', null),
    ('ind_2', 'ind_l', 'company', null, 'ind_ann', '2019-03-03', 'pending', null, null),
    ('ind_3', 'ind_l', 'company', 'Food', 'ind_ann', '2019-03-03', 'converted', '2019-03-04', '2019-03-05'),
    ('ind_4', 'ind_l', 'person', 'Food', 'ind_ann', '2019-02-03', 'converted', '2019-03-06', null);
insert into welddata_cells (id, column_id, lead_id, status, credits_used, ran_at) values
    ('ind_x1', 'ind_c', 'ind_1', 'done', 5, '2019-03-02'), ('ind_x2', 'ind_c', 'ind_2', 'error', 2, '2019-03-02'),
    ('ind_x3', 'ind_c', 'ind_3', 'done', 5, '2019-03-02'), ('ind_x4', 'ind_d', 'ind_1', 'pending', null, null);
";

#[tokio::test]
async fn leads_convert_and_cost_credits() {
    let Some(db) = tenant_db() else { return };
    run(&db, DATA_CLEANUP).await;
    run(&db, LEADS).await;
    let member = Member::new(&db, "ind_ann", App::Data, &["prospects:read"]);
    assert_eq!(member.total("data.leads_saved").await, "2");
    assert_eq!(member.total("data.converted").await, "1");
    assert_eq!(member.total("data.conversion_rate").await, "1/2");
    assert_eq!(member.total("data.enrichments").await, "1");
    assert_eq!(member.total("data.credits").await, "7");
    assert_eq!(member.by("data.leads_saved", "list").await, ["Bakers 2"]);
    let by_kind = member.by("data.leads_saved", "lead_kind").await;
    assert_eq!(by_kind, ["company 1", "person 1"]);
    let by_industry = member.by("data.leads_saved", "industry").await;
    assert_eq!(by_industry, ["Food 1", "Not set 1"]);
    assert_eq!(member.by("data.leads_saved", "member").await.len(), 1);
    assert_eq!(member.by("data.credits", "list").await, ["Bakers 7"]);
    let analyst = Member::new(&db, "ind_ann", App::Data, &[]);
    assert!(analyst.refused("data.leads_saved").await);
    run(&db, DATA_CLEANUP).await;
}

/// Every number an overview shows is asked of the real tables, for a
/// workspace key.
#[tokio::test]
async fn the_overviews_answer() {
    let Some(db) = tenant_db() else { return };
    let key = Asker {
        db: &db,
        master: None,
        workspace_id: "ws_app_numbers",
        user_id: None,
        grants: None,
        via: Via::ApiKey,
    };
    for app in [
        App::Call,
        App::Meet,
        App::Calendar,
        App::Merge,
        App::Know,
        App::Chat,
        App::Data,
    ] {
        for range in [MARCH, "all_time", "today"] {
            let answer = overview(&key, app, Some(range), true)
                .await
                .unwrap_or_else(|error| panic!("{app:?} {range}: {error:?}"));
            let answer = serde_json::to_value(answer).expect("json");
            let tiles = answer["kpis"].as_array().expect("tiles").len();
            assert!((4..=6).contains(&tiles), "{app:?} {range}: {tiles} tiles");
        }
    }
}
