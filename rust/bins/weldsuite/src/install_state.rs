//! The install's own record, three keys of the master database's
//! `system_settings` (category `install`), written by `weldsuite migrate`
//! after a successful run (Self-hosted 1.0, A3):
//!
//! - `install.id`: this install's id (`ins_…`), written once, never changed;
//! - `install.release`: the release the install was last migrated to, a JSON
//!   string (`"1.2.0"`, or a main build's chart version, `"0.1.0-main.42"`);
//! - `install.release_history`: every migrated release, oldest first, at
//!   most [`HISTORY_LIMIT`]: `{ release, build, commit, at }`.
//!
//! Before it changes anything, `weldsuite migrate` compares the release it is
//! about to install with the recorded one ([`judge`]): an upgrade may skip at
//! most [`MAX_MINOR_STEPS`] minor versions (`1.2` to `1.4`, not `1.5`), so a
//! release only ever runs on data the releases just before it left behind.
//! `--allow-skip` overrides it. A fresh install, a build outside the chart (no
//! release) and a main build on either side (EU production follows those, ADR
//! OPS-020) are not compared. A rollback is allowed: migrations only add.

use sea_orm::sea_query::OnConflict;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QuerySelect,
    TransactionTrait,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use weldsuite_db::{PgPool, is_missing_table, orm};
use weldsuite_schema::master::system_settings::{self, Column, Entity};

use crate::release::Version;

pub(crate) const ID_KEY: &str = "install.id";
pub(crate) const RELEASE_KEY: &str = "install.release";
pub(crate) const HISTORY_KEY: &str = "install.release_history";
const CATEGORY: &str = "install";

/// The most entries `install.release_history` keeps.
pub(crate) const HISTORY_LIMIT: usize = 100;

/// How many minor versions one upgrade may move ahead.
pub(crate) const MAX_MINOR_STEPS: u64 = 2;

/// What the master database records about the install.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct InstallState {
    pub(crate) id: Option<String>,
    pub(crate) release: Option<String>,
    pub(crate) history: Vec<Entry>,
}

/// One migrated release.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Entry {
    pub(crate) release: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) build: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) commit: Option<String>,
    /// When it was migrated, ISO 8601 in UTC.
    pub(crate) at: String,
}

/// The install's state, or `None` when the master database has no
/// `system_settings` table yet (a fresh install).
pub(crate) async fn read(pool: &PgPool) -> Result<Option<InstallState>, DbErr> {
    let rows = Entity::find()
        .filter(Column::Key.is_in([ID_KEY, RELEASE_KEY, HISTORY_KEY]))
        .all(&orm(pool))
        .await;
    let rows = match rows {
        Ok(rows) => rows,
        Err(error) if is_missing_table(&error) => return Ok(None),
        Err(error) => return Err(error),
    };
    let mut state = InstallState::default();
    for row in rows {
        let value = row.value.unwrap_or(Value::Null);
        match row.key.as_str() {
            ID_KEY => state.id = value.as_str().map(str::to_owned),
            RELEASE_KEY => state.release = value.as_str().map(str::to_owned),
            HISTORY_KEY => state.history = history_of(value),
            _ => {}
        }
    }
    Ok(Some(state))
}

/// The entries of a stored history; anything else in it is skipped.
fn history_of(value: Value) -> Vec<Entry> {
    match value {
        Value::Array(items) => items
            .into_iter()
            .filter_map(|item| serde_json::from_value(item).ok())
            .collect(),
        _ => Vec::new(),
    }
}

/// After a successful run: the install's id when it has none, and, with a
/// release, that release and its history entry. One transaction, the
/// history row locked, so two runners never lose an entry.
pub(crate) async fn record(pool: &PgPool, entry: Option<Entry>) -> Result<InstallState, DbErr> {
    let db = orm(pool);
    let tx = db.begin().await?;
    insert_if_absent(
        &tx,
        ID_KEY,
        Value::String(weldsuite_kit::generate_id("ins")),
    )
    .await?;
    if let Some(entry) = entry {
        insert_if_absent(&tx, HISTORY_KEY, Value::Array(Vec::new())).await?;
        let stored = Entity::find()
            .filter(Column::Key.eq(HISTORY_KEY))
            .lock_exclusive()
            .one(&tx)
            .await?
            .and_then(|row| row.value)
            .unwrap_or(Value::Null);
        let history = appended(history_of(stored), entry.clone());
        let history =
            serde_json::to_value(history).map_err(|error| DbErr::Json(error.to_string()))?;
        upsert(&tx, HISTORY_KEY, history).await?;
        upsert(&tx, RELEASE_KEY, Value::String(entry.release)).await?;
    }
    tx.commit().await?;
    read(pool).await.map(Option::unwrap_or_default)
}

