//! Who may see a record. One rule per record type: the workspace permission
//! that opens the type, then the record's own check (CRM ownership scope,
//! project membership, a WeldBooks record's legal entity, a Drive role on a
//! sheet's file, …), always for a batch of ids so lists and single checks
//! cannot drift.
//!
//! Two places ask it:
//!
//! - record chats (ADR CHAT-006): `weldsuite_chat_domain::entity`'s providers
//!   read a record chat's access from here;
//! - Drive's own routes, for the files a module keeps for one of its records
//!   ([`files`], ADR EVT-021): such a file opens through Drive only to who may
//!   see its record.
//!
//! A type without a rule here is closed: nobody passes [`visible_records`]
//! for it.

mod backing;
mod books;
mod can;
pub mod files;
mod flow;
mod record;

use std::collections::HashSet;

use serde_json::Value;

pub use backing::{BackingFile, backing_files};
pub use books::visible_in as books_visible_in;
pub use can::{Can, UserPermissions};
pub use record::{RecordType, can_access_record, visible_records};

/// `[...new Set(ids)]`: the ids without repeats, in first-seen order.
pub fn unique_ids(ids: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    ids.iter()
        .filter(|id| seen.insert((*id).clone()))
        .cloned()
        .collect()
}

/// A `jsonb` string array (`string[] | null`) as a list.
pub fn string_list(value: &Value) -> Vec<String> {
    value
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}
