//! WeldConnect's RSS and Atom feed triggers: part of the poll tick
//! ([`crate::workflow_polls`]). Each `feed` trigger of an active workflow has
//! a `workflow_feeds` row with what the last check saw; an item that is new,
//! or that says something else when the trigger asks for changes too, starts
//! a run of the trigger's own workflow.
//!
//! - The first check of a feed (and the first after its address changed)
//!   records what is there and starts nothing: old news is no news.
//! - One check starts at most [`MAX_RUNS_PER_CHECK`] runs, oldest item
//!   first; the rest stay unseen and follow on the next ticks.
//! - A run's id is made from the item and the check before it, so a tick
//!   that dies after starting a run and is done again doesn't start a second.
//! - A feed that fails is asked less and less often, up to every
//!   [`MAX_BACKOFF_MS`], and never holds up the workspace's other polls.

use std::collections::HashSet;

use futures_util::StreamExt as _;
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::OnConflict;
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use time::PrimitiveDateTime;
use weldsuite_connect_domain::feeds::{self, Feed, FeedError, FeedItem, Fetched};
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_kit::generate_id;
use weldsuite_ports::OutboundHttp;
use weldsuite_schema::tenant::workflow_feeds::{ActiveModel, Column, Entity, Model};

use crate::workflow_events::ExecuteWorkflowRuns;
use crate::workflow_polls::{POLL_INTERVAL_MS, PollDeps, either};

/// The most runs one check of one feed starts.
pub const MAX_RUNS_PER_CHECK: usize = 20;
/// The longest a failing feed is left alone.
pub const MAX_BACKOFF_MS: i64 = 6 * 60 * 60_000;
/// The most items a row remembers.
const MAX_SEEN: usize = 2 * feeds::MAX_ITEMS;
/// Feeds of one workspace read at the same time.
const CONCURRENT_FETCHES: usize = 5;

/// One feed trigger of an active workflow.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct FeedTrigger {
    workflow_id: String,
    trigger_id: String,
    url: String,
    /// `feedItems: "new_and_updated"`: a changed item starts a run too.
    updates: bool,
}

/// The enabled feed triggers among a workflow's `triggers`.
pub(crate) fn feed_triggers(workflow_id: &str, triggers: &[Value]) -> Vec<FeedTrigger> {
    triggers
        .iter()
        .filter(|trigger| {
            trigger.get("type").and_then(Value::as_str) == Some("feed")
                && trigger.get("isEnabled") != Some(&Value::Bool(false))
        })
        .filter_map(|trigger| {
            let text = |key: &str| either(trigger, key).and_then(Value::as_str);
            Some(FeedTrigger {
                workflow_id: workflow_id.to_owned(),
                trigger_id: trigger
                    .get("id")?
                    .as_str()
                    .filter(|id| !id.is_empty())?
                    .to_owned(),
                url: text("feedUrl")?.trim().to_owned(),
                updates: text("feedItems") == Some("new_and_updated"),
            })
        })
        .collect()
}

/// How long a feed that failed `failures` times in a row is left alone.
fn backoff_ms(failures: i32) -> i64 {
    // The first failure is asked again on the next tick.
    let doublings = u32::try_from(failures - 1).unwrap_or(0).min(10);
    (POLL_INTERVAL_MS << doublings).min(MAX_BACKOFF_MS)
}

/// Is the feed of `row` to be asked at `now`?
fn is_due(row: &Model, now: PrimitiveDateTime) -> bool {
    if row.failure_count <= 1 {
        return true;
    }
    // Half a tick of slack: ticks don't start on the second.
    let wait = backoff_ms(row.failure_count) - POLL_INTERVAL_MS / 2;
    row.last_checked_at
        .is_none_or(|at| at + time::Duration::milliseconds(wait) <= now)
}

/// An item that starts a run.
struct News<'a> {
    item: &'a FeedItem,
    key: String,
    hash: String,
    updated: bool,
}

