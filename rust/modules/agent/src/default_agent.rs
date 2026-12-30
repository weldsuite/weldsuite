//! The agent every workspace has from the start: a general assistant, live and
//! open to the whole workspace, so nobody has to build one first.
//!
//! It is made the first time the workspace's agents are listed
//! ([`ensure_default_agent`]), not when the workspace is: that way a workspace
//! from before it existed gets it too, and one made from a copied database
//! needs nothing extra, without opening every tenant database. Its id is the
//! same in every workspace, so a second request can't make a second one, and
//! its row stays when someone deletes it, so it doesn't come back.
//!
//! It holds every permission an agent tool needs. In a chat or a WeldChat room
//! those are narrowed to the person asking
//! ([`crate::tools::effective_agent_permissions`]), risky actions still wait
//! for an approval, and it has no routines or event triggers: nothing runs on
//! the full set unless its owner or a manager sets that up.

use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::json;
use sqlx::PgPool;
use weldsuite_db::orm;
use weldsuite_i18n::{Locale, t};
use weldsuite_schema::tenant::weldagent_agents::{self as agents, Column};
use weldsuite_schema::tenant::workspace_members as members;

use crate::agents::now_tz;
use crate::grants::{SANDBOX_GRANTS, grantable_agent_permissions};
use crate::tools::list_tool_permissions;

/// Its id, in every workspace.
pub const DEFAULT_AGENT_ID: &str = "agt_default";

const ICON: &str = "sparkles";

/// What it is told to do. In English, as every prompt; it answers in the
/// language it is written to.
const INSTRUCTIONS: &str = "You are the general assistant of this workspace. \
Help whoever writes to you with their daily work: look things up, answer questions about the workspace's data, \
and create or change records, spreadsheets, presentations and boards when they ask for it. \
You work with the access of the person you are talking to; when something is out of their reach, say so and suggest asking an admin. \
Before you change several records at once, say what you are about to change and ask. \
Answer in the language of the person writing to you.";

/// Every permission a tool needs that an agent may hold on this install. The
/// sandbox and web grants are named here, as for any new agent: the tools
/// behind them are not all in the catalog.
fn default_permissions(sandbox: bool) -> Vec<String> {
    let tools = list_tool_permissions();
    grantable_agent_permissions(sandbox)
        .into_iter()
        .filter(|key| tools.contains(key) || SANDBOX_GRANTS.contains(&key.as_str()))
        .collect()
}

/// Who answers for it: the workspace's owner, or else its longest-standing
/// admin. An agent without an owner can be changed by anyone who may edit
/// agents, which is too many for one that holds this much.
async fn owner(db: &PgPool) -> Result<Option<String>, DbErr> {
    members::Entity::find()
        .select_only()
        .column(members::Column::UserId)
        .filter(members::Column::Role.is_in(["OWNER", "ADMIN"]))
        .filter(members::Column::Status.eq("ACTIVE"))
        .filter(members::Column::DeletedAt.is_null())
        .order_by_desc(Expr::expr(members::Column::Role.eq("OWNER")))
        .order_by_asc(members::Column::CreatedAt)
        .into_tuple()
        .one(&orm(db))
        .await
}

/// Makes the workspace's default agent when it never had one. `true` when this
/// call made it.
///
/// # Errors
///
/// The tenant database fails.
pub async fn ensure_default_agent(
    db: &PgPool,
    default_model: &str,
    sandbox: bool,
) -> Result<bool, DbErr> {
    // Deleted ones count: whoever deleted it doesn't want it back.
    let known: Option<String> = agents::Entity::find_by_id(DEFAULT_AGENT_ID)
        .select_only()
        .column(Column::Id)
        .into_tuple()
        .one(&orm(db))
        .await?;
    if known.is_some() {
        return Ok(false);
    }
    // Still being set up: the next list makes it.
    let Some(owner) = owner(db).await? else {
        return Ok(false);
    };
    let locale = crate::connected::voice(db).await?;
    let now = now_tz();
    let made = agents::Entity::insert(new_agent(locale, owner, default_model, sandbox, now))
        .on_conflict(OnConflict::new().do_nothing().to_owned())
        .exec_without_returning(&orm(db))
        .await?;
    Ok(made > 0)
}

