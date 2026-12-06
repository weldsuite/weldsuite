//! A release's security section: the repository's open critical and high
//! findings at shipping time. It informs; it never blocks shipping.
//!
//! - A draft release shows the findings open now.
//! - A shipped release shows the findings open at `shipped_at`: seen by
//!   then, not fixed by then (`fixed_at` null or later), and not dismissed
//!   by then (a dismissal after shipping doesn't change what was open).
//!
//! `null` when the `weldmerge-security` flag is off, the member can't read
//! findings, or the repository isn't scanned. At most 20 findings come with
//! the counts.

use axum::Extension;
use sea_orm::sea_query::NullOrdering;
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, Order, PaginatorTrait, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_catalogs::flags::WELDMERGE_SECURITY;
use weldsuite_catalogs::permission_keys::MERGE_SECURITY_READ;
use weldsuite_db::{PgPool, orm};
use weldsuite_pipeline::Flags;
use weldsuite_schema::tenant::{merge_findings, merge_repositories};

use crate::Caller;
use crate::db::{Row, instant_opt, opt_text, text};
use crate::security::across_tools::member_dto;

/// Findings a release lists.
const MAX_FINDINGS: u64 = 20;

/// The request's flag evaluator, as a handler takes it.
pub(crate) type FlagsExt = Option<Extension<Flags>>;

/// The open critical and high findings of a release's repository at its
/// shipping time (`now` for a draft), or `null`.
pub(crate) async fn section(
    caller: &Caller,
    flags: Option<&Flags>,
    release: &Row,
) -> Result<Value, DbErr> {
    if !caller.can(MERGE_SECURITY_READ) {
        return Ok(Value::Null);
    }
    let Some(flags) = flags else {
        return Ok(Value::Null);
    };
    if !flags.is_on(WELDMERGE_SECURITY).await {
        return Ok(Value::Null);
    }
    let db = &caller.db;
    let Some(repository) = merge_repositories::Entity::find_by_id(text(release, "repositoryId"))
        .one(&orm(db))
        .await?
        .filter(|repository| repository.deleted_at.is_none() && repository.security_scan)
    else {
        return Ok(Value::Null);
    };
    let at = if text(release, "status") == "shipped" {
        instant_opt(opt_text(release, "shippedAt").as_deref())?
    } else {
        None
    };
    open_findings(db, &repository, at).await
}

/// The condition of "open critical or high at `at`" (open now without `at`).
fn open_at(repository_id: &str, severity: &[&str], at: Option<OffsetDateTime>) -> Condition {
    let base = Condition::all()
        .add(merge_findings::Column::RepositoryId.eq(repository_id))
        .add(merge_findings::Column::DeletedAt.is_null())
        .add(merge_findings::Column::Severity.is_in(severity.iter().copied()));
    match at {
        None => base.add(merge_findings::Column::Status.eq("open")),
        Some(at) => base
            .add(merge_findings::Column::FirstSeenAt.lte(at))
            .add(
                Condition::any()
                    .add(merge_findings::Column::FixedAt.is_null())
                    .add(merge_findings::Column::FixedAt.gt(at)),
            )
            .add(
                Condition::any()
                    .add(merge_findings::Column::Status.ne("dismissed"))
                    .add(merge_findings::Column::TriagedAt.gt(at)),
            ),
    }
}

async fn open_findings(
    db: &PgPool,
    repository: &merge_repositories::Model,
    at: Option<OffsetDateTime>,
) -> Result<Value, DbErr> {
    let orm = orm(db);
    let critical = merge_findings::Entity::find()
        .filter(open_at(&repository.id, &["critical"], at))
        .count(&orm)
        .await?;
    let high = merge_findings::Entity::find()
        .filter(open_at(&repository.id, &["high"], at))
        .count(&orm)
        .await?;
    let rows = merge_findings::Entity::find()
        .filter(open_at(&repository.id, &["critical", "high"], at))
        .order_by_desc(merge_findings::Column::KnownExploited)
        .order_by_desc(merge_findings::Column::SeverityRank)
        .order_by_with_nulls(
            merge_findings::Column::EpssPercentile,
            Order::Desc,
            NullOrdering::Last,
        )
        .order_by_desc(merge_findings::Column::LastSeenAt)
        .order_by_asc(merge_findings::Column::Id)
        .limit(MAX_FINDINGS)
        .all(&orm)
        .await?;
    Ok(json!({
        "critical": critical,
        "high": high,
        "findings": rows.iter().map(|finding| member_dto(finding, repository)).collect::<Vec<_>>(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use sea_orm::{DatabaseBackend, QueryTrait};

    fn sql(condition: Condition) -> String {
        merge_findings::Entity::find()
            .filter(condition)
            .build(DatabaseBackend::Postgres)
            .to_string()
    }

    #[test]
    fn a_draft_shows_what_is_open_now() {
        let sql = sql(open_at("mrp_1", &["critical", "high"], None));
        assert!(sql.contains("\"status\" = 'open'"), "{sql}");
        assert!(!sql.contains("\"first_seen_at\" <="), "{sql}");
    }

    #[test]
    fn a_shipped_release_shows_what_was_open_then() {
        let at = OffsetDateTime::UNIX_EPOCH + time::Duration::days(3);
        let sql = sql(open_at("mrp_1", &["critical"], Some(at)));
        assert!(sql.contains("\"first_seen_at\" <="), "{sql}");
        assert!(sql.contains("\"fixed_at\" IS NULL OR"), "{sql}");
        assert!(sql.contains("\"fixed_at\" >"), "{sql}");
        assert!(sql.contains("\"status\" <> 'dismissed'"), "{sql}");
        assert!(sql.contains("\"triaged_at\" >"), "{sql}");
    }
}
