//! "Does the acting user hold this workspace permission?" (`PermissionCheck`
//! of `@weldsuite/chat-domain`): the request's resolved permissions, or the
//! user's own, resolved from the tenant database on first use.

use std::sync::Mutex;

use sea_orm::DbErr;
use weldsuite_db::{PgPool, TenantPermissionQueries};
use weldsuite_permissions::{
    Permissions, ResolvedPermissions, has_app_permission, resolve_effective_permissions,
};

/// "Does the acting user hold this workspace permission?" (`PermissionCheck`).
pub enum Can<'a> {
    /// `hasContextPermission(c, key)`: the request's resolved permissions,
    /// app- and deny-aware.
    Context(&'a Permissions),
    /// `userPermissionCheck(db, userId)`: the user's permissions resolved
    /// from the tenant database on first use, evaluated across all apps.
    User(UserPermissions),
    /// No permissions resolved: every check fails.
    Denied,
}

/// `userPermissionCheck`: resolved lazily, once.
pub struct UserPermissions {
    db: PgPool,
    user_id: String,
    resolved: Mutex<Option<ResolvedPermissions>>,
}

impl Can<'_> {
    /// `userPermissionCheck(db, userId)`.
    pub fn user(db: &PgPool, user_id: &str) -> Can<'static> {
        Can::User(UserPermissions {
            db: db.clone(),
            user_id: user_id.to_owned(),
            resolved: Mutex::new(None),
        })
    }

    /// Whether the user holds `permission`.
    ///
    /// # Errors
    ///
    /// The database's, resolving the user's permissions.
    pub async fn can(&self, permission: &str) -> Result<bool, DbErr> {
        match self {
            Self::Context(permissions) => Ok(permissions.has_any(&[permission])),
            Self::Denied => Ok(false),
            Self::User(user) => {
                let resolved = user.resolve().await?;
                Ok(has_app_permission(&resolved, permission, None))
            }
        }
    }

    /// The permissions the checks run on (the workspace role's, before any
    /// legal-entity role); `None` for [`Can::Denied`]. For WeldBooks'
    /// records, whose entity rule starts from them.
    ///
    /// # Errors
    ///
    /// The database's, resolving the user's permissions.
    pub async fn resolved(&self) -> Result<Option<ResolvedPermissions>, DbErr> {
        match self {
            Self::Context(permissions) => Ok(Some(permissions.resolved().clone())),
            Self::Denied => Ok(None),
            Self::User(user) => Ok(Some(user.resolve().await?)),
        }
    }
}

impl UserPermissions {
    /// The user's permissions, resolved from the database on first use.
    async fn resolve(&self) -> Result<ResolvedPermissions, DbErr> {
        let cached = self
            .resolved
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();
        if let Some(resolved) = cached {
            return Ok(resolved);
        }
        let queries = TenantPermissionQueries::new(self.db.clone());
        let resolved = resolve_effective_permissions(&queries, &self.user_id).await?;
        *self
            .resolved
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(resolved.clone());
        Ok(resolved)
    }
}
