//! What the security routes answer: rows in the contract's shapes
//! (`RepositoryRef`, `Finding`, `Scan`, `ScanSummary`), cursors and query
//! parsing shared by the list routes.

use std::collections::HashMap;

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter};
use serde_json::{Map, Value, json};
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::validation::{Issues, Presence};
use weldsuite_schema::tenant::merge_repositories;

use crate::db::{Row, col, json_row, text};

/// `RepositoryRef`: `{ id, fullName, provider, url }`.
pub(crate) fn repository_ref(row: &Row) -> Value {
    json!({
        "id": col(row, "id"),
        "fullName": col(row, "fullName"),
        "provider": col(row, "provider"),
        "url": col(row, "url"),
    })
}

/// The `RepositoryRef`s of `ids` (soft-deleted repositories included: a
/// scan or finding keeps its repository's name).
pub(crate) async fn repository_refs(
    db: &PgPool,
    ids: &[String],
) -> Result<HashMap<String, Value>, DbErr> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let mut unique: Vec<String> = ids.to_vec();
    unique.sort();
    unique.dedup();
    let rows = merge_repositories::Entity::find()
        .filter(merge_repositories::Column::Id.is_in(unique))
        .all(&orm(db))
        .await?;
    let mut refs = HashMap::new();
    for row in rows {
        let row = json_row(serde_json::to_value(row))?;
        refs.insert(text(&row, "id").to_owned(), repository_ref(&row));
    }
    Ok(refs)
}

/// A repository's ref, or an empty-looking one when it is gone.
pub(crate) fn ref_of(refs: &HashMap<String, Value>, id: &str) -> Value {
    refs.get(id)
        .cloned()
        .unwrap_or_else(|| json!({ "id": id, "fullName": "", "provider": "", "url": null }))
}

/// A scan row (`merge_scans`) as the contract's `Scan`: the row plus its
/// repository.
pub(crate) fn scan_dto(row: &Row, repository: Value) -> Value {
    let mut scan = row.clone();
    if let Some(fields) = scan.as_object_mut() {
        fields.remove("deletedAt");
        fields.insert("repository".to_owned(), repository);
    }
    scan
}

/// `ScanSummary`: `{ id, status, trigger, mode, commitSha, finishedAt,
/// queuedAt, counts }`.
pub(crate) fn scan_summary(row: &Row) -> Value {
    json!({
        "id": col(row, "id"),
        "status": col(row, "status"),
        "trigger": col(row, "trigger"),
        "mode": col(row, "mode"),
        "commitSha": col(row, "commitSha"),
        "finishedAt": col(row, "finishedAt"),
        "queuedAt": col(row, "queuedAt"),
        "counts": col(row, "counts"),
    })
}

/// A finding row as the contract's `Finding`: never the secret's hash, plus
/// its repository.
pub(crate) fn finding_dto(row: &Row, repository: Value) -> Value {
    let mut finding = row.clone();
    if let Some(fields) = finding.as_object_mut() {
        fields.remove("secretHmac");
        fields.remove("deletedAt");
        fields.insert("repository".to_owned(), repository);
    }
    finding
}

// ── Paging ──────────────────────────────────────────────────────────────────

/// An opaque cursor: the offset of the next page, base64url of `o:<offset>`.
pub(crate) fn encode_cursor(offset: u64) -> String {
    URL_SAFE_NO_PAD.encode(format!("o:{offset}"))
}

/// The offset a cursor names; `None` for one this server did not write.
pub(crate) fn decode_cursor(cursor: &str) -> Option<u64> {
    let bytes = URL_SAFE_NO_PAD.decode(cursor).ok()?;
    let text = String::from_utf8(bytes).ok()?;
    text.strip_prefix("o:")?.parse().ok()
}

/// Where a list starts and how long it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Window {
    pub(crate) offset: u64,
    pub(crate) limit: u64,
}

impl Window {
    /// The cursor of the page after this one, when `fetched` rows (the page
    /// plus one more) say there is one.
    pub(crate) fn next_cursor(self, fetched: usize) -> Option<String> {
        let more = u64::try_from(fetched).unwrap_or(u64::MAX) > self.limit;
        more.then(|| encode_cursor(self.offset + self.limit))
    }
}

