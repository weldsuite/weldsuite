//! How a phone call maps onto its media room (ADR CALL-011): one `LiveKit`
//! room per call, `call-{workspace id}-{call id}`, with the member's browser
//! as `member-…` and the dialled number as `sip-{call id}`. The webhook finds
//! the workspace, and so the one tenant database to open, from the room's name
//! alone.
//!
//! An inbound call on a carrier number is a room too, but one the dispatch
//! rule names (`in-…`, [`INBOUND_PREFIX`]): its name carries no ids, so the
//! server writes `{workspaceId, callId}` into the room's metadata
//! ([`inbound_metadata`]) and finds the call again from the webhook's room
//! object, with the cache and the call's `room_name` as fallbacks
//! (`livekit_inbound`). The call worker joins it as `worker-{call id}`.

/// The room's name prefix; the webhook ignores every other room (WeldMeet's
/// are `ws-…`).
const ROOM_PREFIX: &str = "call-";

/// The identity prefix of the member's browser in a call room.
const MEMBER_PREFIX: &str = "member-";

/// The identity prefix of the dialled number in a call room.
const SIP_PREFIX: &str = "sip-";

/// The name prefix of an inbound call's room: the dispatch rule's
/// `room_prefix` (`lk sip dispatch create`, ADR CALL-011).
pub(crate) const INBOUND_PREFIX: &str = "in-";

/// The identity prefix of the call worker in an inbound call's room.
const WORKER_PREFIX: &str = "worker-";

/// An id part of a room name: `prefix_alphanumerics` (see
/// `weldsuite_kit::generate_id`), so it never holds the `-` that separates the
/// parts.
fn is_id(part: &str) -> bool {
    !part.is_empty()
        && part
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
}

/// The room of a call: `call-{workspace id}-{call id}`; `None` when an id is
/// not the `prefix_alnum` shape, which would make the name ambiguous.
pub(crate) fn room_name(workspace_id: &str, call_id: &str) -> Option<String> {
    (is_id(workspace_id) && is_id(call_id))
        .then(|| format!("{ROOM_PREFIX}{workspace_id}-{call_id}"))
}

/// The `(workspace id, call id)` a call room's name holds; `None` for any
/// other room.
pub(crate) fn parse_room(name: &str) -> Option<(&str, &str)> {
    let (workspace, call) = name.strip_prefix(ROOM_PREFIX)?.split_once('-')?;
    (is_id(workspace) && is_id(call)).then_some((workspace, call))
}

/// The identity of the member's browser: `member-{user id}~{tab}`, where
/// `tab` is a random suffix that tells two tabs of one member apart (an
/// identifier, not a cryptographic value).
pub(crate) fn member_identity(user_id: &str, tab: &str) -> String {
    format!("{MEMBER_PREFIX}{user_id}~{tab}")
}

/// Whether `identity` is a member's browser.
pub(crate) fn is_member(identity: &str) -> bool {
    identity.starts_with(MEMBER_PREFIX)
}

/// The identity of the dialled number: `sip-{call id}`.
pub(crate) fn sip_identity(call_id: &str) -> String {
    format!("{SIP_PREFIX}{call_id}")
}

/// The identity of the number an inbound call is forwarded to:
/// `sip-fwd-{call id}` (a `sip-` identity, so it is a phone leg too).
pub(crate) fn forward_identity(call_id: &str) -> String {
    format!("{SIP_PREFIX}fwd-{call_id}")
}

/// Whether `identity` is the dialled number.
pub(crate) fn is_sip_identity(identity: &str) -> bool {
    identity.starts_with(SIP_PREFIX)
}

/// Whether `name` is an inbound call's room, named by the dispatch rule.
pub(crate) fn is_inbound_room(name: &str) -> bool {
    name.starts_with(INBOUND_PREFIX)
}

/// The identity of the call worker in an inbound call's room:
/// `worker-{call id}`.
pub(crate) fn worker_identity(call_id: &str) -> String {
    format!("{WORKER_PREFIX}{call_id}")
}

/// Whether `identity` is the call worker.
pub(crate) fn is_worker(identity: &str) -> bool {
    identity.starts_with(WORKER_PREFIX)
}

/// The metadata the server writes on an inbound call's room: the workspace
/// (`workspaces.id`) and the call, so a later webhook finds the one tenant
/// database to open.
pub(crate) fn inbound_metadata(workspace_id: &str, call_id: &str) -> String {
    serde_json::json!({ "workspaceId": workspace_id, "callId": call_id }).to_string()
}