/// The items of `feed` that start a run, oldest first. The items of a feed
/// are newest first as a rule, so those without a date go by their place.
fn news<'a>(feed: &'a Feed, seen: &Map<String, Value>, updates: bool) -> Vec<News<'a>> {
    let mut out: Vec<News<'a>> = feed
        .items
        .iter()
        .rev()
        .filter_map(|item| {
            let (key, hash) = (item.key(), item.content_hash());
            let before = seen.get(&key).and_then(Value::as_str);
            let changed = before.is_some();
            let tells = match before {
                None => true,
                Some(before) => updates && before != hash,
            };
            tells.then_some(News {
                item,
                key,
                hash,
                updated: changed,
            })
        })
        .collect();
    if out.iter().all(|news| news.item.moment().is_some()) {
        out.sort_by_key(|news| news.item.moment());
    }
    out
}

/// What the row remembers after a check: every item in the feed but those
/// whose run is still to start, and the ones that dropped off the feed while
/// there is room (they may come back).
fn remember(
    feed: &Feed,
    seen: &Map<String, Value>,
    pending: &HashSet<String>,
) -> Map<String, Value> {
    let mut out = Map::new();
    for item in &feed.items {
        let key = item.key();
        if pending.contains(&key) {
            // As it was, so the next check sees the same news.
            if let Some(before) = seen.get(&key) {
                out.insert(key, before.clone());
            }
        } else {
            out.insert(key, json!(item.content_hash()));
        }
    }
    for (key, hash) in seen {
        if out.len() >= MAX_SEEN {
            break;
        }
        if !out.contains_key(key) && !pending.contains(key) {
            out.insert(key.clone(), hash.clone());
        }
    }
    out
}

/// The run's id: the same for the same item in the same state after the same
/// earlier check, in the shape of any other run's.
fn run_id(row: &Model, news: &News<'_>) -> String {
    let mut hash = Sha256::new();
    let since = row.last_success_at.map(|at| at.to_string());
    for part in [
        row.id.as_str(),
        &news.key,
        &news.hash,
        since.as_deref().unwrap_or_default(),
    ] {
        hash.update(part.as_bytes());
        hash.update([0]);
    }
    let mut id = hex::encode(hash.finalize());
    id.truncate(32);
    id
}

/// What the run receives: the item's fields as `{{trigger.<name>}}`.
fn trigger_data(news: &News<'_>, feed: &Feed, url: &str) -> Value {
    let mut data = news.item.to_json();
    data["change"] = json!(if news.updated { "updated" } else { "new" });
    data["feedTitle"] = json!(feed.title);
    data["feedUrl"] = json!(url);
    data
}

/// The trigger's row, made when it has none yet and started over when its
/// address changed.
async fn row_of(db: &PgPool, rows: &mut Vec<Model>, trigger: &FeedTrigger) -> Result<Model, DbErr> {
    let known = rows.iter().position(|row| {
        row.workflow_id == trigger.workflow_id && row.trigger_id == trigger.trigger_id
    });
    if let Some(row) = known.map(|at| rows.swap_remove(at))
        && row.url == trigger.url
    {
        return Ok(row);
    }
    let now = utc_now();
    let started_over = OnConflict::columns([Column::WorkflowId, Column::TriggerId])
        .update_columns([
            Column::UpdatedAt,
            Column::Url,
            Column::Etag,
            Column::LastModified,
            Column::Seen,
            Column::LastCheckedAt,
            Column::LastSuccessAt,
            Column::LastError,
            Column::FailureCount,
        ])
        .to_owned();
    Entity::insert(ActiveModel {
        id: Set(generate_id("wfd")),
        created_at: Set(now),
        updated_at: Set(now),
        workflow_id: Set(trigger.workflow_id.clone()),
        trigger_id: Set(trigger.trigger_id.clone()),
        url: Set(trigger.url.clone()),
        etag: Set(None),
        last_modified: Set(None),
        seen: Set(None),
        last_checked_at: Set(None),
        last_success_at: Set(None),
        last_error: Set(None),
        failure_count: Set(0),
    })
    .on_conflict(started_over)
    .exec_with_returning(&orm(db))
    .await
}