fn new_agent(
    locale: Locale,
    owner: String,
    default_model: &str,
    sandbox: bool,
    now: time::OffsetDateTime,
) -> agents::ActiveModel {
    agents::ActiveModel {
        id: Set(DEFAULT_AGENT_ID.to_owned()),
        name: Set(t(locale, "agent.defaultAgent.name").to_owned()),
        description: Set(Some(t(locale, "agent.defaultAgent.description").to_owned())),
        icon: Set(Some(ICON.to_owned())),
        status: Set("active".to_owned()),
        system_prompt: Set(INSTRUCTIONS.to_owned()),
        model_id: Set(default_model.to_owned()),
        permissions: Set(json!(default_permissions(sandbox))),
        // Reading a sheet and changing it doesn't fit the column's 20,000.
        max_total_tokens: Set(100_000),
        enabled_tools: Set(json!([])),
        event_subscriptions: Set(json!([])),
        created_by: Set(Some(owner.clone())),
        owner_id: Set(Some(owner)),
        visibility: Set("workspace".to_owned()),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agents::{delete_agent, get_agent};

    #[test]
    fn it_may_use_every_tool_the_install_has() {
        let without = default_permissions(false);
        assert!(without.iter().any(|p| p == "tasks:create"));
        assert!(without.iter().any(|p| p == "sheets:update"));
        assert!(!without.iter().any(|p| p == "computer:use"));
        assert!(
            default_permissions(true)
                .iter()
                .any(|p| p == "computer:use")
        );
    }

    #[test]
    fn it_never_runs_by_itself_and_has_its_name_in_the_workspace_language() {
        let now = now_tz();
        for (locale, name) in [("en", "Assistant"), ("nl", "Assistent")] {
            let agent = new_agent(
                Locale::resolve([Some(locale)]),
                "u1".to_owned(),
                "default",
                false,
                now,
            );
            assert_eq!(agent.name, Set(name.to_owned()));
            assert_eq!(agent.event_subscriptions, Set(json!([])));
        }
    }

    /// Needs the tenant schema (`scripts/rust-test-db.ts`); returns early
    /// without `WELDSUITE_TEST_TENANT_URL`.
    #[tokio::test]
    async fn it_is_made_once_for_the_owner_and_stays_deleted() {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
            return;
        };
        let db = PgPool::connect(&url).await.unwrap();
        let clean = "delete from weldagent_agents where id = 'agt_default';
            delete from workspace_members where id in ('mbr_default_agt_a', 'mbr_default_agt_o');";
        sqlx::raw_sql(clean).execute(&db).await.unwrap();
        // The admin was there first; the owner still answers for the agent.
        sqlx::raw_sql(
            "insert into workspace_members (id, user_id, role, status, created_at) values
                ('mbr_default_agt_a', 'user_default_agt_a', 'ADMIN', 'ACTIVE', '1970-01-01'),
                ('mbr_default_agt_o', 'user_default_agt_o', 'OWNER', 'ACTIVE', '1970-01-02')",
        )
        .execute(&db)
        .await
        .unwrap();

        let (one, two) = tokio::join!(
            ensure_default_agent(&db, "default", false),
            ensure_default_agent(&db, "default", false)
        );
        assert!(one.unwrap() ^ two.unwrap(), "exactly one call makes it");
        let agent = get_agent(&db, DEFAULT_AGENT_ID).await.unwrap().unwrap();
        assert_eq!(agent["ownerId"], "user_default_agt_o");
        assert_eq!(agent["status"], "active");
        assert_eq!(agent["visibility"], "workspace");
        assert_eq!(agent["eventSubscriptions"], json!([]));

        assert!(delete_agent(&db, DEFAULT_AGENT_ID).await.unwrap());
        assert!(!ensure_default_agent(&db, "default", false).await.unwrap());
        assert!(get_agent(&db, DEFAULT_AGENT_ID).await.unwrap().is_none());
        sqlx::raw_sql(clean).execute(&db).await.unwrap();
    }
}
