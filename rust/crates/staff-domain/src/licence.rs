//! The install's licence (ADR OPS-028): show it, apply one, remove it. Run
//! by `weldsuite licence` and by the admin console's licence page (through
//! the server's `/internal/licence`), so both follow the same rules:
//!
//! - Applying needs an active non-viewer staff member and a reason, and is
//!   refused while `WELDSUITE_LICENCE` is in force (the Secret wins; change
//!   it there) and for a token this build doesn't accept (malformed,
//!   untrusted key, tampered with, not valid yet). An expired licence can be
//!   applied: the install goes read-only, as it would have.
//! - The stored token and its audit row (`install.licence.apply` or
//!   `install.licence.remove`, target `install`) commit together; a refusal
//!   after the actor is known is recorded as a failure.
//! - Removing the licence returns the install to the community edition.

use std::fmt;

use serde_json::{Value, json};
use sqlx::PgPool;
use time::OffsetDateTime;
use weldsuite_db::install_licence::{self, ENV, InstallLicence, LicenceSnapshot};
use weldsuite_db::{LicenceSource, OrmConn};
use weldsuite_licence::{Licence, LicenceError, Modules, State, format_time};

use crate::audit::{self, AuditEntry};
use crate::staff;
use crate::{StaffError, StaffResult};

/// The audit rows' target.
const TARGET_TYPE: &str = "install";

/// What `licence show` and the console's page show.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LicenceView {
    pub state: State,
    pub source: LicenceSource,
    pub licence: Option<Licence>,
    pub days_left: Option<u32>,
    /// Active members across the install.
    pub seats_used: u64,
    pub updated_at: Option<OffsetDateTime>,
    pub updated_by: Option<String>,
}

impl LicenceView {
    pub fn of(snapshot: &LicenceSnapshot, seats_used: u64, now: OffsetDateTime) -> Self {
        Self {
            state: snapshot.state(now),
            source: snapshot.source,
            licence: snapshot.licence.clone(),
            days_left: snapshot
                .licence
                .as_ref()
                .and_then(|licence| licence.days_left(now)),
            seats_used,
            updated_at: snapshot.updated_at,
            updated_by: snapshot.updated_by.clone(),
        }
    }

    /// The JSON `licence show --json` prints and `GET /internal/licence`
    /// answers.
    pub fn to_json(&self) -> Value {
        json!({
            "state": self.state.as_str(),
            "source": self.source.as_str(),
            "licence": self.licence.as_ref().map(licence_json),
            "daysLeft": self.days_left,
            "seatsUsed": self.seats_used,
            "updatedAt": self.updated_at.map(format_time),
            "updatedBy": self.updated_by,
        })
    }
}

/// A licence's claims as the console reads them.
pub fn licence_json(licence: &Licence) -> Value {
    json!({
        "id": licence.id,
        "keyId": licence.kid,
        "customer": licence.customer,
        "edition": licence.edition,
        "seats": licence.seats,
        "modules": match &licence.modules {
            Modules::All => json!("*"),
            Modules::Only(apps) => json!(apps),
        },
        "support": licence.support,
        "lts": licence.lts,
        "issuedAt": format_time(licence.issued),
        "notBefore": format_time(licence.not_before),
        "expiresAt": format_time(licence.expires),
        "readOnlyAt": format_time(licence.read_only_at()),
    })
}

/// The licence in force and the seats in use.
pub async fn view(
    master: &PgPool,
    install: &InstallLicence,
    now: OffsetDateTime,
) -> StaffResult<LicenceView> {
    let snapshot = install.current(master).await;
    let seats_used = install_licence::active_member_count(master).await?;
    Ok(LicenceView::of(&snapshot, seats_used, now))
}

/// Why a licence was not applied or removed.
#[derive(Debug)]
pub enum LicenceChangeError {
    /// `WELDSUITE_LICENCE` is in force: the stored licence would be ignored.
    FromEnvironment,
    /// The token is not one this build accepts.
    Invalid(LicenceError),
    /// Not staff, a viewer, no reason, or the database.
    Staff(StaffError),
}

