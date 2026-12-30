import { lazy, Suspense, useMemo, useState, type ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { MarkdownLink, UNTRUSTED_MARKDOWN_COMPONENTS, untrustedUrlTransform } from '@/components/markdown/untrusted-markdown';
import { CheckCircle2, ChevronRight, Clock, Loader2, XCircle } from 'lucide-react';
import {
  cellRefFromHref,
  encodeCellLinks,
  hasReplyMarkers,
  shownWork,
  splitReplyParts,
  type ReplyPart,
  type WorkChangeVisual,
} from '@weldsuite/app-api-client/schemas/chat-visuals';
import type { ReplyToolStep } from '@weldsuite/app-api-client/schemas/weldagent-tool-steps';
import { cn } from '@/lib/utils';
import { getLocale } from '@weldsuite/i18n';
import { plural } from '@weldsuite/i18n/plural';
import { getTranslations } from '@/lib/i18n';
import { renderChatTokens } from '@/app/weldchat/lib/render-tokens';
import { EntityMentionChip } from '@/app/weldchat/components/entity-mention-chip';
import { CellLink } from '@/components/weldagent/work/cell-link';
import { ReplyTimeProvider, ReplyWorkProvider } from '@/components/weldagent/work/reply-context';
import { WorkChangeLine } from '@/components/weldagent/work/work-change-line';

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
  ...UNTRUSTED_MARKDOWN_COMPONENTS,
  // A wide table scrolls inside the reply instead of widening the chat.
  table: ({ node: _node, ...props }) => (
    <div className="my-2 overflow-x-auto rounded-lg border">
      <table {...props} className="my-0! w-full text-[13px]" />
    </div>
  ),
  // `[€ 3,200](#E3)`: a value the agent took from cells of the spreadsheet it shows.
  a: (props) => {
    const at = cellRefFromHref(props.href);
    if (at) return <CellLink at={at}>{props.children}</CellLink>;
    return <MarkdownLink {...props} />;
  },
};

function ReplyText({ text }: Readonly<{ text: string }>) {
  return (
    <Markdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS} urlTransform={untrustedUrlTransform}>
      {encodeCellLinks(text)}
    </Markdown>
  );
}

/** What a reply is drawn from: its parts, with the cells changed one after the other in one line. */
type DrawnPart = ReplyPart | { kind: 'changes'; changes: WorkChangeVisual[] };

/** Groups the changes to one spreadsheet that follow each other, and shows each piece of work once, where it came last. */
function drawnParts(parts: readonly ReplyPart[]): DrawnPart[] {
  const drawn: DrawnPart[] = [];
  parts.forEach((part, i) => {
    if (part.kind !== 'visual') {
      drawn.push(part);
      return;
    }
    const { visual } = part;
    if (visual.type === 'work') {
      const again = parts.slice(i + 1).some((later) => later.kind === 'visual' && later.visual.type === 'work' && later.visual.id === visual.id);
      if (!again) drawn.push(part);
      return;
    }
    if (visual.type !== 'work-change') {
      drawn.push(part);
      return;
    }
    const last = drawn.at(-1);
    if (last?.kind === 'changes' && last.changes[0]?.id === visual.id) last.changes.push(visual);
    else drawn.push({ kind: 'changes', changes: [visual] });
  });
  return drawn;
}

// Charts pull in recharts: loaded only when a reply shows a visual.
const ChatVisual = lazy(() => import('../visuals/chat-visual').then((m) => ({ default: m.ChatVisual })));
const ChatVisualPlaceholder = lazy(() =>
  import('../visuals/chat-visual').then((m) => ({ default: m.ChatVisualPlaceholder })),
);

function ReplyPartView({ part }: Readonly<{ part: DrawnPart }>) {
  if (part.kind === 'tools') return <ToolSteps steps={part.steps} className="not-prose my-2" />;
  if (part.kind === 'text') return <ReplyText text={part.text} />;
  if (part.kind === 'changes') return <WorkChangeLine changes={part.changes} />;
  return (
    <Suspense fallback={<div className="not-prose my-3 h-48 rounded-xl border" aria-hidden />}>
      {part.kind === 'visual' ? <ChatVisual visual={part.visual} /> : <ChatVisualPlaceholder />}
    </Suspense>
  );
}

/** A finished reply's parts, without the tools that never got to finish (the reply broke off). */
function settledParts(parts: ReplyPart[]): ReplyPart[] {
  return parts.flatMap((part): ReplyPart[] => {
    if (part.kind !== 'tools') return [part];
    const steps = part.steps.filter((step) => step.state !== 'running');
    return steps.length > 0 ? [{ ...part, steps }] : [];
  });
}

/**
 * Agent replies read as a document: no bubble, markdown rendered. Visuals the
 * agent showed (charts, stat tiles, tables, record cards) and the tools it used
 * appear where they came in the reply; a visual still streaming in is a
 * placeholder. `streaming` is set while more of the reply is on its way.
 */
