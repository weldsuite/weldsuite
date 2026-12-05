import { lazy, Suspense, useMemo, useState, type ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CheckCircle2, ChevronRight, XCircle } from 'lucide-react';
import { hasReplyMarkers, splitReplyParts, type ReplyPart } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { cn } from '@/lib/utils';
import { getLocale } from '@weldsuite/i18n';
import { plural } from '@weldsuite/i18n/plural';
import { getTranslations } from '@/lib/i18n';
import { renderChatTokens } from '@/app/weldchat/lib/render-tokens';
import { EntityMentionChip } from '@/app/weldchat/components/entity-mention-chip';

/** A message's text with the records it tags (`<@sheet:id|Budget>`) shown as chips. */
function withRecordChips(text: string): ReactNode {
  if (!text.includes('<@')) return text;
  return renderChatTokens(text, {
    renderUser: (seg, key) => <span key={key}>@{seg.displayName ?? seg.userId}</span>,
    renderEntity: (seg, key) => (
      <EntityMentionChip key={key} type={seg.entityType} id={seg.entityId} fallbackLabel={seg.label} />
    ),
  });
}

export function UserMessage({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[min(85%,560px)] whitespace-pre-wrap break-words rounded-2xl bg-muted px-4 py-2.5 text-[15px] leading-relaxed text-foreground">
        {typeof children === 'string' ? withRecordChips(children) : children}
      </div>
    </div>
  );
}

/** GitHub-flavoured markdown: agents answer with tables, strikethrough and bare links. */
const REMARK_PLUGINS = [remarkGfm];

const MARKDOWN_COMPONENTS: Components = {
  // A wide table scrolls inside the reply instead of widening the chat.
  table: ({ node: _node, ...props }) => (
    <div className="my-2 overflow-x-auto rounded-lg border">
      <table {...props} className="my-0 w-full text-[13px]" />
    </div>
  ),
};

// Charts pull in recharts: loaded only when a reply shows a visual.
const ChatVisual = lazy(() => import('../visuals/chat-visual').then((m) => ({ default: m.ChatVisual })));
const ChatVisualPlaceholder = lazy(() =>
  import('../visuals/chat-visual').then((m) => ({ default: m.ChatVisualPlaceholder })),
);

function ReplyPartView({ part }: Readonly<{ part: ReplyPart }>) {
  if (part.kind === 'text') {
    return (
      <Markdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
        {part.text}
      </Markdown>
    );
  }
  return (
    <Suspense fallback={<div className="not-prose my-3 h-48 rounded-xl border" aria-hidden />}>
      {part.kind === 'visual' ? <ChatVisual visual={part.visual} /> : <ChatVisualPlaceholder />}
    </Suspense>
  );
}

/**
 * Agent replies read as a document: no bubble, markdown rendered. Visuals the
 * agent showed (charts, stat tiles, tables, record cards) appear where it
 * showed them; one still streaming in is a placeholder.
 */
export function AssistantMessage({ content, className }: Readonly<{ content: string; className?: string }>) {
  const parts = useMemo<ReplyPart[] | null>(
    () => (hasReplyMarkers(content) ? splitReplyParts(content).parts : null),
    [content],
  );
  if (!content.trim() || parts?.length === 0) return null;
  return (
    <div
      className={cn(
        'prose prose-sm max-w-none break-words text-[15px] leading-relaxed text-foreground dark:prose-invert',
        'prose-p:my-2 prose-ul:my-2 prose-ol:my-2 prose-li:my-0.5 prose-headings:mb-2 prose-headings:mt-4 prose-headings:font-semibold',
        'prose-pre:rounded-lg prose-pre:bg-muted prose-pre:text-foreground prose-code:before:content-none prose-code:after:content-none',
        'prose-th:bg-muted/60 prose-th:px-3 prose-th:py-1.5 prose-th:text-left prose-td:px-3 prose-td:py-1.5 prose-td:align-top',
        '[&>*:first-child]:mt-0 [&>*:last-child]:mb-0',
        className,
      )}
    >
      {parts ? (
        parts.map((part, i) => <ReplyPartView key={`${part.kind}-${i}`} part={part} />)
      ) : (
        <Markdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
          {content}
        </Markdown>
      )}
    </div>
  );
}

export function TypingIndicator({ label }: Readonly<{ label?: string | null }>) {
  return (
    <div className="flex items-center gap-2.5 py-1 text-[13px] text-muted-foreground" aria-live="polite">
      <span className="inline-flex items-center gap-1" aria-hidden>
        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-foreground/40 [animation-delay:-0.3s]" />
        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-foreground/40 [animation-delay:-0.15s]" />
        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-foreground/40" />
      </span>
      {label && <span>{label}</span>}
    </div>
  );
}

export interface ToolStep {
  name: string;
  failed: boolean;
}

/** "create_ticket" → "Create ticket". */
export function humanizeToolName(name: string): string {
  const text = name.replace(/[_.]/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The tools a reply used, folded into one line until opened. */
export function ToolSteps({ steps }: Readonly<{ steps: ToolStep[] }>) {
  const t = getTranslations('common').agents.detail.chat;
  const [open, setOpen] = useState(false);
  if (steps.length === 0) return null;
  const failures = steps.filter((s) => s.failed).length;
  const label = plural(steps.length, getTranslations('weldagent').toolsUsed, getLocale());

  return (
    <div className="text-[13px] text-muted-foreground">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1 rounded-md py-0.5 hover:text-foreground"
        aria-expanded={open}
      >
        <ChevronRight className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-90')} />
        {label}
        {failures > 0 && (
          <span className="text-destructive">· {t.toolsFailed.replace('{count}', String(failures))}</span>
        )}
      </button>
      {open && (
        <ul className="mt-1 space-y-1 border-l pl-3 ml-1.5">
          {steps.map((step, i) => (
            <li key={`${step.name}-${i}`} className="flex items-center gap-1.5">
              {step.failed ? (
                <XCircle className="h-3.5 w-3.5 shrink-0 text-destructive" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
              )}
              {humanizeToolName(step.name)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
