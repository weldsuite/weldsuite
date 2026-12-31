//! The one way the assistant changes a page or writes a new one: the page as
//! it was is kept as a version, the live room starts over from the new text,
//! the change is in the Done list with what taking it back needs, and the
//! page's event is published.

use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use weldsuite_catalogs::entity_events::{
    KNOWLEDGE_PAGE_CREATED, KNOWLEDGE_PAGE_DELETED, KNOWLEDGE_PAGE_UPDATED,
};
use weldsuite_core_domain::app_assistant::{self, Did};
use weldsuite_db::{OrmConn, orm};
use weldsuite_kit::generate_id;
use weldsuite_know_domain::content::{add_line, from_markdown, lines, remove_line, replace_line};
use weldsuite_know_domain::pages::{CreatePageInput, blocks_to_text, create_knowledge_page};
use weldsuite_schema::tenant::{knowledge_page_versions as versions, knowledge_pages as pages};

use super::{APP, Ctx};
use crate::access::text;
use crate::pages::load_writable_page;
use crate::{KnowState, Refusal, now};

/// The label of the version kept from before a change.
const VERSION_LABEL: &str = "WeldAgent";

/// One line of a page: `before` becomes `after`. Without `before` the line is
/// added; without `after` it is taken out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Edit {
    pub(super) page_id: String,
    /// The page's title, for the reader.
    #[serde(default)]
    pub(super) title: String,
    #[serde(default)]
    pub(super) before: Option<String>,
    #[serde(default)]
    pub(super) after: Option<String>,
}

impl Edit {
    fn reversed(&self) -> Self {
        Self {
            before: self.after.clone(),
            after: self.before.clone(),
            ..self.clone()
        }
    }

    /// False when the page no longer says `before`.
    fn apply(&self, blocks: &mut Value) -> bool {
        match (self.before.as_deref(), self.after.as_deref()) {
            (Some(before), Some(after)) => replace_line(blocks, before, after),
            (Some(before), None) => remove_line(blocks, before),
            (None, Some(after)) => {
                add_line(blocks, after);
                true
            }
            (None, None) => true,
        }
    }
}

/// Whether the page still says what the edit starts from.
pub(super) fn still_fits(edit: &Edit, page: &pages::Model) -> bool {
    edit.before.as_deref().is_none_or(|before| {
        lines(page.content_json.as_ref().unwrap_or(&Value::Null))
            .iter()
            .any(|line| line == before.trim())
    })
}

/// Why something was done, as a code of the Done list, with what its sentence
/// names.
pub(super) struct Reason<'a> {
    pub(super) what: &'a str,
    pub(super) why: &'a str,
    pub(super) from: Option<&'a str>,
}

const CHANGED_SINCE: &str = "The page has changed since. Open it to see what it says now.";

struct Failure(Refusal);

impl From<sqlx::Error> for Failure {
    fn from(error: sqlx::Error) -> Self {
        Self(weldsuite_db::orm_error(error).into())
    }
}

impl From<sea_orm::DbErr> for Failure {
    fn from(error: sea_orm::DbErr) -> Self {
        Self(error.into())
    }
}

/// A page with its new blocks.
struct Changed {
    page: Value,
    blocks: Value,
    edits: Vec<Edit>,
}

async fn prepare(ctx: &Ctx, edits: &[Edit]) -> Result<Vec<Changed>, Refusal> {
    let mut changed: Vec<Changed> = Vec::new();
    for edit in edits {
        let known = changed
            .iter()
            .position(|other| text(&other.page, "id") == edit.page_id);
        let index = if let Some(index) = known {
            index
        } else {
            let page = load_writable_page(ctx.db(), &edit.page_id, ctx.user()).await?;
            if page["isLocked"] == true {
                return Err(Refusal::conflict("Page is locked"));
            }
            let blocks = page["contentJson"].clone();
            changed.push(Changed {
                page,
                blocks,
                edits: Vec::new(),
            });
            changed.len() - 1
        };
        let entry = &mut changed[index];
        if !edit.apply(&mut entry.blocks) {
            return Err(Refusal::conflict(CHANGED_SINCE));
        }
        let mut edit = edit.clone();
        text(&entry.page, "title").clone_into(&mut edit.title);
        entry.edits.push(edit);
    }
    Ok(changed)
}

/// A changed page as its transaction writes it.
struct Stored {
    id: String,
    before: Value,
    after: Value,
    /// The Done row: what, why, its params and what undoing needs.
    did: Option<(String, String, Value, Value)>,
}

impl Stored {
    fn of(entry: &Changed, reason: Option<&Reason<'_>>) -> Self {
        let did = reason.map(|reason| {
            let first = &entry.edits[0];
            let undo: Vec<Edit> = entry.edits.iter().rev().map(Edit::reversed).collect();
            (
                reason.what.to_owned(),
                reason.why.to_owned(),
                json!({
                    "title": entry.page["title"],
                    "before": first.before,
                    "after": first.after,
                    "count": entry.edits.len(),
                    "from": reason.from,
                }),
                json!({ "edits": undo }),
            )
        });
        Self {
            id: text(&entry.page, "id").to_owned(),
            before: entry.page["contentJson"].clone(),
            after: entry.blocks.clone(),
            did,
        }
    }