/// `cursor` and `limit` (1..=`max`, `default` when absent) of a query.
pub(crate) fn window(
    issues: &mut Issues,
    fields: &Map<String, Value>,
    default: u64,
    max: u64,
) -> Window {
    let limit = match fields.get("limit") {
        None => default,
        Some(Value::String(raw)) => match raw.trim().parse::<u64>() {
            Ok(limit) if (1..=max).contains(&limit) => limit,
            _ => {
                issues.custom(
                    "limit",
                    &format!("limit must be a whole number from 1 to {max}"),
                );
                default
            }
        },
        Some(_) => {
            issues.custom(
                "limit",
                &format!("limit must be a whole number from 1 to {max}"),
            );
            default
        }
    };
    let offset = match fields.get("cursor") {
        None => 0,
        Some(Value::String(raw)) if raw.is_empty() => 0,
        Some(Value::String(raw)) => decode_cursor(raw).unwrap_or_else(|| {
            issues.custom("cursor", "Invalid cursor");
            0
        }),
        Some(_) => {
            issues.custom("cursor", "Invalid cursor");
            0
        }
    };
    Window { offset, limit }
}

/// An optional text query parameter.
pub(crate) fn query_text(
    issues: &mut Issues,
    fields: &Map<String, Value>,
    key: &str,
) -> Option<String> {
    issues
        .text(fields, key, Presence::Optional, None, Some(500))
        .into_option()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

/// A comma-separated list of `options` (`kind=secret,code`), each trimmed;
/// `None` when the parameter is absent or empty.
pub(crate) fn query_choices(
    issues: &mut Issues,
    fields: &Map<String, Value>,
    key: &str,
    options: &[&str],
) -> Option<Vec<String>> {
    let raw = query_text(issues, fields, key)?;
    let mut out = Vec::new();
    for item in raw
        .split(',')
        .map(str::trim)
        .filter(|item| !item.is_empty())
    {
        if options.contains(&item) {
            if !out.iter().any(|existing| existing == item) {
                out.push(item.to_owned());
            }
        } else {
            issues.custom(key, &format!("Invalid value \"{item}\" for {key}"));
        }
    }
    (!out.is_empty()).then_some(out)
}

/// `true` or `false` as a query parameter.
pub(crate) fn query_bool(
    issues: &mut Issues,
    fields: &Map<String, Value>,
    key: &str,
) -> Option<bool> {
    match query_text(issues, fields, key)?.as_str() {
        "true" | "1" => Some(true),
        "false" | "0" => Some(false),
        _ => {
            issues.custom(key, &format!("{key} must be true or false"));
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cursors_round_trip_and_reject_strangers() {
        assert_eq!(decode_cursor(&encode_cursor(150)), Some(150));
        assert_eq!(decode_cursor("not a cursor"), None);
        assert_eq!(decode_cursor(&URL_SAFE_NO_PAD.encode("x:1")), None);
    }

    #[test]
    fn the_next_cursor_exists_only_with_a_row_beyond_the_page() {
        let window = Window {
            offset: 50,
            limit: 50,
        };
        assert_eq!(window.next_cursor(50), None);
        assert_eq!(
            window.next_cursor(51).as_deref().and_then(decode_cursor),
            Some(100)
        );
    }

    fn fields(value: &Value) -> Map<String, Value> {
        value.as_object().cloned().unwrap_or_default()
    }

    #[test]
    fn limit_and_cursor_are_read_from_the_query() {
        let mut issues = Issues::default();
        let read = window(&mut issues, &fields(&json!({ "limit": "20" })), 50, 100);
        assert_eq!(
            read,
            Window {
                offset: 0,
                limit: 20
            }
        );
        assert!(issues.finish().is_ok());
        let mut issues = Issues::default();
        let read = window(
            &mut issues,
            &fields(&json!({ "limit": "500", "cursor": "zzz" })),
            50,
            100,
        );
        assert_eq!(read.limit, 50);
        assert_eq!(issues.count(), 2);
    }

    #[test]
    fn choices_accept_lists_and_flag_strangers() {
        let mut issues = Issues::default();
        let read = query_choices(
            &mut issues,
            &fields(&json!({ "kind": "secret, code,secret" })),
            "kind",
            &["secret", "code"],
        );
        assert_eq!(read, Some(vec!["secret".to_owned(), "code".to_owned()]));
        assert!(issues.finish().is_ok());
        let mut issues = Issues::default();
        let _ = query_choices(
            &mut issues,
            &fields(&json!({ "kind": "x" })),
            "kind",
            &["code"],
        );
        assert_eq!(issues.count(), 1);
    }

    #[test]
    fn a_finding_never_carries_its_hash() {
        let row = json!({ "id": "mfd_1", "secretHmac": "abc", "deletedAt": null });
        let dto = finding_dto(&row, json!({ "id": "mrp_1" }));
        assert!(dto.get("secretHmac").is_none());
        assert_eq!(dto["repository"]["id"], "mrp_1");
    }
}
