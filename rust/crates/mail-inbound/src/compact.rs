//! `weldsuite admin storage raw-mail`: the raw copies from before
//! [`crate::store`] kept them small. They are whole messages
//! (`…/<message>/raw.eml`), with every attachment in them a second time; each
//! is written again as new mail is (`raw.eml.gz`) and the old one deleted.
//!
//! An attachment is cut out only when the object its row names holds the
//! same bytes: this reads both. One that doesn't (never stored, deleted,
//! infected) stays in the copy.

use std::sync::Arc;

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use weldsuite_core_domain::retention::PurgeMode;
use weldsuite_db::{PgPool, orm};
use weldsuite_ports::{DynFileStore, PutOptions};
use weldsuite_schema::tenant::mail_attachments;

use crate::mime;

/// What a run did, or would.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Compacted {
    /// Raw copies written again.
    pub copies: usize,
    /// Attachments cut out of them.
    pub attachments: usize,
    pub bytes_before: u64,
    pub bytes_after: u64,
    /// Copies left as they were: something could not be read or written.
    pub failed: usize,
}

/// The message a raw copy is of: `mail/<ref>/<account>/<message>/raw.eml`.
fn message_of(key: &str) -> Option<&str> {
    let (folder, name) = key.rsplit_once('/')?;
    (name == "raw.eml").then(|| folder.rsplit('/').next())?
}

/// The bytes of every object the message's attachment rows name.
async fn stored_attachments(
    db: &PgPool,
    mail: &dyn DynFileStore,
    files: &[Arc<dyn DynFileStore>],
    message_id: &str,
) -> Result<Vec<Vec<u8>>, String> {
    let keys: Vec<Option<String>> = mail_attachments::Entity::find()
        .select_only()
        .column(mail_attachments::Column::StoragePath)
        .filter(mail_attachments::Column::MessageId.eq(message_id))
        .filter(mail_attachments::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(db))
        .await
        .map_err(|error| error.to_string())?;
    let mut stored = Vec::new();
    for key in keys.into_iter().flatten().filter(|key| !key.is_empty()) {
        let stores = files
            .iter()
            .map(|store| -> &dyn DynFileStore { store.as_ref() })
            .chain([mail]);
        for store in stores {
            let object = store
                .get_boxed(&key)
                .await
                .map_err(|error| error.to_string())?;
            if let Some(object) = object {
                stored.push(object.bytes);
                break;
            }
        }
    }
    Ok(stored)
}

async fn compact_one(
    db: &PgPool,
    mail: &dyn DynFileStore,
    files: &[Arc<dyn DynFileStore>],
    key: &str,
    message_id: &str,
    mode: PurgeMode,
    total: &mut Compacted,
) -> Result<(), String> {
    let Some(raw) = mail
        .get_boxed(key)
        .await
        .map_err(|error| error.to_string())?
    else {
        return Ok(());
    };
    let raw = raw.bytes;
    let mut cut = Vec::new();
    if let Ok(email) = mime::parse(&raw)
        && !email.attachments.is_empty()
    {
        let stored = stored_attachments(db, mail, files, message_id).await?;
        cut = email
            .attachments
            .iter()
            .map(|attachment| stored.contains(&attachment.content))
            .collect();
    }
    let settled = |index: usize| cut.get(index).copied().unwrap_or(false);
    let copy = crate::store::compressed(&raw, settled).map_err(|error| error.to_string())?;
    let size = copy.len() as u64;
    if mode == PurgeMode::Delete {
        let next = format!("{key}.gz");
        mail.put_boxed(&next, copy, &PutOptions::content_type("application/gzip"))
            .await
            .map_err(|error| error.to_string())?;
        // The old copy goes only once the new one is there, whole.
        let written = mail
            .head_boxed(&next)
            .await
            .map_err(|error| error.to_string())?;
        if written.is_none_or(|object| object.size != size) {
            return Err(format!("{next} was not written whole"));
        }
        mail.delete_boxed(key)
            .await
            .map_err(|error| error.to_string())?;
    }
    total.copies += 1;
    total.attachments += cut.iter().filter(|cut| **cut).count();
    total.bytes_before += raw.len() as u64;
    total.bytes_after += size;
    Ok(())
}

/// Every old raw copy under `mail/<ref>/` for the workspace's `refs`,
/// written again small, or only measured. One that fails is logged and left.
pub async fn compact_raw_copies(
    db: &PgPool,
    mail: &dyn DynFileStore,
    files: &[Arc<dyn DynFileStore>],
    refs: &[String],
    mode: PurgeMode,
) -> Result<Compacted, String> {
    let mut total = Compacted::default();
    for reference in refs {
        let prefix = format!("mail/{reference}/");
        let listed = mail
            .list_boxed(&prefix)
            .await
            .map_err(|error| error.to_string())?;
        for object in listed {
            let key = object.key;
            let Some(message_id) = message_of(&key).filter(|_| key.starts_with(&prefix)) else {
                continue;
            };
            if let Err(error) =
                compact_one(db, mail, files, &key, message_id, mode, &mut total).await
            {
                tracing::warn!(error, key, "raw mail: left as it was");
                total.failed += 1;
            }
        }
    }
    Ok(total)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_whole_raw_copies_are_looked_at() {
        assert_eq!(message_of("mail/ws/acc/msg_1/raw.eml"), Some("msg_1"));
        assert_eq!(message_of("mail/ws/acc/msg_1/raw.eml.gz"), None);
        assert_eq!(message_of("mail/ws/acc/msg_1/quarantine/1_raw.eml"), None);
        assert_eq!(message_of("raw.eml"), None);
    }
}
