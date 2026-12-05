//! `/api/brand-kit` (Rust only): the workspace's brand kit, the logos,
//! colours and fonts WeldSlides (and later other apps) use as a theme.
//!
//! There is one default kit per workspace, in `brand_kits`.
//!
//! | Route | Permission | |
//! |---|---|---|
//! | `GET /` | any member | the kit, or `null` when the workspace has none |
//! | `PUT /` | `settings:manage` | `brandKitSchema`: creates the default kit or replaces it |
//! | `DELETE /` | `settings:manage` | removes the kit (404 when there is none) |
//!
//! A change is recorded as `brand_kit.created`, `.updated` or `.deleted`.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, put};
use http::HeaderMap;
use sea_orm::{ActiveValue::Set, ColumnTrait, EntityTrait, QueryFilter, QueryOrder};
use serde_json::{Map, Value, json};
use time::PrimitiveDateTime;
use weldsuite_catalogs::entity_events::{BRAND_KIT_CREATED, BRAND_KIT_DELETED, BRAND_KIT_UPDATED};
use weldsuite_db::{orm, utc_now};
use weldsuite_events::iso_timestamp;
use weldsuite_kit::validation::{Issues, Presence, Text};
use weldsuite_kit::{ApiError, Data, NoContent, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::brand_kits;

use crate::{Caller, CorePlatformState, PlatformError, answer, validate};

/// Who may change the kit: workspace admins and owners.
pub(crate) const MANAGE: &str = "settings:manage";

/// The theme slots a colour may fill (`brandKitSchema`).
const COLOR_SLOTS: [&str; 12] = [
    "dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6",
    "hlink", "folHlink",
];
const LOGO_VARIANTS: [&str; 3] = ["light", "dark", "icon"];

pub(crate) fn router<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<CorePlatformState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route("/", get(read).route_layer(gate.require(["general:read"])))
        .route(
            "/",
            put(replace)
                .delete(remove)
                .route_layer(gate.require([MANAGE])),
        )
}

/// The kit as `BrandKit` in the API client.
fn view(row: &brand_kits::Model) -> Value {
    json!({
        "id": row.id,
        "name": row.name,
        "logos": row.logos,
        "colors": row.colors,
        "fonts": row.fonts,
        "isDefault": row.is_default,
        "updatedAt": iso_timestamp(row.updated_at.assume_utc()),
    })
}

fn event_data(row: &brand_kits::Model) -> Value {
    json!({ "id": row.id, "name": row.name })
}

/// The workspace's default kit.
async fn default_kit(caller: &Caller) -> Result<Option<brand_kits::Model>, sea_orm::DbErr> {
    brand_kits::Entity::find()
        .filter(brand_kits::Column::IsDefault.eq(true))
        .order_by_desc(brand_kits::Column::UpdatedAt)
        .one(&orm(&caller.db))
        .await
}

// ── GET / ───────────────────────────────────────────────────────────────────

async fn read(caller: Caller) -> Response {
    answer(
        async {
            let kit = default_kit(&caller).await?;
            Ok(Data(kit.as_ref().map(view)).into_response())
        }
        .await,
    )
}

// ── PUT / ───────────────────────────────────────────────────────────────────

/// A brand kit's fields as validated, trimmed and without unknown keys.
struct KitInput {
    name: String,
    logos: Vec<Value>,
    colors: Map<String, Value>,
    fonts: Value,
}

