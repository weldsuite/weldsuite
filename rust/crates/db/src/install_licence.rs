//! The install's licence (ADR OPS-028), as a process reads it: the token in
//! `WELDSUITE_LICENCE` (set from a Kubernetes Secret, for installs run from git),
//! which wins, else the one `weldsuite licence apply` stored in master
//! `system_settings` under [`SETTING_KEY`]. No licence is the community
//! edition: no ceiling at all.
//!
//! [`Workspaces`](crate::Workspaces) holds one and turns it into each
//! workspace's [`InstallCeiling`] as it resolves the workspace, so the `/api`
//! gate and the `/v1` and `/mcp` gate follow it; `/config.json`, the seat
//! check and `weldsuite doctor` read it too. The stored token is re-read at
//! most every [`REFRESH`], so a licence applied while the server runs takes
//! effect within a minute (plus the workspace cache's five).
//!
//! `serve` checks both sources at start and refuses an invalid token. A
//! stored token that turns invalid while serving (changed in the database by
//! hand) keeps the last good licence in force and is logged as an error.

use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use sea_orm::sea_query::{Expr, Func, OnConflict};
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, JoinType, QueryFilter,
    QuerySelect, Set,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use time::OffsetDateTime;
use weldsuite_licence::{Keyring, Licence, LicenceError, State};
use weldsuite_schema::master::enums::MembershipStatus;
use weldsuite_schema::master::{system_settings, user_workspaces, users, workspaces};

use crate::orm::orm;
use crate::restrictions::InstallCeiling;

/// The master `system_settings` key the stored token lives under.
pub const SETTING_KEY: &str = "install.licence";

/// The environment variable that carries the token, ahead of the database.
pub const ENV: &str = "WELDSUITE_LICENCE";

/// How long a read of the stored token is reused.
pub const REFRESH: Duration = Duration::from_secs(60);

/// Where the licence in force comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LicenceSource {
    None,
    Environment,
    Database,
}

impl LicenceSource {
    /// `none`, `environment` or `database`.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Environment => "environment",
            Self::Database => "database",
        }
    }
}

/// The licence in force, as one read found it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LicenceSnapshot {
    pub source: LicenceSource,
    /// Verified; `None` is the community edition.
    pub licence: Option<Licence>,
    /// When the stored token was applied, and by whom (database source).
    pub updated_at: Option<OffsetDateTime>,
    pub updated_by: Option<String>,
}

impl LicenceSnapshot {
    /// No licence: the community edition.
    pub fn community() -> Self {
        Self {
            source: LicenceSource::None,
            licence: None,
            updated_at: None,
            updated_by: None,
        }
    }

    pub fn state(&self, now: OffsetDateTime) -> State {
        State::of(self.licence.as_ref(), now)
    }

    /// The ceiling it puts above every workspace; `None` without a licence.
    pub fn ceiling(&self, now: OffsetDateTime) -> Option<InstallCeiling> {
        self.licence.as_ref().map(|licence| InstallCeiling {
            apps: licence.modules.apps().map(<[String]>::to_vec),
            read_only: self.state(now) == State::Expired,
        })
    }

    /// Whether the licence covers a module whose apps are `apps`
    /// (`ApiModule::apps`): always without a licence or for a module no app
    /// gates (the core platform), else when it covers one of them.
    pub fn covers_module(&self, apps: Option<&[String]>) -> bool {
        match (&self.licence, apps) {
            (Some(licence), Some(apps)) => apps.iter().any(|app| licence.modules.covers(app)),
            _ => true,
        }
    }

    /// The seat cap; `None` is unlimited.
    pub fn seats(&self) -> Option<u32> {
        self.licence.as_ref().and_then(|licence| licence.seats)
    }

    /// `/config.json`'s `licence` block, for the platform's banner: the
    /// state, and with a licence when it expires, when the install becomes
    /// read-only and the days left (until expiry while valid, until
    /// read-only in grace). Nothing about the customer or the contract.
    pub fn public_json(&self, now: OffsetDateTime) -> Value {
        let state = self.state(now);
        let mut body = json!({ "state": state.as_str() });
        if let Some(licence) = &self.licence {
            body["expiresAt"] = json!(weldsuite_licence::format_time(licence.expires));
            body["readOnlyAt"] = json!(weldsuite_licence::format_time(licence.read_only_at()));
            if let Some(days) = licence.days_left(now) {
                body["daysLeft"] = json!(days);
            }
        }
        body
    }
}

