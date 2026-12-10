//! The passkeys WeldPass keeps on logins (ADR PASS-013): their rows in
//! `weldpass_passkeys`, and what keeps them with their login (moved with it,
//! deleted with it, counted in the item lists). The private key is the PKCS#8
//! document sealed under the vault's key; no answer here carries it.

use std::collections::{HashMap, HashSet};

use sea_orm::sea_query::{Expr, NullOrdering};
use sea_orm::{
    ColumnTrait, EntityTrait, FromQueryResult, JoinType, Order, QueryFilter, QueryOrder,
    QuerySelect, RelationDef, Select, Set,
};
use serde::Serialize;
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_db::{OrmConn, PgPool, atomically_with, orm};
use weldsuite_schema::tenant::{weldpass_items as items, weldpass_passkeys as passkeys};

use crate::envelope::{Key, PasskeyLocation, open_passkey_key, seal_passkey_key};
use crate::{PassError, PassResult, now, row_json};

use passkeys::Column as P;

/// What `GET /passkeys/match` offers at most.
const MATCH_LIMIT: u64 = 50;

/// A passkey as every answer carries it (`WeldPassPasskey`): never its key.
#[derive(Debug, Clone, FromQueryResult, Serialize)]
#[serde(rename_all = "camelCase")]
struct PasskeyRow {
    id: String,
    vault_id: String,
    item_id: String,
    credential_id: String,
    rp_id: String,
    user_name: String,
    user_display_name: Option<String>,
    #[serde(with = "weldsuite_schema::js::timestamptz")]
    created_at: OffsetDateTime,
    #[serde(with = "weldsuite_schema::js::timestamptz::option")]
    last_used_at: Option<OffsetDateTime>,
}

impl PasskeyRow {
    fn select() -> Select<passkeys::Entity> {
        passkeys::Entity::find().select_only().columns([
            P::Id,
            P::VaultId,
            P::ItemId,
            P::CredentialId,
            P::RpId,
            P::UserName,
            P::UserDisplayName,
            P::CreatedAt,
            P::LastUsedAt,
        ])
    }
}

impl From<passkeys::Model> for PasskeyRow {
    fn from(row: passkeys::Model) -> Self {
        Self {
            id: row.id,
            vault_id: row.vault_id,
            item_id: row.item_id,
            credential_id: row.credential_id,
            rp_id: row.rp_id,
            user_name: row.user_name,
            user_display_name: row.user_display_name,
            created_at: row.created_at,
            last_used_at: row.last_used_at,
        }
    }
}

/// A passkey with the title of its login (`WeldPassPasskeyMatch`).
#[derive(Debug, Clone, FromQueryResult, Serialize)]
#[serde(rename_all = "camelCase")]
struct MatchRow {
    #[sea_orm(nested)]
    #[serde(flatten)]
    passkey: PasskeyRow,
    item_title: String,
}

/// `inner join weldpass_items on item_id`: a passkey of a deleted login is
/// not offered.
fn login() -> RelationDef {
    passkeys::Entity::belongs_to(items::Entity)
        .from(P::ItemId)
        .to(items::Column::Id)
        .into()
}

/// One passkey's JSON, as an answer carries it.
pub(crate) fn passkey_json(row: passkeys::Model) -> Value {
    row_json(&PasskeyRow::from(row))
}

/// A login's passkeys, oldest first.
pub(crate) async fn for_item(db: &PgPool, item_id: &str) -> PassResult<Vec<Value>> {
    let rows = PasskeyRow::select()
        .filter(P::ItemId.eq(item_id))
        .order_by_asc(P::CreatedAt)
        .order_by_asc(P::Id)
        .into_model::<PasskeyRow>()
        .all(&orm(db))
        .await?;
    Ok(rows.iter().map(row_json).collect())
}

/// The passkeys of these logins by login id (a device sync's items).
pub(crate) async fn for_items(
    db: &PgPool,
    item_ids: &[String],
) -> PassResult<HashMap<String, Vec<Value>>> {
    let mut by_item: HashMap<String, Vec<Value>> = HashMap::new();
    if item_ids.is_empty() {
        return Ok(by_item);
    }
    for chunk in item_ids.chunks(1000) {
        let rows = PasskeyRow::select()
            .filter(P::ItemId.is_in(chunk.iter().map(String::as_str)))
            .order_by_asc(P::CreatedAt)
            .order_by_asc(P::Id)
            .into_model::<PasskeyRow>()
            .all(&orm(db))
            .await?;
        for row in rows {
            by_item
                .entry(row.item_id.clone())
                .or_default()
                .push(row_json(&row));
        }
    }
    Ok(by_item)
}

