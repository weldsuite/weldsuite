//! WeldCRM's auto-add for `WeldPanel` ([`weldsuite_crm_domain::auto_add`]):
//! with the workspace's `WeldPanel` source switched on (it is off by
//! default), a tracked user goes into the CRM when the site or app first
//! says what their email address is, or says it changed. That is once per
//! address, so someone a member takes out of the CRM doesn't come back with
//! their next visit. `panel-state` calls it after a call is applied, on the
//! tenant database it has open anyway.
//!
//! Visitors without a user id or an address never get here, and neither do
//! bots, whose batches the collector keeps apart. A user someone linked to a
//! CRM person by hand (`panel_crm_links`, ADR PANEL-017) is that person.

use std::collections::HashSet;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use sqlx::PgPool;
use weldsuite_crm_domain::auto_add::{self, Candidate, Source};
use weldsuite_crm_domain::events::OrderedEvents;
use weldsuite_db::orm;
use weldsuite_events::{EntityEventPublisher, EventContext, EventSource};
use weldsuite_panel::ProjectRef;
use weldsuite_schema::tenant::panel_crm_links;

use crate::panel_project::rows::NewAddress;

/// The users among `users` linked to a CRM person by hand.
async fn linked_users(
    db: &PgPool,
    project: ProjectRef<'_>,
    users: &[NewAddress],
) -> Result<HashSet<String>, DbErr> {
    use panel_crm_links::Column;
    let keys: Vec<String> = panel_crm_links::Entity::find()
        .select_only()
        .column(Column::PanelKey)
        .filter(Column::WorkspaceId.eq(project.workspace_id))
        .filter(Column::ProjectId.eq(project.project_id))
        .filter(Column::PanelKind.eq("person"))
        .filter(Column::Status.eq("linked"))
        .filter(Column::PanelKey.is_in(users.iter().map(|user| user.user_id.as_str())))
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(keys.into_iter().collect())
}

/// Adds the tracked users whose address is new. Never fails the call: what
/// goes wrong is logged.
pub(crate) async fn auto_add_users(
    db: &PgPool,
    publisher: &EntityEventPublisher,
    project: ProjectRef<'_>,
    users: &[NewAddress],
) {
    if users.is_empty() {
        return;
    }
    match auto_add::load_settings(db).await {
        Ok(settings) if settings.covers(Source::Panel) => {}
        Ok(_) => return,
        Err(error) => {
            tracing::error!(error = %error.message(), "[crm-auto-add] could not read the settings");
            return;
        }
    }
    let linked = match linked_users(db, project, users).await {
        Ok(linked) => linked,
        Err(error) => {
            tracing::error!(%error, "[crm-auto-add] could not read the WeldPanel links");
            return;
        }
    };
    let candidates: Vec<Candidate> = users
        .iter()
        .filter(|user| !linked.contains(&user.user_id))
        .map(|user| Candidate::new(&user.email, user.name.as_deref()))
        .collect();
    let events = OrderedEvents::new(
        publisher.clone(),
        EventContext::new(project.workspace_id, "system", EventSource::System),
    );
    auto_add::add_logged(db, &events, Source::Panel, &candidates, None).await;
}

#[cfg(test)]
#[allow(clippy::disallowed_methods, reason = "test fixtures are SQL")]
mod tests {
    use serde_json::{Map, Value, json};
    use weldsuite_crm_domain::auto_add::{Patch, Settings, save_settings};
    use weldsuite_panel::project_state::PeopleOp;

    use super::*;
    use crate::panel_project::tenant::apply_people_ops;
    use crate::panel_test_support::{ScratchTenant, unique};

    fn set(user: &str, props: Value) -> PeopleOp {
        let Value::Object(props) = props else {
            unreachable!("an object");
        };
        PeopleOp::Set {
            user_id: user.to_owned(),
            ts: "2026-12-01T10:00:00.000Z".to_owned(),
            props: Map::from_iter(props),
        }
    }

