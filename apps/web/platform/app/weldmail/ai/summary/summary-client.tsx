import { useCallback, useEffect, useRef, useState } from 'react';
import { FileSearch, RefreshCw } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent } from '@weldsuite/ui/components/card';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { InlineError } from '@weldsuite/ui/components/error-banner';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useInboxSummary } from '@/hooks/queries/use-mail-queries';
import { useAiCreditsToast } from '@/hooks/use-ai-credits-toast';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { MailAiBadge } from '@/components/ai/mail-ai-badge';
import { MarkdownText } from '@/app/weldpanel/components/markdown-text';

/**
 * What `POST /mail-ai/inbox-summary` answers for mailboxes without recent
 * messages (`NOTHING_TO_SUMMARISE` in rust/modules/mail/src/ai.rs). Shown
 * translated instead.
 */
const NOTHING_TO_SUMMARISE = 'No recent messages to summarise.';

/**
 * The WeldMail inbox summary: the AI's summary of the most recent messages
 * in every mailbox the user can open (`POST /mail-ai/inbox-summary`), made on
 * open and again on Refresh. The page is only reachable where the edition
 * offers `mail-ai` (`lib/edition-routes.ts`).
 */
export function SummaryClient() {
  const { t } = useI18n();

  useBreadcrumbs([
    { label: t.mail.header.mail, href: '/weldmail' },
    { label: t.mail.header.ai, href: '/weldmail/ai' },
    { label: t.mail.header.summary },
  ]);

  const { mutate, isPending } = useInboxSummary();
  const handleAiCreditsError = useAiCreditsToast();
  const [summary, setSummary] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const generate = useCallback(() => {
    setFailed(false);
    // A failed answer ({ success: false, error }) resolves; a broken request throws.
    const fail = (error: unknown) => {
      setFailed(true);
      handleAiCreditsError(error);
    };
    mutate(
      {},
      {
        onSuccess: (answer) => {
          if (answer.success && typeof answer.data?.summary === 'string') {
            setSummary(answer.data.summary);
          } else {
            fail(answer);
          }
        },
        onError: fail,
      },
    );
  }, [mutate, handleAiCreditsError]);

  // Once on open; the ref keeps StrictMode's second effect run from paying twice.
  const generatedOnOpen = useRef(false);
  useEffect(() => {
    if (generatedOnOpen.current) return;
    generatedOnOpen.current = true;
    generate();
  }, [generate]);

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <FileSearch className="h-6 w-6 text-primary" aria-hidden="true" />
            {t.mail.ai.summaryTitle}
          </h1>
          <p className="text-muted-foreground mt-1">{t.mail.ai.summarySubtitle}</p>
          <MailAiBadge className="mt-2" />
        </div>
        <Button onClick={generate} disabled={isPending}>
          <RefreshCw className={cn('h-4 w-4 mr-0.5', isPending && 'motion-safe:animate-spin')} aria-hidden="true" />
          {isPending ? t.mail.ai.generating : t.mail.ai.refresh}
        </Button>
      </div>

      <Card aria-busy={isPending}>
        <CardContent className="p-6 space-y-4">
          {isPending && (
            <InlineSpinner label={t.mail.ai.generating} className={cn(summary !== null && 'py-0 justify-start')} />
          )}
          {failed && (
            <div role="alert">
              <InlineError>{t.mail.ai.summaryFailed}</InlineError>
            </div>
          )}
          {summary !== null && (
            <div className={cn(isPending && 'opacity-60')}>
              {summary.trim() === NOTHING_TO_SUMMARISE ? (
                <EmptyText>{t.mail.ai.summaryNothingRecent}</EmptyText>
              ) : (
                <MarkdownText>{summary}</MarkdownText>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
