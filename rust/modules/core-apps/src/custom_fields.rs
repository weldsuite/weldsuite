//! The custom fields an app declares in its manifest (`customFields`, ADR
//! APPS-013). They are created in the workspace when an admin installs the
//! app, or approves an update that declares more. A field the workspace has,
//! or had and deleted (its slug stays taken), is left as it is: an app adds
//! fields, it never changes or removes one.

use std::collections::HashSet;

use sea_orm::sea_query::OnConflict;
use sea_orm::{ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use weldsuite_apps_domain::schemas::{AppCustomField, app_custom_fields};
use weldsuite_catalogs::entity_events::CUSTOM_FIELD_CREATED;
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_kit::id::generate_id;
use weldsuite_schema::tenant::custom_field_definitions::{ActiveModel, Column, Entity};

use crate::CoreAppsState;
use crate::access::Caller;

/// Creating fields is a settings change: installing an app that adds some
/// needs this as well as `weldapps:manage`.
pub(crate) const FIELDS_PERMISSION: &str = "settings:manage";

/// The custom fields an app's live manifest declares.
pub(crate) fn declared(app: &Value) -> Vec<AppCustomField> {
    app_custom_fields(&app["manifest"])
}

/// The `(entityType, slug)` pairs a workspace's fields hold, deleted ones
/// included: the unique index keeps a deleted field's slug.
#[derive(Debug, Default)]
pub(crate) struct TakenSlugs(HashSet<(String, String)>);

impl TakenSlugs {
    /// The pairs among `declared` that the workspace already holds.
    pub(crate) async fn of(tenant: &PgPool, declared: &[AppCustomField]) -> Result<Self, DbErr> {
        if declared.is_empty() {
            return Ok(Self::default());
        }
        let distinct = |pick: fn(&AppCustomField) -> &str| -> Vec<String> {
            declared
                .iter()
                .map(|field| pick(field).to_owned())
                .collect::<HashSet<_>>()
                .into_iter()
                .collect()
        };
        let rows: Vec<(String, String)> = Entity::find()
            .select_only()
            .columns([Column::EntityType, Column::Slug])
            .filter(Column::TicketTypeId.is_null())
            .filter(Column::EntityType.is_in(distinct(|f| &f.entity_type)))
            .filter(Column::Slug.is_in(distinct(|f| &f.slug)))
            .into_tuple()
            .all(&orm(tenant))
            .await?;
        Ok(Self(rows.into_iter().collect()))
    }

    fn holds(&self, field: &AppCustomField) -> bool {
        self.0
            .iter()
            .any(|(entity_type, slug)| *entity_type == field.entity_type && *slug == field.slug)
    }

    /// The fields of `declared` the workspace doesn't have.
    pub(crate) fn missing(&self, declared: Vec<AppCustomField>) -> Vec<AppCustomField> {
        declared
            .into_iter()
            .filter(|field| !self.holds(field))
            .collect()
    }
}

/// An installed app's declared fields the workspace doesn't have yet, as the
/// store lists them (`pendingCustomFields`).
pub(crate) fn pending(app: &Value, taken: &TakenSlugs) -> Value {
    Value::Array(
        taken
            .missing(declared(app))
            .iter()
            .map(AppCustomField::to_json)
            .collect(),
    )
}

/// Create `fields` in the caller's workspace, each with a
/// `custom_field.created` event. Answers how many were created.
pub(crate) async fn create(
    state: &CoreAppsState,
    caller: &Caller,
    app_id: &str,
    fields: &[AppCustomField],
) -> Result<usize, DbErr> {
    let created = insert(&caller.db, fields).await?;
    for (id, field) in &created {
        let mut data = field.to_json();
        if let Value::Object(event) = &mut data {
            event.insert("id".to_owned(), Value::String(id.clone()));
            event.insert("appId".to_owned(), Value::String(app_id.to_owned()));
        }
        caller.publish(state, CUSTOM_FIELD_CREATED, id, &data);
    }
    Ok(created.len())
}

/// Insert `fields` into the tenant's definitions. A field whose slug was taken
/// in the meantime (another install of the same app) is skipped. Answers the
/// fields created, with their ids.
async fn insert<'a>(
    tenant: &PgPool,
    fields: &'a [AppCustomField],
) -> Result<Vec<(String, &'a AppCustomField)>, DbErr> {
    let db = orm(tenant);
    let mut created = Vec::new();
    for field in fields {
        let id = generate_id("cfld");
        let now = utc_now();
        let inserted = Entity::insert(ActiveModel {
            id: Set(id.clone()),
            entity_type: Set(field.entity_type.clone()),
            name: Set(field.name.clone()),
            slug: Set(field.slug.clone()),
            description: Set(field.description.clone()),
            field_type: Set(field.field_type.clone()),
            options: Set(field.options.clone()),
            required: Set(Some(field.required)),
            sort_order: Set(Some(field.sort_order)),
            group: Set(field.group.clone()),
            created_at: Set(now),
            updated_at: Set(now),
            ..Default::default()
        })
        .on_conflict(OnConflict::new().do_nothing().to_owned())
        .exec_without_returning(&db)
        .await?;
        if inserted > 0 {
            created.push((id, field));
        }
    }
    Ok(created)
}

