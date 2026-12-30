import { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Plus, SquarePen, X } from 'lucide-react';
import { splitQuestionMarkers } from '@weldsuite/app-api-client/schemas/weldagent-questions';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { AgentChatInput } from '@/components/weldagent/agent-chat-input';
import { AssistantMessage, TypingIndicator, UserMessage } from '@/components/weldagent/chat/chat-message';
import { useWeldAgentChat, type ChatStore } from '@/hooks/queries/use-ai-chat';
import { getDesktop } from '@/lib/desktop';
import { useI18n } from '@/lib/i18n/provider';
import type { BrowserPageText, BrowserPanelState } from '@/types/weldsuite-desktop';
import { usePageText, type PanelPage } from './use-panel';

/** The page on screen, and two others to compare it with. */
const MAX_PAGES = 3;
const MAX_SELECTION = 5000;

function forAgent(page: BrowserPageText) {
  return {
    url: page.url,
    title: page.title,
    text: page.text,
    ...(page.selection && { selection: page.selection.slice(0, MAX_SELECTION) }),
  };
}

/** Ask WeldAgent about the website on screen: summarise it, or compare it with others that are open. */
export function AgentSection({
  page,
  tabs,
  store,
}: Readonly<{ page: PanelPage; tabs: BrowserPanelState['tabs']; store: ChatStore }>) {
  const { t, format } = useI18n();
  const texts = t.browserPanel.agent;
  const chatTexts = t.common.ai.chat;
  const reading = usePageText(page);
  const [others, setOthers] = useState<{ tabId: number; page: BrowserPageText }[]>([]);
  // A tab that was closed, went to another page or came on screen itself is
  // not compared with any more.
  const compared = others.filter((other) =>
    tabs.some((tab) => tab.id === other.tabId && tab.url === other.page.url && tab.id !== page.tabId),
  );
  const pages = [...(reading.status === 'read' ? [reading.page] : []), ...compared.map((other) => other.page)];
  const { messages, sendMessage, retry, reset, isSending, error } = useWeldAgentChat({
    store,
    context: pages.length > 0 ? { pages: pages.map(forAgent) } : undefined,
  });
  const [input, setInput] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages, isSending]);

  const add = async (tabId: number) => {
    const text = await getDesktop()?.browser?.panel.read(tabId).catch(() => null);
    if (text) setOthers((before) => [...before.filter((other) => other.tabId !== tabId), { tabId, page: text }]);
  };
  const ask = (question: string) => {
    if (!question.trim() || isSending || reading.status !== 'read') return;
    sendMessage(question);
    setInput('');
  };

  const suggestions = compared.length > 0 ? [texts.compare] : [texts.summarize, texts.company, texts.keyFacts];
  const lastId = messages.at(-1)?.id;

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-1.5 border-b px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-muted-foreground">{texts.reading}</p>
          {messages.length > 0 && (
            <Button variant="ghost" size="icon" className="size-6" aria-label={texts.newChat} title={texts.newChat} onClick={reset}>
              <SquarePen className="size-3.5" />
            </Button>
          )}
        </div>
        <PageRow title={page.title || page.url} />
        {compared.map((other) => (
          <PageRow
            key={other.tabId}
            title={other.page.title || other.page.url}
            removeLabel={format(texts.removePage, { title: other.page.title })}
            onRemove={() => setOthers((before) => before.filter((each) => each.tabId !== other.tabId))}
          />
        ))}
        {compared.length + 1 < MAX_PAGES && (
          <AddPage
            tabs={tabs.filter((tab) => tab.web && tab.id !== page.tabId && compared.every((other) => other.tabId !== tab.id))}
            onAdd={(tabId) => void add(tabId)}
          />
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {messages.length === 0 ? (
          <div className="space-y-3">
            <div className="space-y-1">
              <p className="text-sm font-medium">{texts.title}</p>
              <p className="text-sm text-muted-foreground">
                {reading.status === 'failed' ? t.browserPanel.unreadable : texts.body}
              </p>
            </div>
            <div className="flex flex-col items-start gap-1.5">
              {suggestions.map((suggestion) => (
                <Button
                  key={suggestion}
                  variant="outline"
                  size="sm"
                  className="h-auto max-w-full py-1.5 text-left font-normal whitespace-normal"
                  disabled={reading.status !== 'read'}
                  onClick={() => ask(suggestion)}
                >
                  {suggestion}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-5" aria-live="polite">
            {messages.map((message) => (
              <Message
                key={message.id}
                role={message.role}
                content={message.content}
                streaming={isSending && message.id === lastId}
              />
            ))}
            <div ref={endRef} />
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="mx-3 mb-2 flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <span>{error === 'credits' ? chatTexts.insufficientCredits : chatTexts.error}</span>
          {error === 'generic' && (
            <button type="button" onClick={retry} className="font-medium underline underline-offset-2 hover:opacity-80">
              {chatTexts.retry}
            </button>
          )}
        </div>
      )}
      <div className="shrink-0 px-3 pb-3">
        <AgentChatInput
          value={input}
          onChange={setInput}
          onSubmit={ask}
          placeholder={texts.placeholder}
          isSending={isSending}
          disabled={reading.status !== 'read'}
          variant="stacked"
        />
      </div>
    </div>
  );
}

function Message({ role, content, streaming }: Readonly<{ role: 'user' | 'assistant'; content: string; streaming: boolean }>) {
  const { text, questions } = useMemo(() => splitQuestionMarkers(content), [content]);
  if (role === 'user') return <UserMessage>{content}</UserMessage>;
  if (!text && questions.length === 0) return streaming ? <TypingIndicator /> : null;
  // A question it asks back is answered by typing.
  return (
    <AssistantMessage
      content={[text, ...questions.map((each) => each.question)].filter(Boolean).join('\n\n')}
      className="text-sm"
      streaming={streaming}
    />
  );
}

function PageRow({ title, removeLabel, onRemove }: Readonly<{ title: string; removeLabel?: string; onRemove?: () => void }>) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <FileText className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{title}</span>
      {onRemove && (
        <Button variant="ghost" size="icon" className="size-6" aria-label={removeLabel} onClick={onRemove}>
          <X className="size-3.5" />
        </Button>
      )}
    </div>
  );
}

function AddPage({ tabs, onAdd }: Readonly<{ tabs: BrowserPanelState['tabs']; onAdd: (tabId: number) => void }>) {
  const { t } = useI18n();
  const texts = t.browserPanel.agent;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="-ml-2 h-7 px-2 text-xs text-muted-foreground">
          <Plus className="size-3.5" />
          {texts.compareWith}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        {tabs.length === 0 && <DropdownMenuItem disabled>{texts.noOtherPages}</DropdownMenuItem>}
        {tabs.map((tab) => (
          <DropdownMenuItem key={tab.id} onSelect={() => onAdd(tab.id)}>
            <span className="truncate">{tab.title || tab.url}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