fn is_hex_colour(text: &str) -> bool {
    text.len() == 6 && text.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn read_kit(issues: &mut Issues, body: &Map<String, Value>) -> KitInput {
    let name = issues
        .text_with(
            body,
            "name",
            Presence::Required,
            Text::trimmed(Some(1), Some(200)),
        )
        .into_option()
        .unwrap_or_default();
    let logos = issues
        .list(
            body,
            "logos",
            Presence::Required,
            None,
            Some(6),
            |issues, item| {
                let fields = issues.object(item)?;
                let file_id = issues.text(fields, "fileId", Presence::Required, Some(1), Some(255));
                let variant = issues.choice(fields, "variant", Presence::Required, &LOGO_VARIANTS);
                Some(json!({ "fileId": file_id.into_option(), "variant": variant.into_option() }))
            },
        )
        .into_option()
        .unwrap_or_default();
    let colors = issues
        .nested(body, "colors", Presence::Required, |issues, fields| {
            let mut colors = Map::new();
            for key in fields.keys() {
                if !COLOR_SLOTS.contains(&key.as_str()) {
                    issues.custom(key, "Unknown colour slot");
                    continue;
                }
                let colour = issues.pattern(
                    fields,
                    key,
                    Presence::Required,
                    None,
                    None,
                    is_hex_colour,
                    "Invalid",
                );
                if let Some(colour) = colour.into_option() {
                    colors.insert(key.clone(), Value::String(colour));
                }
            }
            colors
        })
        .into_option()
        .unwrap_or_default();
    let fonts = issues
        .nested(body, "fonts", Presence::Required, |issues, fields| {
            let heading = issues.text_with(
                fields,
                "heading",
                Presence::Required,
                Text::trimmed(Some(1), Some(100)),
            );
            let body_font = issues.text_with(
                fields,
                "body",
                Presence::Required,
                Text::trimmed(Some(1), Some(100)),
            );
            let files = issues.list(
                fields,
                "files",
                Presence::Optional,
                None,
                Some(20),
                |issues, item| {
                    let fields = issues.object(item)?;
                    let family =
                        issues.text(fields, "family", Presence::Required, Some(1), Some(100));
                    let file_id =
                        issues.text(fields, "fileId", Presence::Required, Some(1), Some(255));
                    Some(json!({ "family": family.into_option(), "fileId": file_id.into_option() }))
                },
            );
            let mut fonts =
                json!({ "heading": heading.into_option(), "body": body_font.into_option() });
            if let Some(files) = files.into_option() {
                fonts["files"] = Value::Array(files);
            }
            fonts
        })
        .into_option()
        .unwrap_or_default();
    KitInput {
        name,
        logos,
        colors,
        fonts,
    }
}

async fn replace(
    State(state): State<CorePlatformState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let input = validate(&headers, &body, read_kit)?;
            let now: PrimitiveDateTime = utc_now();
            let db = orm(&caller.db);
            let (row, created) = if let Some(existing) = default_kit(&caller).await? {
                let mut kit: brand_kits::ActiveModel = existing.into();
                kit.name = Set(input.name);
                kit.logos = Set(Value::Array(input.logos));
                kit.colors = Set(Value::Object(input.colors));
                kit.fonts = Set(input.fonts);
                kit.updated_by_id = Set(Some(caller.user_id.clone()));
                kit.updated_at = Set(now);
                (brand_kits::Entity::update(kit).exec(&db).await?, false)
            } else {
                let kit = brand_kits::ActiveModel {
                    id: Set(generate_id("brk")),
                    created_at: Set(now),
                    updated_at: Set(now),
                    name: Set(input.name),
                    logos: Set(Value::Array(input.logos)),
                    colors: Set(Value::Object(input.colors)),
                    fonts: Set(input.fonts),
                    is_default: Set(true),
                    updated_by_id: Set(Some(caller.user_id.clone())),
                };
                (
                    brand_kits::Entity::insert(kit)
                        .exec_with_returning(&db)
                        .await?,
                    true,
                )
            };
            let event = if created {
                BRAND_KIT_CREATED
            } else {
                BRAND_KIT_UPDATED
            };
            caller.publish(&state, event, &row.id, &event_data(&row));
            Ok(Data(view(&row)).into_response())
        }
        .await,
    )
}

// ── DELETE / ────────────────────────────────────────────────────────────────

async fn remove(State(state): State<CorePlatformState>, caller: Caller) -> Response {
    answer(
        async {
            let Some(kit) = default_kit(&caller).await? else {
                return Err(PlatformError::api(ApiError::not_found("Brand kit", None)));
            };
            brand_kits::Entity::delete_by_id(kit.id.clone())
                .exec(&orm(&caller.db))
                .await?;
            caller.publish(&state, BRAND_KIT_DELETED, &kit.id, &event_data(&kit));
            Ok(NoContent.into_response())
        }
        .await,
    )
}
