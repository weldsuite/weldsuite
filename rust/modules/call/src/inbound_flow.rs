//! The route of an inbound call on a carrier number (ADR CALL-011, TASK-400):
//! the greeting or menu, the queue and its ring rounds, answering, voicemail,
//! forwarding. The server decides, the call worker plays the audio and reads
//! the keypresses (`weldsuite_ports::call_worker`).
//!
//! **Slice 4 fills this in.** Slice 3 (`livekit_inbound`) creates the call
//! row, the desk conversation and the room metadata and then calls [`start`],
//! once per call, from the first SIP participant's `participant_joined`
//! only. Until the flow exists the call is created and announced to nobody:
//! the caller keeps hearing the carrier's ringback until the trunk's
//! `ringing_timeout` rejects the INVITE.

use weldsuite_db::PgPool;
use weldsuite_ports::call_rooms::CallMedia;
use weldsuite_schema::tenant::voip_calls;

use crate::crm;
use crate::desk_phone_inbound::Route;
use crate::{CallState, PublicCtx};

/// What the flow needs of a call that was just created.
#[allow(dead_code, reason = "read by the call flow (TASK-400 slice 4)")]
pub(crate) struct FlowCtx<'a> {
    pub(crate) state: &'a CallState,
    pub(crate) ctx: &'a PublicCtx,
    /// The media server, with the inbound trunk and rule ids.
    pub(crate) media: &'a CallMedia,
    /// The registry's reference of the workspace (its Clerk org id, or its
    /// own id): what the phone flows and realtime key on.
    pub(crate) workspace_ref: &'a str,
    /// `workspaces.id`, as the room metadata carries it.
    pub(crate) workspace_id: &'a str,
    /// The workspace's tenant database.
    pub(crate) db: &'a PgPool,
    pub(crate) master: &'a PgPool,
    /// The dialled number's `voip_phone_numbers.id`.
    pub(crate) number_id: &'a str,
    /// The member the number is assigned to, if any.
    pub(crate) assigned_user_id: Option<&'a str>,
    /// The call's WeldDesk phone conversation.
    pub(crate) conversation_id: &'a str,
    pub(crate) caller: &'a crm::Caller,
    /// The room the dispatch rule made for the call (`in-…`).
    pub(crate) room: &'a str,
}

/// Run the number's `route` for `call`: the entry point of the call flow.
///
/// `route` is the number's `desk_phone_routes` row; `None` when it has none,
/// in which case a number with an assignee (`flow.assigned_user_id`) rings
/// that member and then goes to voicemail, and one without hangs up (design
/// 2.3). Called once per call, after the call row, the room metadata and the
/// desk conversation exist, and before `CALL_CREATED`'s consumers can see a
/// route-less call.
///
/// A failure is the webhook's failure (the media server retries the
/// delivery), so the flow's steps must be idempotent on the call.
///
/// # Errors
/// A message for the log; the webhook answers 500.
#[allow(
    clippy::unused_async,
    reason = "the flow awaits the call worker and the database (TASK-400 slice 4)"
)]
pub(crate) async fn start(
    flow: &FlowCtx<'_>,
    call: &voip_calls::Model,
    route: Option<&Route>,
) -> Result<(), String> {
    tracing::info!(
        call = call.id,
        room = flow.room,
        action = route.map(|route| route.action.as_str()),
        "[LiveKit inbound] the call flow is not built yet; the call is created and left ringing"
    );
    Ok(())
}
