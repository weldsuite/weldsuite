//! The timed purge of WeldMail (`weldsuite cron mail-trash-purge`): mail that
//! has been in Trash or Spam for [`TRASH_RETENTION`] goes for good, and so
//! does mail someone deleted that long ago: its rows, its attachments and
//! its raw copy.
//!
//! - A mailbox that must keep all its mail turns the first off
//!   (`keepTrash`, kept in `mail_accounts.metadata`). Mail deleted by hand
//!   still goes.
//! - A message's term runs from its last change (`updated_at`, which every
//!   move writes): a later one only postpones it.
//! - Only this workspace's mail files are deleted, never a Drive file a mail
//!   carried, and none that another row, or the text of a kept message,
//!   still points at.
//!
//! What moves or deletes mail marks the workspace in the due index
//! ([`mark_mail_purge_due`]); the sweep opens only the workspaces listed
//! there (ADR DATA-008). A mark that got lost delays the purge until the
//! next one: a run always looks at the whole mailbox.

use std::collections::HashSet;
use std::sync::Arc;

use sea_orm::sea_query::extension::postgres::PgExpr;
use sea_orm::sea_query::{Expr, Func, LikeExpr, Query, UpdateStatement};
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, ExprTrait, QueryFilter,
    QueryOrder, QuerySelect, QueryTrait,
};
use serde_json::{Map, Value};
use time::{Duration, OffsetDateTime, PrimitiveDateTime};
use weldsuite_core_domain::retention::{
    PurgeMode, PurgeOptions, TRASH_RETENTION, TrashWindow, due_at, remove_objects,
};
use weldsuite_db::{PgPool, due_index, orm};
use weldsuite_ports::{BoxFuture, DynFileStore};
use weldsuite_schema::tenant::{
    files, mail_accounts, mail_attachments, mail_drafts, mail_messages, mail_signatures,
    mail_templates, project_files,
};

use crate::labels::{SPAM, TRASH, carries, msg, outgoing};

/// The due index kind.
pub const MAIL_PURGE_KIND: &str = "mail_purge";
/// The key in `mail_accounts.metadata` that keeps a mailbox's Trash and Spam.
const KEEP_TRASH: &str = "keepTrash";
const BATCH_SIZE: u64 = 200;
/// A message a draft still carries a file of is looked at again after this.
const RECHECK_HELD: Duration = Duration::days(7);

/// Where a mailbox's objects sit.
#[derive(Clone)]
pub struct MailObjects {
    /// The file buckets, private and public: attachments.
    pub files: Vec<Arc<dyn DynFileStore>>,
    /// The mail bucket: raw messages and quarantined attachments.
    pub mail: Arc<dyn DynFileStore>,
}

/// A message whose time in Trash or Spam is over.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExpiredMessage {
    pub id: String,
    pub account_id: String,
    pub subject: Option<String>,
}

/// Told of the messages that just left Trash or Spam, before their files go.
pub type OnExpired<'a> = &'a (dyn Fn(Vec<ExpiredMessage>) -> BoxFuture<'static, ()> + Send + Sync);

/// What a purge deleted, or would.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct MailPurged {
    /// Every message, the expired ones included.
    pub messages: usize,
    /// Those that were still in Trash or Spam.
    pub expired: usize,
    pub objects: usize,
    pub bytes: u64,
}

/// Mail of the workspace went to Trash or Spam, or was deleted, at `now`:
/// the sweep looks at it when its term is over. Best effort, as every mark.
pub async fn mark_mail_purge_due(master: Option<&PgPool>, workspace_id: &str, now: OffsetDateTime) {
    if let Some(master) = master {
        due_index::mark_due(master, MAIL_PURGE_KIND, workspace_id, now + TRASH_RETENTION).await;
    }
}

/// Whether a move to `label` starts the term.
pub fn starts_term(label: &str) -> bool {
    [TRASH, SPAM]
        .iter()
        .any(|location| label.eq_ignore_ascii_case(location))
}

/// Whether the mailbox keeps its Trash and Spam (`mail_accounts.metadata`).
pub fn keeps_trash(metadata: Option<&Value>) -> bool {
    metadata.is_some_and(|metadata| metadata[KEEP_TRASH] == Value::Bool(true))
}

