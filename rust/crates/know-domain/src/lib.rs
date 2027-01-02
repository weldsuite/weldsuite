//! WeldKnow rules shared by the know API (`modules/know`) and the public API
//! (`modules/external-api`): `@weldsuite/know-domain`.
//!
//! [`access`] is who may see, read, write and manage which space; a
//! workspace API key (no user) reaches open teamspaces only. [`live`] is the
//! pages' live rooms (ADR KNOW-005). [`retrieval`] finds the pages about a
//! question, [`space_use`] says which teamspaces an answer may use, and
//! [`content`] reads and changes a page a line at a time (ADR KNOW-007). [`markdown`]
//! is a whole page as Markdown and back, [`versions`] its history. Queries go through the SeaORM entities
//! of `weldsuite-schema` (ADR DATA-019).

pub mod access;
pub mod analytics;
pub mod content;
pub mod live;
pub mod markdown;
pub mod pages;
pub mod retrieval;
pub mod space_use;
pub mod versions;

use axum::response::{IntoResponse, Response};
use weldsuite_kit::ApiError;

/// What the access rules and the routes refuse with, mapped onto the
/// envelope by [`KnowError::respond`] (`accessError`).
#[derive(Debug)]
pub enum KnowError {
    /// 404: `<resource> with ID '<id>' not found`.
    NotFound { resource: &'static str, id: String },
    /// 403 with the message.
    Forbidden(&'static str),
    /// 409 with the message.
    Conflict(&'static str),
    /// A query failed: the route's 500.
    Database(sea_orm::DbErr),
}

impl KnowError {
    #[must_use]
    pub fn not_found(resource: &'static str, id: &str) -> Self {
        Self::NotFound {
            resource,
            id: id.to_owned(),
        }
    }

    /// The response; anything unexpected is logged and answered with a 500
    /// carrying `fallback`.
    #[must_use]
    pub fn respond(self, fallback: &'static str) -> Response {
        match self {
            Self::NotFound { resource, id } => {
                ApiError::not_found(resource, Some(&id)).into_response()
            }
            Self::Forbidden(message) => ApiError::forbidden().with_message(message).into_response(),
            Self::Conflict(message) => ApiError::conflict(message).into_response(),
            Self::Database(error) => {
                tracing::error!(%error, "[know-api/knowledge] {fallback}");
                ApiError::internal().with_message(fallback).into_response()
            }
        }
    }
}

impl From<sea_orm::DbErr> for KnowError {
    fn from(error: sea_orm::DbErr) -> Self {
        Self::Database(error)
    }
}

/// An entity's model as Drizzle returned the row (its serde shape).
pub(crate) fn row<T: serde::Serialize>(model: T) -> serde_json::Value {
    serde_json::to_value(model).unwrap_or(serde_json::Value::Null)
}
