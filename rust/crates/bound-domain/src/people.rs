//! Finding or creating the person behind a subscriber (`in_crm = false`).
//!
//! A subscriber is a `WeldCRM` person: found by email, or made hidden from the
//! CRM grid until the workspace wants them there. Two first sign-ups of one
//! address make one person (an advisory lock on the address).

use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::Func;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use sqlx::PgConnection;
use weldsuite_db::{OrmConn, PgPool, orm_error, utc_now};
use weldsuite_kit::generate_id;
use weldsuite_schema::tenant::people;

use crate::email::normalize_email;

/// Who to find or make.
#[derive(Debug, Clone, Copy)]
pub struct PersonInput<'a> {
    pub email: &'a str,
    pub first_name: Option<&'a str>,
    pub last_name: Option<&'a str>,
}

/// Serialise with every other holder of `key` until the transaction ends
/// (`pg_advisory_xact_lock`): first uses that would each create a row.
///
/// # Errors
/// A failed statement.
#[allow(
    clippy::disallowed_methods,
    reason = "an advisory lock is a function call, not a table: no entity expresses it"
)]
pub(crate) async fn advisory_lock(conn: &mut PgConnection, key: &str) -> Result<(), DbErr> {
    sqlx::query("select pg_advisory_xact_lock(hashtext($1))")
        .bind(key)
        .execute(&mut *conn)
        .await
        .map(|_| ())
        .map_err(orm_error)
}

/// A name part as stored: trimmed, `None` when empty.
fn given(name: Option<&str>) -> Option<String> {
    name.map(str::trim)
        .filter(|name| !name.is_empty())
        .map(str::to_owned)
}

/// The name to show: first and last name, else the email.
fn display(first: Option<&str>, last: Option<&str>, email: &str) -> String {
    let name = [first, last]
        .into_iter()
        .flatten()
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    if name.is_empty() {
        email.to_owned()
    } else {
        name
    }
}

/// A live person whose email matches (case-insensitive), else a new one with
/// `in_crm = false`, source `weldbound`. Fills an empty first or last name on
/// an existing person, never overwrites one.
///
/// # Errors
/// A failed statement.
pub async fn find_or_create_person(db: &PgPool, input: PersonInput<'_>) -> Result<String, DbErr> {
    let email = normalize_email(input.email);
    let mut tx = db.begin().await.map_err(orm_error)?;
    advisory_lock(&mut tx, &format!("weldbound:person:{email}")).await?;
    let id = find_or_create_on(&mut tx, &email, input).await?;
    tx.commit().await.map_err(orm_error)?;
    Ok(id)
}

/// [`find_or_create_person`] on the caller's connection (inside the caller's
/// transaction, which holds the lock).
async fn find_or_create_on(
    conn: &mut PgConnection,
    email: &str,
    input: PersonInput<'_>,
) -> Result<String, DbErr> {
    let first = given(input.first_name);
    let last = given(input.last_name);
    let orm = OrmConn::new(conn);
    let found: Option<(String, Option<String>, Option<String>)> = people::Entity::find()
        .select_only()
        .column(people::Column::Id)
        .column(people::Column::FirstName)
        .column(people::Column::LastName)
        .filter(people::Column::DeletedAt.is_null())
        .filter(sea_orm::sea_query::ExprTrait::eq(
            Func::lower(people::Column::Email.into_expr()),
            Func::lower(email),
        ))
        .order_by_asc(people::Column::CreatedAt)
        .order_by_asc(people::Column::Id)
        .limit(1)
        .into_tuple()
        .one(&orm)
        .await?;
    if let Some((id, current_first, current_last)) = found {
        let blank = |name: &Option<String>| name.as_deref().is_none_or(|n| n.trim().is_empty());
        let new_first = if blank(&current_first) { first } else { None };
        let new_last = if blank(&current_last) { last } else { None };
        if new_first.is_some() || new_last.is_some() {
            let first_now = new_first.clone().or(current_first);
            let last_now = new_last.clone().or(current_last);
            let name = display(first_now.as_deref(), last_now.as_deref(), email);
            let mut change = people::ActiveModel {
                full_name: Set(Some(name.clone())),
                display_name: Set(name),
                updated_at: Set(utc_now()),
                ..Default::default()
            };
            if new_first.is_some() {
                change.first_name = Set(new_first);
            }
            if new_last.is_some() {
                change.last_name = Set(new_last);
            }
            people::Entity::update_many()
                .set(change)
                .filter(people::Column::Id.eq(id.as_str()))
                .exec(&orm)
                .await?;
        }
        return Ok(id);
    }
    let id = generate_id("per");
    let name = display(first.as_deref(), last.as_deref(), email);
    people::Entity::insert(people::ActiveModel {
        id: Set(id.clone()),
        display_name: Set(name.clone()),
        full_name: Set(Some(name)),
        first_name: Set(first),
        last_name: Set(last),
        email: Set(Some(email.to_owned())),
        in_crm: Set(false),
        source: Set(Some("weldbound".to_owned())),
        ..Default::default()
    })
    .exec_without_returning(&orm)
    .await?;
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn display_falls_back_to_the_email() {
        assert_eq!(display(None, None, "a@b.eu"), "a@b.eu");
        assert_eq!(display(Some(" "), Some(""), "a@b.eu"), "a@b.eu");
        assert_eq!(display(Some("Ann"), None, "a@b.eu"), "Ann");
        assert_eq!(display(Some("Ann"), Some("Lee"), "a@b.eu"), "Ann Lee");
    }

    #[test]
    fn names_are_trimmed_and_blank_is_none() {
        assert_eq!(given(Some("  Ann ")), Some("Ann".to_owned()));
        assert_eq!(given(Some("   ")), None);
        assert_eq!(given(None), None);
    }
}