#[cfg(test)]
mod tests {
    use sea_orm::sea_query::Expr;
    use serde_json::json;

    use super::*;

    /// The real tenant schema (`scripts/rust-test-db.ts`; CI's
    /// `Rust · checks (test)` sets it), or `None` to skip.
    fn tenant() -> Option<PgPool> {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
            return None;
        };
        Some(weldsuite_db::master_pool(&url, 2).expect("tenant pool"))
    }

    #[tokio::test]
    async fn installing_creates_the_missing_fields_once_and_never_brings_one_back() {
        let Some(tenant) = tenant() else { return };
        // The database is shared: slugs no other test or run uses.
        let run = generate_id("t")
            .to_lowercase()
            .replace(|c: char| !c.is_ascii_alphanumeric(), "_");
        let (height, plan) = (format!("height_{run}"), format!("plan_{run}"));
        let app = json!({ "manifest": { "customFields": [
            { "entityType": "person", "slug": height, "name": "Height (cm)", "fieldType": "number",
              "group": "WeldCoach", "sortOrder": 3 },
            { "entityType": "person", "slug": plan, "name": "Plan", "fieldType": "single_select",
              "options": [{ "label": "Monthly", "value": "monthly" }] },
        ]}});
        let declared = declared(&app);
        let missing = |declared: Vec<AppCustomField>| {
            let tenant = tenant.clone();
            async move {
                TakenSlugs::of(&tenant, &declared)
                    .await
                    .expect("taken slugs")
                    .missing(declared)
            }
        };

        let first = missing(declared.clone()).await;
        assert_eq!(first.len(), 2);
        let created = insert(&tenant, &first).await.expect("created");
        assert_eq!(created.len(), 2);
        let stored = Entity::find_by_id(created[0].0.clone())
            .one(&orm(&tenant))
            .await
            .expect("read")
            .expect("the field");
        assert_eq!(
            (stored.slug.as_str(), stored.group.as_deref()),
            (height.as_str(), Some("WeldCoach"))
        );
        assert_eq!((stored.sort_order, stored.required), (Some(3), Some(false)));

        // Installing again finds both, and a stray insert creates nothing.
        assert_eq!(
            missing(declared.clone()).await,
            Vec::<AppCustomField>::new()
        );
        let again = insert(&tenant, &first).await.expect("no duplicates");
        assert_eq!(again.len(), 0);

        // A field an admin deleted keeps its slug, so it is not created again.
        Entity::update_many()
            .col_expr(Column::DeletedAt, Expr::value(utc_now()))
            .filter(Column::Slug.eq(&height))
            .exec(&orm(&tenant))
            .await
            .expect("delete");
        assert_eq!(missing(declared).await, Vec::<AppCustomField>::new());

        Entity::delete_many()
            .filter(Column::Slug.is_in([height, plan]))
            .exec(&orm(&tenant))
            .await
            .expect("clean up");
    }

    fn field(entity_type: &str, slug: &str) -> Value {
        json!({ "entityType": entity_type, "slug": slug, "name": slug, "fieldType": "text" })
    }

    #[test]
    fn taken_slugs_leave_only_the_fields_the_workspace_lacks() {
        let app = json!({ "manifest": { "customFields": [
            field("person", "height_cm"),
            field("person", "weight_kg"),
            field("company", "height_cm"),
        ]}});
        let taken = TakenSlugs(HashSet::from([
            ("person".to_owned(), "height_cm".to_owned()),
            ("opportunity".to_owned(), "weight_kg".to_owned()),
        ]));
        let missing: Vec<String> = taken
            .missing(declared(&app))
            .iter()
            .map(AppCustomField::key)
            .collect();
        assert_eq!(missing, ["person.weight_kg", "company.height_cm"]);
        assert_eq!(pending(&app, &taken).as_array().map(Vec::len), Some(2));
        assert_eq!(pending(&json!({ "manifest": null }), &taken), json!([]));
    }
}
