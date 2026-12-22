/**
 * @-mentions in an internal note. The note stays plain text (`@Jane Doe`);
 * who to notify travels beside it as user ids.
 */

export interface NoteMention {
  userId: string;
  name: string;
}

/** The "@…" being typed right before the caret: where it starts and ends, and what follows the "@". */
export interface MentionQuery {
  start: number;
  end: number;
  query: string;
}

export function mentionQueryAt(text: string, caret: number): MentionQuery | null {
  const match = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));
  if (!match) return null;
  const query = match[2];
  return { start: caret - query.length - 1, end: caret, query };
}

/** The text with the typed "@…" replaced by the picked name, and where the caret goes. */
export function insertMention(text: string, at: MentionQuery, name: string): { text: string; caret: number } {
  const before = `${text.slice(0, at.start)}@${name} `;
  return { text: before + text.slice(at.end).replace(/^ /, ''), caret: before.length };
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The picked people still named in the note, once each: a mention deleted again notifies nobody. */
export function mentionedIn(text: string, picked: NoteMention[]): string[] {
  const ids = picked
    .filter((m) => new RegExp(`@${escapeRegExp(m.name)}(?![\\p{L}\\p{N}_])`, 'u').test(text))
    .map((m) => m.userId);
  return [...new Set(ids)];
}

/** A list's highlight after an arrow key: round the ends; from none, the first or the last. */
export function highlightAfterArrow(at: number, down: boolean, count: number): number {
  if (at < 0) return down ? 0 : count - 1;
  return (at + (down ? 1 : -1) + count) % count;
}
