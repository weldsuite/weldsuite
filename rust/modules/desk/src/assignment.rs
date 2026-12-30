//! `services/helpdesk/auto-assignment.ts`: hand a conversation to the next
//! agent of a department that has auto-assignment on (round robin over the
//! alphabetical roster, or the least loaded agent).

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_schema::tenant::{helpdesk_agents, helpdesk_conversations, helpdesk_departments};

/// `autoAssignConversation(db, departmentId, conversationId)`: the agent's
/// user id and name, or `None` when nothing was assigned.
#[allow(clippy::too_many_lines)] // one pick, read top to bottom
pub(crate) async fn auto_assign(
    db: &PgPool,
    department_id: &str,
    conversation_id: &str,
) -> Result<Option<(String, String)>, DbErr> {
    let pool = db;
    let db = orm(pool);
    let department: Option<(Option<bool>, Option<bool>)> = helpdesk_departments::Entity::find()
        .select_only()
        .column(helpdesk_departments::Column::AutoAssignment)
        .column(helpdesk_departments::Column::RoundRobinAssignment)
        .filter(helpdesk_departments::Column::Id.eq(department_id))
        .filter(helpdesk_departments::Column::DeletedAt.is_null())
        .limit(1)
        .into_tuple()
        .one(&db)
        .await?;
    let Some((Some(true), round_robin)) = department else {
        return Ok(None);
    };
    let open = weldsuite_desk_domain::agent_load::load_open_conversations(pool).await?;
    let agents = helpdesk_agents::Entity::find()
        .filter(helpdesk_agents::Column::Status.eq("active"))
        .filter(helpdesk_agents::Column::DeletedAt.is_null())
        .all(&db)
        .await?;
    let load = |agent: &helpdesk_agents::Model| open.get(&agent.id).copied().unwrap_or(0);
    let eligible: Vec<helpdesk_agents::Model> = agents
        .into_iter()
        .filter(|agent| {
            let in_department = agent.department_id.as_deref() == Some(department_id)
                || agent
                    .team_ids
                    .as_ref()
                    .and_then(serde_json::Value::as_array)
                    .is_some_and(|teams| teams.iter().any(|t| t.as_str() == Some(department_id)));
            let cap = i64::from(agent.max_active_tickets.unwrap_or(10));
            in_department && load(agent) < cap
        })
        .collect();
    if eligible.is_empty() {
        return Ok(None);
    }
    let selected = if round_robin == Some(true) {
        let last: Option<Option<String>> = helpdesk_conversations::Entity::find()
            .select_only()
            .column(helpdesk_conversations::Column::AssigneeId)
            .filter(helpdesk_conversations::Column::DepartmentId.eq(department_id))
            .filter(helpdesk_conversations::Column::DeletedAt.is_null())
            .filter(helpdesk_conversations::Column::AssigneeId.is_not_null())
            .order_by_desc(helpdesk_conversations::Column::UpdatedAt)
            .limit(1)
            .into_tuple()
            .one(&db)
            .await?;
        let mut sorted = eligible;
        // `a.name.localeCompare(b.name)`: letters before case.
        sorted.sort_by(|a, b| {
            let (a, b) = (a.name.as_str(), b.name.as_str());
            a.to_lowercase()
                .cmp(&b.to_lowercase())
                .then_with(|| b.cmp(a))
        });
        let next = match last.flatten() {
            Some(last) => sorted
                .iter()
                .position(|a| a.user_id == last)
                .map_or(0, |i| (i + 1) % sorted.len()),
            None => 0,
        };
        sorted.swap_remove(next)
    } else {
        // As busy as each other: the one who was given the fewest so far.
        let given = |agent: &helpdesk_agents::Model| {
            (load(agent), agent.current_active_tickets.unwrap_or(0))
        };
        let mut best = 0;
        for (index, agent) in eligible.iter().enumerate() {
            if given(agent) < given(&eligible[best]) {
                best = index;
            }
        }
        eligible[best].clone()
    };
    let now = utc_now();
    helpdesk_conversations::Entity::update_many()
        .col_expr(
            helpdesk_conversations::Column::AssigneeId,
            Expr::value(&selected.user_id),
        )
        .col_expr(
            helpdesk_conversations::Column::AssigneeName,
            Expr::value(&selected.name),
        )
        .col_expr(helpdesk_conversations::Column::UpdatedAt, Expr::value(now))
        .filter(helpdesk_conversations::Column::Id.eq(conversation_id))
        .exec(&db)
        .await?;
    helpdesk_agents::Entity::update_many()
        .col_expr(
            helpdesk_agents::Column::CurrentActiveTickets,
            sea_orm::ExprTrait::add(Expr::col(helpdesk_agents::Column::CurrentActiveTickets), 1),
        )
        .col_expr(helpdesk_agents::Column::UpdatedAt, Expr::value(now))
        .filter(helpdesk_agents::Column::Id.eq(&selected.id))
        .exec(&db)
        .await?;
    Ok(Some((selected.user_id, selected.name)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use weldsuite_kit::generate_id;

    #[tokio::test]
    #[allow(
        clippy::disallowed_methods,
        clippy::unwrap_used,
        reason = "fixture rows are written in SQL"
    )]
    async fn an_agent_whose_conversations_are_closed_gets_new_ones() {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            return;
        };
        let db = weldsuite_db::master_pool(&url, 1).unwrap();
        let (department, user) = (generate_id("dep"), generate_id("user"));
        sqlx::query("insert into helpdesk_departments (id, name, auto_assignment) values ($1, 'Support', true)")
            .bind(&department)
            .execute(&db)
            .await
            .unwrap();
        sqlx::query(
            "insert into helpdesk_agents (id, user_id, name, email, role, status, department_id, max_active_tickets) \
             values ($1, $1, 'Noor', 'noor@example.test', 'agent', 'active', $2, 2)",
        )
        .bind(&user)
        .bind(&department)
        .execute(&db)
        .await
        .unwrap();
        let mut given = Vec::new();
        for _ in 0..4 {
            let id = generate_id("conv");
            sqlx::query("insert into helpdesk_conversations (id, conversation_number, customer_name, subject, status) values ($1, $1, 'Jan', 'Hi', 'active')")
                .bind(&id)
                .execute(&db)
                .await
                .unwrap();
            given.push(auto_assign(&db, &department, &id).await.unwrap().is_some());
            if given.len() == 3 {
                sqlx::query(
                    "update helpdesk_conversations set status = 'closed' where assignee_id = $1",
                )
                .bind(&user)
                .execute(&db)
                .await
                .unwrap();
            }
        }
        // Full at two; closing them makes room again.
        assert_eq!(given, [true, true, false, true]);
        let load = weldsuite_desk_domain::agent_load::open_conversations_of(&db, &[&user])
            .await
            .unwrap();
        assert_eq!(load.get(&user), Some(&1), "three given, one still open");
    }
}
