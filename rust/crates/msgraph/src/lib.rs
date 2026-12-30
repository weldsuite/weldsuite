//! Microsoft Graph, as far as `WeldCalendar`'s Outlook sync shares it between
//! the connect flow (`modules/core-integrations`), the pull
//! (`modules/integrations`) and the push (`modules/calendar`): the endpoints
//! and scopes, Microsoft's names for time zones, and recurrence patterns.
//! Nothing here makes a request.

mod recurrence;
mod zones;

pub use recurrence::recurrence;
pub use zones::{iana_zone, same_zone, windows_zone};

/// `common`: work, school and personal Microsoft accounts.
pub const AUTHORIZE_URL: &str = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
pub const TOKEN_URL: &str = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
pub const API_BASE: &str = "https://graph.microsoft.com/v1.0";

/// The sync reads, creates, updates and deletes events of the person's own
/// default calendar. `User.Read` says whose account it is, `offline_access`
/// gives the refresh token.
pub const CALENDAR_SCOPES: &str = "offline_access User.Read Calendars.ReadWrite";

/// Ids that stay the same when an event moves within the mailbox. Every
/// request that reads or writes an event sends it, as the two kinds of id
/// don't match each other.
pub const IMMUTABLE_IDS: &str = "IdType=\"ImmutableId\"";
/// An event's description as text instead of HTML.
pub const TEXT_BODIES: &str = "outlook.body-content-type=\"text\"";

/// Whether a URL is Graph's own: a next page's address comes from an answer
/// and is requested with the person's token.
pub fn is_graph_url(url: &str) -> bool {
    url.strip_prefix(API_BASE)
        .is_some_and(|rest| rest.starts_with('/'))
}

/// An id as one path segment (`/me/events/{id}`): ids may hold `/`, `+` and
/// `=`.
pub fn path_segment(id: &str) -> String {
    use std::fmt::Write as _;
    let mut out = String::with_capacity(id.len());
    for byte in id.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(char::from(byte));
        } else {
            let _ = write!(out, "%{byte:02X}");
        }
    }
    out
}

/// A link Teams made itself, which its event already carries.
pub fn is_teams_link(url: &str) -> bool {
    let url = url.trim().to_ascii_lowercase();
    ["https://teams.microsoft.com/", "https://teams.live.com/"]
        .iter()
        .any(|prefix| url.starts_with(prefix))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_graphs_own_pages_are_followed() {
        assert!(is_graph_url("https://graph.microsoft.com/v1.0/me/events"));
        assert!(!is_graph_url(
            "https://graph.microsoft.com/v1.0.evil.example/"
        ));
        assert!(!is_graph_url("https://evil.example/v1.0/me"));
    }

    #[test]
    fn ids_become_one_segment() {
        assert_eq!(path_segment("AAk/b+c="), "AAk%2Fb%2Bc%3D");
    }

    #[test]
    fn teams_links_are_known() {
        assert!(is_teams_link(
            " https://Teams.microsoft.com/l/meetup-join/1"
        ));
        assert!(!is_teams_link("https://meet.weldsuite.eu/ws_1/a"));
    }
}
