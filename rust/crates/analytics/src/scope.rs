//! Who is asking, and which of an app's records their numbers may count
//! (ADR EVT-023, decision 3): a number counts only the records the caller can
//! already see in that app. The app's module builds the scope with the same
//! rule its list endpoints use (CRM's owner scope, Flow's project
//! membership, WeldMail's accounts, …), and its metrics filter by it.

use std::collections::BTreeSet;

use serde::Serialize;
use sha2::{Digest, Sha256};

/// Where the request comes from. Every surface gets the same numbers for
/// the same person; this is for logs, timing and caching.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Via {
    /// The platform's pages and WeldInsights.
    Platform,
    /// An API key (`/v1/analytics`).
    ApiKey,
    /// The MCP server, acting as the signed-in user.
    Mcp,
    /// WeldAgent, acting as the user it runs for.
    Agent,
}

impl Via {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Platform => "platform",
            Self::ApiKey => "api_key",
            Self::Mcp => "mcp",
            Self::Agent => "agent",
        }
    }
}

/// Which of the app's records the caller's numbers count.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RowAccess {
    /// Every record of the app (an admin, `<object>:scope:all`).
    All,
    /// Only the records this user owns (CRM's owner scope).
    OwnedBy(String),
    /// Only the records in these containers or with these ids: the projects
    /// a member belongs to, the mail accounts they can open, …
    Within(BTreeSet<String>),
    /// None at all: every number is empty.
    Nothing,
}

/// The caller of a metric.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccessScope {
    /// `workspaces.id` (`ws_…`).
    pub workspace_id: String,
    /// The person the numbers are for; `None` for a workspace API key that
    /// acts for nobody.
    pub user_id: Option<String>,
    pub via: Via,
    pub rows: RowAccess,
}

impl AccessScope {
    pub fn new(
        workspace_id: impl Into<String>,
        user_id: Option<String>,
        via: Via,
        rows: RowAccess,
    ) -> Self {
        Self {
            workspace_id: workspace_id.into(),
            user_id,
            via,
            rows,
        }
    }

    /// CRM's rule: everything with the `scope:all` permission, else what the
    /// user owns. A caller without a user and without `scope:all` sees
    /// nothing.
    pub fn owner_scoped(
        workspace_id: impl Into<String>,
        user_id: Option<String>,
        via: Via,
        scope_all: bool,
    ) -> Self {
        let rows = match (&user_id, scope_all) {
            (_, true) => RowAccess::All,
            (Some(user), false) => RowAccess::OwnedBy(user.clone()),
            (None, false) => RowAccess::Nothing,
        };
        Self::new(workspace_id, user_id, via, rows)
    }

    /// Whether the numbers cover the whole app.
    pub fn sees_all(&self) -> bool {
        self.rows == RowAccess::All
    }

    /// Whether every number is empty.
    pub fn sees_nothing(&self) -> bool {
        match &self.rows {
            RowAccess::Nothing => true,
            RowAccess::Within(ids) => ids.is_empty(),
            RowAccess::All | RowAccess::OwnedBy(_) => false,
        }
    }

    /// The owner a metric filters on, for [`RowAccess::OwnedBy`].
    pub fn owner(&self) -> Option<&str> {
        match &self.rows {
            RowAccess::OwnedBy(user) => Some(user),
            _ => None,
        }
    }

    /// The ids a metric filters on, for [`RowAccess::Within`].
    pub fn within(&self) -> Option<&BTreeSet<String>> {
        match &self.rows {
            RowAccess::Within(ids) => Some(ids),
            _ => None,
        }
    }

    /// A key two callers share only when their numbers are the same: by
    /// workspace and by what they see, not by who they are. Workspace-wide
    /// numbers (admins) share one key; a cache keyed by it never shows one
    /// person another's totals.
    pub fn cache_key(&self) -> String {
        let reach = match &self.rows {
            RowAccess::All => "all".to_owned(),
            RowAccess::OwnedBy(user) => format!("owner:{user}"),
            RowAccess::Within(ids) => {
                let mut hash = Sha256::new();
                for id in ids {
                    hash.update(id.as_bytes());
                    hash.update([0]);
                }
                format!("within:{}", &hex::encode(hash.finalize())[..32])
            }
            RowAccess::Nothing => "nothing".to_owned(),
        };
        format!("{}|{reach}", self.workspace_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn within(ids: &[&str]) -> RowAccess {
        RowAccess::Within(ids.iter().map(|id| (*id).to_owned()).collect())
    }

    #[test]
    fn the_owner_rule_follows_scope_all() {
        let all = AccessScope::owner_scoped("ws_1", Some("usr_1".to_owned()), Via::Platform, true);
        assert!(all.sees_all());
        let own = AccessScope::owner_scoped("ws_1", Some("usr_1".to_owned()), Via::Mcp, false);
        assert_eq!(own.owner(), Some("usr_1"));
        let key = AccessScope::owner_scoped("ws_1", None, Via::ApiKey, false);
        assert!(key.sees_nothing());
        let empty = AccessScope::new("ws_1", None, Via::Platform, within(&[]));
        assert!(empty.sees_nothing());
        assert_eq!(empty.within().map(BTreeSet::len), Some(0));
    }

    #[test]
    fn cache_keys_follow_what_is_seen_not_who_sees_it() {
        let admin = |user: &str| {
            AccessScope::new("ws_1", Some(user.to_owned()), Via::Platform, RowAccess::All)
        };
        assert_eq!(admin("usr_1").cache_key(), admin("usr_2").cache_key());
        assert_eq!(admin("usr_1").cache_key(), "ws_1|all");
        let mine =
            AccessScope::owner_scoped("ws_1", Some("usr_1".to_owned()), Via::Platform, false);
        assert_eq!(mine.cache_key(), "ws_1|owner:usr_1");
        let a = AccessScope::new("ws_1", None, Via::Platform, within(&["prj_1", "prj_2"]));
        let b = AccessScope::new("ws_1", None, Via::Agent, within(&["prj_2", "prj_1"]));
        let c = AccessScope::new("ws_1", None, Via::Platform, within(&["prj_1"]));
        assert_eq!(a.cache_key(), b.cache_key());
        assert_ne!(a.cache_key(), c.cache_key());
        assert!(a.cache_key().starts_with("ws_1|within:"));
        assert_ne!(
            AccessScope::new("ws_2", None, Via::Platform, RowAccess::All).cache_key(),
            admin("usr_1").cache_key()
        );
    }
}
