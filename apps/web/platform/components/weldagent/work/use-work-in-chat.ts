import { useEffect, useMemo, useRef } from 'react';
import { useTopic } from '@weldsuite/realtime/react';
import {
  chatVisualSchema,
  shownWork,
  splitReplyParts,
  type WorkVisual,
} from '@weldsuite/app-api-client/schemas/chat-visuals';
import { useIsMobile } from '@/hooks/use-mobile';
import { useMarkWorkSeen } from '@/hooks/queries/use-weldagent-queries';
import { useUser } from '@/lib/auth';
import { useWeldAgentSafe } from '@/components/weldagent-wrapper';
import { chatContextOf } from './chat-context';
import { useWork } from './work-context';

export interface Reply {
  id: string;
  content: string;
}

/** The work of one reply; only a reply that names one is read. */
function workOf(content: string): WorkVisual[] {
  if (!content.includes('"work"')) return [];
  return shownWork(splitReplyParts(content).parts.flatMap((part) => (part.kind === 'visual' ? [part.visual] : [])));
}

/** Everything the replies showed, newest first, each item once with its latest finding. */
export function workInReplies(replies: readonly Reply[]): { replyId: string; work: WorkVisual }[] {
  const seen = new Set<string>();
  const found: { replyId: string; work: WorkVisual }[] = [];
  for (const reply of [...replies].reverse()) {
    for (const work of workOf(reply.content).reverse()) {
      const key = `${work.kind}:${work.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ replyId: reply.id, work });
    }
  }
  return found;
}

/** The spreadsheet open beside the chat, to send along with what is asked; nothing while none is open. */
export function useWorkContext() {
  const isOpen = !!useWork()?.open;
  const pageContext = useWeldAgentSafe()?.entityContext;
  return useMemo(() => (isOpen ? chatContextOf(pageContext) : undefined), [isOpen, pageContext]);
}

/** Says the person saw the work of a conversation; nothing without one, or while not `active`. */
export function useSeeWork(conversationId: string | null | undefined, active = true): () => void {
  const { mutate: markSeen } = useMarkWorkSeen();
  return () => {
    if (active && conversationId) markSeen(conversationId);
  };
}

/** Says the person saw the work in a reply that streamed in, once it is saved. */
export function useSeeReply(): (conversationId: string, content: string) => void {
  const { mutate: markSeen } = useMarkWorkSeen();
  return (conversationId, content) => {
    if (workOf(content).length > 0) markSeen(conversationId);
  };
}

interface WorkInChatOptions {
  /** The item a link asks to open (`?show=`, from Home): it fills the page, and the agent leads. */
  open?: string | null;
  /** Work of the chat came on screen, once for each. */
  onSeen?: () => void;
}

/**
 * Keeps the chat's list of work, and opens what a new reply shows next to the
 * chat. What was already in the chat when it opened (`ready`) stays closed,
 * and on a phone nothing opens over the chat by itself.
 */
export function useWorkInChat(replies: readonly Reply[], ready: boolean, options: WorkInChatOptions = {}): void {
  const context = useWork();
  const isMobile = useIsMobile();
  const setItems = context?.setItems;
  const show = context?.show;
  const found = useMemo(() => workInReplies(replies), [replies]);
  const setMode = context?.setMode;
  const { open } = options;
  const onSeen = useRef(options.onSeen);
  onSeen.current = options.onSeen;
  /** What was shown already; null until the chat has loaded. */
  const known = useRef<Set<string> | null>(null);

  useEffect(() => {
    setItems?.(found.map(({ work }) => work));
    if (!ready) return;
    const keys = found.map(({ replyId, work }) => `${replyId}:${work.kind}:${work.id}`);
    const before = known.current;
    known.current = new Set([...(before ?? []), ...keys]);
    const fresh = before ? found.find((_, i) => !before.has(keys[i] ?? '')) : undefined;
    if (keys.some((key) => !before?.has(key))) onSeen.current?.();
    if (fresh && !isMobile) show?.(fresh.work);
    const asked = before || !open ? undefined : found.find(({ work }) => work.id === open);
    if (asked) {
      show?.(asked.work);
      setMode?.('full');
    }
  }, [found, ready, open, isMobile, setItems, setMode, show]);
}

interface WorkEvent {
  conversationId?: string;
  work?: unknown;
  at?: { range?: string; tab?: string | null };
}

/**
 * While the agent is answering (`active`), opens what it is making and points
 * where it writes, before its reply is there.
 */
export function useLiveWork({ active, conversationId }: Readonly<{ active: boolean; conversationId: string | null }>): void {
  const context = useWork();
  const isMobile = useIsMobile();
  const { user } = useUser();
  useTopic<WorkEvent | null>(user?.id ? `inbox.${user.id}` : '', (event) => {
    if (event.event !== 'weldagent.work' || !active || !context || isMobile) return;
    if ((event.data?.conversationId ?? null) !== conversationId) return;
    const work = chatVisualSchema.safeParse(event.data?.work);
    if (!work.success || work.data.type !== 'work') return;
    const { range, tab } = event.data?.at ?? {};
    const place = range ? { cells: [{ range, tab: tab ?? undefined }] } : undefined;
    if (place) context.pointAt(work.data, place);
    else context.show(work.data);
  });
}