impl fmt::Display for LicenceChangeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::FromEnvironment => write!(
                f,
                "This install reads its licence from {ENV}, set from a Kubernetes Secret (chart value licence.existingSecret). Change the Secret instead."
            ),
            Self::Invalid(error) => write!(f, "Refused: {error}."),
            Self::Staff(error) => error.fmt(f),
        }
    }
}

impl std::error::Error for LicenceChangeError {}

impl From<StaffError> for LicenceChangeError {
    fn from(error: StaffError) -> Self {
        Self::Staff(error)
    }
}

impl From<sea_orm::DbErr> for LicenceChangeError {
    fn from(error: sea_orm::DbErr) -> Self {
        Self::Staff(StaffError::Database(error))
    }
}

impl From<sqlx::Error> for LicenceChangeError {
    fn from(error: sqlx::Error) -> Self {
        Self::Staff(StaffError::from(error))
    }
}

/// The outcome of [`apply`] or [`remove`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LicenceChange {
    /// The licence now in force (apply); `None` after a removal.
    pub licence: Option<Licence>,
    /// The id of the licence stored before, if any.
    pub previous: Option<String>,
    /// `false` for a dry run, or a removal with nothing stored.
    pub applied: bool,
}

fn require_reason(reason: &str) -> StaffResult<()> {
    if reason.trim().chars().count() < 3 {
        return Err(StaffError::Refused(
            "--reason is required (at least 3 characters).".to_owned(),
        ));
    }
    Ok(())
}

/// The id of the stored licence, if it still reads (any key: it is only
/// named in the audit row).
async fn previous_id<C: sea_orm::ConnectionTrait>(
    db: &C,
) -> Result<Option<String>, sea_orm::DbErr> {
    Ok(install_licence::read_stored(db)
        .await?
        .and_then(|stored| weldsuite_licence::decode_unverified(&stored.token).ok())
        .map(|licence| licence.id))
}

