//! The read-only WeldBooks tools: bills (what the workspace has to pay) and
//! sales invoices (what customers have to pay), as rows and as totals per
//! month. Without them an agent asked for "our costs per month" has nothing
//! to read, whatever its grants.
//!
//! A person driving the turn reads what they could open in WeldBooks: their
//! member denies apply, and the legal entities hidden from them stay hidden
//! ([`weldbooks_entity_scope`], the rule search uses). An agent running on its
//! own is nobody's member, so it reads the entities that are open to every
//! member and never a restricted one.

use sea_orm::prelude::BigDecimal;
use sea_orm::sea_query::extension::postgres::PgExpr;
use sea_orm::sea_query::{Expr, ExprTrait, Func, Query, SimpleExpr};
use sea_orm::{
    ColumnTrait, Condition, EntityTrait, FromQueryResult, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::{Value, json};
use time::PrimitiveDateTime;
use weldsuite_db::{TenantPermissionQueries, orm, utc_now};
use weldsuite_legal_entities::{EntityScopeCondition, weldbooks_entity_scope};
use weldsuite_permissions::{
    ResolvedPermissions, has_app_permission, resolve_effective_permissions,
};
use weldsuite_schema::tenant::{bills, invoices, parties};

use super::{ToolContext, ToolError, ToolSpec};
use crate::agents::row_limit;

const APP: &str = "weldbooks";
/// Rows of the per-month totals at most: two years of twenty suppliers.
const MAX_TOTALS: usize = 500;
/// Documents nobody owes anything for.
const NOT_CHARGED: [&str; 3] = ["draft", "cancelled", "void"];
const NOT_CHARGED_KINDS: [&str; 1] = ["proforma"];

fn parameters(party: &str, overdue: &str) -> Value {
    json!({
        "type": "object",
        "properties": {
            "from": { "type": "string", "maxLength": 10, "description": "First issue date to include, YYYY-MM-DD" },
            "to": { "type": "string", "maxLength": 10, "description": "Last issue date to include, YYYY-MM-DD (that whole day counts)" },
            "search": { "type": "string", "maxLength": 200, "description": format!("Part of the number or of the {party}'s name") },
            "overdue": { "type": "boolean", "description": overdue },
            "totalsPerParty": { "type": "boolean", "description": format!("true: split each month's total per {party}, to see who is behind a jump or a drop") },
            "limit": { "type": "integer", "minimum": 1, "maximum": 50, "description": "At most this many rows in items; the totals always cover every match" },
        },
    })
}

pub(super) fn specs() -> Vec<ToolSpec> {
    vec![
        ToolSpec {
            id: "bills.list",
            name: "list_bills",
            description: "The purchase bills in WeldBooks: what suppliers charged this workspace. Use it for costs, spending and what is still to be paid. \
                Answers with totals per month and currency over every match (drafts and cancelled bills left out, credit notes subtracted), the newest bills in items, and totalCount. \
                Amounts are in the row's currency; never add up different currencies. Costs booked straight from the bank without a bill are not in here: say so when you report costs.",
            required_permissions: &["bills:read"],
            parameters: parameters(
                "supplier",
                "true: only bills past their due date that are not fully paid",
            ),
        },
        ToolSpec {
            id: "invoices.list",
            name: "list_invoices",
            description: "The sales invoices in WeldBooks: what this workspace charged its customers. Use it for revenue and for what customers still owe. \
                Answers with totals per month and currency over every match (drafts, cancelled and pro forma invoices left out, credit notes subtracted), the newest invoices in items, and totalCount. \
                Amounts are in the row's currency; never add up different currencies.",
            required_permissions: &["invoices:read"],
            parameters: parameters(
                "customer",
                "true: only invoices past their due date that are not fully paid",
            ),
        },
    ]
}

/// The columns both documents have.
struct Columns<C> {
    id: C,
    entity: C,
    number: C,
    kind: C,
    status: C,
    party: C,
    contact: C,
    issued: C,
    due: C,
    currency: C,
    subtotal: C,
    total: C,
    balance: C,
    deleted: C,
}

const BILLS: Columns<bills::Column> = Columns {
    id: bills::Column::Id,
    entity: bills::Column::EntityId,
    number: bills::Column::BillNumber,
    kind: bills::Column::Type,
    status: bills::Column::Status,
    party: bills::Column::ContactName,
    contact: bills::Column::ContactId,
    issued: bills::Column::IssueDate,
    due: bills::Column::DueDate,
    currency: bills::Column::Currency,
    subtotal: bills::Column::Subtotal,
    total: bills::Column::Total,
    balance: bills::Column::BalanceDue,
    deleted: bills::Column::DeletedAt,
};

const INVOICES: Columns<invoices::Column> = Columns {
    id: invoices::Column::Id,
    entity: invoices::Column::EntityId,
    number: invoices::Column::InvoiceNumber,
    kind: invoices::Column::Type,
    status: invoices::Column::Status,
    party: invoices::Column::ContactName,
    contact: invoices::Column::ContactId,
    issued: invoices::Column::IssueDate,
    due: invoices::Column::DueDate,
    currency: invoices::Column::Currency,
    subtotal: invoices::Column::Subtotal,
    total: invoices::Column::Total,
    balance: invoices::Column::BalanceDue,
    deleted: invoices::Column::DeletedAt,
};

pub(super) async fn execute(ctx: &ToolContext, id: &str, args: &Value) -> Result<Value, ToolError> {
    match id {
        "bills.list" => list::<bills::Entity>(ctx, &BILLS, "bills:read", "supplier", args).await,
        "invoices.list" => {
            list::<invoices::Entity>(ctx, &INVOICES, "invoices:read", "customer", args).await
        }
        other => Err(ToolError::UnknownTool(other.to_owned())),
    }
}

/// The entities this turn may read, or `None` when the person may not read
/// these documents at all.
async fn scope(ctx: &ToolContext, needed: &str) -> Result<Option<EntityScopeCondition>, ToolError> {
    let person = match (&ctx.row_scope, &ctx.actor_permissions) {
        (Some(scope), _) => Some(scope.user_id.as_str()),
        (None, Some(_)) => Some(ctx.actor_user_id.as_str()),
        (None, None) => None,
    };
    let Some(user_id) = person else {
        // The agent has no row on any entity: only the open ones are visible.
        let nobody = ResolvedPermissions::default();
        return Ok(Some(
            weldbooks_entity_scope(&ctx.db, &ctx.agent_id, nobody).await?,
        ));
    };
    let queries = TenantPermissionQueries::new(ctx.db.clone());
    let held = resolve_effective_permissions(&queries, user_id).await?;
    if !has_app_permission(&held, needed, Some(APP)) {
        return Ok(None);
    }
    Ok(Some(weldbooks_entity_scope(&ctx.db, user_id, held).await?))
}

/// Midnight of `YYYY-MM-DD`, `days` later.
fn day(args: &Value, key: &str, days: i64) -> Result<Option<PrimitiveDateTime>, ToolError> {
    let Some(text) = args.get(key).and_then(Value::as_str) else {
        return Ok(None);
    };
    let format = time::macros::format_description!("[year]-[month]-[day]");
    time::Date::parse(text.trim(), format)
        .ok()
        .and_then(|date| date.checked_add(time::Duration::days(days)))
        .map(|date| Some(date.midnight()))
        .ok_or_else(|| ToolError::InvalidArguments(format!("{key} must be a date like 2026-10-27")))
}

/// The name on the document, else the contact's own.
fn party_name<C: ColumnTrait>(c: &Columns<C>) -> SimpleExpr {
    let own = Query::select()
        .column((parties::Entity, parties::Column::DisplayName))
        .from(parties::Entity)
        .and_where(
            Expr::col((parties::Entity, parties::Column::Id))
                .eq(Expr::col(c.contact.as_column_ref())),
        )
        .to_owned();
    Func::coalesce([
        Expr::col(c.party.as_column_ref()),
        SimpleExpr::SubQuery(None, Box::new(own.into())),
    ])
    .into()
}

/// An amount with credit notes taken off.
fn signed<C: ColumnTrait>(c: &Columns<C>, amount: C) -> SimpleExpr {
    let column = || Expr::col(amount.as_column_ref());
    Expr::case(c.kind.eq("credit_note"), column().mul(-1))
        .finally(column())
        .into()
}

/// Money as a number the model can put in a cell or a chart.
fn amount(value: Option<&BigDecimal>) -> Value {
    value
        .and_then(|n| n.to_string().parse::<f64>().ok())
        .map_or(Value::Null, |n| json!(n))
}

fn date_text(value: PrimitiveDateTime) -> String {
    value.date().to_string()
}

#[derive(FromQueryResult)]
struct Item {
    id: String,
    number: Option<String>,
    kind: String,
    status: String,
    party: Option<String>,
    issued: PrimitiveDateTime,
    due: PrimitiveDateTime,
    currency: Option<String>,
    subtotal: Option<BigDecimal>,
    total: Option<BigDecimal>,
    balance: Option<BigDecimal>,
}

#[derive(FromQueryResult)]
struct MonthTotal {
    month: String,
    currency: Option<String>,
    party: Option<String>,
    documents: i64,
    subtotal: Option<BigDecimal>,
    total: Option<BigDecimal>,
}

/// What the arguments ask for, inside what the person may see.
fn matching<C: ColumnTrait>(
    c: &Columns<C>,
    scope: &EntityScopeCondition,
    args: &Value,
) -> Result<Condition, ToolError> {
    let mut found = Condition::all()
        .add(c.deleted.is_null())
        .add(scope.condition(c.entity));
    if let Some(from) = day(args, "from", 0)? {
        found = found.add(c.issued.gte(from));
    }
    if let Some(end) = day(args, "to", 1)? {
        found = found.add(c.issued.lt(end));
    }
    if args["overdue"] == json!(true) {
        found = found
            .add(c.balance.gt(0))
            .add(c.due.lt(utc_now().date().midnight()))
            .add(c.kind.is_not_in(NOT_CHARGED_KINDS))
            .add(c.kind.ne("credit_note"))
            .add(c.status.is_not_in(NOT_CHARGED));
    }
    if let Some(search) = args["search"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let pattern = weldsuite_kit::contains_pattern(search);
        found = found.add(
            Condition::any()
                .add(c.number.ilike(pattern.as_str()))
                .add(party_name(c).ilike(pattern.as_str())),
        );
    }
    Ok(found)
}

async fn list<E: EntityTrait>(
    ctx: &ToolContext,
    c: &Columns<E::Column>,
    needed: &str,
    party: &str,
    args: &Value,
) -> Result<Value, ToolError> {
    let Some(scope) = scope(ctx, needed).await? else {
        return Ok(json!({
            "error": "The person you work for may not see these in WeldBooks. Tell them; a workspace admin can give their role access."
        }));
    };
    let found = matching(c, &scope, args)?;
    let per_party = args["totalsPerParty"] == json!(true);
    let db = orm(&ctx.db);

    let items = E::find()
        .select_only()
        .column_as(c.id, "id")
        .column_as(c.number, "number")
        .column_as(c.kind, "kind")
        .column_as(c.status, "status")
        .expr_as(party_name(c), "party")
        .column_as(c.issued, "issued")
        .column_as(c.due, "due")
        .column_as(c.currency, "currency")
        .expr_as(signed(c, c.subtotal), "subtotal")
        .expr_as(signed(c, c.total), "total")
        .expr_as(signed(c, c.balance), "balance")
        .filter(found.clone())
        .order_by_desc(c.issued)
        .order_by_desc(c.id)
        .limit(row_limit(args["limit"].as_i64().unwrap_or(20))?)
        .into_model::<Item>()
        .all(&db)
        .await?;

    let count = E::find()
        .select_only()
        .expr_as(Expr::col(c.id.as_column_ref()).count(), "count")
        .filter(found.clone())
        .into_tuple::<i64>()
        .one(&db)
        .await?
        .unwrap_or(0);

    // Grouped by the output columns, so the expressions are written once.
    let mut totals = E::find()
        .select_only()
        .expr_as(
            Func::cust("to_char").args([Expr::col(c.issued.as_column_ref()), Expr::val("YYYY-MM")]),
            "month",
        )
        .column_as(c.currency, "currency")
        .expr_as(
            if per_party {
                party_name(c)
            } else {
                Expr::val(None::<String>).cast_as("text")
            },
            "party",
        )
        .expr_as(Expr::col(c.id.as_column_ref()).count(), "documents")
        .expr_as(Func::sum(signed(c, c.subtotal)), "subtotal")
        .expr_as(Func::sum(signed(c, c.total)), "total")
        .filter(found)
        .filter(c.status.is_not_in(NOT_CHARGED))
        .filter(c.kind.is_not_in(NOT_CHARGED_KINDS));
    for position in [1, 2, 3] {
        let position = Expr::cust(position.to_string());
        QuerySelect::query(&mut totals).add_group_by([position]);
    }
    let mut totals = totals
        // The newest months stay when there are too many rows.
        .order_by_desc(Expr::cust("1"))
        .order_by_desc(Expr::cust("6"))
        .limit(
            u64::try_from(MAX_TOTALS)
                .unwrap_or(u64::MAX)
                .saturating_add(1),
        )
        .into_model::<MonthTotal>()
        .all(&db)
        .await?;
    let cut = totals.len() > MAX_TOTALS;
    totals.truncate(MAX_TOTALS);

    let mut out = json!({
        "totalCount": count,
        "items": items.iter().map(|row| {
            let mut item = json!({
                "id": row.id,
                "number": row.number,
                "status": row.status,
                "issueDate": date_text(row.issued),
                "dueDate": date_text(row.due),
                "currency": row.currency,
                "totalExclTax": amount(row.subtotal.as_ref()),
                "total": amount(row.total.as_ref()),
                "balanceDue": amount(row.balance.as_ref()),
            });
            item[party] = json!(row.party);
            if row.kind == "credit_note" {
                item["creditNote"] = json!(true);
            }
            item
        }).collect::<Vec<_>>(),
        "totalsPerMonth": totals.iter().map(|row| {
            let mut total = json!({
                "month": row.month,
                "currency": row.currency,
                "documents": row.documents,
                "totalExclTax": amount(row.subtotal.as_ref()),
                "total": amount(row.total.as_ref()),
            });
            if per_party {
                total[party] = json!(row.party);
            }
            total
        }).collect::<Vec<_>>(),
    });
    if cut {
        out["totalsNote"] = json!(
            "The oldest months were left out: too many rows. Ask for a shorter period with from and to."
        );
    }
    Ok(out)
}

#[cfg(test)]
#[allow(clippy::disallowed_methods, reason = "test fixtures")]
mod tests {
    use super::*;
    use crate::tools::execute_tool;

    /// The tenant schema (`scripts/rust-test-db.ts`), or skip.
    fn tenant() -> Option<sqlx::PgPool> {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
            return None;
        };
        Some(
            sqlx::postgres::PgPoolOptions::new()
                .connect_lazy(&url)
                .expect("tenant pool"),
        )
    }

    fn ctx(db: &sqlx::PgPool, person: Option<&str>) -> ToolContext {
        ToolContext {
            db: db.clone(),
            agent_id: "agt_books".into(),
            actor_user_id: person.unwrap_or("nobody").into(),
            workspace_id: "ws_1".into(),
            agent_permissions: vec!["bills:read".into(), "invoices:read".into()],
            enabled_tools: Vec::new(),
            user_timezone: None,
            actor_permissions: person.map(|_| vec!["*".into()]),
            actor_can_edit: None,
            row_scope: None,
            events: None,
            sandbox: false,
            channel_id: None,
            conversation_id: None,
            agent_hop: 0,
            max_agent_hops: 2,
            master: None,
            realtime: None,
            push_http: None,
            ai: None,
        }
    }

    async fn fixtures(db: &sqlx::PgPool, tag: &str) {
        let owner = format!("own_{tag}");
        let member = format!("mem_{tag}");
        let (open, closed) = (format!("ent_{tag}"), format!("sec_{tag}"));
        for (user, role) in [(&owner, "OWNER"), (&member, "MEMBER")] {
            sqlx::query("insert into workspace_members (id, user_id, role) values ($1, $1, $2)")
                .bind(user)
                .bind(role)
                .execute(db)
                .await
                .expect("member");
        }
        for (id, restricted) in [(&open, false), (&closed, true)] {
            sqlx::query(
                "insert into entities (id, name, jurisdiction_code, access_restricted) values ($1, $1, 'NL', $2)",
            )
            .bind(id)
            .bind(restricted)
            .execute(db)
            .await
            .expect("entity");
        }
        sqlx::query("insert into parties (id, display_name) values ($1, $2)")
            .bind(format!("par_{tag}"))
            .bind(format!("Cloud {tag}"))
            .execute(db)
            .await
            .expect("party");
        for (n, entity, kind, status, date, total) in [
            (1, &open, "bill", "approved", "2026-01-31", 121),
            (2, &open, "bill", "paid", "2026-02-03", 242),
            (3, &open, "credit_note", "approved", "2026-02-10", 42),
            (4, &open, "bill", "draft", "2026-02-11", 999),
            (5, &closed, "bill", "approved", "2026-02-12", 500),
        ] {
            sqlx::query(
                "insert into bills (id, bill_number, entity_id, type, status, contact_id, issue_date, due_date, currency, subtotal, total, balance_due)
                 values ($1, $1, $2, $3, $4, $5, $6::timestamp, $6::timestamp, 'EUR', $7, $7, case when $4 = 'paid' then 0 else $7 end)",
            )
            .bind(format!("b{n}_{tag}"))
            .bind(entity)
            .bind(kind)
            .bind(status)
            .bind(format!("par_{tag}"))
            .bind(date)
            .bind(BigDecimal::from(total))
            .execute(db)
            .await
            .expect("bill");
        }
    }

    #[tokio::test]
    async fn bills_add_up_per_month_inside_what_the_reader_may_see() {
        let Some(db) = tenant() else { return };
        let tag = weldsuite_kit::generate_id("t");
        let tag = &tag[tag.len() - 8..];
        fixtures(&db, tag).await;
        let of = async |person: Option<&str>, mut args: Value| {
            args["search"] = json!(tag);
            execute_tool(&ctx(&db, person), "list_bills", &args)
                .await
                .expect("bills")
        };
        let owner = format!("own_{tag}");

        let all = of(Some(&owner), json!({})).await;
        assert_eq!(all["totalCount"], 5, "{all}");
        let months = all["totalsPerMonth"].as_array().unwrap();
        assert_eq!(months.len(), 2, "{all}");
        // 242 - 42 credited + 500 of the restricted entity; no draft.
        assert_eq!(months[0]["month"], "2026-02");
        assert_eq!(months[0]["total"], 700.0);
        assert_eq!(months[0]["documents"], 3);
        assert_eq!(months[1]["month"], "2026-01");
        assert_eq!(months[1]["total"], 121.0);
        assert_eq!(all["items"][0]["supplier"], format!("Cloud {tag}"));

        // On its own the agent sees no restricted entity.
        let alone = of(None, json!({ "from": "2026-02-01", "to": "2026-02-28" })).await;
        assert_eq!(alone["totalsPerMonth"][0]["total"], 200.0, "{alone}");
        let split = of(
            Some(&owner),
            json!({ "totalsPerParty": true, "to": "2026-01-31" }),
        )
        .await;
        assert_eq!(split["totalsPerMonth"].as_array().unwrap().len(), 1);
        assert_eq!(
            split["totalsPerMonth"][0]["supplier"],
            format!("Cloud {tag}")
        );
        // A draft, a credit note and a paid bill are not overdue.
        let late = of(Some(&owner), json!({ "overdue": true })).await;
        assert_eq!(late["totalCount"], 2, "{late}");

        // A member reads what is open to them, and nothing once denied.
        let member = format!("mem_{tag}");
        let theirs = of(Some(&member), json!({})).await;
        assert_eq!(theirs["totalCount"], 4, "{theirs}");
        sqlx::query("update workspace_members set permission_denies = $2 where user_id = $1")
            .bind(&member)
            .bind(json!(["bills:read"]))
            .execute(&db)
            .await
            .expect("deny");
        let refused = of(Some(&member), json!({})).await;
        assert!(refused["error"].is_string(), "{refused}");
        let bad = execute_tool(
            &ctx(&db, Some(&owner)),
            "list_invoices",
            &json!({ "from": "soon" }),
        )
        .await;
        assert!(matches!(bad, Err(ToolError::InvalidArguments(_))));
        let none = execute_tool(
            &ctx(&db, Some(&owner)),
            "list_invoices",
            &json!({ "search": tag }),
        )
        .await
        .expect("invoices");
        assert_eq!(none["totalCount"], 0);
    }
}