/// The stored token, as `system_settings` holds it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredLicence {
    pub token: String,
    pub updated_at: OffsetDateTime,
    pub updated_by: Option<String>,
}

/// The stored token, if any (`None` also when the value isn't a string).
pub async fn read_stored<C: ConnectionTrait>(db: &C) -> Result<Option<StoredLicence>, DbErr> {
    let row = system_settings::Entity::find()
        .filter(system_settings::Column::Key.eq(SETTING_KEY))
        .one(db)
        .await?;
    Ok(row.and_then(|row| {
        let token = row.value.as_ref().and_then(Value::as_str)?.to_owned();
        Some(StoredLicence {
            token,
            updated_at: row.updated_at,
            updated_by: row.updated_by,
        })
    }))
}

/// Stores `token` (verified by the caller) as the install's licence.
pub async fn store<C: ConnectionTrait>(db: &C, token: &str, actor: &str) -> Result<(), DbErr> {
    use system_settings::Column;
    system_settings::Entity::insert(system_settings::ActiveModel {
        id: Set(weldsuite_kit::generate_id("set")),
        key: Set(SETTING_KEY.to_owned()),
        category: Set("install".to_owned()),
        value: Set(Some(Value::String(token.to_owned()))),
        description: Set(Some(
            "The install's licence (ADR OPS-028); weldsuite licence show".to_owned(),
        )),
        data_type: Set(Some("string".to_owned())),
        updated_by: Set(Some(actor.to_owned())),
        ..Default::default()
    })
    .on_conflict(
        OnConflict::column(Column::Key)
            .update_columns([Column::Value, Column::UpdatedBy])
            .value(Column::UpdatedAt, Expr::current_timestamp())
            .to_owned(),
    )
    .exec_without_returning(db)
    .await?;
    Ok(())
}

/// Removes the stored token; whether there was one.
pub async fn remove<C: ConnectionTrait>(db: &C) -> Result<bool, DbErr> {
    let result = system_settings::Entity::delete_many()
        .filter(system_settings::Column::Key.eq(SETTING_KEY))
        .exec(db)
        .await?;
    Ok(result.rows_affected > 0)
}

/// People with an active membership in a workspace that isn't deleted,
/// each counted once however many workspaces they are in: the install's
/// seats in use.
pub async fn active_member_count(master: &PgPool) -> Result<u64, DbErr> {
    let count: Option<i64> = user_workspaces::Entity::find()
        .select_only()
        .expr_as(
            Func::count_distinct(Expr::col((
                user_workspaces::Entity,
                user_workspaces::Column::UserId,
            ))),
            "count",
        )
        .join(
            JoinType::InnerJoin,
            user_workspaces::Entity::belongs_to(workspaces::Entity)
                .from(user_workspaces::Column::WorkspaceId)
                .to(workspaces::Column::Id)
                .into(),
        )
        .filter(user_workspaces::Column::Status.eq(MembershipStatus::ACTIVE))
        .filter(workspaces::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(master))
        .await?;
    Ok(count.and_then(|n| u64::try_from(n).ok()).unwrap_or(0))
}

/// Whether the person with `email` already holds a seat (an active
/// membership in a workspace that isn't deleted): inviting them elsewhere
/// takes no new one.
pub async fn holds_a_seat(master: &PgPool, email: &str) -> Result<bool, DbErr> {
    seat_held(
        master,
        Condition::all().add(sea_orm::sea_query::ExprTrait::eq(
            Func::lower(Expr::col((users::Entity, users::Column::Email))),
            email.trim().to_lowercase(),
        )),
    )
    .await
}

/// [`holds_a_seat`] by the user's id (`users.id`): accepting an invitation
/// to another workspace takes them no new seat.
pub async fn user_holds_a_seat(master: &PgPool, user_id: &str) -> Result<bool, DbErr> {
    seat_held(
        master,
        Condition::all().add(user_workspaces::Column::UserId.eq(user_id)),
    )
    .await
}

