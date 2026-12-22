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

  return (
    <Collapsible defaultOpen asChild>
      <section
        aria-label={t.mail.ai.threadSummaryTitle}
        className="flex-shrink-0 border-b border-border bg-muted/30 px-3 py-2 md:px-4"
      >
        <div className="flex items-center gap-2">
          <CollapsibleTrigger className="group flex items-center gap-1.5 rounded-sm text-[13px] font-medium focus-visible:outline-2 focus-visible:outline-ring">
            <Sparkles className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            {t.mail.ai.threadSummaryTitle}
            <ChevronDown
              className="h-3.5 w-3.5 text-muted-foreground group-data-[state=closed]:-rotate-90"
              aria-hidden="true"
            />
          </CollapsibleTrigger>
          <AiMetaBadge ai={summary.data?.ai} hideIcon />
          <div className="ml-auto">
            <HeaderIconButton label={t.mail.ai.threadSummaryAgain} onClick={again} disabled={busy}>
              <RefreshCw className={cn(regenerate.isPending && 'motion-safe:animate-spin')} />
            </HeaderIconButton>
          </div>
        </div>
        {/* Spoken only for a summary somebody asked for. */}
        <span role="status" className="sr-only">
          {regenerate.isPending ? t.mail.ai.threadSummaryBusy : ''}
        </span>
        <CollapsibleContent aria-busy={busy}>
          {text ? (
            <p
              className={cn(
                'max-h-40 max-w-[80ch] overflow-y-auto whitespace-pre-line pb-1 text-[13px] leading-5 text-foreground',
                regenerate.isPending && 'opacity-60',
              )}
            >
              {text}
            </p>
          ) : (
            <div className="space-y-2 py-1" aria-hidden="true">
              <Skeleton className="h-3 w-full max-w-[80ch]" />
              <Skeleton className="h-3 w-2/3 max-w-[50ch]" />
            </div>
          )}
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}
