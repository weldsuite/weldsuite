'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type UIEvent } from 'react';
import { ArrowDown, CalendarClock, CheckCircle2, Clock, XCircle } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { getTranslations } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import {
  useCompleteConversationTurn,
  useLoadOlderMessages,
  useWeldAgentConversationMessages,
  weldagentKeys,
  type WeldAgentMessage,
} from '@/hooks/queries/use-weldagent-queries';
import { agentKeys } from '@/hooks/queries/use-agent-queries';
import {
  agentParityKeys,
  useAgentApprovals,
  useDecidedApprovals,
} from '@/hooks/queries/use-agent-parity-queries';
import { AgentComposer } from '@/components/weldagent/agent-chat-input';
import {
  AssistantMessage,
  TypingIndicator,
  ToolSteps,
  UserMessage,
} from '@/components/weldagent/chat/chat-message';
import { QuestionCard } from '@/components/weldagent/chat/question-card';
import {
  ChatVisualActionsProvider,
  usePrefillComposer,
} from '@/components/weldagent/visuals/visual-actions-context';
import { useWorkChat } from '@/components/weldagent/work/lead';
import { OpenSheetLine } from '@/components/weldagent/work/open-sheet-line';
import { useWork } from '@/components/weldagent/work/work-context';
import { useLiveWork, useSeeWork, useWorkContext, useWorkInChat } from '@/components/weldagent/work/use-work-in-chat';
import { ApprovalBar } from './approval-bar';
import { approvalAction } from './approval-text';
import { approvalStateOf, type ApprovalState } from './approval-state';
import { ChatSkeleton } from './chat-skeleton';
import { DelegationSteps } from './delegation-steps';
import { RoutineNotice } from './routine-notice';
import { browserTimezone } from '../routine-schedule';
import { SetupWelcome, getSetupStarters } from './setup-welcome';
import {
  agentChangesIn,
  buildThread,
  hasReply,
  mergeMessages,
  openQuestion,
  unansweredMessage,
  type ThreadItem,
} from './thread';
import { errorMessage } from './labels';

/** Background turns run in a durable workflow (10 min step budget). */
const REPLY_TIMEOUT_MS = 10 * 60_000;
/** After this long, reassure the user the agent is still on it. */
const STILL_WORKING_AFTER_MS = 30_000;
/** Messages per page: the latest page loads first, older ones on request. */
const PAGE_SIZE = 100;
/** While a reply is on its way the agent may park an action: look for it often. */
const APPROVALS_POLL_WHILE_WAITING_MS = 3_000;
/** A freshly opened chat holds the newest message in view for this long while it settles. */
const OPEN_PIN_MS = 1_500;
/** This close to the end of the chat counts as being at it. */
const AT_END_PX = 80;

/**
 * What is in the field of each conversation and not sent, also after its chat
 * was left. `failed`: it was sent and that did not work.
 */
const drafts = new Map<string, { text: string; failed: boolean }>();

function keepDraft(conversationId: string | null, text: string, failed = false) {
  if (!conversationId) return;
  if (text) drafts.set(conversationId, { text, failed });
  else drafts.delete(conversationId);
}

/** A message that could not be sent, in front of what was typed since. */
const withUnsent = (unsent: string, typed: string) => (typed.trim() ? `${unsent}\n${typed}` : unsent);

interface AgentChatProps {
  agentId: string;
  agentName: string;
  needsSetup: boolean;
  /** The person's one continuous chat with the agent; null while it opens. */
  conversationId: string | null;
  /** The chat could not be opened. */
  openFailed?: boolean;
  onRetryOpen?: () => void;
  /** Open the settings sheet on its Routines tab. */
  onOpenRoutines: () => void;
  /** Work a link asks to open (`?show=`). */
  openWork?: string | null;
}