/// `history` with `entry` last, the oldest dropped past [`HISTORY_LIMIT`].
fn appended(mut history: Vec<Entry>, entry: Entry) -> Vec<Entry> {
    history.push(entry);
    let excess = history.len().saturating_sub(HISTORY_LIMIT);
    history.drain(..excess);
    history
}

fn row(key: &str, value: Value) -> system_settings::ActiveModel {
    system_settings::ActiveModel {
        id: Set(weldsuite_kit::generate_id("set")),
        key: Set(key.to_owned()),
        category: Set(CATEGORY.to_owned()),
        value: Set(Some(value)),
        data_type: Set(Some("json".to_owned())),
        updated_by: Set(Some("weldsuite migrate".to_owned())),
        ..Default::default()
    }
}

async fn insert_if_absent<C: ConnectionTrait>(
    db: &C,
    key: &str,
    value: Value,
) -> Result<(), DbErr> {
    Entity::insert(row(key, value))
        .on_conflict(OnConflict::column(Column::Key).do_nothing().to_owned())
        .exec_without_returning(db)
        .await?;
    Ok(())
}

async fn upsert<C: ConnectionTrait>(db: &C, key: &str, value: Value) -> Result<(), DbErr> {
    Entity::insert(row(key, value))
        .on_conflict(
            OnConflict::column(Column::Key)
                .update_columns([Column::Value, Column::UpdatedBy])
                .value(
                    Column::UpdatedAt,
                    sea_orm::sea_query::Expr::current_timestamp(),
                )
                .to_owned(),
        )
        .exec_without_returning(db)
        .await?;
    Ok(())
}

/// How the release about to be installed relates to the recorded one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Verdict {
    /// Nothing to compare; the reason.
    Unchecked(&'static str),
    /// The same release again.
    Same(Version),
    /// Forward by `steps` minor versions, within [`MAX_MINOR_STEPS`].
    Upgrade {
        from: Version,
        to: Version,
        steps: u64,
    },
    /// Back to an older release.
    Rollback { from: Version, to: Version },
    /// Further than one upgrade may go.
    TooFar { from: Version, to: Version },
}

impl Verdict {
    pub(crate) fn refused(&self) -> bool {
        matches!(self, Self::TooFar { .. })
    }
}

/// [`Verdict`] for installing `next` over the `recorded` release.
pub(crate) fn judge(recorded: Option<&str>, next: Option<&str>) -> Verdict {
    let Some(next) = next else {
        return Verdict::Unchecked("this build has no release (WELDSUITE_RELEASE)");
    };
    let Some(recorded) = recorded else {
        return Verdict::Unchecked("no release recorded yet");
    };
    let (Some(from), Some(to)) = (Version::parse(recorded), Version::parse(next)) else {
        return Verdict::Unchecked("not a release on both sides (a main build)");
    };
    if to == from {
        return Verdict::Same(to);
    }
    if to < from {
        return Verdict::Rollback { from, to };
    }
    match minor_steps(from, to) {
        Some(steps) if steps <= MAX_MINOR_STEPS => Verdict::Upgrade { from, to, steps },
        _ => Verdict::TooFar { from, to },
    }
}

/// Minor versions from `from` to `to` (`to` newer). Within a major, the
/// difference; into the next major, its `X.0` counts as one step past
/// wherever the old major ended (its release notes name the last minor to
/// upgrade from); two majors ahead is always too far.
fn minor_steps(from: Version, to: Version) -> Option<u64> {
    if to.major == from.major {
        Some(to.minor.saturating_sub(from.minor))
    } else if to.major == from.major + 1 {
        Some(to.minor + 1)
    } else {
        None
    }
}

/// What `weldsuite migrate` prints for the verdict.
pub(crate) fn describe(verdict: &Verdict) -> String {
    match verdict {
        Verdict::Unchecked(why) => format!("not checked: {why}"),
        Verdict::Same(version) => format!("{version} again"),
        Verdict::Upgrade { from, to, steps } => {
            let minors = if *steps == 1 {
                "minor version"
            } else {
                "minor versions"
            };
            format!("{from} to {to} ({steps} {minors}, at most {MAX_MINOR_STEPS})")
        }
        Verdict::Rollback { from, to } => format!(
            "rolling back from {from} to {to}: {from}'s migrations stay applied, which an \
             older release reads as long as they only added"
        ),
        Verdict::TooFar { from, to } => format!(
            "REFUSED: {to} is more than {MAX_MINOR_STEPS} minor versions ahead of {from}, the \
             release this install runs. Upgrade through the releases in between (each release's \
             notes name the versions it upgrades from), or pass --allow-skip (the chart's \
             migrations.args) when the release notes say this jump is safe"
        ),
    }
}

