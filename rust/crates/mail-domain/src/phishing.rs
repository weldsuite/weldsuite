//! WeldMail's phishing protection as a workspace sets it: how strict the
//! checks at delivery are, and the senders its people reported. The checks
//! themselves are `weldsuite-mail-inbound`'s `phishing`.
//!
//! Both live in the tenant's `system_settings`: the level under
//! [`LEVEL_KEY`], and one row per reported sender, keyed by a hash of the
//! address, so a delivery looks its sender up on the unique key.

use sea_orm::sea_query::OnConflict;
use sea_orm::{ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use sha2::{Digest as _, Sha256};
use time::OffsetDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::generate_id;
use weldsuite_schema::tenant::system_settings;

/// The `system_settings` key of the level: `{ "level": "standard" }`.
pub const LEVEL_KEY: &str = "weldmail.phishing";
const REPORT_PREFIX: &str = "weldmail.phishing.report:";
const CATEGORY: &str = "weldmail";

/// How strict the checks are.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum ProtectionLevel {
    /// Warn only: these checks never move a message to Spam.
    Relaxed,
    /// Warn, and move a message with several strong signs to Spam.
    #[default]
    Standard,
    /// Show weak signs too, and move a message to Spam on one strong sign.
    Strict,
}

impl ProtectionLevel {
    pub const NAMES: [&str; 3] = ["relaxed", "standard", "strict"];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Relaxed => "relaxed",
            Self::Standard => "standard",
            Self::Strict => "strict",
        }
    }

    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "relaxed" => Some(Self::Relaxed),
            "standard" => Some(Self::Standard),
            "strict" => Some(Self::Strict),
            _ => None,
        }
    }
}

/// The key of a reported sender: the address hashed, since `key` is shorter
/// than an address may be.
fn report_key(address: &str) -> String {
    let digest = Sha256::digest(address.trim().to_lowercase().as_bytes());
    format!("{REPORT_PREFIX}{}", hex::encode(digest))
}

/// What a delivery needs: the level, and whether `sender` was reported.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Protection {
    pub level: ProtectionLevel,
    pub reported: bool,
}

/// [`Protection`] for mail from `sender`, in one query.
pub async fn load_protection(db: &PgPool, sender: &str) -> Result<Protection, DbErr> {
    let report = report_key(sender);
    let rows = system_settings::Entity::find()
        .filter(system_settings::Column::Key.is_in([LEVEL_KEY, report.as_str()]))
        .all(&orm(db))
        .await?;
    let mut out = Protection::default();
    for row in rows {
        if row.key == LEVEL_KEY {
            out.level = level_of(row.value.as_ref());
        } else {
            out.reported = true;
        }
    }
    Ok(out)
}

/// The stored level; the default when none, or one unknown, is stored.
fn level_of(value: Option<&Value>) -> ProtectionLevel {
    value
        .and_then(|v| v["level"].as_str())
        .and_then(ProtectionLevel::parse)
        .unwrap_or_default()
}

pub async fn protection_level(db: &PgPool) -> Result<ProtectionLevel, DbErr> {
    let row = system_settings::Entity::find()
        .filter(system_settings::Column::Key.eq(LEVEL_KEY))
        .one(&orm(db))
        .await?;
    Ok(level_of(row.and_then(|r| r.value).as_ref()))
}

/// One `system_settings` row written over the one with its key.
async fn put(
    db: &PgPool,
    key: String,
    value: Value,
    user_id: &str,
    now: OffsetDateTime,
) -> Result<(), DbErr> {
    use system_settings::Column;
    system_settings::Entity::insert(system_settings::ActiveModel {
        id: Set(generate_id("sset")),
        key: Set(key),
        category: Set(CATEGORY.to_owned()),
        value: Set(Some(value)),
        data_type: Set(Some("json".to_owned())),
        updated_by: Set(Some(user_id.to_owned())),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    })
    .on_conflict(
        OnConflict::column(Column::Key)
            .update_columns([Column::Value, Column::UpdatedBy, Column::UpdatedAt])
            .to_owned(),
    )
    .exec_without_returning(&orm(db))
    .await?;
    Ok(())
}

pub async fn set_protection_level(
    db: &PgPool,
    level: ProtectionLevel,
    user_id: &str,
    now: OffsetDateTime,
) -> Result<(), DbErr> {
    let value = json!({ "level": level.as_str() });
    put(db, LEVEL_KEY.to_owned(), value, user_id, now).await
}

/// Remembers `sender` as reported for the whole workspace: its next mail to
/// any mailbox carries a warning.
pub async fn report_sender(
    db: &PgPool,
    sender: &str,
    user_id: &str,
    now: OffsetDateTime,
) -> Result<(), DbErr> {
    let value = json!({ "email": sender.trim().to_lowercase() });
    put(db, report_key(sender), value, user_id, now).await
}

/// "Not spam" on mail from `senders`: they are no longer reported.
pub async fn forget_reports(db: &PgPool, senders: &[String]) -> Result<(), DbErr> {
    if senders.is_empty() {
        return Ok(());
    }
    system_settings::Entity::delete_many()
        .filter(system_settings::Column::Key.is_in(senders.iter().map(|s| report_key(s))))
        .exec(&orm(db))
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn levels_and_keys() {
        for name in ProtectionLevel::NAMES {
            assert_eq!(
                ProtectionLevel::parse(name).map(ProtectionLevel::as_str),
                Some(name)
            );
        }
        assert_eq!(level_of(None), ProtectionLevel::Standard);
        assert_eq!(
            level_of(Some(&json!({ "level": "?" }))),
            ProtectionLevel::Standard
        );
        assert_eq!(
            level_of(Some(&json!({ "level": "strict" }))),
            ProtectionLevel::Strict
        );
        assert_eq!(report_key(" A@Evil.test "), report_key("a@evil.test"));
        // `system_settings.key` holds 100 characters.
        assert!(report_key(&"a".repeat(300)).len() <= 100);
    }
}
