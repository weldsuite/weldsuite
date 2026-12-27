import { ChevronDown, RefreshCw, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@weldsuite/ui/components/collapsible';
import { HeaderIconButton } from '@weldsuite/ui/components/header-icon-button';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { AiMetaBadge } from '@/components/ai/ai-meta-badge';
import { useThreadSummary } from '@/hooks/queries/use-mail-queries';
import { useAiCreditsToast } from '@/hooks/use-ai-credits-toast';
import { isFeatureAvailable } from '@/lib/edition';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { isSampleMessageId } from '../lib/sample-mail';

/** A conversation gets a summary from this many messages on (`THREAD_SUMMARY_MIN` in rust/modules/mail/src/ai.rs). */
export const THREAD_SUMMARY_MIN = 4;

interface SummarisedMessage {
  id: string;
  date?: Date;
  isDraft?: boolean;
  isDeleted?: boolean;
  isSpam?: boolean;
  sendStatus?: string | null;
}

/** The newest message and the number of messages the server summarises: sent and received mail only. */
export function summarisedConversation(messages: readonly SummarisedMessage[]) {
  const counted = messages.filter(
    (m) => !m.isDraft && !m.isDeleted && !m.isSpam && m.sendStatus !== 'scheduled' && m.sendStatus !== 'cancelled',
  );
  let newest = counted[0];
  for (const m of counted) {
    if ((m.date?.getTime() ?? 0) > (newest?.date?.getTime() ?? 0)) newest = m;
  }
  return { newestId: newest?.id ?? '', count: counted.length };
}

/**
 * The parts of a summary: its opening sentence(s), and the points under it,
 * which the server asks for as lines that start with "- ". A summary kept from
 * before it did, or a model that ignores it, is all opening.
 */
export function summaryParts(text: string) {
  const lead: string[] = [];
  const points: string[] = [];
  for (const line of text.split('\n').map((l) => l.trim())) {
    const point = /^[-*•]\s+(.+)$/.exec(line)?.[1];
    if (point) points.push(point);
    else if (line) lead.push(line);
  }
  return { lead: lead.join('\n'), points };
}

/**
 * The AI summary above a long conversation, made when somebody first opens it.
 * Shows nothing for a short one, where the mailbox switched it off
 * (Settings → Apps → WeldMail → AI Settings), and when it could not be made:
 * nobody asked for it, so there is nothing to report.
 */
export function ThreadSummary({
  messages,
  account,
}: Readonly<{
  messages: readonly SummarisedMessage[];
  /** The mailbox; nothing is asked before its settings are known. */
  account: { aiSettings?: Record<string, unknown> | null } | undefined;
}>) {
  const { t } = useI18n();
  const { newestId, count } = summarisedConversation(messages);
  const enabled =
    count >= THREAD_SUMMARY_MIN &&
    account !== undefined &&
    account.aiSettings?.threadSummaries !== false &&
    isFeatureAvailable('mail-ai') &&
    !isSampleMessageId(newestId);
  const { summary, regenerate } = useThreadSummary(newestId, count, enabled);
  const handleAiCreditsError = useAiCreditsToast();

  if (!enabled || summary.isError || summary.data?.summary === null) return null;

  const again = () =>
    regenerate.mutate(undefined, {
      onError: (error) => {
        if (!handleAiCreditsError(error)) toast.error(t.mail.ai.summaryFailed);
      },
    });
  const text = summary.data?.summary;
  const busy = !text || regenerate.isPending;
  const { lead, points } = summaryParts(text ?? '');

  return (
    <Collapsible defaultOpen asChild>
      <section
        aria-label={t.mail.ai.threadSummaryTitle}
        className="group/summary mx-3 my-3 flex-shrink-0 rounded-lg border border-border bg-muted/30 md:mx-4"
      >
        <div className="flex h-9 items-center gap-2 pl-3 pr-1.5">
          <CollapsibleTrigger className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-sm text-left text-[13px] focus-visible:outline-2 focus-visible:outline-ring">
            <Sparkles className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="shrink-0 font-medium">{t.mail.ai.threadSummaryTitle}</span>
            <ChevronDown
              className="size-3.5 shrink-0 text-muted-foreground group-data-[state=closed]/summary:-rotate-90"
              aria-hidden="true"
            />
            {/* Folded away, the row still says what the conversation is about. */}
            <span
              className="hidden truncate text-muted-foreground group-data-[state=closed]/summary:block"
              aria-hidden="true"
            >
              {lead || points[0]}
            </span>
          </CollapsibleTrigger>
          <AiMetaBadge
            ai={summary.data?.ai}
            hideIcon
            quiet
            className="shrink-0 group-data-[state=closed]/summary:hidden"
          />
          <HeaderIconButton
            label={t.mail.ai.threadSummaryAgain}
            onClick={again}
            disabled={busy}
            className="shrink-0 [&_svg:not([class*='size-'])]:size-3.5"
          >
            <RefreshCw className={cn(regenerate.isPending && 'motion-safe:animate-spin')} />
          </HeaderIconButton>
        </div>
        {/* Spoken only for a summary somebody asked for. */}
        <output className="sr-only">
          {regenerate.isPending ? t.mail.ai.threadSummaryBusy : ''}
        </output>
        <CollapsibleContent aria-busy={busy} className="px-3 pb-3">
          {text ? (
            <div
              className={cn(
                'max-h-60 space-y-1.5 overflow-y-auto text-[13px] leading-5 wrap-anywhere',
                regenerate.isPending && 'opacity-60',
              )}
            >
              {lead && <p className="max-w-[80ch] whitespace-pre-line text-pretty text-foreground">{lead}</p>}
              {points.length > 0 && (
                <ul className="max-w-[80ch] list-disc space-y-0.5 pl-5 text-muted-foreground marker:text-muted-foreground/60">
                  {points.map((point) => (
                    <li key={point}>{point}</li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <div className="space-y-2 py-1" aria-hidden="true">
              <Skeleton className="h-3 w-full max-w-[60ch]" />
              <Skeleton className="h-3 w-2/3 max-w-[40ch]" />
            </div>
          )}
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}