/// Stores `token` as the install's licence, after checking it now against
/// the install's keyring.
pub async fn apply(
    master: &PgPool,
    install: &InstallLicence,
    actor_email: &str,
    token: &str,
    reason: &str,
    dry_run: bool,
    now: OffsetDateTime,
) -> Result<LicenceChange, LicenceChangeError> {
    let actor = staff::writer(master, actor_email).await?;
    require_reason(reason)?;
    let token = token.trim();
    let refused = |error: &str| AuditEntry {
        workspace_id: None,
        target_type: TARGET_TYPE,
        target_id: install_licence::SETTING_KEY,
        action: "install.licence.apply",
        actor_email: &actor.email,
        reason: Some(reason),
        details: Some(json!({ "error": error })),
    };
    if install.from_environment() {
        let error = LicenceChangeError::FromEnvironment;
        audit::record_failure(master, &refused("from_environment"), &error.to_string()).await;
        return Err(error);
    }
    let licence = match weldsuite_licence::check(token, install.keyring(), now) {
        Ok(licence) => licence,
        Err(error) => {
            audit::record_failure(master, &refused("invalid"), &error.to_string()).await;
            return Err(LicenceChangeError::Invalid(error));
        }
    };
    let previous = previous_id(&weldsuite_db::orm(master)).await?;
    if dry_run {
        return Ok(LicenceChange {
            licence: Some(licence),
            previous,
            applied: false,
        });
    }
    let mut tx = master.begin().await?;
    let db = OrmConn::new(&mut tx);
    install_licence::store(&db, token, &actor.email).await?;
    audit::record_success(
        &db,
        &AuditEntry {
            workspace_id: None,
            target_type: TARGET_TYPE,
            target_id: install_licence::SETTING_KEY,
            action: "install.licence.apply",
            actor_email: &actor.email,
            reason: Some(reason),
            details: Some(json!({
                "licence": licence_json(&licence),
                "previousLicenceId": previous,
            })),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(LicenceChange {
        licence: Some(licence),
        previous,
        applied: true,
    })
}

/// Removes the stored licence: the install runs as the community edition.
pub async fn remove(
    master: &PgPool,
    install: &InstallLicence,
    actor_email: &str,
    reason: &str,
    dry_run: bool,
) -> Result<LicenceChange, LicenceChangeError> {
    let actor = staff::writer(master, actor_email).await?;
    require_reason(reason)?;
    if install.from_environment() {
        let error = LicenceChangeError::FromEnvironment;
        audit::record_failure(
            master,
            &AuditEntry {
                workspace_id: None,
                target_type: TARGET_TYPE,
                target_id: install_licence::SETTING_KEY,
                action: "install.licence.remove",
                actor_email: &actor.email,
                reason: Some(reason),
                details: Some(json!({ "error": "from_environment" })),
            },
            &error.to_string(),
        )
        .await;
        return Err(error);
    }
    let stored = install_licence::read_stored(&weldsuite_db::orm(master)).await?;
    let previous = stored
        .as_ref()
        .and_then(|stored| weldsuite_licence::decode_unverified(&stored.token).ok())
        .map(|licence| licence.id);
    if dry_run || stored.is_none() {
        return Ok(LicenceChange {
            licence: None,
            previous,
            applied: false,
        });
    }
    let mut tx = master.begin().await?;
    let db = OrmConn::new(&mut tx);
    install_licence::remove(&db).await?;
    audit::record_success(
        &db,
        &AuditEntry {
            workspace_id: None,
            target_type: TARGET_TYPE,
            target_id: install_licence::SETTING_KEY,
            action: "install.licence.remove",
            actor_email: &actor.email,
            reason: Some(reason),
            details: Some(json!({ "previousLicenceId": previous })),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(LicenceChange {
        licence: None,
        previous,
        applied: true,
    })
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;
    use weldsuite_db::LicenceSnapshot;
    use weldsuite_licence::testing;

    use super::*;

    #[test]
    fn the_view_is_the_consoles_contract() {
        let now = datetime!(2026-12-22 00:00 UTC);
        let community = LicenceView::of(&LicenceSnapshot::community(), 3, now);
        assert_eq!(
            community.to_json(),
            json!({
                "state": "community",
                "source": "none",
                "licence": null,
                "daysLeft": null,
                "seatsUsed": 3,
                "updatedAt": null,
                "updatedBy": null,
            })
        );
        let snapshot = LicenceSnapshot {
            source: LicenceSource::Database,
            licence: Some(testing::licence(datetime!(2027-01-01 00:00 UTC))),
            updated_at: Some(datetime!(2026-12-01 09:30 UTC)),
            updated_by: Some("ops@example.eu".to_owned()),
        };
        assert_eq!(
            LicenceView::of(&snapshot, 17, now).to_json(),
            json!({
                "state": "valid",
                "source": "database",
                "licence": {
                    "id": "lic_test",
                    "keyId": "test-1",
                    "customer": "Acme B.V.",
                    "edition": "self-hosted",
                    "seats": 25,
                    "modules": ["weldcrm", "welddesk"],
                    "support": "standard",
                    "lts": true,
                    "issuedAt": "2026-01-01T00:00:00Z",
                    "notBefore": "2026-01-01T00:00:00Z",
                    "expiresAt": "2027-01-01T00:00:00Z",
                    "readOnlyAt": "2027-01-31T00:00:00Z",
                },
                "daysLeft": 10,
                "seatsUsed": 17,
                "updatedAt": "2026-12-01T09:30:00Z",
                "updatedBy": "ops@example.eu",
            })
        );
    }

    #[test]
    fn refusals_say_what_to_do() {
        assert!(
            LicenceChangeError::FromEnvironment
                .to_string()
                .contains("licence.existingSecret")
        );
        assert!(
            LicenceChangeError::Invalid(LicenceError::BadSignature)
                .to_string()
                .starts_with("Refused: the licence's signature")
        );
    }
}