/// The mailbox's `metadata` with the choice in it, the rest as it was.
pub fn with_keep_trash(metadata: Option<&Value>, keep: bool) -> Value {
    let mut next = metadata
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_else(Map::new);
    if keep {
        next.insert(KEEP_TRASH.to_owned(), Value::Bool(true));
    } else {
        next.remove(KEEP_TRASH);
    }
    Value::Object(next)
}

/// What a run leaves alone, read once at its start.
struct Kept {
    /// Mailboxes that keep their Trash and Spam.
    accounts: Vec<String>,
    /// Messages a live draft carries a file of.
    held: Vec<String>,
}

async fn load_kept(db: &PgPool) -> Result<Kept, DbErr> {
    let conn = &orm(db);
    let accounts: Vec<(String, Option<Value>)> = mail_accounts::Entity::find()
        .select_only()
        .columns([mail_accounts::Column::Id, mail_accounts::Column::Metadata])
        .filter(mail_accounts::Column::Metadata.is_not_null())
        .into_tuple()
        .all(conn)
        .await?;
    let drafts: Vec<Option<Value>> = mail_drafts::Entity::find()
        .select_only()
        .column(mail_drafts::Column::AttachmentIds)
        .filter(mail_drafts::Column::DeletedAt.is_null())
        .filter(mail_drafts::Column::AttachmentIds.is_not_null())
        .into_tuple()
        .all(conn)
        .await?;
    let attachments: Vec<String> = drafts
        .iter()
        .flatten()
        .filter_map(Value::as_array)
        .flatten()
        .filter_map(|id| id.as_str().map(str::to_owned))
        .collect();
    let held = if attachments.is_empty() {
        Vec::new()
    } else {
        mail_attachments::Entity::find()
            .select_only()
            .column(mail_attachments::Column::MessageId)
            .distinct()
            .filter(mail_attachments::Column::Id.is_in(attachments))
            .into_tuple()
            .all(conn)
            .await?
    };
    Ok(Kept {
        accounts: accounts
            .into_iter()
            .filter(|(_, metadata)| keeps_trash(metadata.as_ref()))
            .map(|(id, _)| id)
            .collect(),
        held,
    })
}

/// Live mail whose last change was in `window`, in Trash or Spam since. The
/// flag and the label must agree: they do whenever a person or the spam
/// filter put it there.
fn in_trash_or_spam(window: TrashWindow, kept: &Kept) -> Condition {
    let status = Func::coalesce([msg(mail_messages::Column::SendStatus), Expr::val("")]);
    let mut expired = Condition::all()
        .add(mail_messages::Column::DeletedAt.is_null())
        .add(mail_messages::Column::UpdatedAt.gte(window.from))
        .add(mail_messages::Column::UpdatedAt.lt(window.until))
        .add(ExprTrait::ne(Expr::from(status), "scheduled"))
        .add(
            Condition::any()
                .add(
                    Condition::all()
                        .add(mail_messages::Column::IsTrash.eq(true))
                        .add(carries(TRASH)),
                )
                .add(
                    Condition::all()
                        .add(mail_messages::Column::IsSpam.eq(true))
                        .add(carries(SPAM)),
                ),
        );
    if !kept.accounts.is_empty() {
        expired = expired.add(mail_messages::Column::AccountId.is_not_in(&kept.accounts));
    }
    if !kept.held.is_empty() {
        expired = expired.add(mail_messages::Column::Id.is_not_in(&kept.held));
    }
    expired
}

/// Mail deleted in `window`.
fn deleted_in(window: TrashWindow, kept: &Kept) -> Condition {
    let mut deleted = Condition::all()
        .add(mail_messages::Column::DeletedAt.gte(window.from))
        .add(mail_messages::Column::DeletedAt.lt(window.until));
    if !kept.held.is_empty() {
        deleted = deleted.add(mail_messages::Column::Id.is_not_in(&kept.held));
    }
    deleted
}

