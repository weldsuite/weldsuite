import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useAtom } from 'jotai';
import { Check, ChevronDown, SquarePen, X } from 'lucide-react';
import { splitQuestionMarkers } from '@weldsuite/app-api-client/schemas/weldagent-questions';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { DRAWER_TITLE_CLASS, DrawerHeader, DrawerHeaderButton } from '@/components/layout/drawer-header';
import { FloatingDrawer, FLOATING_DRAWER_WIDTH } from '@/components/layout/floating-drawer';
import { AgentChatInput, AgentSuggestions, getDefaultAgentSuggestions } from './agent-chat-input';
import { chatTitleFrom } from './chat-title';
import { InlineTextEditor } from '@/components/shared/inline-text-editor';
import { AssistantMessage, TypingIndicator, UserMessage } from './chat/chat-message';
import { QuestionCard } from './chat/question-card';
import { ChatVisualActionsProvider, usePrefillComposer } from './visuals/visual-actions-context';
import { chatContextOf } from './work/chat-context';
import { OpenSheetLine } from './work/open-sheet-line';
import { useLiveWork, useWorkInChat } from './work/use-work-in-chat';
import { useWork, WorkProvider } from './work/work-context';
import { WorkListButton } from './work/work-list';
import { questionOf, useWorkChat } from './work/lead';
import { WorkPanel } from './work/work-panel';
import { getWorkStrings } from './work/work-text';
import { panelChat, panelSessionAtom } from './panel-session';
import { getTranslations } from '@/lib/i18n';
import { usePathname } from '@/lib/router';
import { cn } from '@/lib/utils';
import { useWeldAgentChat, type ChatMessage } from '@/hooks/queries/use-ai-chat';
import { runsHere } from '@/app/agents/components/agent-state';
import { useAgents } from '@/hooks/queries/use-agent-queries';
import { useBetaAppCodes } from '@/hooks/queries/use-settings-queries';
import { BetaBadge } from '@/components/layout/beta-badge';
import type { EntityContext } from '@/lib/weldagent/tools/types';

interface WeldAgentPanelProps {
  isOpen: boolean;
  onClose: () => void;
  entityContext?: EntityContext;
  width?: number;
  disableAnimation?: boolean;
  className?: string;
  prefillText?: string | null;
  onPrefillConsumed?: () => void;
}

/** One rendered turn: streamed questions are lifted out of the reply text. */
function PanelMessage({
  message,
  answer,
  isLast,
  isSending,
  onAnswer,
}: Readonly<{
  message: ChatMessage;
  answer: string | null;
  isLast: boolean;
  isSending: boolean;
  onAnswer: (text: string) => void;
}>) {
  const { text, questions } = useMemo(() => splitQuestionMarkers(message.content), [message.content]);
  if (message.role === 'user') return <UserMessage>{message.content}</UserMessage>;
  if (!text && questions.length === 0) return isSending && isLast ? <TypingIndicator /> : null;
  return (
    <div className="space-y-2.5">
      <AssistantMessage content={text} className="text-sm" streaming={isSending && isLast} />
      {questions.map((question) => (
        <QuestionCard
          key={question.question}
          question={question}
          answer={answer}
          active={isLast && !isSending && answer === null}
          onAnswer={onAnswer}
        />
      ))}
    </div>
  );
}

/** The Agent drawer: the chat, and over the page beside it what the agent shows. */
export function WeldAgentPanel(props: Readonly<WeldAgentPanelProps>) {
  const { data: agents } = useAgents();
  const [session] = useAtom(panelSessionAtom);
  const agent = agents?.find((a) => a.id === session.agentId);
  return (
    <WorkProvider agentName={agent?.name ?? getTranslations('common').ai.chat.generalAgent}>
      <PanelChat {...props} />
    </WorkProvider>
  );
}