/// An active membership matching `who`, in a workspace that isn't deleted.
async fn seat_held(master: &PgPool, who: Condition) -> Result<bool, DbErr> {
    let found: Option<String> = user_workspaces::Entity::find()
        .select_only()
        .column(user_workspaces::Column::Id)
        .join(
            JoinType::InnerJoin,
            user_workspaces::Entity::belongs_to(workspaces::Entity)
                .from(user_workspaces::Column::WorkspaceId)
                .to(workspaces::Column::Id)
                .into(),
        )
        .join(
            JoinType::InnerJoin,
            user_workspaces::Entity::belongs_to(users::Entity)
                .from(user_workspaces::Column::UserId)
                .to(users::Column::Id)
                .into(),
        )
        .filter(user_workspaces::Column::Status.eq(MembershipStatus::ACTIVE))
        .filter(workspaces::Column::DeletedAt.is_null())
        .filter(who)
        .into_tuple()
        .one(&orm(master))
        .await?;
    Ok(found.is_some())
}

/// Why an install's licence can't be used.
#[derive(Debug)]
pub enum InstallLicenceError {
    /// `WELDSUITE_LICENCE` holds an invalid token.
    Environment(LicenceError),
    /// The stored token is invalid.
    Stored(LicenceError),
}

impl std::fmt::Display for InstallLicenceError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Environment(error) => write!(
                f,
                "{ENV} is not a licence this server accepts ({error}); fix or remove the Secret it comes from"
            ),
            Self::Stored(error) => write!(
                f,
                "the stored licence ({SETTING_KEY} in system_settings) is not one this server accepts ({error}); \
                 apply a valid one with `weldsuite licence apply` or remove it with `weldsuite licence remove`"
            ),
        }
    }
}

impl std::error::Error for InstallLicenceError {}

enum Mode {
    /// Never a licence, never a read: tools and tests.
    Off,
    /// `WELDSUITE_LICENCE`, verified at start.
    Environment(Arc<LicenceSnapshot>),
    /// The stored token, re-read every [`REFRESH`].
    Database,
}

/// The install's licence for one process.
pub struct InstallLicence {
    mode: Mode,
    keyring: Keyring,
    refresh: Duration,
    /// The last read and when it was made; `None` once forgotten.
    cached: Mutex<Option<(Option<Instant>, Arc<LicenceSnapshot>)>>,
}

impl std::fmt::Debug for InstallLicence {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let mode = match self.mode {
            Mode::Off => "off",
            Mode::Environment(_) => "environment",
            Mode::Database => "database",
        };
        f.debug_struct("InstallLicence")
            .field("mode", &mode)
            .finish_non_exhaustive()
    }
}

impl Default for InstallLicence {
    fn default() -> Self {
        Self::off()
    }
}

impl InstallLicence {
    /// No licence, nothing read: the community edition, as before licences.
    pub fn off() -> Self {
        Self {
            mode: Mode::Off,
            keyring: Keyring::default(),
            refresh: REFRESH,
            cached: Mutex::new(None),
        }
    }

    /// The licence a server runs under: `env` (`WELDSUITE_LICENCE`, blank
    /// counts as unset) when given, verified now against `keyring`; else the
    /// stored one, read from the master database as needed.
    pub fn new(
        env: Option<&str>,
        keyring: Keyring,
        now: OffsetDateTime,
    ) -> Result<Self, InstallLicenceError> {
        let mode = match env.map(str::trim).filter(|token| !token.is_empty()) {
            Some(token) => {
                let licence = weldsuite_licence::check(token, &keyring, now)
                    .map_err(InstallLicenceError::Environment)?;
                Mode::Environment(Arc::new(LicenceSnapshot {
                    source: LicenceSource::Environment,
                    licence: Some(licence),
                    updated_at: None,
                    updated_by: None,
                }))
            }
            None => Mode::Database,
        };
        Ok(Self {
            mode,
            keyring,
            refresh: REFRESH,
            cached: Mutex::new(None),
        })
    }

    /// Re-read the stored token after `refresh` instead of [`REFRESH`].
    #[must_use]
    pub fn with_refresh(mut self, refresh: Duration) -> Self {
        self.refresh = refresh;
        self
    }

