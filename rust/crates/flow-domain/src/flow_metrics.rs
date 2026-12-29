//! Kanban numbers of a `WeldFlow` project (EU and self-hosted only): how long
//! items take (cycle time) and how many are in each stage at the end of each
//! day (cumulative flow), replayed from the items' history.
//!
//! Pure functions, no database: the flow module reads the items and the
//! changes the audit log kept of them.
//!
//! The history has gaps: it starts when the audit log did, and an import or a
//! sync writes a status without an entry. A replay therefore ends at the
//! item's own row, which is always right, and a move to done the history
//! missed is placed at the item's completion date.

use serde_json::{Value, json};

use crate::js::{civil_from_days, number_value};
use crate::stage::normalize_task_status;

pub const DAY_MS: i64 = 86_400_000;
/// The most days a report's period may cover.
pub const MAX_PERIOD_DAYS: i64 = 366;

const DONE: &str = "done";
const CANCELLED: &str = "cancelled";

/// Whether an item in this status is being worked on: started, not finished.
pub fn is_in_progress(status: &str) -> bool {
    matches!(status, "in_progress" | "review" | "testing")
}

/// One entry of an item's history: what its status or its stage became.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ItemChange {
    pub at_ms: i64,
    /// The status before and after, when it changed.
    pub status: Option<(Option<String>, String)>,
    /// The stage before and after, when only the stage changed (two stages
    /// can stand for the same status).
    pub stage: Option<(Option<String>, Option<String>)>,
}

impl ItemChange {
    /// The `changes` of an audit log entry (`{ status: { from, to } }`), or
    /// `None` when it moved neither the status nor the stage.
    pub fn read(at_ms: i64, changes: &Value) -> Option<Self> {
        let side = |field: &str, key: &str| {
            changes[field][key]
                .as_str()
                .filter(|text| !text.is_empty())
                .map(str::to_owned)
        };
        let status = side("status", "to").map(|new| {
            (
                side("status", "from").map(|old| normalize_task_status(&old)),
                normalize_task_status(&new),
            )
        });
        let stage = changes
            .get("stageId")
            .is_some_and(Value::is_object)
            .then(|| (side("stageId", "from"), side("stageId", "to")));
        (status.is_some() || stage.is_some()).then_some(Self {
            at_ms,
            status,
            stage,
        })
    }
}

/// An item as it is now, with its history oldest first.
#[derive(Debug, Clone, Default)]
pub struct FlowItem {
    pub id: String,
    pub created_ms: i64,
    pub status: String,
    pub stage_id: Option<String>,
    pub completed_ms: Option<i64>,
    pub changes: Vec<ItemChange>,
}

/// A stage of the project's board, in board order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FlowStage {
    pub id: String,
    pub status: String,
}

/// What an item was from `at_ms` on.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Step {
    at_ms: i64,
    status: String,
    /// The stage it was in, when the history or the item says so.
    stage_id: Option<String>,
}

/// The item's states from its creation to now, oldest first.
fn replay(item: &FlowItem) -> Vec<Step> {
    let current = normalize_task_status(&item.status);
    let first_status = item
        .changes
        .iter()
        .find_map(|change| change.status.as_ref())
        .map(|(old, _)| old.clone().unwrap_or_else(|| "todo".to_owned()));
    let recorded = first_status.is_some();
    // Done with nothing on how it got there: it was open until then.
    let unseen_completion =
        !recorded && current == DONE && item.completed_ms.is_some_and(|at| at > item.created_ms);
    let mut steps = vec![Step {
        at_ms: item.created_ms,
        status: first_status.unwrap_or_else(|| {
            if unseen_completion {
                "todo".to_owned()
            } else {
                current.clone()
            }
        }),
        stage_id: item
            .changes
            .first()
            .and_then(|change| change.stage.as_ref())
            .and_then(|(old, _)| old.clone()),
    }];
    for change in &item.changes {
        let last = steps.last().expect("a replay starts with a step");
        let status = change
            .status
            .as_ref()
            .map_or_else(|| last.status.clone(), |(_, new)| new.clone());
        steps.push(Step {
            at_ms: change.at_ms.max(last.at_ms),
            status,
            stage_id: change.stage.as_ref().and_then(|(_, new)| new.clone()),
        });
    }
    let last = steps.last_mut().expect("a replay starts with a step");
    if last.status == current {
        last.stage_id.clone_from(&item.stage_id);
    } else {
        // A change the history missed.
        let at_ms = item
            .completed_ms
            .filter(|_| current == DONE)
            .unwrap_or(i64::MAX)
            .max(last.at_ms);
        steps.push(Step {
            at_ms,
            status: current,
            stage_id: item.stage_id.clone(),
        });
    }
    steps
}