/// `hasPasskey` on each item (a JSON object with an `id`): an item list's
/// rows.
pub(crate) async fn mark_has_passkey(db: &PgPool, rows: &mut [Value]) -> PassResult<()> {
    let ids: Vec<String> = rows
        .iter()
        .filter_map(|row| row["id"].as_str().map(str::to_owned))
        .collect();
    let mut with: HashSet<String> = HashSet::new();
    for chunk in ids.chunks(1000) {
        let found: Vec<String> = passkeys::Entity::find()
            .select_only()
            .column(P::ItemId)
            .distinct()
            .filter(P::ItemId.is_in(chunk.iter().map(String::as_str)))
            .into_tuple()
            .all(&orm(db))
            .await?;
        with.extend(found);
    }
    for row in rows {
        let has = row["id"].as_str().is_some_and(|id| with.contains(id));
        row["hasPasskey"] = Value::Bool(has);
    }
    Ok(())
}

/// [`mark_has_passkey`] on one item.
pub(crate) async fn mark_one(db: &PgPool, item: Value) -> PassResult<Value> {
    let mut rows = [item];
    mark_has_passkey(db, &mut rows).await?;
    let [item] = rows;
    Ok(item)
}

/// `GET /passkeys/match`: the passkeys whose RP id is one of `hosts`, on live
/// logins in `vault_ids`; the ones used last first, at most 50.
pub(crate) async fn matching(
    db: &PgPool,
    workspace_id: &str,
    vault_ids: &[String],
    hosts: &[String],
) -> PassResult<Vec<Value>> {
    if vault_ids.is_empty() || hosts.is_empty() {
        return Ok(Vec::new());
    }
    let rows = PasskeyRow::select()
        .column_as(items::Column::Title, "item_title")
        .join(JoinType::InnerJoin, login())
        .filter(P::WorkspaceId.eq(workspace_id))
        .filter(P::VaultId.is_in(vault_ids.iter().map(String::as_str)))
        .filter(P::RpId.is_in(hosts.iter().map(String::as_str)))
        .filter(items::Column::DeletedAt.is_null())
        .order_by_with_nulls(P::LastUsedAt, Order::Desc, NullOrdering::Last)
        .order_by_desc(P::CreatedAt)
        .limit(MATCH_LIMIT)
        .into_model::<MatchRow>()
        .all(&orm(db))
        .await?;
    Ok(rows.iter().map(row_json).collect())
}

/// Whether any of these credential ids is a passkey in a vault the caller
/// can read (`excludeCredentialIds`).
pub(crate) async fn any_exists(
    db: &PgPool,
    workspace_id: &str,
    vault_ids: &[String],
    credential_ids: &[String],
) -> PassResult<bool> {
    if vault_ids.is_empty() || credential_ids.is_empty() {
        return Ok(false);
    }
    let found: Option<String> = passkeys::Entity::find()
        .select_only()
        .column(P::Id)
        .filter(P::WorkspaceId.eq(workspace_id))
        .filter(P::VaultId.is_in(vault_ids.iter().map(String::as_str)))
        .filter(P::CredentialId.is_in(credential_ids.iter().map(String::as_str)))
        .limit(1)
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(found.is_some())
}

/// A passkey to keep.
pub(crate) struct NewPasskey<'a> {
    pub(crate) id: &'a str,
    pub(crate) workspace_id: &'a str,
    pub(crate) vault_id: &'a str,
    pub(crate) item_id: &'a str,
    pub(crate) credential_id: &'a str,
    pub(crate) rp_id: &'a str,
    pub(crate) user_handle: &'a str,
    pub(crate) user_name: &'a str,
    pub(crate) user_display_name: Option<&'a str>,
    pub(crate) algorithm: i32,
    /// Sealed in three layers under the vault's key ([`seal_passkey_key`]).
    pub(crate) private_key: &'a str,
    pub(crate) created_by: &'a str,
}

/// The row, and the login's `updated_at` touched so a device's sync sends
/// the login again with its new passkey (not a new version of the login).
pub(crate) async fn insert(db: &PgPool, new: &NewPasskey<'_>) -> PassResult<Value> {
    let at = now();
    let row = passkeys::ActiveModel {
        id: Set(new.id.to_owned()),
        workspace_id: Set(new.workspace_id.to_owned()),
        vault_id: Set(new.vault_id.to_owned()),
        item_id: Set(new.item_id.to_owned()),
        credential_id: Set(new.credential_id.to_owned()),
        rp_id: Set(new.rp_id.to_owned()),
        user_handle: Set(new.user_handle.to_owned()),
        user_name: Set(new.user_name.to_owned()),
        user_display_name: Set(new.user_display_name.map(str::to_owned)),
        algorithm: Set(new.algorithm),
        private_key: Set(new.private_key.to_owned()),
        created_by: Set(Some(new.created_by.to_owned())),
        created_at: Set(at),
        last_used_at: Set(None),
    };
    let item_id = new.item_id.to_owned();
    let saved = atomically_with(db, move |conn| {
        Box::pin(async move {
            let tx = OrmConn::new(conn);
            let saved = passkeys::Entity::insert(row)
                .exec_with_returning(&tx)
                .await?;
            touch_item(&tx, &item_id, at).await?;
            Ok::<_, PassError>(saved)
        })
    })
    .await?;
    Ok(passkey_json(saved))
}

