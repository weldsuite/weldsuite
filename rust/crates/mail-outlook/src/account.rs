//! A connection on its `mail_accounts` row: the tokens in their own columns
//! (sealed, [`crate::graph`]), and in `provider_config` where the last read
//! ended and how Graph tells us of new mail. None of these columns leaves the
//! server.

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde::{Deserialize, Serialize};
use time::{Duration, OffsetDateTime};
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_ports::HttpRequest;
use weldsuite_schema::tenant::enums::{
    MailAccountStatus, MailAuthType, MailProvider, MailSyncStatus,
};
use weldsuite_schema::tenant::mail_accounts::{self, Column};

use crate::graph::{GraphError, Outlook, Profile, Tokens, failed};

/// How far back the first read goes.
const HISTORY: Duration = Duration::days(30);

/// Where a folder's reading is.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Connection {
    /// Graph's subscription to new messages, and when it ends (seconds).
    pub subscription_id: Option<String>,
    pub subscription_ends: i64,
    /// What Graph repeats in every notification of that subscription.
    pub client_state: Option<String>,
    /// The next page or the change link of the Inbox and of Sent Items.
    pub inbox_cursor: Option<String>,
    pub sent_cursor: Option<String>,
    /// Messages from before this are not read (seconds).
    pub history_from: i64,
    /// Messages from before this were there when the mailbox was connected
    /// (seconds): they come in without a notification or a rule.
    pub connected_at: i64,
}

impl Connection {
    /// Whether Graph has a subscription for this mailbox that still runs.
    fn is_notified(&self, now: OffsetDateTime) -> bool {
        self.subscription_id.is_some() && self.subscription_ends > now.unix_timestamp()
    }
}

/// A connected mailbox.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mailbox {
    pub id: String,
    pub email: String,
    pub connection: Connection,
}

/// The connected mailbox `id`; `None` when it is gone or not connected.
///
/// # Errors
///
/// When the workspace database can't be read.
pub async fn load(db: &PgPool, id: &str) -> Result<Option<Mailbox>, DbErr> {
    let row: Option<(String, Option<serde_json::Value>)> =
        mail_accounts::Entity::find_by_id(id.to_owned())
            .select_only()
            .columns([Column::Email, Column::ProviderConfig])
            .filter(connected())
            .into_tuple()
            .one(&orm(db))
            .await?;
    Ok(row.map(|(email, config)| Mailbox {
        id: id.to_owned(),
        email,
        connection: config
            .and_then(|config| serde_json::from_value(config).ok())
            .unwrap_or_default(),
    }))
}

/// The ids of the workspace's connected mailboxes, each with whether Graph
/// tells of its new mail at `now`.
///
/// # Errors
///
/// When the workspace database can't be read.
pub async fn connected_mailboxes(
    db: &PgPool,
    now: OffsetDateTime,
) -> Result<Vec<(String, bool)>, DbErr> {
    let rows: Vec<(String, Option<serde_json::Value>)> = mail_accounts::Entity::find()
        .select_only()
        .columns([Column::Id, Column::ProviderConfig])
        .filter(connected())
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows
        .into_iter()
        .map(|(id, config)| {
            let connection: Connection = config
                .and_then(|config| serde_json::from_value(config).ok())
                .unwrap_or_default();
            (id, connection.is_notified(now))
        })
        .collect())
}

/// `weldsuite_mail_domain::send::is_connected`, as a condition on live rows.
fn connected() -> sea_orm::Condition {
    sea_orm::Condition::all()
        .add(Column::DeletedAt.is_null())
        .add(Column::Provider.eq(MailProvider::Outlook))
        .add(Column::RefreshToken.is_not_null())
}

pub(crate) async fn save(db: &PgPool, id: &str, connection: &Connection) -> Result<(), DbErr> {
    let config = serde_json::to_value(connection).map_err(|e| DbErr::Json(e.to_string()))?;
    mail_accounts::Entity::update_many()
        .col_expr(Column::ProviderConfig, Expr::value(config))
        .col_expr(Column::UpdatedAt, Expr::value(utc_now()))
        .filter(Column::Id.eq(id))
        .exec(&orm(db))
        .await?;
    Ok(())
}

