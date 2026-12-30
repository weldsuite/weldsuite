//! How many open conversations a helpdesk agent has. Assigning counts one up
//! in `current_active_tickets`, but nothing counts down when a conversation
//! is closed, archived, deleted or handed over, so that column only says how
//! many an agent was ever given. Work is dealt out by the conversations
//! themselves; the column breaks a tie.

use sea_orm::sea_query::{Expr, Func, Query};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, ExprTrait as _, QueryFilter, QuerySelect};
use std::collections::HashMap;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{
    helpdesk_agents as agents, helpdesk_conversations as conversations,
};

/// The statuses in which a conversation no longer asks work of its agent.
const DONE: [&str; 3] = ["resolved", "closed", "archived"];

/// In a query on `helpdesk_agents`: the open conversations assigned to the
/// agent.
pub fn open_conversations() -> Expr {
    let column = |c: conversations::Column| Expr::col((conversations::Entity, c));
    let open = Query::select()
        .expr(Func::count(column(conversations::Column::Id)))
        .from(conversations::Entity)
        .and_where(
            column(conversations::Column::AssigneeId)
                .equals((agents::Entity, agents::Column::UserId)),
        )
        .and_where(column(conversations::Column::DeletedAt).is_null())
        .and_where(column(conversations::Column::Status).is_not_in(DONE))
        .to_owned();
    Expr::from(open)
}

/// The open conversations of each active agent, by the agent's id.
pub async fn load_open_conversations(db: &PgPool) -> Result<HashMap<String, i64>, DbErr> {
    let rows: Vec<(String, i64)> = agents::Entity::find()
        .select_only()
        .column(agents::Column::Id)
        .expr_as(open_conversations(), "open")
        .filter(agents::Column::Status.eq("active"))
        .filter(agents::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows.into_iter().collect())
}

/// The open conversations of these agents (by the agents' ids), active or
/// not; an agent that doesn't exist is left out.
pub async fn open_conversations_of(
    db: &PgPool,
    agent_ids: &[&str],
) -> Result<HashMap<String, i64>, DbErr> {
    if agent_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<(String, i64)> = agents::Entity::find()
        .select_only()
        .column(agents::Column::Id)
        .expr_as(open_conversations(), "open")
        .filter(agents::Column::Id.is_in(agent_ids.iter().copied()))
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows.into_iter().collect())
}