    /// Applies the operations as `panel-state` does; the addresses new to
    /// their profiles.
    async fn apply(db: &PgPool, project: ProjectRef<'_>, ops: &[PeopleOp]) -> Vec<NewAddress> {
        let mut tx = db.begin().await.expect("a transaction");
        let rows = apply_people_ops(&mut tx, project, ops, "2026-12-01T10:00:00.000Z")
            .await
            .expect("applied");
        tx.commit().await.expect("commit");
        let publisher = EntityEventPublisher::new(None, weldsuite_events::TaskTracker::new());
        auto_add_users(db, &publisher, project, &rows.new_addresses).await;
        rows.new_addresses
    }

    async fn in_crm(db: &PgPool, tag: &str) -> Vec<String> {
        sqlx::query_scalar(
            "select email from people where email like $1 and in_crm and deleted_at is null order by email",
        )
        .bind(format!("%@{tag}.test"))
        .fetch_all(db)
        .await
        .expect("people")
    }

    #[tokio::test]
    async fn a_user_with_a_new_address_goes_into_the_crm_once_switched_on() {
        let Some(tenant) = ScratchTenant::new().await else {
            return;
        };
        let db = &tenant.pool;
        let tag = unique("pc");
        let workspace_id = format!("ws_{tag}");
        let project = ProjectRef {
            workspace_id: &workspace_id,
            project_id: "pnp_crm",
        };
        let address = |who: &str| format!("{who}@{tag}.test");

        // Off, the default: nobody.
        let new = apply(
            db,
            project,
            &[set("u-0", json!({ "$email": address("early") }))],
        )
        .await;
        assert_eq!(new.len(), 1);
        assert_eq!(in_crm(db, &tag).await, Vec::<String>::new());

        save_settings(
            db,
            &Patch {
                panel: Some(true),
                ..Patch::default()
            },
            "ws_panelcrm",
        )
        .await
        .expect("on");
        sqlx::query(
            "insert into panel_crm_links (id, workspace_id, project_id, panel_kind, group_type, \
             panel_key, crm_kind, crm_id, status, created_by) \
             values ($1, $2, 'pnp_crm', 'person', '', 'u-3', 'person', 'person_x', 'linked', 'user')",
        )
        .bind(format!("pcl_{}", &tag[..tag.len().min(20)]))
        .bind(&workspace_id)
        .execute(db)
        .await
        .expect("a link");
        let new = apply(
            db,
            project,
            &[
                set("u-1", json!({ "$email": address("jan") })),
                set("u-1", json!({ "$name": "Jan Jansen" })),
                set("u-2", json!({ "plan": "pro" })),
                set("u-3", json!({ "$email": address("linked") })),
            ],
        )
        .await;
        assert_eq!(new.len(), 2, "{new:?}");
        assert_eq!(new[0].name.as_deref(), Some("Jan Jansen"));
        assert_eq!(in_crm(db, &tag).await, [address("jan")]);

        // Taken out of the CRM, they stay out: the address is not new.
        sqlx::query("update people set in_crm = false where email = $1")
            .bind(address("jan"))
            .execute(db)
            .await
            .expect("taken out");
        let again = set("u-1", json!({ "$email": address("jan"), "visits": 2 }));
        assert_eq!(apply(db, project, &[again]).await, []);
        assert_eq!(in_crm(db, &tag).await, Vec::<String>::new());

        save_settings(db, &Settings::default().as_patch(), "ws_panelcrm")
            .await
            .expect("reset");
        for statement in [
            "delete from panel_crm_links where workspace_id = $1",
            "delete from panel_people where workspace_id = $1",
            "delete from panel_project_meta where workspace_id = $1",
        ] {
            sqlx::query(statement)
                .bind(&workspace_id)
                .execute(db)
                .await
                .expect(statement);
        }
        for statement in [
            "delete from parties where person_id in (select id from people where email like $1)",
            "delete from people where email like $1",
        ] {
            sqlx::query(statement)
                .bind(format!("%@{tag}.test"))
                .execute(db)
                .await
                .expect(statement);
        }
        tenant.finish().await;
    }
}
