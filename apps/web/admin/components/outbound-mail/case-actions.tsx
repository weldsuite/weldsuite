'use client';

import { useState, useTransition } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { ActionDialog } from '@/components/billing/action-dialog';
import { revealOutboundSnippet, reviewOutboundCase } from '@/actions/outbound-mail';
import { reviewOptions, type OutboundCaseStatus } from '@/lib/outbound-mail';
import { adminCopy, fill } from '@/lib/i18n';

type Review = 'confirmed' | 'dismissed';

/**
 * The snippet behind an audited reveal, and the confirm / dismiss review.
 * The snippet is only fetched on request; the server records the view in the
 * activity log before it sends the text.
 */
export function CaseActions({
  caseId,
  status,
  hasSnippet,
  canWrite,
}: Readonly<{ caseId: string; status: OutboundCaseStatus; hasSnippet: boolean; canWrite: boolean }>) {
  const [snippet, setSnippet] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [dialog, setDialog] = useState<Review | null>(null);
  const [isPending, startTransition] = useTransition();
  const t = adminCopy().outboundMail.caseCard;
  const reviewCopy: Record<Review, { button: string; title: string; description: string; submit: string; success: string }> = {
    confirmed: t.confirmed,
    dismissed: t.dismissed,
  };

  const reveal = () => {
    if (snippet !== null) {
      setShown(true);
      return;
    }
    startTransition(async () => {
      const result = await revealOutboundSnippet(caseId);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setSnippet(result.data.snippet);
      setShown(true);
    });
  };

  if (!canWrite && !hasSnippet) return null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {hasSnippet &&
          canWrite &&
          (shown ? (
            <Button size="sm" variant="ghost" className="h-7 px-2.5 text-xs" onClick={() => setShown(false)}>
              <EyeOff className="h-3.5 w-3.5" />
              {t.hideSnippet}
            </Button>
          ) : (
            <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={isPending} onClick={reveal}>
              <Eye className="h-3.5 w-3.5" />
              {isPending ? t.recording : t.showSnippet}
            </Button>
          ))}
        {canWrite &&
          reviewOptions(status).map((review) => (
            <Button
              key={review}
              size="sm"
              variant="outline"
              className={
                review === 'confirmed'
                  ? 'h-7 border-destructive/40 px-2.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive'
                  : 'h-7 px-2.5 text-xs'
              }
              onClick={() => setDialog(review)}
            >
              {status === 'open' ? reviewCopy[review].button : fill(t.instead, { action: reviewCopy[review].button })}
            </Button>
          ))}
        {hasSnippet && !canWrite && (
          <span className="text-xs text-muted-foreground">{t.snippetReadOnly}</span>
        )}
      </div>

      {shown && snippet !== null && (
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">{t.snippetNote}</p>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/40 p-3 text-xs">
            {snippet}
          </pre>
        </div>
      )}

      {dialog && (
        <ActionDialog
          title={reviewCopy[dialog].title}
          description={reviewCopy[dialog].description}
          submitLabel={reviewCopy[dialog].submit}
          destructive={dialog === 'confirmed'}
          onClose={() => setDialog(null)}
          onSubmit={(notes) => reviewOutboundCase(caseId, { status: dialog, notes })}
          successMessage={reviewCopy[dialog].success}
        />
      )}
    </div>
  );
}
