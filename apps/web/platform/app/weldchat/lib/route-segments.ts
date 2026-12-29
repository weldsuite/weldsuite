/**
 * Which part of a `/weldchat/...` URL names a conversation.
 *
 * `/weldchat/<segment>` is a channel id UNLESS the segment is one of the
 * module's own sibling routes. Those pages (`dm`, `activity`, `drafts`, …) are
 * not conversations, so the layout must not fetch a channel, open the channel
 * panel or count them as the "active" channel for them.
 */
export const NON_CHANNEL_SEGMENTS: ReadonlySet<string> = new Set([
  'dm',
  'activity',
  'drafts',
  'directories',
  'bookmarks',
  'records',
  'search',
  'thread',
  'analytics',
]);

/** Whether an id in a WeldChat link is a conversation's own (`ch_…`), not a person's. */
export function isChannelId(id: string): boolean {
  return id.startsWith('ch_');
}

/**
 * Id of the open conversation: a channel, DM, group DM or record chat is at
 * `/weldchat/<channelId>[/thread/...]`. Empty when the URL names none. A link
 * to a DM by the other person (`/weldchat/dm/<userId>`) is one too, by that
 * person's id until it has moved on to the conversation's own address.
 */
export function openConversationId(pathname: string | null | undefined): string {
  if (!pathname) return '';

  // `/weldchat/dm/group` without an id is not a conversation.
  const dm = /\/weldchat\/dm\/(?:group\/)?([^/]+)/.exec(pathname)?.[1];
  if (dm && dm !== 'group') return dm;

  const segment = /\/weldchat\/([^/]+)/.exec(pathname)?.[1];
  return segment && !NON_CHANNEL_SEGMENTS.has(segment) ? segment : '';
}

/**
 * Pages that show the conversation list beside them (WeldMail's message list,
 * for chats): the WeldChat home, a channel, a DM or group DM, and their
 * threads. Activity, Drafts, Saved items, Directories, Analytics and the record
 * chats page are pages of their own.
 */
export function showsConversationList(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  if (openConversationId(pathname)) return true;
  return /\/weldchat(?:\/dm(?:\/group)?)?\/?$/.test(pathname);
}
