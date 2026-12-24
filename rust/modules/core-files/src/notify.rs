//! Telling a teammate that a file or folder was shared with them, when the
//! sharer asks for it (`notify` on `PUT /api/files/:id/shares/:userId` and
//! the folder route): an in-app notification and a push, in their language,
//! with the sharer's note as its body. The push goes to the WeldDrive apps
//! (category `welddrive`). Email waits for the notification
//! templates (see `weldsuite_notifications`).

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use weldsuite_db::orm;
use weldsuite_i18n::Locale;
use weldsuite_notifications::{NewNotification, create_and_deliver, notification_preview};
use weldsuite_schema::tenant::{user_preferences, workspace_members, workspace_settings};

use crate::drive::weld_module_url;
use crate::{Caller, CoreFilesState, encode_uri_component, text};

/// The longest title a notification row holds.
const MAX_TITLE: usize = 255;
/// How much of the sharer's note the notification shows.
const MAX_BODY: usize = 180;

/// What was shared, as the notification names and opens it.
pub(crate) struct Shared<'a> {
    pub(crate) folder: bool,
    pub(crate) id: &'a str,
    pub(crate) name: &'a str,
    /// The in-app path it opens at.
    pub(crate) path: String,
}

impl<'a> Shared<'a> {
    /// A file opens in its editor (a sheet, document, board or deck), else
    /// in Drive's preview, as "Copy link" does (`driveItemLink`).
    pub(crate) fn file(id: &'a str, row: &'a Value) -> Self {
        let path = if row["metadata"]["welddoc"] == Value::Bool(true) {
            format!("/documents/{}", encode_uri_component(id))
        } else {
            weld_module_url(&row["metadata"])
                .unwrap_or_else(|| format!("/welddrive?file={}", encode_uri_component(id)))
        };
        Self {
            folder: false,
            id,
            name: text(row, "fileName").unwrap_or_default(),
            path,
        }
    }

    pub(crate) fn folder(id: &'a str, row: &'a Value) -> Self {
        Self {
            folder: true,
            id,
            name: text(row, "name").unwrap_or_default(),
            path: format!("/welddrive?folderId={}", encode_uri_component(id)),
        }
    }
}

/// Notify `recipient` that `sharer` shared `item` with them. Never fails the
/// share: a failure is logged and the share stands.
pub(crate) async fn notify_shared(
    caller: &Caller,
    state: &CoreFilesState,
    recipient: &str,
    sharer: &str,
    item: &Shared<'_>,
    message: Option<&str>,
) {
    let (locale, sharer_name) = match lookups(caller, recipient, sharer).await {
        Ok(found) => found,
        Err(error) => {
            tracing::error!(%error, "[core-files] share notification failed");
            return;
        }
    };
    let title = share_title(locale, item.folder, sharer_name.as_deref(), item.name);
    let notification = NewNotification {
        // The realtime hub: the organization id, else `workspaces.id`.
        workspace_id: caller
            .clerk_org_id
            .clone()
            .unwrap_or_else(|| caller.workspace_id.clone()),
        clerk_org_id: caller.clerk_org_id.clone(),
        user_id: recipient.to_owned(),
        title: truncate(&title, MAX_TITLE),
        body: message
            .map(|note| notification_preview(note, MAX_BODY))
            .unwrap_or_default(),
        category: "welddrive".to_owned(),
        notification_type: "drive_share".to_owned(),
        entity_type: if item.folder { "folder" } else { "file" }.to_owned(),
        entity_id: item.id.to_owned(),
        action_url: item.path.clone(),
        severity: "info".to_owned(),
        actor_type: Some("user".to_owned()),
        actor_id: Some(sharer.to_owned()),
        // Notification emails are not sent yet: their templates are not ported.
        exclude_email: true,
        ..NewNotification::default()
    };
    if let Err(error) = create_and_deliver(&caller.db, &state.notifier, &notification).await {
        tracing::error!(%error, "[core-files] share notification failed");
    }
}

/// The recipient's language (theirs, else the workspace's) and the sharer's
/// name in the workspace.
async fn lookups(
    caller: &Caller,
    recipient: &str,
    sharer: &str,
) -> Result<(Locale, Option<String>), DbErr> {
    let db = orm(&caller.db);
    let preference: Option<String> = user_preferences::Entity::find()
        .select_only()
        .column(user_preferences::Column::Language)
        .filter(user_preferences::Column::UserId.eq(recipient))
        .into_tuple()
        .one(&db)
        .await?;
    let workspace: Option<Option<String>> = workspace_settings::Entity::find()
        .select_only()
        .column(workspace_settings::Column::Language)
        .into_tuple()
        .one(&db)
        .await?;
    let name: Option<Option<String>> = workspace_members::Entity::find()
        .select_only()
        .column(workspace_members::Column::Name)
        .filter(workspace_members::Column::UserId.eq(sharer))
        .into_tuple()
        .one(&db)
        .await?;
    let workspace = workspace.flatten();
    let locale = Locale::resolve([preference.as_deref(), workspace.as_deref()]);
    Ok((locale, name.flatten()))
}

/// `Ada shared "Q4 pricing" with you`, or the folder line.
fn share_title(locale: Locale, folder: bool, sharer: Option<&str>, name: &str) -> String {
    let template = weldsuite_i18n::t(
        locale,
        if folder {
            "drive.share.folder"
        } else {
            "drive.share.file"
        },
    );
    let someone = weldsuite_i18n::t(locale, "drive.share.someone");
    let sharer = sharer
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .unwrap_or(someone);
    weldsuite_i18n::fill(template, &[("sharer", sharer), ("name", name)])
}

/// At most `max` UTF-16 code units, as the column counts them.
fn truncate(text: &str, max: usize) -> String {
    let mut units = 0;
    text.chars()
        .take_while(|c| {
            units += c.len_utf16();
            units <= max
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn titles_read_in_the_recipients_language() {
        assert_eq!(
            share_title(Locale::default(), false, Some("Ada"), "Q4 pricing"),
            "Ada shared \"Q4 pricing\" with you"
        );
        assert_eq!(
            share_title(Locale::parse("nl").expect("nl"), true, None, "Finance"),
            "Iemand heeft de map \"Finance\" met je gedeeld"
        );
    }

    #[test]
    fn a_file_opens_in_its_editor_else_in_drive() {
        let sheet = json!({ "fileName": "Q4", "metadata": { "weldsheetId": "sht_1" } });
        assert_eq!(Shared::file("fil_1", &sheet).path, "/weldsheets/sht_1");
        let doc = json!({ "fileName": "Notes", "metadata": { "welddoc": true } });
        assert_eq!(Shared::file("fil_2", &doc).path, "/documents/fil_2");
        let pdf = json!({ "fileName": "a.pdf", "metadata": null });
        assert_eq!(Shared::file("fil_3", &pdf).path, "/welddrive?file=fil_3");
        let folder = json!({ "name": "Finance" });
        assert_eq!(
            Shared::folder("fld_1", &folder).path,
            "/welddrive?folderId=fld_1"
        );
    }

    #[test]
    fn long_titles_are_cut_at_the_column() {
        assert_eq!(truncate("abcdef", 4), "abcd");
        assert_eq!(truncate("a😀b", 2), "a");
    }
}