    /// The keyring tokens are verified against.
    pub fn keyring(&self) -> &Keyring {
        &self.keyring
    }

    /// Whether `WELDSUITE_LICENCE` is in force: a stored token is ignored,
    /// and `apply`/`remove` would change nothing.
    pub fn from_environment(&self) -> bool {
        matches!(self.mode, Mode::Environment(_))
    }

    /// At start: the stored token, refused when invalid (the environment's
    /// was checked by [`InstallLicence::new`]). A database that can't be
    /// read yet is no refusal: the server starts and reads it later.
    pub async fn check_stored(
        &self,
        master: &PgPool,
        now: OffsetDateTime,
    ) -> Result<(), InstallLicenceError> {
        if !matches!(self.mode, Mode::Database) {
            return Ok(());
        }
        match read_stored(&orm(master)).await {
            Ok(Some(stored)) => {
                let licence = weldsuite_licence::check(&stored.token, &self.keyring, now)
                    .map_err(InstallLicenceError::Stored)?;
                self.remember(Arc::new(snapshot_of(licence, stored)));
                Ok(())
            }
            Ok(None) => {
                self.remember(Arc::new(LicenceSnapshot::community()));
                Ok(())
            }
            Err(error) => {
                tracing::warn!(
                    error = %crate::db_error_text(&error),
                    "licence: the master database can't be read yet; checking the stored licence later"
                );
                Ok(())
            }
        }
    }

    /// The licence in force now.
    pub async fn current(&self, master: &PgPool) -> Arc<LicenceSnapshot> {
        match &self.mode {
            Mode::Off => Arc::new(LicenceSnapshot::community()),
            Mode::Environment(snapshot) => Arc::clone(snapshot),
            Mode::Database => {
                if let Some(fresh) = self.fresh() {
                    return fresh;
                }
                let previous = self.last();
                let next = match read_stored(&orm(master)).await {
                    Ok(None) => Arc::new(LicenceSnapshot::community()),
                    Ok(Some(stored)) => {
                        match weldsuite_licence::verify(&stored.token, &self.keyring) {
                            Ok(licence) => Arc::new(snapshot_of(licence, stored)),
                            Err(error) => {
                                tracing::error!(
                                    %error,
                                    "licence: the stored licence is invalid; keeping the last good one (the next start refuses it)"
                                );
                                previous.unwrap_or_else(|| Arc::new(LicenceSnapshot::community()))
                            }
                        }
                    }
                    Err(error) => {
                        tracing::warn!(
                            error = %crate::db_error_text(&error),
                            "licence: cannot read the stored licence; keeping the last one"
                        );
                        previous.unwrap_or_else(|| Arc::new(LicenceSnapshot::community()))
                    }
                };
                self.remember(Arc::clone(&next));
                next
            }
        }
    }

    /// Drop the cached read, so the next [`InstallLicence::current`] reads
    /// the database: after this process applied or removed the licence.
    /// Other processes see the change within [`REFRESH`].
    pub fn forget(&self) {
        let mut cached = self.cached.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some((at, _)) = cached.as_mut() {
            *at = None;
        }
    }

    fn fresh(&self) -> Option<Arc<LicenceSnapshot>> {
        let cached = self.cached.lock().unwrap_or_else(PoisonError::into_inner);
        cached
            .as_ref()
            .filter(|(at, _)| at.is_some_and(|at| at.elapsed() < self.refresh))
            .map(|(_, snapshot)| Arc::clone(snapshot))
    }

    fn last(&self) -> Option<Arc<LicenceSnapshot>> {
        let cached = self.cached.lock().unwrap_or_else(PoisonError::into_inner);
        cached.as_ref().map(|(_, snapshot)| Arc::clone(snapshot))
    }

    fn remember(&self, snapshot: Arc<LicenceSnapshot>) {
        let mut cached = self.cached.lock().unwrap_or_else(PoisonError::into_inner);
        *cached = Some((Some(Instant::now()), snapshot));
    }
}