export function AssistantMessage({
  content,
  className,
  streaming = false,
  createdAt = null,
}: Readonly<{
  content: string;
  className?: string;
  streaming?: boolean;
  /** When the reply was written, for a card to tell what changed since. */
  createdAt?: string | null;
}>) {
  const parts = useMemo<ReplyPart[] | null>(() => {
    if (!hasReplyMarkers(content)) return null;
    const all = splitReplyParts(content).parts;
    return streaming ? all : settledParts(all);
  }, [content, streaming]);
  const drawn = useMemo(() => (parts ? drawnParts(parts) : null), [parts]);
  // The spreadsheet the reply's links to cells point into.
  const sheet = useMemo(
    () => shownWork((parts ?? []).flatMap((part) => (part.kind === 'visual' ? [part.visual] : []))).findLast((work) => work.kind === 'sheet') ?? null,
    [parts],
  );
  if (!content.trim() || parts?.length === 0) return streaming ? <TypingIndicator /> : null;
  // The last tool answered and the model is reading it: nothing else on screen moves.
  const last = parts?.at(-1);
  const thinking = streaming && last?.kind === 'tools' && last.steps.every((step) => step.state !== 'running');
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
      <ReplyTimeProvider value={createdAt}>
        <ReplyWorkProvider value={sheet}>
          {drawn ? drawn.map((part, i) => <ReplyPartView key={`${part.kind}-${i}`} part={part} />) : <ReplyText text={content} />}
        </ReplyWorkProvider>
      </ReplyTimeProvider>
      {thinking && <TypingIndicator />}
    </div>
  );
}

export function TypingIndicator({ label }: Readonly<{ label?: string | null }>) {
  return (
    <div
      className="flex items-center gap-2.5 py-1 text-[13px] text-muted-foreground"
      aria-live="polite"
      data-testid="typing-indicator"
    >
      <span className="inline-flex items-center gap-1" aria-hidden>
        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-foreground/40 [animation-delay:-0.3s]" />
        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-foreground/40 [animation-delay:-0.15s]" />
        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-foreground/40" />
      </span>
      {label && <span>{label}</span>}
    </div>
  );
}

/** A tool a reply used: streamed in the reply, or read from a stored turn's `toolInvocations`. */
export type ToolStep = Pick<ReplyToolStep, 'name' | 'state' | 'detail'>;

/** "create_ticket" → "Create ticket". */
export function humanizeToolName(name: string): string {
  const text = name.replace(/[_.]/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The step's name, and what it was asked: "Search the help center · invite a teammate". */
function stepLabel(step: ToolStep): string {
  const names = getTranslations('weldagent').toolNames;
  const own = new Map([
    ['search_help', names.searchHelp],
    ['read_help_page', names.readHelp],
    ['find_workspace_tools', names.findTools],
  ]);
  const name = own.get(step.name) ?? humanizeToolName(step.name);
  return step.detail ? `${name} · ${step.detail}` : name;
}

const STEP_ICONS = {
  running: { Icon: Loader2, tone: 'animate-spin motion-reduce:animate-none' },
  done: { Icon: CheckCircle2, tone: 'text-emerald-600' },
  failed: { Icon: XCircle, tone: 'text-destructive' },
  waiting: { Icon: Clock, tone: '' },
} as const;

function StepIcon({ state }: Readonly<{ state: ToolStep['state'] }>) {
  const { Icon, tone } = STEP_ICONS[state];
  return <Icon className={cn('h-3.5 w-3.5 shrink-0', tone)} aria-hidden />;
}

/**
 * The tools a reply used, folded into one line until opened. While one runs,
 * the line names it.
 */
export function ToolSteps({ steps, className }: Readonly<{ steps: ToolStep[]; className?: string }>) {
  const t = getTranslations('weldagent');
  const [open, setOpen] = useState(false);
  if (steps.length === 0) return null;
  const running = steps.find((s) => s.state === 'running');
  const failures = steps.filter((s) => s.state === 'failed').length;
  const outcome: Partial<Record<ToolStep['state'], string>> = { failed: t.toolFailed, waiting: t.toolWaiting };

  return (
    <div className={cn('text-[13px] text-muted-foreground', className)}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex max-w-full items-center gap-1 rounded-md py-0.5 text-left hover:text-foreground"
        aria-expanded={open}
      >
        <ChevronRight className={cn('h-3.5 w-3.5 shrink-0 transition-transform', open && 'rotate-90')} aria-hidden />
        {running && <StepIcon state="running" />}
        <span className="min-w-0 truncate">
          {running ? `${stepLabel(running)}…` : plural(steps.length, t.toolsUsed, getLocale())}
        </span>
        {failures > 0 && (
          <span className="shrink-0 text-destructive">
            · {getTranslations('common').agents.detail.chat.toolsFailed.replace('{count}', String(failures))}
          </span>
        )}
      </button>
      {open && (
        <ul className="ml-1.5 mt-1 space-y-1 border-l pl-3">
          {steps.map((step, i) => (
            <li key={`${step.name}-${i}`} className="flex items-center gap-1.5">
              <StepIcon state={step.state} />
              <span className="min-w-0 break-words">
                {[stepLabel(step), outcome[step.state]].filter(Boolean).join(' · ')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