/// When a done item was first being worked on and when it was (last) done.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Finished {
    /// `None`: it went to done without ever being in progress, as far as the
    /// history says.
    pub started_ms: Option<i64>,
    pub done_ms: i64,
}

/// The item's start and end, `None` while it isn't done.
pub fn finished(item: &FlowItem) -> Option<Finished> {
    let steps = replay(item);
    if steps.last()?.status != DONE {
        return None;
    }
    let reached = steps
        .iter()
        .rposition(|step| step.status != DONE)
        .map_or(0, |open| open + 1);
    let done_ms = steps[reached].at_ms;
    let started_ms = steps[..reached]
        .iter()
        .find(|step| is_in_progress(&step.status))
        .map(|step| step.at_ms);
    Some(Finished {
        started_ms,
        done_ms,
    })
}

/// A duration in days, to two decimals.
#[allow(clippy::cast_precision_loss)] // durations stay far below 2^53 ms
pub fn days_between(from_ms: i64, to_ms: i64) -> f64 {
    let days = (to_ms - from_ms).max(0) as f64 / DAY_MS as f64;
    (days * 100.0).round() / 100.0
}

/// The nearest-rank percentile of `sorted` (ascending): the smallest value
/// that at least `percent` of the items stay within. `None` without items.
pub fn percentile(sorted: &[f64], percent: usize) -> Option<f64> {
    let rank = (sorted.len() * percent).div_ceil(100).max(1);
    sorted.get(rank - 1).copied()
}

/// `{ count, average, p50, p85 }` of cycle times in days (null without any).
#[allow(clippy::cast_precision_loss)] // a count of items
pub fn cycle_summary(days: &[f64]) -> Value {
    let mut sorted = days.to_vec();
    sorted.sort_by(f64::total_cmp);
    let average = (!sorted.is_empty())
        .then(|| (sorted.iter().sum::<f64>() / sorted.len() as f64 * 100.0).round() / 100.0);
    let number = |value: Option<f64>| value.map_or(Value::Null, number_value);
    json!({
        "count": sorted.len(),
        "average": number(average),
        "p50": number(percentile(&sorted, 50)),
        "p85": number(percentile(&sorted, 85)),
    })
}

/// The stage an item counts in: the one it was in when that is known and
/// still there, else the first stage of its status (a custom stage's id can
/// be the status itself). A status without a stage counts in the first stage
/// of work in progress when the item was being worked on, else in the first
/// stage; a cancelled item then counts nowhere.
fn stage_index(stages: &[FlowStage], step: &Step) -> Option<usize> {
    let by_id = |id: &str| stages.iter().position(|stage| stage.id == id);
    let by = |fits: &dyn Fn(&str) -> bool| stages.iter().position(|stage| fits(&stage.status));
    step.stage_id
        .as_deref()
        .and_then(by_id)
        .or_else(|| by(&|status| status == step.status))
        .or_else(|| by_id(&step.status))
        .or_else(|| {
            if step.status == CANCELLED {
                return None;
            }
            is_in_progress(&step.status)
                .then(|| by(&is_in_progress))
                .flatten()
                .or_else(|| (!stages.is_empty()).then_some(0))
        })
}

