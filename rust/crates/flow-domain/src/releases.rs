//! A project's releases: which items count, how far a release is, and which
//! pull requests an item shipped in.
//!
//! An item points at its release (its fix version) with `tasks.release_id`.
//! It has at most one, and it is a release of its own project.

use std::collections::HashSet;

use serde_json::{Value, json};

use crate::agile::is_finished;

pub const PLANNED: &str = "planned";
pub const RELEASED: &str = "released";

/// How far a release is. Cancelled items are left out of every count.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Progress {
    pub items: i64,
    pub done: i64,
    pub points: i64,
    pub points_done: i64,
}

impl Progress {
    /// Count one item in.
    pub fn add(&mut self, status: &str, points: i64) {
        if status == "cancelled" {
            return;
        }
        self.items += 1;
        self.points += points;
        if status == "done" {
            self.done += 1;
            self.points_done += points;
        }
    }

    pub fn to_json(self) -> Value {
        json!({
            "items": self.items,
            "done": self.done,
            "points": self.points,
            "pointsDone": self.points_done,
        })
    }
}

/// Whether an item stays behind when its release goes out.
pub fn is_unfinished(status: &str) -> bool {
    !is_finished(status)
}

/// The task numbers a pull request's title or branch names: `TASK-263` and
/// `task-263-fix`, but not `SUBTASK-263` or `TASK-263a`.
pub fn task_numbers(text: &str) -> HashSet<i64> {
    const KEY: &str = "task-";
    let text = text.to_ascii_lowercase();
    let mut found = HashSet::new();
    for (at, _) in text.match_indices(KEY) {
        let alone = !text[..at].ends_with(|c: char| c.is_ascii_alphanumeric());
        let rest = &text[at + KEY.len()..];
        let digits = rest.len() - rest.trim_start_matches(|c: char| c.is_ascii_digit()).len();
        let ends = !rest[digits..].starts_with(|c: char| c.is_ascii_alphanumeric());
        if alone
            && ends
            && let Ok(number) = rest[..digits].parse()
        {
            found.insert(number);
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn progress_leaves_cancelled_items_out() {
        let mut progress = Progress::default();
        progress.add("done", 3);
        progress.add("in_progress", 5);
        progress.add("cancelled", 8);
        assert_eq!(
            progress.to_json(),
            json!({ "items": 2, "done": 1, "points": 8, "pointsDone": 3 })
        );
        assert!(is_unfinished("in_progress"));
        assert!(!is_unfinished("cancelled"));
    }

    #[test]
    fn a_pull_request_names_tasks_by_their_key() {
        let read = |text: &str| {
            let mut numbers: Vec<i64> = task_numbers(text).into_iter().collect();
            numbers.sort_unstable();
            numbers
        };
        assert_eq!(read("feat: releases (TASK-263, task-264)"), [263, 264]);
        assert_eq!(read("gert/task-263-releases"), [263]);
        assert_eq!(
            read("SUBTASK-1 TASK-2a TASK- task-99999999999999999999"),
            Vec::<i64>::new()
        );
    }
}
