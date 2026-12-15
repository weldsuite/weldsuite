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
  const origin = realtimeUrl.replace(/\/+$/, '').replace(/\/ws$/, '');
  return `${origin}/ws/conversation/${encodeURIComponent(conversationId)}`;
}