/// `weldsuite doctor`'s line about the install: its id and recorded
/// release.
pub(crate) fn doctor_detail(state: Option<&InstallState>) -> String {
    match state {
        None => "no system_settings table yet: weldsuite migrate has not run".to_owned(),
        Some(InstallState { id: None, .. }) => {
            "no install id yet: weldsuite migrate records it after its next successful run"
                .to_owned()
        }
        Some(InstallState {
            id: Some(id),
            release,
            history,
        }) => {
            let release = release.as_deref().unwrap_or("none recorded");
            format!(
                "id {id}, release {release} ({} in its history)",
                history.len()
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn version(text: &str) -> Version {
        Version::parse(text).expect("a version")
    }

    #[test]
    fn upgrades_move_at_most_two_minor_versions() {
        assert_eq!(
            judge(Some("1.2.3"), Some("1.4.0")),
            Verdict::Upgrade {
                from: version("1.2.3"),
                to: version("1.4.0"),
                steps: 2
            }
        );
        assert!(judge(Some("1.2.3"), Some("1.5.0")).refused());
        assert_eq!(
            judge(Some("1.2.3"), Some("1.2.9")),
            Verdict::Upgrade {
                from: version("1.2.3"),
                to: version("1.2.9"),
                steps: 0
            }
        );
        // Into the next major: X.0 and X.1 only.
        assert!(!judge(Some("1.9.0"), Some("2.0.0")).refused());
        assert!(!judge(Some("1.9.0"), Some("2.1.0")).refused());
        assert!(judge(Some("1.9.0"), Some("2.2.0")).refused());
        assert!(judge(Some("1.9.0"), Some("3.0.0")).refused());
    }

    #[test]
    fn compares_releases_only() {
        let unchecked = |recorded, next| matches!(judge(recorded, next), Verdict::Unchecked(_));
        assert!(unchecked(None, Some("1.0.0")), "a fresh install");
        assert!(unchecked(Some("1.0.0"), None), "a build outside the chart");
        assert!(
            unchecked(Some("0.1.0-main.42"), Some("9.0.0")),
            "production after main builds"
        );
        assert!(
            unchecked(Some("1.0.0"), Some("0.1.0-main.42")),
            "a main build"
        );
        assert_eq!(
            judge(Some("1.0.0"), Some("1.0.0")),
            Verdict::Same(version("1.0.0"))
        );
        assert_eq!(
            judge(Some("1.4.0"), Some("1.1.0")),
            Verdict::Rollback {
                from: version("1.4.0"),
                to: version("1.1.0")
            }
        );
        assert!(describe(&judge(Some("1.0.0"), Some("1.3.0"))).starts_with("REFUSED"));
    }

    fn entry(release: &str) -> Entry {
        Entry {
            release: release.to_owned(),
            build: None,
            commit: None,
            at: "2026-12-05T00:00:00.000Z".to_owned(),
        }
    }

    #[test]
    fn history_keeps_the_newest() {
        let full: Vec<Entry> = (0..HISTORY_LIMIT)
            .map(|n| entry(&format!("0.{n}.0")))
            .collect();
        let history = appended(full, entry("9.0.0"));
        assert_eq!(history.len(), HISTORY_LIMIT);
        assert_eq!(history[0].release, "0.1.0");
        assert_eq!(history.last().map(|e| e.release.as_str()), Some("9.0.0"));
    }

    #[test]
    fn reads_a_stored_history_leniently() {
        let stored = serde_json::json!([
            { "release": "1.0.0", "build": "sha-0123456789ab", "at": "2026-12-05T00:00:00.000Z" },
            "not an entry",
            { "release": "1.1.0", "commit": "abc", "at": "2026-12-06T00:00:00.000Z" }
        ]);
        let history = history_of(stored);
        assert_eq!(history.len(), 2);
        assert_eq!(history[0].build.as_deref(), Some("sha-0123456789ab"));
        assert_eq!(history[1].commit.as_deref(), Some("abc"));
        assert_eq!(history_of(Value::Null), Vec::new());
        assert_eq!(
            serde_json::to_value(entry("1.0.0")).expect("json"),
            serde_json::json!({ "release": "1.0.0", "at": "2026-12-05T00:00:00.000Z" })
        );
    }

    #[test]
    fn doctor_names_the_id_and_release() {
        assert!(doctor_detail(None).contains("has not run"));
        let state = InstallState {
            id: Some("ins_1".to_owned()),
            release: Some("1.2.0".to_owned()),
            history: vec![entry("1.1.0"), entry("1.2.0")],
        };
        assert_eq!(
            doctor_detail(Some(&state)),
            "id ins_1, release 1.2.0 (2 in its history)"
        );
    }
}