/// The `(workspace id, call id)` a room's metadata holds; `None` when it is
/// empty, not ours or not the `prefix_alnum` shape of ids.
pub(crate) fn parse_inbound_metadata(metadata: &str) -> Option<(String, String)> {
    let value: serde_json::Value = serde_json::from_str(metadata).ok()?;
    let workspace = value.get("workspaceId")?.as_str()?;
    let call = value.get("callId")?.as_str()?;
    (is_id(workspace) && is_id(call)).then(|| (workspace.to_owned(), call.to_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generated_ids_make_a_parseable_room() {
        let workspace = weldsuite_kit::generate_id("ws");
        let call = weldsuite_kit::generate_id("vcall");
        let name = room_name(&workspace, &call).expect("a room name");
        assert_eq!(name, format!("call-{workspace}-{call}"));
        assert_eq!(parse_room(&name), Some((workspace.as_str(), call.as_str())));
    }

    #[test]
    fn parses_only_call_rooms() {
        assert_eq!(
            parse_room("call-ws_m1x2k3-vcall_m1x2k3l4a8b9"),
            Some(("ws_m1x2k3", "vcall_m1x2k3l4a8b9"))
        );
        // WeldMeet's rooms, and names that are not ours.
        assert_eq!(parse_room("ws-0123456789abcdef01234567"), None);
        assert_eq!(parse_room("meeting-1"), None);
        assert_eq!(parse_room("call-"), None);
        assert_eq!(parse_room("call-ws_1"), None);
        assert_eq!(parse_room("call--vcall_1"), None);
        assert_eq!(parse_room("call-ws_1-"), None);
        // A third part is not a call id.
        assert_eq!(parse_room("call-ws_1-vcall_1-x"), None);
        assert_eq!(parse_room("call-ws 1-vcall_1"), None);
    }

    #[test]
    fn refuses_ids_that_would_make_the_name_ambiguous() {
        assert_eq!(room_name("ws-1", "vcall_1"), None);
        assert_eq!(room_name("ws_1", "vcall-1"), None);
        assert_eq!(room_name("", "vcall_1"), None);
        assert_eq!(
            room_name("ws_1", "vcall_1").as_deref(),
            Some("call-ws_1-vcall_1")
        );
    }

    #[test]
    fn tells_the_two_legs_apart() {
        let member = member_identity("user_1", "ab12");
        assert_eq!(member, "member-user_1~ab12");
        assert!(is_member(&member));
        assert!(!is_member(&sip_identity("vcall_1")));
        assert_eq!(sip_identity("vcall_1"), "sip-vcall_1");
        assert!(is_sip_identity("sip-vcall_1"));
        assert!(!is_sip_identity(&member));
    }

    #[test]
    fn inbound_rooms_and_the_worker_are_told_apart() {
        assert!(is_inbound_room("in-31201234567-abc123"));
        assert!(!is_inbound_room("call-ws_1-vcall_1"));
        assert!(!is_inbound_room("ws-0123456789abcdef01234567"));
        // An inbound room is never a call room of the outbound kind.
        assert_eq!(parse_room("in-31201234567-abc123"), None);
        assert_eq!(worker_identity("vcall_1"), "worker-vcall_1");
        assert!(is_worker("worker-vcall_1"));
        assert!(!is_worker(&member_identity("user_1", "ab")));
        assert!(!is_worker(&sip_identity("vcall_1")));
    }

    #[test]
    fn the_forward_leg_is_a_phone_leg_of_its_own() {
        let forward = forward_identity("vcall_1");
        assert_eq!(forward, "sip-fwd-vcall_1");
        assert!(is_sip_identity(&forward));
        assert_ne!(forward, sip_identity("vcall_1"));
    }

    #[test]
    fn inbound_metadata_round_trips() {
        let metadata = inbound_metadata("ws_m1x2k3", "vcall_m1x2k3l4a8b9");
        assert_eq!(
            parse_inbound_metadata(&metadata),
            Some(("ws_m1x2k3".to_owned(), "vcall_m1x2k3l4a8b9".to_owned()))
        );
        assert_eq!(parse_inbound_metadata(""), None);
        assert_eq!(parse_inbound_metadata("not json"), None);
        assert_eq!(parse_inbound_metadata("{}"), None);
        assert_eq!(
            parse_inbound_metadata(r#"{"workspaceId":"ws 1","callId":"vcall_1"}"#),
            None
        );
        assert_eq!(
            parse_inbound_metadata(r#"{"workspaceId":"ws_1","callId":7}"#),
            None
        );
    }
}