/// Stores a check's outcome. A row whose address changed meanwhile is left
/// to the next check.
async fn save(db: &PgPool, row: &Model, outcome: ActiveModel) -> Result<(), DbErr> {
    Entity::update_many()
        .set(outcome)
        .filter(Column::Id.eq(&row.id))
        .filter(Column::Url.eq(&row.url))
        .exec(&orm(db))
        .await
        .map(|_| ())
}

async fn ask(http: Option<&OutboundHttp>, row: &Model) -> Result<Fetched, FeedError> {
    let url = feeds::feed_url(&row.url).ok_or(FeedError::InvalidUrl)?;
    let http = http.ok_or(FeedError::Unreachable)?;
    // Without a first reading "nothing changed" says nothing.
    let (etag, last_modified) = match row.seen {
        Some(_) => (row.etag.as_deref(), row.last_modified.as_deref()),
        None => (None, None),
    };
    feeds::fetch(http, &url, etag, last_modified).await
}

/// Starts the runs of what is new in `feed` and stores what was seen.
async fn settle(
    deps: &PollDeps<'_>,
    trigger: &FeedTrigger,
    row: &Model,
    feed: &Feed,
    validators: (Option<String>, Option<String>),
) -> Result<usize, DbErr> {
    let now = utc_now();
    let mut started = 0;
    let mut pending = HashSet::new();
    let empty = Map::new();
    let seen = row.seen.as_ref().and_then(Value::as_object);
    if let Some(seen) = seen {
        for news in news(feed, seen, trigger.updates) {
            let runs = deps.runs.filter(|_| started < MAX_RUNS_PER_CHECK);
            if let Some(runs) = runs
                && start(deps, runs, trigger, row, &news, feed).await
            {
                started += 1;
            } else {
                pending.insert(news.key);
            }
        }
    }
    // With items still to start, the next check must get the feed again and
    // not "nothing changed".
    let (etag, last_modified) = if pending.is_empty() {
        validators
    } else {
        (None, None)
    };
    let remembered = remember(feed, seen.unwrap_or(&empty), &pending);
    save(
        deps.db,
        row,
        ActiveModel {
            updated_at: Set(now),
            etag: Set(etag),
            last_modified: Set(last_modified),
            seen: Set(Some(Value::Object(remembered))),
            last_checked_at: Set(Some(now)),
            last_success_at: Set(Some(now)),
            last_error: Set(None),
            failure_count: Set(0),
            ..Default::default()
        },
    )
    .await?;
    Ok(started)
}

/// Starts one run; `false` when it could not be started.
async fn start(
    deps: &PollDeps<'_>,
    runs: &dyn ExecuteWorkflowRuns,
    trigger: &FeedTrigger,
    row: &Model,
    news: &News<'_>,
    feed: &Feed,
) -> bool {
    let params = json!({
        "workspaceId": deps.workspace,
        "userId": "system",
        "workflowId": trigger.workflow_id,
        "triggerId": trigger.trigger_id,
        "triggerType": "feed",
        "triggerData": trigger_data(news, feed, &trigger.url),
        "source": "feed",
    });
    match runs.start(&run_id(row, news), &params).await {
        Ok(()) => true,
        Err(error) => {
            tracing::error!(
                workflow_id = trigger.workflow_id,
                "[Feeds] Failed to start a run: {error}"
            );
            false
        }
    }
}

/// One feed's check: its answer handled and stored.
async fn check(
    deps: &PollDeps<'_>,
    trigger: &FeedTrigger,
    row: &Model,
    answer: Result<Fetched, FeedError>,
) -> Result<usize, DbErr> {
    let now = utc_now();
    match answer {
        Ok(Fetched::Feed {
            feed,
            etag,
            last_modified,
        }) => settle(deps, trigger, row, &feed, (etag, last_modified)).await,
        Ok(Fetched::NotModified) => {
            let outcome = ActiveModel {
                updated_at: Set(now),
                last_checked_at: Set(Some(now)),
                last_success_at: Set(Some(now)),
                last_error: Set(None),
                failure_count: Set(0),
                ..Default::default()
            };
            save(deps.db, row, outcome).await.map(|()| 0)
        }
        Err(error) => {
            tracing::warn!(
                workflow_id = trigger.workflow_id,
                %error,
                "[Feeds] A feed could not be read"
            );
            let outcome = ActiveModel {
                updated_at: Set(now),
                last_checked_at: Set(Some(now)),
                last_error: Set(Some(error.code())),
                failure_count: Set(row.failure_count.saturating_add(1)),
                ..Default::default()
            };
            save(deps.db, row, outcome).await.map(|()| 0)
        }
    }
}