    /// The id of its Done row.
    async fn store(self, db: &OrmConn<'_>, user: &str) -> Result<Option<String>, Failure> {
        // Only over the text that was read: somebody may be typing.
        let stored = pages::Entity::update_many()
            .col_expr(
                pages::Column::ContentText,
                Expr::value(blocks_to_text(&self.after)),
            )
            .col_expr(pages::Column::ContentJson, Expr::value(self.after))
            .col_expr(pages::Column::LastEditedBy, Expr::value(user))
            .col_expr(pages::Column::UpdatedAt, Expr::value(now()))
            .filter(pages::Column::Id.eq(&self.id))
            .filter(Expr::cust_with_values(
                "coalesce(content_json, 'null'::jsonb) = $1::jsonb",
                [self.before.clone()],
            ))
            .exec(db)
            .await?;
        if stored.rows_affected == 0 {
            return Err(Failure(Refusal::conflict(CHANGED_SINCE)));
        }
        versions::Entity::insert(versions::ActiveModel {
            id: Set(generate_id("kver")),
            page_id: Set(self.id.clone()),
            content: Set(if self.before.is_null() {
                json!([])
            } else {
                self.before
            }),
            label: Set(Some(VERSION_LABEL.to_owned())),
            created_by_id: Set(Some(user.to_owned())),
            created_at: Set(now()),
        })
        .exec_without_returning(db)
        .await?;
        let Some((what, why, params, undo)) = self.did else {
            return Ok(None);
        };
        let did = Did {
            app: APP,
            what: &what,
            why: &why,
            params,
            entity_type: "knowledge_page",
            entity_id: &self.id,
            undo: Some(undo),
        };
        Ok(Some(app_assistant::record(db, did).await?))
    }
}

/// Stores the changed pages, all or none of them; with a `reason` the change
/// is on the Done list. The ids of its rows there.
async fn store(
    state: &KnowState,
    ctx: &Ctx,
    changed: Vec<Changed>,
    reason: Option<&Reason<'_>>,
) -> Result<Vec<String>, Refusal> {
    let rows: Vec<Stored> = changed
        .iter()
        .map(|entry| Stored::of(entry, reason))
        .collect();
    let user = ctx.user().to_owned();
    let done = weldsuite_db::atomically_with(ctx.db(), move |conn| {
        Box::pin(async move {
            let db = OrmConn::new(conn);
            let mut done = Vec::new();
            for row in rows {
                done.extend(row.store(&db, &user).await?);
            }
            Ok::<_, Failure>(done)
        })
    })
    .await
    .map_err(|failure| failure.0)?;
    for entry in &changed {
        let id = text(&entry.page, "id");
        crate::live::reset(state, &ctx.caller, id).await;
        ctx.caller.publish(
            state,
            KNOWLEDGE_PAGE_UPDATED,
            id,
            &json!({ "id": id, "spaceId": entry.page["spaceId"], "title": entry.page["title"] }),
        );
    }
    Ok(done)
}

/// Changes the lines, on pages the caller may write.
pub(super) async fn change(
    state: &KnowState,
    ctx: &Ctx,
    edits: &[Edit],
    reason: &Reason<'_>,
) -> Result<Vec<String>, Refusal> {
    let changed = prepare(ctx, edits).await?;
    store(state, ctx, changed, Some(reason)).await
}

/// Puts lines back the way they were.
pub(super) async fn put_back(state: &KnowState, ctx: &Ctx, edits: &[Edit]) -> Result<(), Refusal> {
    let changed = prepare(ctx, edits).await?;
    store(state, ctx, changed, None).await?;
    Ok(())
}

/// A page that isn't there yet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct NewPage {
    pub(super) title: String,
    pub(super) space_id: String,
    /// Plain Markdown.
    pub(super) body: String,
}

/// Writes it in a teamspace the caller may write in: its id and the Done
/// row's.
pub(super) async fn create(
    state: &KnowState,
    ctx: &Ctx,
    page: &NewPage,
    reason: &Reason<'_>,
) -> Result<(String, String), Refusal> {
    let content = from_markdown(&page.body);
    let input = CreatePageInput {
        space_id: &page.space_id,
        title: &page.title,
        content_json: &content,
        can_manage_all: false,
    };
    let row = create_knowledge_page(ctx.db(), ctx.user(), &input).await?;
    let id = text(&row, "id").to_owned();
    let did = Did {
        app: APP,
        what: reason.what,
        why: reason.why,
        params: json!({ "title": page.title, "from": reason.from }),
        entity_type: "knowledge_page",
        entity_id: &id,
        undo: Some(json!({ "created": id })),
    };
    let done = app_assistant::record(&orm(ctx.db()), did).await?;
    ctx.caller.publish(
        state,
        KNOWLEDGE_PAGE_CREATED,
        &id,
        &json!({ "id": id, "spaceId": page.space_id, "parentId": null, "title": page.title }),
    );
    Ok((id, done))
}

/// Puts a page the assistant wrote in the trash, where it can be restored.
pub(super) async fn discard(state: &KnowState, ctx: &Ctx, id: &str) -> Result<(), Refusal> {
    let page = load_writable_page(ctx.db(), id, ctx.user()).await?;
    // Pages somebody put under it would go with it.
    let under = pages::Entity::find()
        .filter(pages::Column::ParentId.eq(id))
        .filter(pages::Column::DeletedAt.is_null())
        .one(&orm(ctx.db()))
        .await?;
    if under.is_some() {
        return Err(Refusal::conflict(CHANGED_SINCE));
    }
    let at = now();
    pages::Entity::update_many()
        .col_expr(pages::Column::DeletedAt, Expr::value(at))
        .col_expr(pages::Column::UpdatedAt, Expr::value(at))
        .filter(pages::Column::Id.eq(id))
        .exec(&orm(ctx.db()))
        .await?;
    ctx.caller.publish(
        state,
        KNOWLEDGE_PAGE_DELETED,
        id,
        &json!({ "id": id, "spaceId": page["spaceId"] }),
    );
    Ok(())
}