/// Deletes the expired ones of `ids` as a person would, in one statement: a
/// message moved out of Trash meanwhile stays. Dated to when their term
/// began, so a run that fails after this goes on with them.
async fn expire(
    db: &PgPool,
    ids: &[String],
    window: TrashWindow,
    kept: &Kept,
) -> Result<Vec<ExpiredMessage>, DbErr> {
    use mail_messages::Column;
    let mut update: UpdateStatement = mail_messages::Entity::update_many()
        .col_expr(Column::DeletedAt, Expr::col(Column::UpdatedAt))
        .filter(Column::Id.is_in(ids))
        .filter(in_trash_or_spam(window, kept))
        .into_query();
    update.returning(Query::returning().columns([Column::Id, Column::AccountId, Column::Subject]));
    orm(db)
        .query_all(&update)
        .await?
        .iter()
        .map(|row| {
            Ok(ExpiredMessage {
                id: row.try_get_by_index(0)?,
                account_id: row.try_get_by_index(1)?,
                subject: row.try_get_by_index(2)?,
            })
        })
        .collect()
}

/// `…/mail/attachments/<message>/…`: an image of a message, linked by its
/// own text and by the replies that quote it.
const IMAGE_FOLDER: &str = "/mail/attachments/";
/// `…/mail-attachments/mail-attachment/<account>/<upload>/…`: a file added
/// while writing; its link opens for anyone.
const UPLOAD_FOLDER: &str = "/mail-attachments/mail-attachment/";

/// The part of a key a link to it holds as it is (the file's own name may be
/// encoded there): the folder and what comes after it, up to the name.
fn link_folder(key: &str) -> Option<&str> {
    let start = [IMAGE_FOLDER, UPLOAD_FOLDER]
        .iter()
        .find_map(|folder| key.find(folder))?;
    let end = key.rfind('/')?;
    key.get(start..=end)
}

/// The mail folders ([`link_folder`]) that text which stays links to: sent
/// mail and drafts, signatures and templates. An image shown by the message
/// it belongs to doesn't count, a file anyone can open does: the message was
/// sent with the link in it.
async fn linked_folders(db: &PgPool) -> Result<HashSet<String>, DbErr> {
    const LINKS: &str = "array_to_string(regexp_matches(BODY, \
         '/mail/attachments/[^/\"]+/|/mail-attachments/mail-attachment/[^/\"]+/[^/\"]+/', 'g'), '')";
    let conn = &orm(db);
    let links = |body: &str| Expr::cust(LINKS.replace("BODY", body));
    let linking = |body: Expr| {
        Condition::any()
            .add(
                body.clone()
                    .like(LikeExpr::new(format!("%{IMAGE_FOLDER}%"))),
            )
            .add(body.like(LikeExpr::new(format!("%{UPLOAD_FOLDER}%"))))
    };
    let mut folders = HashSet::new();
    let sent: Vec<(String, bool, String)> = mail_messages::Entity::find()
        .select_only()
        .column(mail_messages::Column::Id)
        .expr_as(
            Expr::col(mail_messages::Column::DeletedAt).is_not_null(),
            "deleted",
        )
        .expr_as(links("html_body"), "folder")
        .filter(outgoing())
        .filter(linking(msg(mail_messages::Column::HtmlBody)))
        .into_tuple()
        .all(conn)
        .await?;
    folders.extend(sent.into_iter().filter_map(|(id, deleted, folder)| {
        let own_or_gone = deleted || folder == format!("{IMAGE_FOLDER}{id}/");
        (folder.starts_with(UPLOAD_FOLDER) || !own_or_gone).then_some(folder)
    }));
    folders.extend(
        mail_drafts::Entity::find()
            .select_only()
            .expr_as(links("html_body"), "folder")
            .filter(mail_drafts::Column::DeletedAt.is_null())
            .filter(linking(Expr::col(mail_drafts::Column::HtmlBody)))
            .into_tuple::<String>()
            .all(conn)
            .await?,
    );
    folders.extend(
        mail_signatures::Entity::find()
            .select_only()
            .expr_as(links("content"), "folder")
            .filter(linking(Expr::col(mail_signatures::Column::Content)))
            .into_tuple::<String>()
            .all(conn)
            .await?,
    );
    folders.extend(
        mail_templates::Entity::find()
            .select_only()
            .expr_as(links("html_content"), "folder")
            .filter(linking(Expr::col(mail_templates::Column::HtmlContent)))
            .into_tuple::<String>()
            .all(conn)
            .await?,
    );
    Ok(folders)
}