fn snapshot_of(licence: Licence, stored: StoredLicence) -> LicenceSnapshot {
    LicenceSnapshot {
        source: LicenceSource::Database,
        licence: Some(licence),
        updated_at: Some(stored.updated_at),
        updated_by: stored.updated_by,
    }
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;
    use weldsuite_licence::testing;

    use super::*;

    fn licensed(expires: OffsetDateTime) -> LicenceSnapshot {
        LicenceSnapshot {
            source: LicenceSource::Environment,
            licence: Some(testing::licence(expires)),
            updated_at: None,
            updated_by: None,
        }
    }

    #[test]
    fn community_has_no_ceiling() {
        let community = LicenceSnapshot::community();
        let now = datetime!(2026-06-01 00:00 UTC);
        assert_eq!(community.ceiling(now), None);
        assert!(community.covers_module(Some(&["weldcrm".to_owned()])));
        assert_eq!(community.seats(), None);
        assert_eq!(community.public_json(now), json!({ "state": "community" }));
    }

    #[test]
    fn a_licence_is_a_ceiling_and_goes_read_only_after_grace() {
        let snapshot = licensed(datetime!(2027-01-01 00:00 UTC));
        let valid = snapshot
            .ceiling(datetime!(2026-12-01 00:00 UTC))
            .expect("licensed");
        assert_eq!(
            valid.apps,
            Some(vec!["weldcrm".to_owned(), "welddesk".to_owned()])
        );
        assert!(!valid.read_only);
        assert!(
            !snapshot
                .ceiling(datetime!(2027-01-30 00:00 UTC))
                .expect("grace")
                .read_only
        );
        assert!(
            snapshot
                .ceiling(datetime!(2027-01-31 00:00 UTC))
                .expect("expired")
                .read_only
        );
        assert!(snapshot.covers_module(None));
        assert!(snapshot.covers_module(Some(&["weldcrm".to_owned()])));
        assert!(!snapshot.covers_module(Some(&["weldbooks".to_owned()])));
        assert_eq!(snapshot.seats(), Some(25));
    }

    #[test]
    fn the_banner_block() {
        let snapshot = licensed(datetime!(2027-01-01 00:00 UTC));
        assert_eq!(
            snapshot.public_json(datetime!(2026-12-22 00:00 UTC)),
            json!({
                "state": "valid",
                "expiresAt": "2027-01-01T00:00:00Z",
                "readOnlyAt": "2027-01-31T00:00:00Z",
                "daysLeft": 10,
            })
        );
        assert_eq!(
            snapshot.public_json(datetime!(2027-01-21 00:00 UTC))["daysLeft"],
            json!(10)
        );
        let expired = snapshot.public_json(datetime!(2027-02-01 00:00 UTC));
        assert_eq!(expired["state"], "expired");
        assert!(expired.get("daysLeft").is_none());
    }

    #[test]
    fn the_environment_wins_and_is_checked_at_start() {
        let token = testing::sign(&testing::licence(datetime!(2027-01-01 00:00 UTC)));
        let now = datetime!(2026-06-01 00:00 UTC);
        let install = InstallLicence::new(Some(&token), testing::keyring(), now).expect("valid");
        assert!(install.from_environment());
        let refused = InstallLicence::new(Some(&token), Keyring::release(), now);
        assert!(matches!(
            refused,
            Err(InstallLicenceError::Environment(LicenceError::UnknownKey(
                _
            )))
        ));
        assert!(InstallLicence::new(Some("not a licence"), testing::keyring(), now).is_err());
        // Blank is unset: the stored licence, if any.
        let stored = InstallLicence::new(Some("  "), testing::keyring(), now).expect("unset");
        assert!(!stored.from_environment());
    }

    #[tokio::test]
    async fn off_and_environment_never_read_the_database() {
        let master = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://u:p@127.0.0.1:1/db")
            .expect("url");
        assert_eq!(
            *InstallLicence::off().current(&master).await,
            LicenceSnapshot::community()
        );
        let token = testing::sign(&testing::licence(datetime!(2027-01-01 00:00 UTC)));
        let install = InstallLicence::new(
            Some(&token),
            testing::keyring(),
            datetime!(2026-06-01 00:00 UTC),
        )
        .expect("valid");
        assert_eq!(install.current(&master).await.seats(), Some(25));
        assert!(
            install
                .check_stored(&master, datetime!(2026-06-01 00:00 UTC))
                .await
                .is_ok()
        );
    }
}
