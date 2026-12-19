//! What a breakdown's rows are called: a mailbox's name, an hour of the
//! day. Looked up for the rows an answer keeps only.

use std::collections::HashMap;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use weldsuite_analytics::metric::MetricAnswer;
use weldsuite_analytics::tally::NONE;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::mail_accounts;

/// Names the rows of `answer`, a breakdown by `dimension`.
pub(crate) async fn relabel(
    db: &PgPool,
    dimension: &str,
    answer: &mut MetricAnswer,
) -> Result<(), DbErr> {
    let keys = answer.row_keys();
    let mut names = match dimension {
        "mailbox" => mailboxes(db, &keys).await?,
        "hour_of_day" => hours(&keys),
        _ => HashMap::new(),
    };
    if keys.iter().any(|key| key == NONE) {
        names.insert(NONE.to_owned(), "Not set".to_owned());
    }
    answer.relabel(&names);
    Ok(())
}

/// Mailboxes by id: their name, else their address.
async fn mailboxes(db: &PgPool, keys: &[String]) -> Result<HashMap<String, String>, DbErr> {
    let ids: Vec<&str> = keys
        .iter()
        .map(String::as_str)
        .filter(|key| *key != NONE)
        .collect();
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<(String, String, String)> = mail_accounts::Entity::find()
        .select_only()
        .columns([
            mail_accounts::Column::Id,
            mail_accounts::Column::Name,
            mail_accounts::Column::Email,
        ])
        .filter(mail_accounts::Column::Id.is_in(ids))
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(id, name, email)| {
            [name, email]
                .into_iter()
                .map(|text| text.trim().to_owned())
                .find(|text| !text.is_empty())
                .map(|label| (id, label))
        })
        .collect())
}

/// Hours of the day (`09`) as the clock shows them (`09:00`).
fn hours(keys: &[String]) -> HashMap<String, String> {
    keys.iter()
        .filter(|key| key.len() == 2 && key.bytes().all(|b| b.is_ascii_digit()))
        .map(|key| (key.clone(), format!("{key}:00")))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hours_read_as_the_clock() {
        let names = hours(&["09".to_owned(), "23".to_owned(), "none".to_owned()]);
        assert_eq!(names.get("09").map(String::as_str), Some("09:00"));
        assert_eq!(names.get("23").map(String::as_str), Some("23:00"));
        assert!(!names.contains_key("none"));
    }
}