function PanelChat({
  isOpen,
  onClose,
  entityContext,
  width = FLOATING_DRAWER_WIDTH,
  disableAnimation = false,
  className,
  prefillText,
  onPrefillConsumed,
}: Readonly<WeldAgentPanelProps>) {
  const t = getTranslations('common').ai.chat;
  const pathname = usePathname();
  const { data: allAgents, isSuccess: agentsLoaded } = useAgents();
  const agents = useMemo(() => (allAgents ?? []).filter(runsHere), [allAgents]);
  const { data: betaAppCodes } = useBetaAppCodes();
  // The agent and the conversation outlive the panel: it unmounts on close and
  // remounts on another module's page.
  const [session, setSession] = useAtom(panelSessionAtom);
  const selectedAgent = agents.find((a) => a.id === session.agentId) ?? null;
  // An agent that was deleted (or is no longer visible) falls back to WeldAgent.
  const selectedAgentId = selectedAgent || !agentsLoaded ? session.agentId : '';

  const chatContext = useMemo(() => chatContextOf(entityContext), [entityContext]);
  const openSheet = chatContext?.sheet;
  const { messages, sendMessage, retry, reset, isSending, error } = useWeldAgentChat({
    system: entityContext?.customSystemPrompt,
    agentId: selectedAgentId || null,
    context: chatContext,
    store: panelChat,
  });

  const replies = useMemo(() => messages.filter((m) => m.role === 'assistant'), [messages]);
  useWorkInChat(replies, true);
  useLiveWork({ active: isSending, conversationId: null });
  const work = useWork();
  const full = !!work?.open && work.mode === 'full';

  const [input, setInput] = useState('');
  // "Ask about this" on a visual puts the follow-up in the composer.
  const { ask: askAboutVisual, composerRef } = usePrefillComposer(setInput);
  const scrollEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (prefillText) {
      setInput(prefillText);
      onPrefillConsumed?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefillText]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, isSending]);

  const submit = useCallback(
    (text: string) => {
      if (!text.trim() || isSending) return;
      sendMessage(text);
      setInput('');
    },
    [isSending, sendMessage],
  );

  const newestReply = replies.at(-1);
  useWorkChat({
    busy: isSending,
    reply: newestReply ?? null,
    question: questionOf(newestReply?.content),
    needsYou: !!error,
    send: submit,
  });

  const switchAgent = (id: string) => {
    setSession({ agentId: id, title: '' });
    reset();
    setInput('');
  };

  const isEmpty = messages.length === 0;
  const contextSuggestions = entityContext?.suggestedPrompts?.slice(0, 3) ?? [];
  const suggestions = contextSuggestions.length > 0 ? contextSuggestions : getDefaultAgentSuggestions();
  // The generic chips are for the general assistant, and the Home page already
  // shows the same ones right next to the panel.
  const onHome = pathname === '/' || pathname === '';
  const showSuggestions = isEmpty && !input.trim() && !selectedAgent && !onHome;
  const lastAssistantId = [...messages].reverse().find((m) => m.role === 'assistant')?.id;
  const firstUserMessage = messages.find((m) => m.role === 'user');
  // A name the user typed in the header wins; otherwise the first message names it.
  const chatTitle =
    session.title || (firstUserMessage && chatTitleFrom(firstUserMessage.content)) || t.untitledChat;

  return (
    <>
      {/* Over the page, up to the drawer: the page waits behind it as it was. */}
      <WorkPanel
        backLabel={getWorkStrings().backPage}
        className="md:absolute md:inset-y-0 md:left-0 md:right-[var(--drawer-width)] md:z-30"
        style={{ '--drawer-width': full ? '0px' : `${width}px` } as CSSProperties}
      />
      <FloatingDrawer
        isOpen={isOpen}
        width={width}
        skipAnimation={disableAnimation}
        className={cn(className, full && 'md:hidden')}
        data-testid="weldagent-panel"
      >
        <DrawerHeader
          actions={
            <>
              <WorkListButton />
              <DrawerHeaderButton
                onClick={() => {
                  work?.close();
                  reset();
                  setInput('');
                  setSession((prev) => ({ ...prev, title: '' }));
                }}
                title={t.newChat}
                aria-label={t.newChat}
              >
                <SquarePen className="h-4 w-4" />
              </DrawerHeaderButton>
              <DrawerHeaderButton onClick={onClose} aria-label={t.close}>
                <X className="h-4 w-4" />
              </DrawerHeaderButton>
            </>
        }
      >
        {/* The chat's name: its first message, or "Untitled chat" until one is
            sent. Click to rename it, like other titles (Enter saves, Escape cancels).
            It has all the room up to the buttons on the right, so it shows in
            full and only cuts off with "…" when it reaches them. */}
        <div className="min-w-0 flex-1 px-1.5" data-testid="weldagent-chat-title">
          <InlineTextEditor
            value={chatTitle}
            onSave={(next) => setSession((prev) => ({ ...prev, title: chatTitleFrom(next) }))}
            singleLine
            label={t.chatTitleLabel}
            className={DRAWER_TITLE_CLASS}
          />
        </div>
        {/* With workspace agents, which one answers is picked here, after the name. */}
        {agents.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex max-w-[45%] shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                aria-label={t.chooseAgent}
              >
                <span className="truncate">{selectedAgent?.name ?? t.generalAgent}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-64">
              <DropdownMenuItem onSelect={() => switchAgent('')} className="flex items-center justify-between">
                <span>{t.generalAgent}</span>
                {!selectedAgent && <Check className="h-3.5 w-3.5" />}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {agents.map((a) => (
                <DropdownMenuItem
                  key={a.id}
                  onSelect={() => switchAgent(a.id)}
                  className="flex items-center justify-between gap-2"
                >
                  <span className="min-w-0 truncate">{a.name}</span>
                  {a.id === selectedAgent?.id ? (
                    <Check className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    a.status !== 'active' && (
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {getTranslations('common').agents.status[a.status]}
                      </span>
                    )
                  )}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        {betaAppCodes?.has('weldagent') ? <BetaBadge variant="inline" /> : null}
      </DrawerHeader>

      <div className="flex-1 overflow-y-auto px-4 py-4">
        {isEmpty && (
          <div className="flex h-full flex-col items-center justify-center gap-1 text-center">
            <p className="text-sm font-medium text-foreground">{t.emptyTitle}</p>
            {!selectedAgent && <p className="max-w-xs text-sm text-muted-foreground">{t.emptyBody}</p>}
          </div>
        )}
        {!isEmpty && (
          <ChatVisualActionsProvider ask={isSending ? undefined : askAboutVisual}>
            <div className="flex flex-col gap-5">
              {messages.map((m, index) => (
                <PanelMessage
                  key={m.id}
                  message={m}
                  answer={messages.slice(index + 1).find((later) => later.role === 'user')?.content ?? null}
                  isLast={m.id === lastAssistantId && index === messages.length - 1}
                  isSending={isSending}
                  onAnswer={submit}
                />
              ))}
              <div ref={scrollEndRef} />
            </div>
          </ChatVisualActionsProvider>
        )}
      </div>

      {error && (
        <div className="mx-3 mb-2 flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <span>{error === 'credits' ? t.insufficientCredits : t.error}</span>
          {error === 'generic' && (
            <button type="button" onClick={retry} className="font-medium underline underline-offset-2 hover:opacity-80">
              {t.retry}
            </button>
          )}
        </div>
      )}

      {showSuggestions && (
        <div className="flex-shrink-0 px-3 pb-2">
          <AgentSuggestions suggestions={suggestions} onSelect={submit} />
        </div>
      )}

      <div ref={composerRef} className={cn('flex-shrink-0 px-3 pb-3', !isEmpty && 'pt-1')}>
        <OpenSheetLine sheet={openSheet} />
        <AgentChatInput
          value={input}
          onChange={setInput}
          onSubmit={submit}
          placeholder={selectedAgent ? t.messageAgent.replace('{name}', selectedAgent.name) : t.placeholder}
          isSending={isSending}
          variant="stacked"
        />
      </div>
    </FloatingDrawer>
    </>
  );
}
