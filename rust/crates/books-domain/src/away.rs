//! Who has a day off in WeldHR today, so a question for them goes to someone
//! else at once. Only approved leave counts. Sick leave is health data and is
//! never read here: such a question waits the entity's own days.

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{hr_employees, hr_leave_requests};

use crate::js::days_from_civil;

/// The members of `users` with approved leave on `today` (`YYYY-MM-DD`).
///
/// # Errors
///
/// The database's.
pub async fn away(db: &PgPool, users: &[String], today: &str) -> Result<Vec<String>, DbErr> {
    let part = |range: std::ops::Range<usize>| today.get(range).and_then(|t| t.parse().ok());
    let (Some(year), Some(month), Some(day)) = (part(0..4), part(5..7), part(8..10)) else {
        return Ok(Vec::new());
    };
    if users.is_empty() {
        return Ok(Vec::new());
    }
    let seconds: i64 = days_from_civil(year, month, day) * 86_400;
    let Ok(at) = time::OffsetDateTime::from_unix_timestamp(seconds) else {
        return Ok(Vec::new());
    };
    let employees: Vec<(String, Option<String>)> = hr_employees::Entity::find()
        .select_only()
        .columns([hr_employees::Column::Id, hr_employees::Column::UserId])
        .filter(hr_employees::Column::UserId.is_in(users))
        .filter(hr_employees::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(db))
        .await?;
    if employees.is_empty() {
        return Ok(Vec::new());
    }
    let off: Vec<String> = hr_leave_requests::Entity::find()
        .select_only()
        .column(hr_leave_requests::Column::EmployeeId)
        .filter(hr_leave_requests::Column::EmployeeId.is_in(employees.iter().map(|(id, _)| id)))
        .filter(hr_leave_requests::Column::Status.eq("approved"))
        .filter(hr_leave_requests::Column::StartDate.lte(at.date()))
        .filter(hr_leave_requests::Column::EndDate.gte(at.date()))
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(employees
        .into_iter()
        .filter(|(id, _)| off.contains(id))
        .filter_map(|(_, user)| user)
        .collect())
}
