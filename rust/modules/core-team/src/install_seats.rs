//! The install's seats (ADR OPS-028), above every workspace's own: a
//! licence may cap the active members across the whole install. The cap is
//! checked where someone would take a new seat: when they are invited
//! (`team_members::manage`) and again when they accept (`invitations`), so a
//! batch of invitations sent while seats were left can't overrun it. Someone
//! already active in another workspace of the install takes no new seat.
//! No licence, or one without a seat cap, is no limit, and a failed lookup
//! never blocks. Nothing turns read-only over the cap.

use sea_orm::DbErr;
use weldsuite_db::{PgPool, install_licence};

use crate::CoreTeamState;

/// Every seat is taken: `used` active members of the licence's `cap`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Full {
    pub(crate) used: u64,
    pub(crate) cap: u32,
}

/// Whether the install's licence caps seats and every one is taken.
pub(crate) async fn full(state: &CoreTeamState, master: &PgPool) -> Option<Full> {
    let cap = state
        .workspaces
        .install_licence()
        .current(master)
        .await
        .seats()?;
    match install_licence::active_member_count(master).await {
        Ok(used) => (used >= u64::from(cap)).then_some(Full { used, cap }),
        Err(error) => {
            tracing::error!(error = %weldsuite_db::db_error_text(&error), "install seats: count failed, continuing");
            None
        }
    }
}

/// The install is full and the person `holds` no seat yet. A failed lookup
/// of `holds` lets them through.
pub(crate) fn refused(full: Option<Full>, holds: Result<bool, DbErr>) -> Option<Full> {
    let full = full?;
    match holds {
        Ok(true) => None,
        Ok(false) => Some(full),
        Err(error) => {
            tracing::error!(error = %weldsuite_db::db_error_text(&error), "install seats: seat lookup failed, continuing");
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FULL: Full = Full { used: 5, cap: 5 };

    #[test]
    fn only_a_newcomer_to_a_full_install_is_refused() {
        assert_eq!(refused(Some(FULL), Ok(false)), Some(FULL));
        assert_eq!(refused(Some(FULL), Ok(true)), None);
        assert_eq!(refused(None, Ok(false)), None);
        assert_eq!(
            refused(Some(FULL), Err(DbErr::Custom("down".to_owned()))),
            None
        );
    }
}