/// Keys of `keys` a row that stays still points at: the attachment of
/// another message, or a file in WeldDrive or WeldFlow.
async fn still_referenced(
    db: &PgPool,
    keys: &[String],
    message_ids: &[String],
) -> Result<HashSet<String>, DbErr> {
    let conn = &orm(db);
    let mut found: Vec<Option<String>> = mail_attachments::Entity::find()
        .select_only()
        .column(mail_attachments::Column::StoragePath)
        .filter(mail_attachments::Column::StoragePath.is_in(keys))
        .filter(mail_attachments::Column::MessageId.is_not_in(message_ids))
        .into_tuple()
        .all(conn)
        .await?;
    let drive: Vec<(Option<String>, Option<String>)> = files::Entity::find()
        .select_only()
        .columns([files::Column::FileKey, files::Column::StoragePath])
        .filter(
            Condition::any()
                .add(files::Column::FileKey.is_in(keys))
                .add(files::Column::StoragePath.is_in(keys)),
        )
        .into_tuple()
        .all(conn)
        .await?;
    let projects: Vec<(Option<String>, Option<String>)> = project_files::Entity::find()
        .select_only()
        .columns([
            project_files::Column::FileKey,
            project_files::Column::StoragePath,
        ])
        .filter(
            Condition::any()
                .add(project_files::Column::FileKey.is_in(keys))
                .add(project_files::Column::StoragePath.is_in(keys)),
        )
        .into_tuple()
        .all(conn)
        .await?;
    found.extend(
        drive
            .into_iter()
            .chain(projects)
            .flat_map(|(key, path)| [key, path]),
    );
    Ok(found.into_iter().flatten().collect())
}

/// Whether `key` is a mail file of this workspace in a file bucket.
fn is_mail_file(refs: &[String], key: &str) -> bool {
    refs.iter().any(|reference| {
        ["mail", "mail-attachments"]
            .iter()
            .any(|folder| key.starts_with(&format!("workspaces/{reference}/{folder}/")))
    }) && !key.contains("..")
}

/// Whether `key` is of this workspace in the mail bucket (a quarantined
/// attachment).
fn is_quarantined(refs: &[String], key: &str) -> bool {
    refs.iter()
        .any(|reference| key.starts_with(&format!("mail/{reference}/")))
        && !key.contains("..")
}

/// The keys a message's raw copy may have.
fn raw_keys(refs: &[String], account_id: &str, message_id: &str) -> Vec<String> {
    refs.iter()
        .flat_map(|reference| {
            ["raw.eml.gz", "raw.eml"]
                .map(|name| format!("mail/{reference}/{account_id}/{message_id}/{name}"))
        })
        .collect()
}

/// A run over one workspace's mail.
struct Run<'a> {
    db: &'a PgPool,
    objects: &'a MailObjects,
    refs: &'a [String],
    options: PurgeOptions,
    kept: Kept,
    on_expired: OnExpired<'a>,
    /// Read when a batch first has a file something may link to.
    linked: Option<HashSet<String>>,
}