async fn touch_item(
    db: &impl sea_orm::ConnectionTrait,
    item_id: &str,
    at: OffsetDateTime,
) -> Result<(), sea_orm::DbErr> {
    items::Entity::update_many()
        .col_expr(items::Column::UpdatedAt, Expr::value(at))
        .filter(items::Column::Id.eq(item_id))
        .exec(db)
        .await
        .map(|_| ())
}

/// One passkey of a login in a vault of this workspace, the login not
/// deleted; a 404 otherwise.
pub(crate) async fn find(
    db: &PgPool,
    workspace_id: &str,
    vault_id: &str,
    item_id: &str,
    passkey_id: &str,
) -> PassResult<passkeys::Model> {
    let row = passkeys::Entity::find()
        .join(JoinType::InnerJoin, login())
        .filter(P::Id.eq(passkey_id))
        .filter(P::WorkspaceId.eq(workspace_id))
        .filter(P::VaultId.eq(vault_id))
        .filter(P::ItemId.eq(item_id))
        .filter(items::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?;
    row.ok_or_else(|| PassError::not_found("passkey", passkey_id))
}

/// `last_used_at` = now.
pub(crate) async fn mark_used(db: &PgPool, passkey_id: &str) -> PassResult<()> {
    passkeys::Entity::update_many()
        .col_expr(P::LastUsedAt, Expr::value(now()))
        .filter(P::Id.eq(passkey_id))
        .exec(&orm(db))
        .await?;
    Ok(())
}

/// Delete one passkey, and touch its login as [`insert`] does.
pub(crate) async fn delete(db: &PgPool, row: &passkeys::Model) -> PassResult<()> {
    let (id, item_id, at) = (row.id.clone(), row.item_id.clone(), now());
    atomically_with(db, move |conn| {
        Box::pin(async move {
            let tx = OrmConn::new(conn);
            passkeys::Entity::delete_many()
                .filter(P::Id.eq(id))
                .exec(&tx)
                .await?;
            touch_item(&tx, &item_id, at).await?;
            Ok::<_, PassError>(())
        })
    })
    .await
}

/// A deleted login's passkeys go with it.
pub(crate) async fn delete_for_item(db: &PgPool, item_id: &str) -> PassResult<()> {
    passkeys::Entity::delete_many()
        .filter(P::ItemId.eq(item_id))
        .exec(&orm(db))
        .await?;
    Ok(())
}

/// A deleted vault's passkeys go with it.
pub(crate) async fn delete_for_vault(db: &PgPool, vault_id: &str) -> PassResult<()> {
    passkeys::Entity::delete_many()
        .filter(P::VaultId.eq(vault_id))
        .exec(&orm(db))
        .await?;
    Ok(())
}

/// A moved login's passkeys move to its new vault and item, each private key
/// opened under the source vault's key and sealed again under the target's
/// with its new location, in one transaction.
pub(crate) async fn move_with_item(
    db: &PgPool,
    source_key: &Key,
    target_key: &Key,
    from: (&str, &str),
    to: (&str, &str),
) -> PassResult<usize> {
    let (from_vault, from_item) = from;
    let (to_vault, to_item) = to;
    let rows = passkeys::Entity::find()
        .filter(P::VaultId.eq(from_vault))
        .filter(P::ItemId.eq(from_item))
        .all(&orm(db))
        .await?;
    let mut resealed = Vec::with_capacity(rows.len());
    for row in &rows {
        let pkcs8 = open_passkey_key(
            source_key,
            &PasskeyLocation::new(from_vault, from_item, &row.id),
            &row.private_key,
        )?;
        let sealed = seal_passkey_key(
            target_key,
            &PasskeyLocation::new(to_vault, to_item, &row.id),
            &pkcs8,
        )?;
        resealed.push((row.id.clone(), sealed));
    }
    if resealed.is_empty() {
        return Ok(0);
    }
    let count = resealed.len();
    let (to_vault, to_item) = (to_vault.to_owned(), to_item.to_owned());
    atomically_with(db, move |conn| {
        Box::pin(async move {
            let tx = OrmConn::new(conn);
            for (id, sealed) in resealed {
                passkeys::Entity::update_many()
                    .col_expr(P::VaultId, Expr::value(to_vault.clone()))
                    .col_expr(P::ItemId, Expr::value(to_item.clone()))
                    .col_expr(P::PrivateKey, Expr::value(sealed))
                    .filter(P::Id.eq(id))
                    .exec(&tx)
                    .await?;
            }
            Ok::<_, PassError>(())
        })
    })
    .await?;
    Ok(count)
}

/// `{ "passkeys": [...] }` for a revealed item.
pub(crate) async fn reveal_extras(db: &PgPool, item_id: &str) -> PassResult<Value> {
    let list = for_item(db, item_id).await?;
    Ok(json!({ "passkeys": list, "hasPasskey": !list.is_empty() }))
}