/// Per day from `from_day` to `to_day` (days since 1970-01-01, inclusive),
/// how many items were in each of `stages` at the end of that day (UTC), or
/// are now for a day that isn't over at `now_ms`.
pub fn cumulative_flow(
    items: &[FlowItem],
    stages: &[FlowStage],
    (from_day, to_day): (i64, i64),
    now_ms: i64,
) -> Vec<Vec<i64>> {
    let days = usize::try_from(to_day - from_day + 1).unwrap_or(0);
    let mut counts = vec![vec![0; stages.len()]; days];
    for item in items {
        let steps = replay(item);
        for (offset, row) in counts.iter_mut().enumerate() {
            let day = from_day + i64::try_from(offset).unwrap_or(0);
            let end = (day + 1) * DAY_MS;
            // A day still running shows the board as it is.
            let step = if end > now_ms {
                steps.last()
            } else {
                steps.iter().rev().find(|step| step.at_ms < end)
            };
            if let Some(stage) = step.and_then(|step| stage_index(stages, step)) {
                row[stage] += 1;
            }
        }
    }
    counts
}

/// A day number as `YYYY-MM-DD`.
pub fn day_text(day: i64) -> String {
    let (year, month, date) = civil_from_days(day);
    format!("{year:04}-{month:02}-{date:02}")
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOUR: i64 = 3_600_000;

    fn moved(at_ms: i64, old: &str, new: &str) -> ItemChange {
        ItemChange::read(at_ms, &json!({ "status": { "from": old, "to": new } })).expect("status")
    }

    fn item(status: &str, changes: Vec<ItemChange>) -> FlowItem {
        FlowItem {
            id: "task_1".to_owned(),
            status: status.to_owned(),
            changes,
            ..FlowItem::default()
        }
    }

    fn board() -> Vec<FlowStage> {
        [
            ("s_todo", "todo"),
            ("s_build", "in_progress"),
            ("s_polish", "in_progress"),
            ("s_done", "done"),
        ]
        .map(|(id, status)| FlowStage {
            id: id.to_owned(),
            status: status.to_owned(),
        })
        .to_vec()
    }

    #[test]
    fn an_entry_that_moves_nothing_is_not_history() {
        let title = json!({ "title": { "from": "a", "to": "b" } });
        assert_eq!(ItemChange::read(1, &title), None);
        let review = json!({ "status": { "from": "todo", "to": "in_review" } });
        let read = ItemChange::read(1, &review).expect("read");
        assert_eq!(
            read.status,
            Some((Some("todo".to_owned()), "review".to_owned()))
        );
    }

    #[test]
    fn cycle_time_runs_from_the_first_start_to_the_last_completion() {
        let reopened = item(
            "done",
            vec![
                moved(10 * HOUR, "todo", "in_progress"),
                moved(20 * HOUR, "in_progress", "done"),
                moved(30 * HOUR, "done", "in_progress"),
                moved(58 * HOUR, "in_progress", "done"),
            ],
        );
        let times = finished(&reopened).expect("done");
        assert_eq!(times.started_ms, Some(10 * HOUR));
        assert_eq!(times.done_ms, 58 * HOUR);
        assert!((days_between(10 * HOUR, 58 * HOUR) - 2.0).abs() < f64::EPSILON);
    }

    #[test]
    fn an_open_item_has_no_cycle_time_and_a_skipped_start_is_told_apart() {
        assert_eq!(finished(&item("review", vec![])), None);
        let direct = item("done", vec![moved(HOUR, "todo", "done")]);
        assert_eq!(
            finished(&direct),
            Some(Finished {
                started_ms: None,
                done_ms: HOUR
            })
        );
    }

    #[test]
    fn an_item_created_in_progress_starts_when_it_was_created() {
        let mut started = item("done", vec![moved(5 * HOUR, "in_progress", "done")]);
        started.created_ms = 2 * HOUR;
        assert_eq!(
            finished(&started).and_then(|f| f.started_ms),
            Some(2 * HOUR)
        );
    }

    #[test]
    fn a_completion_the_history_missed_is_at_the_completion_date() {
        let mut synced = item("done", vec![moved(HOUR, "todo", "in_progress")]);
        synced.completed_ms = Some(25 * HOUR);
        assert_eq!(
            finished(&synced),
            Some(Finished {
                started_ms: Some(HOUR),
                done_ms: 25 * HOUR
            })
        );
    }

    #[test]
    fn percentiles_are_a_value_the_items_stay_within() {
        let days = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0];
        assert_eq!(percentile(&days, 50), Some(5.0));
        assert_eq!(percentile(&days, 85), Some(9.0));
        assert_eq!(percentile(&[4.0], 85), Some(4.0));
        assert_eq!(percentile(&[], 50), None);
        assert_eq!(
            cycle_summary(&[3.0, 1.0, 2.5]),
            json!({ "count": 3, "average": 2.17, "p50": 2.5, "p85": 3 })
        );
        assert_eq!(
            cycle_summary(&[]),
            json!({ "count": 0, "average": null, "p50": null, "p85": null })
        );
    }

    #[test]
    fn the_flow_counts_each_stage_at_the_end_of_each_day() {
        let day = DAY_MS;
        let mut worked = item(
            "done",
            vec![
                moved(day + HOUR, "todo", "in_progress"),
                moved(3 * day + HOUR, "in_progress", "done"),
            ],
        );
        worked.stage_id = Some("s_done".to_owned());
        let mut late = item("todo", vec![]);
        late.created_ms = 2 * day + HOUR;
        let counts = cumulative_flow(&[worked, late], &board(), (0, 3), 10 * day);
        assert_eq!(
            counts,
            vec![
                vec![1, 0, 0, 0],
                vec![0, 1, 0, 0],
                vec![1, 1, 0, 0],
                vec![1, 0, 0, 1],
            ]
        );
    }

    #[test]
    fn a_move_between_two_stages_of_one_status_shows() {
        let day = DAY_MS;
        let polish = ItemChange::read(
            day + HOUR,
            &json!({ "stageId": { "from": "s_build", "to": "s_polish" } }),
        )
        .expect("stage");
        let mut polishing = item("in_progress", vec![polish]);
        polishing.stage_id = Some("s_polish".to_owned());
        let counts = cumulative_flow(&[polishing], &board(), (0, 1), 10 * day);
        assert_eq!(counts, vec![vec![0, 1, 0, 0], vec![0, 0, 1, 0]]);
    }

    #[test]
    fn a_cancelled_item_leaves_a_board_without_a_stage_for_it() {
        let dropped = item("cancelled", vec![moved(DAY_MS + HOUR, "todo", "cancelled")]);
        let counts = cumulative_flow(&[dropped], &board(), (0, 1), 10 * DAY_MS);
        assert_eq!(counts, vec![vec![1, 0, 0, 0], vec![0, 0, 0, 0]]);
    }

    #[test]
    fn work_in_a_status_without_a_stage_counts_as_work_in_progress() {
        let counts = cumulative_flow(&[item("testing", vec![])], &board(), (0, 0), 0);
        assert_eq!(counts, vec![vec![0, 1, 0, 0]]);
    }

    #[test]
    fn today_shows_the_board_as_it_is() {
        // Moved without an entry: only the running day knows.
        let mut unseen = item("in_progress", vec![moved(HOUR, "backlog", "todo")]);
        unseen.stage_id = Some("s_polish".to_owned());
        let counts = cumulative_flow(&[unseen], &board(), (0, 1), DAY_MS + HOUR);
        assert_eq!(counts, vec![vec![1, 0, 0, 0], vec![0, 0, 1, 0]]);
    }

    #[test]
    fn a_day_number_reads_as_a_date() {
        assert_eq!(day_text(20_815), "2026-12-28");
        assert_eq!(day_text(0), "1970-01-01");
    }
}
