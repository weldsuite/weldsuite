//! WeldReach hooks into WeldHost (`lib/weldreach.ts`): the rules live in
//! `weldsuite_host_domain::weldreach`, which the public API shares; these
//! are the routes' answers.

use axum::response::{IntoResponse, Response};

pub(crate) use weldsuite_host_domain::weldreach::{
    changes_nameservers, changes_zone_routing, connected_domain_ids, is_domain_name_used,
    is_domain_used, mark_records,
};

/// 409 `DOMAIN_IN_USE_BY_WELDREACH`.
pub(crate) fn domain_in_use() -> Response {
    weldsuite_host_domain::errors::domain_in_use().into_response()
}

/// 409 `DNS_RECORD_MANAGED_BY_WELDREACH`.
pub(crate) fn record_managed() -> Response {
    weldsuite_host_domain::errors::record_managed().into_response()
}