/// Drops the rows of triggers these workflows no longer have. `kept` are the
/// feed triggers they do have, switched off ones included.
async fn forget_removed(
    db: &PgPool,
    rows: &[Model],
    kept: &HashSet<(String, String)>,
) -> Result<(), DbErr> {
    let gone: Vec<&str> = rows
        .iter()
        .filter(|row| !kept.contains(&(row.workflow_id.clone(), row.trigger_id.clone())))
        .map(|row| row.id.as_str())
        .collect();
    if gone.is_empty() {
        return Ok(());
    }
    Entity::delete_many()
        .filter(Column::Id.is_in(gone))
        .exec(&orm(db))
        .await
        .map(|_| ())
}

/// Checks the feeds of a workspace's active `workflows` (id and triggers):
/// the runs started, and whether there is a feed to come back for.
pub(crate) async fn poll_feeds(
    deps: &PollDeps<'_>,
    workflows: &[(String, Vec<Value>)],
) -> Result<(usize, bool), DbErr> {
    let triggers: Vec<FeedTrigger> = workflows
        .iter()
        .flat_map(|(id, triggers)| feed_triggers(id, triggers))
        .collect();
    if triggers.is_empty() {
        return Ok((0, false));
    }
    let kept: HashSet<(String, String)> = workflows
        .iter()
        .flat_map(|(workflow, triggers)| {
            triggers.iter().filter_map(|trigger| {
                let feed = trigger.get("type").and_then(Value::as_str) == Some("feed");
                let id = trigger.get("id").and_then(Value::as_str)?;
                feed.then(|| (workflow.clone(), id.to_owned()))
            })
        })
        .collect();
    let of_these = workflows.iter().map(|(id, _)| id.as_str());
    let mut rows: Vec<Model> = Entity::find()
        .filter(Condition::all().add(Column::WorkflowId.is_in(of_these)))
        .all(&orm(deps.db))
        .await?;
    forget_removed(deps.db, &rows, &kept).await?;
    let now = utc_now();
    let mut due = Vec::new();
    for trigger in &triggers {
        let row = row_of(deps.db, &mut rows, trigger).await?;
        if is_due(&row, now) {
            due.push((trigger, row));
        }
    }
    let mut answers = futures_util::stream::iter(due)
        .map(|(trigger, row)| async move {
            let answer = ask(deps.feed_http, &row).await;
            (trigger, row, answer)
        })
        .buffer_unordered(CONCURRENT_FETCHES);
    let mut started = 0;
    while let Some((trigger, row, answer)) = answers.next().await {
        started += check(deps, trigger, &row, answer).await?;
    }
    Ok((started, true))
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;

    use super::*;

    fn item(id: &str, text: &str, day: u8) -> FeedItem {
        FeedItem {
            id: id.to_owned(),
            title: format!("Item {id}"),
            text: text.to_owned(),
            published_at: Some(
                datetime!(2026-12-01 00:00 UTC) + time::Duration::days(i64::from(day)),
            ),
            ..FeedItem::default()
        }
    }

    fn feed(items: Vec<FeedItem>) -> Feed {
        Feed {
            title: "Status".to_owned(),
            items,
        }
    }

    fn row(failures: i32, checked: Option<PrimitiveDateTime>) -> Model {
        let at = datetime!(2026-12-01 00:00);
        Model {
            id: "wfd_1".to_owned(),
            created_at: at,
            updated_at: at,
            workflow_id: "wf_1".to_owned(),
            trigger_id: "t1".to_owned(),
            url: "https://x.example/feed".to_owned(),
            etag: None,
            last_modified: None,
            seen: None,
            last_checked_at: checked,
            last_success_at: None,
            last_error: None,
            failure_count: failures,
        }
    }

    #[test]
    fn feed_triggers_are_read_flat_and_from_the_config() {
        let triggers = [
            json!({ "id": "a", "type": "feed", "feedUrl": " https://x/f ", "feedItems": "new_and_updated" }),
            json!({ "id": "b", "type": "feed", "config": { "feedUrl": "https://y/f" } }),
            json!({ "id": "c", "type": "feed", "feedUrl": "https://z/f", "isEnabled": false }),
            json!({ "id": "d", "type": "feed" }),
            json!({ "id": "e", "type": "webhook", "feedUrl": "https://z/f" }),
        ];
        let found = feed_triggers("wf", &triggers);
        let read: Vec<(&str, &str, bool)> = found
            .iter()
            .map(|t| (t.trigger_id.as_str(), t.url.as_str(), t.updates))
            .collect();
        assert_eq!(
            read,
            [("a", "https://x/f", true), ("b", "https://y/f", false)]
        );
    }

    #[test]
    fn news_is_what_was_not_seen_oldest_first() {
        let before = feed(vec![item("2", "two", 2), item("1", "one", 1)]);
        let seen = remember(&before, &Map::new(), &HashSet::new());
        assert!(news(&before, &seen, true).is_empty());
        let after = feed(vec![
            item("4", "four", 4),
            item("3", "three", 3),
            item("2", "two, resolved", 2),
            item("1", "one", 1),
        ]);
        let ids = |updates| -> Vec<(String, bool)> {
            news(&after, &seen, updates)
                .iter()
                .map(|n| (n.item.id.clone(), n.updated))
                .collect()
        };
        assert_eq!(ids(false), [("3".into(), false), ("4".into(), false)]);
        assert_eq!(
            ids(true),
            [("2".into(), true), ("3".into(), false), ("4".into(), false)]
        );
    }

    #[test]
    fn an_item_whose_run_did_not_start_stays_news() {
        let before = feed(vec![item("1", "one", 1), item("0", "gone", 0)]);
        let seen = remember(&before, &Map::new(), &HashSet::new());
        let after = feed(vec![item("2", "two", 2), item("1", "one, changed", 1)]);
        let pending: HashSet<String> = after.items.iter().map(FeedItem::key).collect();
        let kept = remember(&after, &seen, &pending);
        assert_eq!(news(&after, &kept, true).len(), 2);
        assert!(kept.contains_key(&item("0", "", 0).key()), "may come back");
    }

    #[test]
    fn a_run_id_holds_until_the_check_is_stored() {
        let feed = feed(vec![item("1", "one", 1)]);
        let seen = Map::new();
        let news = news(&feed, &seen, true);
        let first = row(0, None);
        assert_eq!(run_id(&first, &news[0]), run_id(&first, &news[0]));
        assert_eq!(run_id(&first, &news[0]).len(), 32);
        let mut later = first.clone();
        later.last_success_at = Some(datetime!(2026-12-02 00:00));
        assert_ne!(run_id(&first, &news[0]), run_id(&later, &news[0]));
    }

    #[test]
    fn a_failing_feed_is_asked_less_often() {
        assert_eq!(backoff_ms(1), POLL_INTERVAL_MS);
        assert_eq!(backoff_ms(3), 4 * POLL_INTERVAL_MS);
        assert_eq!(backoff_ms(i32::MAX), MAX_BACKOFF_MS);
        let now = datetime!(2026-12-01 12:00);
        let ago = |minutes| Some(now - time::Duration::minutes(minutes));
        assert!(is_due(&row(1, ago(10)), now));
        assert!(!is_due(&row(3, ago(20)), now));
        assert!(is_due(&row(3, ago(40)), now));
    }

    #[test]
    fn the_run_gets_the_items_fields() {
        let feed = feed(vec![item("1", "one", 1)]);
        let news = news(&feed, &Map::new(), true);
        let data = trigger_data(&news[0], &feed, "https://x.example/feed");
        assert_eq!(data["title"], "Item 1");
        assert_eq!(data["change"], "new");
        assert_eq!(data["feedTitle"], "Status");
        assert_eq!(data["publishedAt"], "2026-12-02T00:00:00.000Z");
    }
}
