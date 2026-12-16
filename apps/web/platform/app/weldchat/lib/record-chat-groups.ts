/**
 * Rules for the rows of the record chat lists (the record chats page, the
 * conversation list). Pure, so they are tested without the hooks.
 */

/** The fields of a record chat row these rules read. */
interface RecordChatState {
  id: string;
  isMuted?: boolean | null;
  lastMessageAt?: string | null;
  lastReadAt?: string | null;
  unreadMentionCount?: number | null;
}

/** Same rule as the server's `unread` filter: not muted, with messages after the read marker. */
export function isUnreadRecordChat(row: RecordChatState): boolean {
  if (row.isMuted || !row.lastMessageAt) return false;
  return !row.lastReadAt || new Date(row.lastMessageAt).getTime() > new Date(row.lastReadAt).getTime();
}

/** Rows of every loaded page, each chat once (a chat can move between pages as messages arrive). */
export function uniqueRows<T extends { id: string }>(pages: ReadonlyArray<{ data?: T[] } | undefined>): T[] {
  const byId = new Map<string, T>();
  for (const page of pages) {
    for (const row of page?.data ?? []) if (!byId.has(row.id)) byId.set(row.id, row);
  }
  return [...byId.values()];
}