impl Run<'_> {
    /// The keys of the attachments of `message_ids` that may go.
    async fn attachment_keys(&mut self, message_ids: &[String]) -> Result<Vec<String>, DbErr> {
        let paths: Vec<Option<String>> = mail_attachments::Entity::find()
            .select_only()
            .column(mail_attachments::Column::StoragePath)
            .filter(mail_attachments::Column::MessageId.is_in(message_ids))
            .filter(mail_attachments::Column::StoragePath.is_not_null())
            .into_tuple()
            .all(&orm(self.db))
            .await?;
        let mut keys: Vec<String> = paths
            .into_iter()
            .flatten()
            .filter(|key| is_mail_file(self.refs, key) || is_quarantined(self.refs, key))
            .collect();
        keys.sort_unstable();
        keys.dedup();
        if keys.is_empty() {
            return Ok(keys);
        }
        if self.linked.is_none() && keys.iter().any(|key| link_folder(key).is_some()) {
            self.linked = Some(linked_folders(self.db).await?);
        }
        let referenced = still_referenced(self.db, &keys, message_ids).await?;
        keys.retain(|key| {
            let linked = link_folder(key).is_some_and(|folder| {
                self.linked
                    .as_ref()
                    .is_some_and(|linked| linked.contains(folder))
            });
            !linked && !referenced.contains(key)
        });
        Ok(keys)
    }

    /// The next batch after `cursor`: its objects, then its rows, so a
    /// failure in between finds them again. The last id, while there may be
    /// more.
    async fn batch(
        &mut self,
        cursor: &str,
        total: &mut MailPurged,
    ) -> Result<Option<String>, String> {
        use mail_messages::Column;
        let text = |error: DbErr| error.to_string();
        let window = self.options.window;
        let found: Vec<(String, String, bool)> = mail_messages::Entity::find()
            .select_only()
            .columns([Column::Id, Column::AccountId])
            .expr_as(Expr::col(Column::DeletedAt).is_not_null(), "deleted")
            .filter(
                Condition::any()
                    .add(deleted_in(window, &self.kept))
                    .add(in_trash_or_spam(window, &self.kept)),
            )
            .filter(Column::Id.gt(cursor))
            .order_by_asc(Column::Id)
            .limit(BATCH_SIZE)
            .into_tuple()
            .all(&orm(self.db))
            .await
            .map_err(text)?;
        let Some(last) = found.last().map(|row| row.0.clone()) else {
            return Ok(None);
        };
        let more = u64::try_from(found.len()).unwrap_or(0) == BATCH_SIZE;
        let live: Vec<String> = found
            .iter()
            .filter(|row| !row.2)
            .map(|row| row.0.clone())
            .collect();
        let mut messages = found;
        if self.options.mode == PurgeMode::Delete && !live.is_empty() {
            let expired = expire(self.db, &live, window, &self.kept)
                .await
                .map_err(text)?;
            let gone: HashSet<String> = expired.iter().map(|message| message.id.clone()).collect();
            messages.retain(|(id, _, deleted)| *deleted || gone.contains(id));
            total.expired += expired.len();
            (self.on_expired)(expired).await;
        } else {
            total.expired += live.len();
        }
        let ids: Vec<String> = messages.iter().map(|row| row.0.clone()).collect();
        if !ids.is_empty() {
            self.remove(&messages, &ids, total).await?;
        }
        total.messages += ids.len();
        Ok(more.then_some(last))
    }

    async fn remove(
        &mut self,
        messages: &[(String, String, bool)],
        ids: &[String],
        total: &mut MailPurged,
    ) -> Result<(), String> {
        let text = |error: DbErr| error.to_string();
        let keys = self.attachment_keys(ids).await.map_err(text)?;
        let (mut in_mail, in_files): (Vec<String>, Vec<String>) = keys
            .into_iter()
            .partition(|key| is_quarantined(self.refs, key));
        in_mail.extend(
            messages
                .iter()
                .flat_map(|(id, account_id, _)| raw_keys(self.refs, account_id, id)),
        );
        let mode = self.options.mode;
        let from_files = remove_objects(&self.objects.files, &in_files, mode).await?;
        let from_mail =
            remove_objects(std::slice::from_ref(&self.objects.mail), &in_mail, mode).await?;
        total.objects += from_files.objects + from_mail.objects;
        total.bytes += from_files.bytes + from_mail.bytes;
        if mode == PurgeMode::Count {
            return Ok(());
        }
        let conn = &orm(self.db);
        mail_attachments::Entity::delete_many()
            .filter(mail_attachments::Column::MessageId.is_in(ids))
            .exec(conn)
            .await
            .map_err(text)?;
        mail_messages::Entity::delete_many()
            .filter(mail_messages::Column::Id.is_in(ids))
            .filter(mail_messages::Column::DeletedAt.is_not_null())
            .exec(conn)
            .await
            .map_err(text)?;
        Ok(())
    }
}

