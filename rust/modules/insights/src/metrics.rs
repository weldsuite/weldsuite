//! `GET /metrics`: what a chart can show this caller.

use axum::response::IntoResponse;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use weldsuite_analytics::Via;
use weldsuite_db::orm;
use weldsuite_insights_domain::{App, Asker};
use weldsuite_kit::Data;
use weldsuite_permissions::{Grants, normalize_app_code};
use weldsuite_schema::tenant::workspace_installed_apps;

use crate::{Caller, Reply, reply};

/// The member's grants and denies, as analytics reads them.
pub(crate) fn grants(caller: &Caller) -> Grants {
    let resolved = caller.permissions.resolved();
    Grants {
        permissions: resolved.permissions.clone(),
        denies: resolved.denies.clone(),
    }
}

/// The caller asking across apps. Only what they may read is asked of it here,
/// so it needs no master database.
pub(crate) fn asker<'a>(caller: &'a Caller, grants: &'a Grants) -> Asker<'a> {
    Asker {
        db: &caller.db,
        master: None,
        workspace_id: &caller.workspace_id,
        user_id: Some(&caller.user_id),
        grants: Some(grants),
        via: Via::Platform,
    }
}

/// Of the apps the caller may read, those the workspace has installed and its
/// plan or licence includes.
fn offered(
    readable: impl Iterator<Item = App>,
    installed: &[String],
    licensed: Option<&[String]>,
) -> Vec<App> {
    readable
        .filter(|app| {
            installed
                .iter()
                .any(|code| normalize_app_code(code) == Some(app.code()))
        })
        .filter(|app| licensed.is_none_or(|apps| apps.iter().any(|code| code == app.code())))
        .collect()
}

async fn installed_apps(caller: &Caller) -> Result<Vec<String>, DbErr> {
    use workspace_installed_apps::Column;
    workspace_installed_apps::Entity::find()
        .select_only()
        .column(Column::AppCode)
        .filter(Column::IsActive.eq(true))
        .filter(Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(&caller.db))
        .await
}

pub(crate) async fn list(caller: Caller) -> axum::response::Response {
    reply(listing(&caller).await, "Failed to fetch analytics metrics")
}

async fn listing(caller: &Caller) -> Reply {
    let installed = installed_apps(caller).await?;
    let grants = grants(caller);
    let apps = offered(
        asker(caller, &grants).readable(),
        &installed,
        caller.licensed_apps.as_deref(),
    );
    Ok(Data(apps.into_iter().map(App::listing).collect::<Vec<_>>()).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_installed_and_licensed_apps_are_offered() {
        let readable = || [App::Crm, App::Mail, App::Stash].into_iter();
        let installed = ["weldcrm".to_owned(), "weldmail".to_owned()];
        assert_eq!(offered(readable(), &installed, None), [App::Crm, App::Mail]);
        let licensed = ["weldmail".to_owned(), "weldstash".to_owned()];
        assert_eq!(
            offered(readable(), &installed, Some(&licensed)),
            [App::Mail]
        );
        assert_eq!(offered(readable(), &[], None), Vec::<App>::new());
    }
}
