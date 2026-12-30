//! `weldsuite cron books-peppol` in one workspace: e-invoices the access
//! point could not take in before, the ones it said nothing of since, and
//! received ones its calls did not bring. The master `workspace_due_index`
//! (kind `books-peppol`) says which workspaces have any, so no other
//! workspace's database is woken.

use std::collections::HashMap;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_books_domain::http::BooksState;
use weldsuite_books_domain::peppol::ParticipantId;
use weldsuite_books_domain::peppol::access_point::AccessPoint;
use weldsuite_books_domain::peppol::messages::{
    Connection, UNREGISTERED, attempt, due, fail_open, inboxes_due, next_due,
};
use weldsuite_db::{Tenant, orm, utc_timestamp};
use weldsuite_schema::master::{peppol_participant_index as index, workspaces};

use super::receive::poll;
use super::webhook::system;

/// What a run did in a workspace.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Swept {
    pub tried: usize,
    pub received: usize,
    pub failed: usize,
}

impl Swept {
    pub fn to_json(self) -> Value {
        json!({ "tried": self.tried, "received": self.received, "failed": self.failed })
    }
}

/// Works off what is due; when to come back, `None` for never.
///
/// # Errors
///
/// The database's.
pub async fn sweep_workspace(
    state: &BooksState,
    tenant: &Tenant,
    now: OffsetDateTime,
) -> Result<(Swept, Option<OffsetDateTime>), DbErr> {
    let mut done = Swept::default();
    if tenant.suspended {
        return Ok((done, Some(now + time::Duration::days(1))));
    }
    let db = &tenant.db;
    let mut connections: HashMap<String, Option<Connection>> = HashMap::new();
    for message in due(db, now).await? {
        let entity_id = message.entity_id;
        let caller = system(state, tenant, &entity_id);
        if !connections.contains_key(&entity_id) {
            let found = Connection::of_entity(&caller, state, &entity_id).await?;
            connections.insert(entity_id.clone(), found);
        }
        let Some(Some(connection)) = connections.get(&entity_id) else {
            fail_open(&caller, state, &entity_id, UNREGISTERED).await?;
            done.failed += 1;
            continue;
        };
        done.tried += 1;
        if let Some(message) = attempt(&caller, state, connection, &message.id).await? {
            super::tell_failure(&caller, state, &message).await;
        }
    }
    let mut later = None;
    for registration in inboxes_due(db, now).await? {
        let caller = system(state, tenant, &registration.entity_id);
        let Some(connection) =
            Connection::of_entity(&caller, state, &registration.entity_id).await?
        else {
            later = Some(now + time::Duration::hours(6));
            continue;
        };
        match poll(&caller, state, &connection).await {
            Ok(received) => done.received += received,
            Err(error) => {
                tracing::warn!(%error, workspace = %tenant.workspace_id, "peppol: the inbox could not be read");
                done.failed += 1;
                later = Some(now + time::Duration::minutes(30));
            }
        }
    }
    let next = next_due(db).await?;
    // An inbox that failed is still due: not again at once.
    Ok((
        done,
        match (next, later) {
            (Some(next), Some(later)) => Some(next.max(later)),
            (next, _) => next,
        },
    ))
}

/// Takes the companies of deleted workspaces off the network, two days after
/// the deletion: their e-invoices must not arrive where nobody reads them,
/// and another provider can register them. Reads the master database only.
/// How many.
///
/// # Errors
///
/// The database's.
pub async fn release_deleted(state: &BooksState, now: OffsetDateTime) -> Result<usize, DbErr> {
    let (Some(master), Some(access)) = (
        &state.master,
        AccessPoint::from_env(&state.env, state.http.clone()),
    ) else {
        return Ok(0);
    };
    let gone = sea_orm::sea_query::Query::select()
        .column(workspaces::Column::Id)
        .from(workspaces::Entity)
        .and_where(workspaces::Column::DeletedAt.lt(utc_timestamp(now - time::Duration::days(2))))
        .to_owned();
    let rows = index::Entity::find()
        .filter(index::Column::WorkspaceId.in_subquery(gone))
        .limit(50)
        .all(&orm(master))
        .await?;
    let mut released = 0;
    for row in rows {
        if let (Some(company), Some(participant)) =
            (&row.provider_ref, ParticipantId::parse(&row.participant_id))
            && let Err(error) = access.remove_company(company, &participant).await
        {
            tracing::warn!(%error, workspace = row.workspace_id, "peppol: a deleted workspace's company stays registered");
            continue;
        }
        index::Entity::delete_by_id(row.id)
            .exec(&orm(master))
            .await?;
        released += 1;
    }
    Ok(released)
}