/// Deletes the workspace's mail in the window for good, or counts it.
/// `refs`: the ids its keys may start with (`workspaces.id` and the org id
/// from before it).
pub async fn purge_mail(
    db: &PgPool,
    objects: &MailObjects,
    refs: &[String],
    options: PurgeOptions,
    on_expired: OnExpired<'_>,
) -> Result<MailPurged, String> {
    let kept = load_kept(db).await.map_err(|error| error.to_string())?;
    let mut run = Run {
        db,
        objects,
        refs,
        options,
        kept,
        on_expired,
        linked: None,
    };
    let mut total = MailPurged::default();
    let mut cursor = String::new();
    for _ in 0..options.max_batches {
        match run.batch(&cursor, &mut total).await? {
            Some(last) => cursor = last,
            None => break,
        }
    }
    Ok(total)
}

/// When the workspace's next mail is due; `None` when there is none.
pub async fn next_due_at(
    db: &PgPool,
    now: OffsetDateTime,
) -> Result<Option<OffsetDateTime>, DbErr> {
    use mail_messages::Column;
    let kept = load_kept(db).await?;
    let window = TrashWindow::upcoming();
    let mut next: Option<OffsetDateTime> = (!kept.held.is_empty()).then(|| now + RECHECK_HELD);
    for (column, condition) in [
        (Column::DeletedAt, deleted_in(window, &kept)),
        (Column::UpdatedAt, in_trash_or_spam(window, &kept)),
    ] {
        let earliest: Option<Option<PrimitiveDateTime>> = mail_messages::Entity::find()
            .select_only()
            .column_as(column.min(), "earliest")
            .filter(condition)
            .into_tuple()
            .one(&orm(db))
            .await?;
        if let Some(due) = earliest.flatten().map(due_at) {
            next = Some(next.map_or(due, |at| at.min(due)));
        }
    }
    Ok(next)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn the_choice_lives_beside_what_else_metadata_holds() {
        assert!(!keeps_trash(None));
        let kept = with_keep_trash(Some(&json!({ "source": "import" })), true);
        assert_eq!(kept, json!({ "source": "import", "keepTrash": true }));
        assert!(keeps_trash(Some(&kept)));
        let purged = with_keep_trash(Some(&kept), false);
        assert_eq!(purged, json!({ "source": "import" }));
        assert!(!keeps_trash(Some(&purged)));
        assert!(!keeps_trash(Some(&json!({ "keepTrash": "yes" }))));
    }

    #[test]
    fn only_this_workspaces_mail_files_are_its_to_delete() {
        let refs = ["ws_1".to_owned(), "org_1".to_owned()];
        for key in [
            "workspaces/ws_1/mail/attachments/msg_1/1_a.pdf",
            "workspaces/org_1/mail/uploads/u/a.pdf",
            "workspaces/ws_1/mail-attachments/mail-attachment/acc/1_x/a.pdf",
        ] {
            assert!(is_mail_file(&refs, key), "{key}");
        }
        for key in [
            "workspaces/ws_1/files/a.pdf",
            "workspaces/ws_10/mail/attachments/msg_1/1_a.pdf",
            "workspaces/ws_1/mail/../files/a.pdf",
            "mail/ws_1/acc/msg/raw.eml",
        ] {
            assert!(!is_mail_file(&refs, key), "{key}");
        }
        assert!(is_quarantined(&refs, "mail/ws_1/acc/msg/quarantine/1_a"));
        assert!(!is_quarantined(&refs, "mail/ws_2/acc/msg/quarantine/1_a"));
    }

    #[test]
    fn link_folders_leave_the_file_name_out() {
        assert_eq!(
            link_folder("workspaces/ws/mail/attachments/msg_1/1_my logo.png"),
            Some("/mail/attachments/msg_1/")
        );
        assert_eq!(
            link_folder("workspaces/ws/mail-attachments/mail-attachment/acc/12_ab/a b.png"),
            Some("/mail-attachments/mail-attachment/acc/12_ab/")
        );
        assert_eq!(link_folder("workspaces/ws/mail/uploads/u/a.png"), None);
    }

    #[test]
    fn the_term_starts_in_trash_and_spam() {
        assert!(starts_term("TRASH") && starts_term("trash") && starts_term("SPAM"));
        assert!(!starts_term("INBOX") && !starts_term("Archive"));
    }
}
