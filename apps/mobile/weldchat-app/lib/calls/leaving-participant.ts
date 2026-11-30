/**
 * The connection a leave names (`POST /chat-calls/:id/leave`): the call
 * client's `self.userId`, which is the participant id the server stored for
 * it (RealtimeKit's participant id, the LiveKit identity). Hanging up a 1:1
 * call then ends it for the other person at once, and the server ignores the
 * leave of a connection it dropped because the user joined from another
 * device. Undefined when there is no connection to name.
 */
export function leavingParticipantId(
  meeting: { self?: { userId?: string | null } | null } | null | undefined,
): string | undefined {
  try {
    return meeting?.self?.userId || undefined;
  } catch {
    return undefined;
  }
}
