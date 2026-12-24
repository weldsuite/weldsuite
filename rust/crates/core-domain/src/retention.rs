//! How long what a person threw away is kept: WeldDrive's trash
//! ([`crate::drive_trash`]) and WeldMail's Trash and Spam
//! (`weldsuite_mail_domain::purge`) are deleted for good after
//! [`TRASH_RETENTION`].

use std::sync::Arc;

use futures_util::future::try_join_all;
use time::{Date, Duration, Month, OffsetDateTime, PrimitiveDateTime, Time};
use weldsuite_db::utc_timestamp;
use weldsuite_ports::DynFileStore;

/// How long a trashed file or message can still be restored.
pub const TRASH_RETENTION: Duration = Duration::days(30);

/// Since when the timed purges run. What was thrown away before was never
/// promised a term, so a timer leaves it alone: staff delete it with
/// `weldsuite admin storage`, which counts first.
const PURGES_SINCE: (i32, Month, u8) = (2027, Month::January, 1);

/// Which trash a purge takes: thrown away from `from` on and before `until`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TrashWindow {
    pub from: PrimitiveDateTime,
    pub until: PrimitiveDateTime,
}

fn purges_since() -> PrimitiveDateTime {
    let (year, month, day) = PURGES_SINCE;
    let date = Date::from_calendar_date(year, month, day).unwrap_or(Date::MIN);
    PrimitiveDateTime::new(date, Time::MIDNIGHT)
}

impl TrashWindow {
    /// What a timed purge takes at `now`.
    pub fn expired(now: OffsetDateTime) -> Self {
        Self {
            from: purges_since(),
            until: utc_timestamp(now - TRASH_RETENTION),
        }
    }

    /// What was thrown away before the timed purges existed, once its term
    /// is over: `weldsuite admin storage`.
    pub fn backlog(now: OffsetDateTime) -> Self {
        Self {
            // Before any row: Postgres' own range is wider than ours.
            from: PrimitiveDateTime::new(
                Date::from_calendar_date(1970, Month::January, 1).unwrap_or(Date::MIN),
                Time::MIDNIGHT,
            ),
            until: utc_timestamp(now - TRASH_RETENTION).min(purges_since()),
        }
    }

    /// Everything a timed purge will take one day.
    pub fn upcoming() -> Self {
        Self {
            from: purges_since(),
            until: PrimitiveDateTime::new(
                Date::from_calendar_date(9999, Month::January, 1).unwrap_or(Date::MAX),
                Time::MIDNIGHT,
            ),
        }
    }
}

/// Whether a purge deletes, or only counts what it would delete.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PurgeMode {
    Count,
    Delete,
}

/// What a purge takes, and how far one run goes.
#[derive(Debug, Clone, Copy)]
pub struct PurgeOptions {
    pub window: TrashWindow,
    pub mode: PurgeMode,
    /// How many batches of rows one run takes at most; the next run goes on.
    pub max_batches: usize,
}

impl PurgeOptions {
    /// A timer's run at `now`.
    pub fn timed(now: OffsetDateTime, max_batches: usize) -> Self {
        Self {
            window: TrashWindow::expired(now),
            mode: PurgeMode::Delete,
            max_batches,
        }
    }
}

/// How many objects a purge deleted. Their size is only known to a run that
/// counts: it looks each one up.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct RemovedObjects {
    pub objects: usize,
    pub bytes: u64,
}

/// Deletes `keys` from every bucket in `stores` they may sit in, or counts
/// the ones that are there.
pub async fn remove_objects(
    stores: &[Arc<dyn DynFileStore>],
    keys: &[String],
    mode: PurgeMode,
) -> Result<RemovedObjects, String> {
    let mut removed = RemovedObjects::default();
    if mode == PurgeMode::Delete {
        for chunk in keys.chunks(1000) {
            for store in stores {
                store
                    .delete_many_boxed(chunk)
                    .await
                    .map_err(|error| error.to_string())?;
            }
        }
        removed.objects = keys.len();
        return Ok(removed);
    }
    for store in stores {
        for chunk in keys.chunks(16) {
            let found = try_join_all(chunk.iter().map(|key| store.head_boxed(key)))
                .await
                .map_err(|error| error.to_string())?;
            for object in found.into_iter().flatten() {
                removed.objects += 1;
                removed.bytes += object.size;
            }
        }
    }
    Ok(removed)
}

/// When what was thrown away at `at` is due.
pub fn due_at(at: PrimitiveDateTime) -> OffsetDateTime {
    at.assume_utc() + TRASH_RETENTION
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(year: i32, month: Month, day: u8) -> OffsetDateTime {
        PrimitiveDateTime::new(
            Date::from_calendar_date(year, month, day).expect("a date"),
            Time::MIDNIGHT,
        )
        .assume_utc()
    }

    #[test]
    fn the_timer_and_the_backlog_never_overlap() {
        for now in [
            at(2026, Month::December, 28),
            at(2027, Month::January, 20),
            at(2027, Month::January, 31),
            at(2028, Month::June, 1),
        ] {
            let (timer, backlog) = (TrashWindow::expired(now), TrashWindow::backlog(now));
            assert!(backlog.until <= timer.from, "{now}");
            assert!(backlog.until.assume_utc() <= now - TRASH_RETENTION, "{now}");
        }
        // The first month the timer takes nothing at all.
        let first = TrashWindow::expired(at(2027, Month::January, 31));
        assert_eq!(first.until, first.from);
        let later = TrashWindow::expired(at(2027, Month::February, 10));
        assert!(later.until > later.from);
    }
}