/** One line for an action the agent parked for approval, under its reply and once it is decided. */
function ApprovalNote({ state, toolName, args }: Readonly<{ state: ApprovalState; toolName: string; args?: unknown }>) {
  const items = useWork()?.items;
  const t = getTranslations('common').agents.detail.approvals;
  const look = {
    waiting: { Icon: Clock, text: t.waiting, tone: '' },
    approved: { Icon: CheckCircle2, text: t.approvedAction, tone: 'text-emerald-600' },
    rejected: { Icon: XCircle, text: t.rejectedAction, tone: 'text-destructive' },
    handled: { Icon: Clock, text: t.handled, tone: '' },
  }[state];
  return (
    <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
      <look.Icon className={cn('h-3.5 w-3.5 shrink-0', look.tone)} />
      {look.text.replace('{action}', () => approvalAction(toolName, args, items))}
    </p>
  );
}

function AssistantTurn({
  item,
  approvalState,
  questionActive,
  onAnswer,
  onOpenRoutines,
  pendingAnswer,
}: Readonly<{
  item: Extract<ThreadItem, { kind: 'assistant' }>;
  /** The answer being sent for this turn's open question. */
  pendingAnswer: string | null;
  approvalState: (approvalId: string, askedAt: string) => ApprovalState;
  questionActive: boolean;
  onAnswer: (text: string) => void;
  onOpenRoutines: () => void;
}>) {
  const t = getTranslations('common').agents.detail;
  return (
    <div className="space-y-2.5 animate-in fade-in duration-200">
      {item.routineName !== null && (
        <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <CalendarClock className="h-3.5 w-3.5" />
          {item.routineName ? t.routineNotice.postedBy.replace('{name}', item.routineName) : t.routineNotice.postedByRoutine}
        </p>
      )}
      <DelegationSteps delegations={item.delegations} />
      {item.outcome && (
        <ApprovalNote state={item.outcome.approved ? 'approved' : 'rejected'} toolName={item.outcome.toolName} args={item.outcome.args} />
      )}
      {(item.content || !item.outcome) && <AssistantMessage content={item.content} createdAt={item.createdAt} />}
      {item.approvals.map((approval) => (
        <ApprovalNote
          key={approval.approvalId}
          state={approvalState(approval.approvalId, item.createdAt)}
          toolName={approval.toolName}
          args={approval.args}
        />
      ))}
      {item.routines.map((routine) => (
        <RoutineNotice key={routine.routineId} routine={routine} onManage={onOpenRoutines} />
      ))}
      <ToolSteps steps={item.steps} />
      {item.questions.map(({ question, answer }) => (
        <QuestionCard
          key={question.question}
          question={question}
          answer={answer ?? pendingAnswer}
          active={questionActive && answer === null}
          onAnswer={onAnswer}
        />
      ))}
    </div>
  );
}

