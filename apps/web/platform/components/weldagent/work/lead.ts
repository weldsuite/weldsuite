import { useEffect, useMemo, useRef } from 'react';
import {
  dropCellLinks,
  splitReplyParts,
  type WorkChangeVisual,
  type WorkNext,
  type WorkVisual,
} from '@weldsuite/app-api-client/schemas/chat-visuals';
import { splitQuestionMarkers, type AgentQuestion } from '@weldsuite/app-api-client/schemas/weldagent-questions';
import { useWork } from './work-context';

/** The chat behind the work, for the view where the work fills the page and the agent leads through it. */
export interface WorkChat {
  /** The agent is answering. */
  busy: boolean;
  /** Its newest reply. */
  reply: { id: string; content: string } | null;
  /** What it waits for the person to choose. */
  question: AgentQuestion | null;
  /** Something in the chat needs the person: an action to approve, a message that failed. */
  needsYou: boolean;
  send: (text: string) => void;
}

/** Hands the chat to the work beside it. */
export function useWorkChat(chat: WorkChat, answered = false): void {
  const setChat = useWork()?.setChat;
  const sendRef = useRef(chat.send);
  sendRef.current = chat.send;
  const { busy, needsYou } = chat;
  const question = answered ? null : chat.question;
  const id = chat.reply?.id;
  const content = chat.reply?.content;
  const value = useMemo<WorkChat>(
    () => ({
      busy,
      question,
      needsYou,
      reply: id === undefined ? null : { id, content: content ?? '' },
      send: (text) => sendRef.current(text),
    }),
    [busy, question, needsYou, id, content],
  );
  useEffect(() => {
    setChat?.(value);
  }, [setChat, value]);
  useEffect(() => () => setChat?.(null), [setChat]);
}

/** What the agent says over its work: the finding first, then one thing to decide. */
export interface Lead {
  headline: string;
  detail: string;
  /** Cells it changed in this reply. */
  changes: WorkChangeVisual[];
  next: readonly WorkNext[];
  /** It is an answer that shows nothing new: what it says goes before the places of the work. */
  answers: boolean;
}

/** Longest detail; the whole answer is in the chat. */
const DETAIL_MAX = 240;

/** Markdown as one line of plain text. */
function plain(markdown: string): string {
  return dropCellLinks(markdown)
    .replace(/\[([^[\]\n]{1,500})\]\([^()\n]{1,2000}\)/g, '$1')
    .replace(/^ {0,12}(?:#{1,6}|[-+>*]|\d{1,3}\.) /gm, '')
    .replace(/[*`]|__|~~/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');
}

/** The first sentence, and what follows. A dot in a number or an abbreviation ends none. */
function firstSentence(text: string): [string, string] {
  const end = /[.!?](?=\s+\p{Lu})/u.exec(text);
  return end ? [text.slice(0, end.index + 1), text.slice(end.index + 1).trim()] : [text, ''];
}

/** At most `DETAIL_MAX` characters, whole words; `text` has single spaces (`plain`). */
function cut(text: string): string {
  if (text.length <= DETAIL_MAX) return text;
  const start = text.slice(0, DETAIL_MAX);
  const lastSpace = start.lastIndexOf(' ');
  return `${lastSpace > 0 ? start.slice(0, lastSpace) : start}…`;
}

function ofWork(work: WorkVisual): Lead {
  return { headline: work.finding ?? '', detail: work.detail ?? '', changes: [], next: work.next ?? [], answers: false };
}

/**
 * What to say over `open`: from the newest reply when that is about it, else
 * the finding it was shown with. A reply that shows it again leads with its
 * finding; one that only talks leads with its first sentence.
 */
export function leadOf(open: WorkVisual, reply: string | null, isNewest: boolean): Lead {
  if (!reply || !isNewest) return ofWork(open);
  const { parts } = splitReplyParts(splitQuestionMarkers(reply).text);
  const visuals = parts.flatMap((part) => (part.kind === 'visual' ? [part.visual] : []));
  const changes = visuals.filter((v): v is WorkChangeVisual => v.type === 'work-change' && v.id === open.id);
  const shown = visuals.findLast((v): v is WorkVisual => v.type === 'work' && v.id === open.id);
  const text = plain(parts.flatMap((part) => (part.kind === 'text' ? [part.text] : [])).join('\n'));
  if (shown?.finding) return { ...ofWork(shown), detail: shown.detail ?? cut(text), changes };
  const [headline, rest] = firstSentence(text);
  if (!headline) return { ...ofWork(open), changes };
  return { headline, detail: cut(rest), changes, next: shown?.next ?? [], answers: !shown };
}

/** The question of a streamed reply, not answered yet. */
export function questionOf(content: string | undefined): AgentQuestion | null {
  return content ? (splitQuestionMarkers(content).questions.at(-1) ?? null) : null;
}
