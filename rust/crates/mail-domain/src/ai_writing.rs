//! What the AI needs to write mail for a mailbox: its `aiSettings`, and the
//! prompt lines they come to. Shared by the mail AI routes (`modules/mail`)
//! and the draft answers made on delivery (`mail-inbound`).

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::mail_accounts;

/// `AccountContext`: the account's `aiSettings` and display name.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct AccountContext {
    /// `aiSettings` (`null` when unset).
    pub ai_settings: Value,
    pub display_name: Option<String>,
}

impl AccountContext {
    /// `aiSettings?.<key>` as text, when it is a string.
    pub fn setting(&self, key: &str) -> Option<&str> {
        self.ai_settings.get(key).and_then(Value::as_str)
    }

    /// A setting that is set at all (`?? ` keeps any non-null value).
    pub fn setting_set(&self, key: &str) -> bool {
        self.ai_settings.get(key).is_some_and(|v| !v.is_null())
    }

    /// `aiSettings.modelPreference`, when non-empty.
    pub fn model_preference(&self) -> Option<&str> {
        self.setting("modelPreference").filter(|m| !m.is_empty())
    }

    /// `aiSettings.threadSummaries`: long conversations get a summary unless
    /// the mailbox switched it off.
    pub fn thread_summaries(&self) -> bool {
        self.ai_settings.get("threadSummaries") != Some(&Value::Bool(false))
    }

    /// `aiSettings.draftAnswers`: new mail that asks something gets a draft
    /// answer. Off unless the mailbox switched it on.
    pub fn draft_answers(&self) -> bool {
        self.ai_settings.get("draftAnswers") == Some(&Value::Bool(true))
    }

    pub fn default_tone(&self) -> Option<&str> {
        self.setting_set("defaultTone")
            .then(|| self.setting("defaultTone").unwrap_or_default())
    }

    pub fn default_length(&self) -> Option<&str> {
        self.setting_set("defaultLength")
            .then(|| self.setting("defaultLength").unwrap_or_default())
    }
}

/// `loadAccountContext(db, accountId)`: a live account's AI settings.
pub async fn load_account_context(
    db: &PgPool,
    account_id: &str,
) -> Result<Option<AccountContext>, DbErr> {
    let row: Option<(Option<Value>, Option<String>)> = mail_accounts::Entity::find()
        .select_only()
        .columns([
            mail_accounts::Column::AiSettings,
            mail_accounts::Column::DisplayName,
        ])
        .filter(mail_accounts::Column::Id.eq(account_id))
        .filter(mail_accounts::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(row.map(|(ai_settings, display_name)| AccountContext {
        ai_settings: ai_settings.unwrap_or(Value::Null),
        display_name,
    }))
}

/// `baseSystem(accountCtx, role)`.
pub fn base_system(account: Option<&AccountContext>, role: &str) -> String {
    let mut parts = vec![role.to_owned()];
    if let Some(name) = account
        .and_then(|a| a.display_name.as_deref())
        .filter(|n| !n.is_empty())
    {
        parts.push(format!("You are writing on behalf of {name}."));
    }
    if let Some(instructions) = account
        .and_then(|a| a.setting("customInstructions"))
        .filter(|i| !i.is_empty())
    {
        parts.push(format!("Always follow these instructions: {instructions}"));
    }
    parts.push(
        "Write plain text only — no markdown, and no preamble like \"Here is your email\"."
            .to_owned(),
    );
    parts.join("\n")
}

/// `toneLine(tone)`.
pub fn tone_line(tone: Option<&str>) -> &'static str {
    match tone {
        Some("friendly") => "Tone: warm and friendly.",
        Some("casual") => "Tone: casual and conversational.",
        Some("brief") => "Tone: brief and direct.",
        _ => "Tone: professional and polished.",
    }
}

/// `lengthLine(length)`.
pub fn length_line(length: Option<&str>) -> &'static str {
    match length {
        Some("short") => "Length: 1–2 short paragraphs.",
        Some("long") => "Length: thorough and detailed.",
        _ => "Length: a few concise paragraphs.",
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn draft_answers_are_off_until_switched_on() {
        let of = |ai_settings: Value| AccountContext {
            ai_settings,
            display_name: None,
        };
        assert!(!of(Value::Null).draft_answers());
        assert!(!of(json!({ "threadSummaries": true })).draft_answers());
        assert!(!of(json!({ "draftAnswers": "yes" })).draft_answers());
        assert!(of(json!({ "draftAnswers": true })).draft_answers());
    }
}