export function AgentChat({
  agentId,
  agentName,
  needsSetup,
  conversationId,
  openFailed = false,
  onRetryOpen,
  onOpenRoutines,
  openWork,
}: Readonly<AgentChatProps>) {
  const t = getTranslations('common').agents.detail;
  const qc = useQueryClient();
  const completeTurn = useCompleteConversationTurn();
  const loadOlderPage = useLoadOlderMessages();

  const [input, setInput] = useState('');
  const changeInput = useCallback(
    (value: string) => {
      keepDraft(conversationId, value);
      setInput(value);
    },
    [conversationId],
  );
  // "Ask about this" on a visual puts the follow-up in the composer.
  const { ask: askAboutVisual, composerRef } = usePrefillComposer(changeInput);
  const [pendingUser, setPendingUser] = useState<string | null>(null);
  const [awaitingAfterId, setAwaitingAfterId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stillWorking, setStillWorking] = useState(false);
  /**
   * Once older pages are loaded: every message seen so far, oldest first. The
   * live query is a sliding window of the newest page, so messages leaving it
   * are kept here instead of vanishing from the middle of the chat.
   */
  const [older, setOlder] = useState<WeldAgentMessage[]>([]);
  const [olderExhausted, setOlderExhausted] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);
  /** The newest message is in view, so a new one is scrolled to. */
  const followingRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  /** A reply came in while the reader was further up. */
  const [unseen, setUnseen] = useState(false);
  /** A send is under way: a second click or Enter before the screen updates must not send twice. */
  const sendingRef = useRef(false);
  /** The conversation on screen; null once this chat is left. */
  const openConversationRef = useRef<string | null>(null);
  /** The message whose reply never came: not waited for again. */
  const gaveUpOnRef = useRef<string | null>(null);
  /** The newest reply already acted on; undefined until the history first loads. */
  const handledReplyRef = useRef<string | null | undefined>(undefined);

  const { data: pendingApprovals = [] } = useAgentApprovals(agentId, {
    refetchInterval: awaitingAfterId ? APPROVALS_POLL_WHILE_WAITING_MS : undefined,
  });

  // Another agent's chat: drop this one's in-flight state and history pages.
  useEffect(() => {
    openConversationRef.current = conversationId;
    const draft = conversationId ? drafts.get(conversationId) : undefined;
    setInput(draft?.text ?? '');
    setPendingUser(null);
    setAwaitingAfterId(null);
    setError(draft?.failed ? t.chat.sendFailed : null);
    setOlder([]);
    setOlderExhausted(false);
    followingRef.current = true;
    setUnseen(false);
    handledReplyRef.current = undefined;
    return () => {
      openConversationRef.current = null;
    };
  // Only for another chat, not when the texts change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  const { data: latest = [], isLoading, isError, isFetching, refetch } = useWeldAgentConversationMessages(conversationId, PAGE_SIZE, {
    refetchInterval: awaitingAfterId ? 1500 : false,
  });
  // After paging back, fold each new window into what was kept.
  useEffect(() => {
    if (latest.length === 0) return;
    setOlder((current) => (current.length === 0 ? current : mergeMessages(current, latest)));
  }, [latest]);
  const messages = useMemo(() => mergeMessages(older, latest), [older, latest]);
  const hasOlder = !olderExhausted && (older.length > 0 || latest.length >= PAGE_SIZE);

  const loadOlder = useCallback(async () => {
    const first = messages[0];
    if (!conversationId || !first || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await loadOlderPage(conversationId, first.id, PAGE_SIZE);
      if (page.length < PAGE_SIZE) setOlderExhausted(true);
      setOlder((current) => mergeMessages(page, current, latest));
    } catch (err) {
      setError(errorMessage(err, t.chat.loadOlderFailed));
    } finally {
      setLoadingOlder(false);
    }
  }, [conversationId, latest, loadOlderPage, loadingOlder, messages, t.chat.loadOlderFailed]);

  const replies = useMemo(() => messages.filter((m) => m.role === 'assistant'), [messages]);
  const seeWork = useSeeWork(conversationId);
  useWorkInChat(replies, !!conversationId && !isLoading, {
    open: openWork,
    onSeen: seeWork,
  });
  useLiveWork({ active: Boolean(awaitingAfterId) || completeTurn.isPending, conversationId });
  // The spreadsheet open next to the chat, and the cells selected in it, go with what is asked.
  const workContext = useWorkContext();

  const thread = useMemo(() => buildThread(messages), [messages]);
  const question = openQuestion(thread);
  const lastId = thread[thread.length - 1]?.id;
  const pendingApprovalIds = useMemo(() => new Set(pendingApprovals.map((a) => a.id)), [pendingApprovals]);

  // Approvals the thread mentions that are no longer pending: how did they end?
  const showsSettledApproval = thread.some(
    (item) => item.kind === 'assistant' && item.approvals.some((a) => !pendingApprovalIds.has(a.approvalId)),
  );
  const { data: decidedApprovals } = useDecidedApprovals(agentId, showsSettledApproval);
  const approvalState = useCallback(
    (approvalId: string, askedAt: string) =>
      approvalStateOf(approvalId, pendingApprovalIds, decidedApprovals, askedAt),
    [pendingApprovalIds, decidedApprovals],
  );

  // A reply landed (from this turn, a routine, or another tab): the agent may
  // have parked an action for approval or edited itself (setup, routines,
  // skills, memory), so refresh what the screen shows about it.
  const newestReply = useMemo(() => [...messages].reverse().find((m) => m.role === 'assistant'), [messages]);
  useEffect(() => {
    if (!conversationId || isLoading) return;
    const id = newestReply?.id ?? null;
    if (handledReplyRef.current === undefined) {
      // The history that was already there when the chat opened is not news.
      handledReplyRef.current = id;
      return;
    }
    if (handledReplyRef.current === id || !newestReply) return;
    handledReplyRef.current = id;
    void qc.invalidateQueries({ queryKey: agentParityKeys.approvals(agentId) });
    const changes = agentChangesIn(newestReply);
    if (needsSetup || changes.agent) void qc.invalidateQueries({ queryKey: agentKeys.all });
    if (changes.routines) void qc.invalidateQueries({ queryKey: agentParityKeys.routines(agentId) });
    if (changes.skills) void qc.invalidateQueries({ queryKey: agentParityKeys.skills(agentId) });
    if (changes.memories) void qc.invalidateQueries({ queryKey: agentParityKeys.memories(agentId) });
  }, [agentId, conversationId, isLoading, needsSetup, newestReply, qc]);

  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  // Opened while the agent is still answering (after a reload, or coming back
  // from another page): keep waiting for that reply.
  useEffect(() => {
    if (awaitingAfterId) return;
    const open = unansweredMessage(messages, Date.now(), REPLY_TIMEOUT_MS);
    if (open && open.id !== gaveUpOnRef.current) setAwaitingAfterId(open.id);
  }, [messages, awaitingAfterId]);

  // The cloud reply landed: drop the optimistic bubble and stop polling.
  useEffect(() => {
    if (!awaitingAfterId) return;
    if (!messages.some((m) => m.id === awaitingAfterId)) return;
    setPendingUser(null);
    if (hasReply(messages, awaitingAfterId)) setAwaitingAfterId(null);
  }, [messages, awaitingAfterId]);

  // Never leave the typing indicator stuck if the reply never lands.
  useEffect(() => {
    setStillWorking(false);
    if (!awaitingAfterId) return;
    // A turn that was already running when the chat opened has used part of its time.
    const askedAt = messagesRef.current.find((m) => m.id === awaitingAfterId)?.createdAt;
    const elapsed = askedAt ? Math.max(0, Date.now() - new Date(askedAt).getTime()) : 0;
    const reassure = window.setTimeout(() => setStillWorking(true), Math.max(0, STILL_WORKING_AFTER_MS - elapsed));
    const giveUp = window.setTimeout(() => {
      gaveUpOnRef.current = awaitingAfterId;
      setAwaitingAfterId(null);
      setPendingUser(null);
      setError(t.chat.replyTimedOut);
      if (conversationId) {
        void qc.invalidateQueries({ queryKey: weldagentKeys.conversationMessages(conversationId) });
      }
    }, Math.max(0, REPLY_TIMEOUT_MS - elapsed));
    return () => {
      window.clearTimeout(reassure);
      window.clearTimeout(giveUp);
    };
  }, [awaitingAfterId, conversationId, qc, t.chat.replyTimedOut]);

  const isWaiting = Boolean(awaitingAfterId) || completeTurn.isPending;
  const busy = isWaiting || !conversationId;
  /** The chat itself, or its messages, could not be loaded: say so, never load forever. */
  const loadFailed = openFailed || (isError && !isFetching && messages.length === 0);
  const loadingChat = !loadFailed && (!conversationId || ((isLoading || isError) && messages.length === 0));

  // Open at the newest message, and hold it there while the thread settles
  // (markdown and late history change its height) unless the reader scrolls.
  const hasThread = thread.length > 0;
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const content = contentRef.current;
    if (!hasThread || !scroller || !content) return;
    let pinned = true;
    const toBottom = () => {
      if (pinned) scroller.scrollTop = scroller.scrollHeight;
    };
    const release = () => {
      pinned = false;
    };
    toBottom();
    const observer = new ResizeObserver(toBottom);
    observer.observe(content);
    scroller.addEventListener('wheel', release, { passive: true });
    scroller.addEventListener('touchstart', release, { passive: true });
    scroller.addEventListener('pointerdown', release);
    const timer = window.setTimeout(release, OPEN_PIN_MS);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      scroller.removeEventListener('wheel', release);
      scroller.removeEventListener('touchstart', release);
      scroller.removeEventListener('pointerdown', release);
    };
  }, [hasThread]);

  // Whether the reader is at the newest message. Only scrolling up leaves it,
  // so our own scroll down (still on its way) does not count as leaving.
  const trackReader = (event: UIEvent<HTMLDivElement>) => {
    const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
    const atEnd = scrollHeight - scrollTop - clientHeight < AT_END_PX;
    if (atEnd) {
      followingRef.current = true;
      setUnseen(false);
    } else if (scrollTop < lastScrollTopRef.current) {
      followingRef.current = false;
    }
    lastScrollTopRef.current = scrollTop;
  };
  const scrollToEnd = () => scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });

  // Follow the newest message (not older pages loaded above it), unless the
  // reader scrolled up: then a button says there is one.
  const newestId = newestReply?.id;
  const newestSeenRef = useRef(newestId);
  useEffect(() => {
    const isNew = newestSeenRef.current !== newestId;
    newestSeenRef.current = newestId;
    if (followingRef.current) scrollToEnd();
    else if (isNew) setUnseen(true);
  }, [lastId, newestId, pendingUser, isWaiting]);

  const send = useCallback(
    // `fromField`: the text comes from the message field (not from a question
    // card), so sending empties it and a failure puts the text back.
    async (raw: string, fromField = false) => {
      const content = raw.trim();
      const id = conversationId;
      if (!content || busy || !id || sendingRef.current) return;
      sendingRef.current = true;
      setError(null);
      // Your own message is always shown.
      followingRef.current = true;
      if (fromField) changeInput('');
      setPendingUser(content);

      try {
        // The setup interview waits for its reply so a configuration error
        // shows at once; live agents reply in the background.
        const result = await completeTurn.mutateAsync({
          conversationId: id,
          content,
          agentId,
          wait: needsSetup,
          timezone: browserTimezone(),
          context: workContext,
        });
        if (result?.pending && result.userMessage?.id) {
          setAwaitingAfterId(result.userMessage.id);
          return;
        }
        setPendingUser(null);
        await qc.invalidateQueries({ queryKey: weldagentKeys.conversationMessages(id) });
      } catch (err) {
        if (openConversationRef.current !== id) {
          if (fromField) keepDraft(id, withUnsent(content, drafts.get(id)?.text ?? ''), true);
          return;
        }
        setPendingUser(null);
        setAwaitingAfterId(null);
        setError(errorMessage(err, t.chat.sendFailed));
        if (fromField) {
          const text = withUnsent(content, drafts.get(id)?.text ?? '');
          keepDraft(id, text, true);
          setInput(text);
        }
      } finally {
        sendingRef.current = false;
      }
    },
    [agentId, busy, changeInput, completeTurn, conversationId, needsSetup, qc, t.chat.sendFailed, workContext],
  );

  useWorkChat(
    {
      busy,
      reply: newestReply ?? null,
      question,
      needsYou: !!error || pendingApprovals.length > 0,
      send: (text) => void send(text),
    },
    !!pendingUser,
  );

  const empty = thread.length === 0 && !pendingUser && Boolean(conversationId) && !loadingChat && !loadFailed;

  let placeholder = t.chat.inputPlaceholder.replace('{name}', agentName);
  if (question) placeholder = t.questions.composerPlaceholder;
  else if (needsSetup) placeholder = t.setup.composerPlaceholder;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={scrollerRef} onScroll={trackReader} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 sm:px-6">
          {loadingChat && <ChatSkeleton />}
          {loadFailed && (
            <div className="flex flex-1 items-center justify-center py-16">
              <ErrorState onRetry={() => (openFailed ? onRetryOpen?.() : void refetch())} />
            </div>
          )}
          {empty && needsSetup && <SetupWelcome />}
          {empty && !needsSetup && (
            <div className="flex flex-1 flex-col items-center justify-center gap-1.5 py-16 text-center">
              <p className="text-lg font-medium">{t.chat.emptyTitle}</p>
              <p className="text-sm text-muted-foreground">{t.chat.emptyHint.replace('{name}', agentName)}</p>
            </div>
          )}
          {!empty && !loadingChat && !loadFailed && (
            <ChatVisualActionsProvider ask={busy ? undefined : askAboutVisual}>
              <div ref={contentRef} className="space-y-6 py-6">
                {hasOlder && (
                  <div className="flex justify-center">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 text-xs text-muted-foreground"
                      disabled={loadingOlder}
                      onClick={() => void loadOlder()}
                    >
                      {loadingOlder ? t.chat.loadingOlder : t.chat.loadOlder}
                    </Button>
                  </div>
                )}
                {thread.map((item) => {
                  if (item.kind === 'assistant') {
                    return (
                      <AssistantTurn
                        key={item.id}
                        item={item}
                        approvalState={approvalState}
                        questionActive={!busy}
                        onAnswer={(text) => void send(text)}
                        onOpenRoutines={onOpenRoutines}
                        pendingAnswer={item.id === lastId && question ? pendingUser : null}
                      />
                    );
                  }
                  // An answer to a question card is shown on the card itself.
                  if (item.answersQuestion) return null;
                  return <UserMessage key={item.id}>{item.content}</UserMessage>;
                })}
                {pendingUser && !question && (
                  <div className="animate-in fade-in duration-150">
                    <UserMessage>{pendingUser}</UserMessage>
                  </div>
                )}
                {isWaiting && <TypingIndicator label={stillWorking ? t.chat.stillWorking : null} />}
                <div ref={scrollEndRef} />
              </div>
            </ChatVisualActionsProvider>
          )}
        </div>
      </div>

      <div className="relative shrink-0 px-4 pb-4 pt-2 sm:px-6">
        {unseen && (
          <Button
            size="sm"
            variant="outline"
            className="absolute bottom-full left-1/2 mb-2 -translate-x-1/2 gap-1.5 rounded-full bg-background shadow-md"
            onClick={() => {
              followingRef.current = true;
              setUnseen(false);
              scrollToEnd();
            }}
          >
            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
            {t.chat.newMessage}
          </Button>
        )}
        <div ref={composerRef} className="mx-auto w-full max-w-3xl">
          {error && <p className="mb-2 px-1 text-sm text-destructive animate-in fade-in">{error}</p>}
          <ApprovalBar agentId={agentId} />
          <OpenSheetLine sheet={workContext?.sheet} />
          <AgentComposer
            value={input}
            onChange={changeInput}
            onSubmit={(text) => void send(text, true)}
            placeholder={placeholder}
            isSending={isWaiting}
            disabled={!conversationId}
            suggestions={empty && needsSetup ? getSetupStarters() : undefined}
            variant="stacked"
            autoFocus
          />
          {question && <p className="mt-1.5 px-1 text-[11px] text-muted-foreground">{t.questions.keyboardHint}</p>}
        </div>
      </div>
    </div>
  );
}