impl Outlook {
    /// Puts a sign-in on the mailbox `id`: a new one, or one that is
    /// connected again, which goes on where it was.
    ///
    /// # Errors
    ///
    /// When the tokens can't be sealed or the row can't be written.
    pub async fn attach(
        &self,
        db: &PgPool,
        id: &str,
        tokens: &Tokens,
        profile: &Profile,
    ) -> Result<(), GraphError> {
        let now = OffsetDateTime::now_utc();
        let connection = match load(db, id).await.map_err(failed)? {
            Some(mailbox) if mailbox.connection.connected_at > 0 => mailbox.connection,
            _ => Connection {
                history_from: (now - HISTORY).unix_timestamp(),
                connected_at: now.unix_timestamp(),
                ..Connection::default()
            },
        };
        let (access, refresh) = self.seal(tokens)?;
        let config = serde_json::to_value(&connection).map_err(failed)?;
        mail_accounts::Entity::update_many()
            .col_expr(
                Column::Provider,
                Column::Provider.save_as(Expr::value(MailProvider::Outlook)),
            )
            .col_expr(
                Column::AuthType,
                Column::AuthType.save_as(Expr::value(MailAuthType::Oauth2)),
            )
            .col_expr(Column::AccessToken, Expr::value(access))
            .col_expr(Column::RefreshToken, Expr::value(refresh))
            .col_expr(Column::ExternalAccountId, Expr::value(profile.id.clone()))
            .col_expr(Column::ProviderConfig, Expr::value(config))
            .col_expr(
                Column::Status,
                Column::Status.save_as(Expr::value(MailAccountStatus::Active)),
            )
            .col_expr(
                Column::SyncStatus,
                Column::SyncStatus.save_as(Expr::value(MailSyncStatus::Syncing)),
            )
            .col_expr(Column::SyncError, Expr::value(None::<String>))
            .col_expr(Column::UpdatedAt, Expr::value(utc_now()))
            .filter(Column::Id.eq(id))
            .exec(&orm(db))
            .await
            .map_err(failed)?;
        Ok(())
    }

    /// Ends a mailbox's connection when it is deleted: Graph stops notifying
    /// us and the tokens go. Best effort towards Graph, whose subscription
    /// ends by itself within a week.
    ///
    /// # Errors
    ///
    /// When the row can't be written.
    pub async fn detach(&self, db: &PgPool, mailbox: &Mailbox) -> Result<(), DbErr> {
        if let Some(subscription) = &mailbox.connection.subscription_id
            && weldsuite_outside_eu::allowed(
                db,
                weldsuite_outside_eu::ServiceId::Microsoft,
                &format!("mail outlook disconnect {}", mailbox.id),
            )
            .await
        {
            let request = HttpRequest::empty(
                "DELETE",
                format!(
                    "{}/subscriptions/{}",
                    weldsuite_msgraph::API_BASE,
                    weldsuite_msgraph::path_segment(subscription)
                ),
            );
            if let Err(error) = self.call(db, &mailbox.id, request).await {
                tracing::warn!(%error, account = %mailbox.id, "[Outlook] could not end the subscription");
            }
        }
        mail_accounts::Entity::update_many()
            .col_expr(Column::AccessToken, Expr::value(None::<String>))
            .col_expr(Column::RefreshToken, Expr::value(None::<String>))
            .col_expr(
                Column::ProviderConfig,
                Expr::value(None::<serde_json::Value>),
            )
            .filter(Column::Id.eq(&mailbox.id))
            .exec(&orm(db))
            .await?;
        Ok(())
    }
}

/// How a read ended, on the row: what the settings page shows.
pub(crate) async fn record(
    db: &PgPool,
    id: &str,
    status: MailSyncStatus,
    error: Option<&str>,
) -> Result<(), DbErr> {
    let account = if status == MailSyncStatus::Error {
        MailAccountStatus::Error
    } else {
        MailAccountStatus::Active
    };
    let mut update = mail_accounts::Entity::update_many()
        .col_expr(
            Column::SyncStatus,
            Column::SyncStatus.save_as(Expr::value(status)),
        )
        .col_expr(Column::SyncError, Expr::value(error.map(str::to_owned)))
        .col_expr(Column::Status, Column::Status.save_as(Expr::value(account)))
        .col_expr(Column::UpdatedAt, Expr::value(utc_now()));
    if status == MailSyncStatus::Completed {
        update = update.col_expr(Column::LastSyncAt, Expr::value(utc_now()));
    }
    update
        .filter(Column::Id.eq(id))
        .exec(&orm(db))
        .await
        .map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mailbox_is_notified_while_its_subscription_runs() {
        let now = OffsetDateTime::UNIX_EPOCH + Duration::days(1);
        let mut connection = Connection {
            subscription_ends: now.unix_timestamp() + 60,
            ..Connection::default()
        };
        assert!(!connection.is_notified(now), "no subscription");
        connection.subscription_id = Some("sub-1".to_owned());
        assert!(connection.is_notified(now));
        assert!(!connection.is_notified(now + Duration::minutes(2)), "ended");
    }
}
