/**
 * The WebSocket URL of one conversation's room.
 *
 * The widget config's `realtimeUrl` is the gateway's address as the server's
 * `/config.json` names it, which ends in `/ws` (`wss://host/ws`); the
 * `realtimeUrl` query parameter and `VITE_WIDGET_REALTIME_URL` may name the
 * bare origin instead. Either way the room lives at `/ws/conversation/{id}`,
 * so a trailing `/ws` is dropped before the path is added, as the platform's
 * `getRealtimeWsOrigin` does.
 */
export function conversationSocketUrl(realtimeUrl: string, conversationId: string): string {
  const trimmed = withoutTrailingSlashes(realtimeUrl);
  const origin = trimmed.endsWith('/ws') ? trimmed.slice(0, -'/ws'.length) : trimmed;
  return `${origin}/ws/conversation/${encodeURIComponent(conversationId)}`;
}

/** `url` without the slashes it ends in (a loop, not a regex: no backtracking on a long run of them). */
function withoutTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === '/') end -= 1;
  return url.slice(0, end);
}
