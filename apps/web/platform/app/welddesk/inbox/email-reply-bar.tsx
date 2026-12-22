import { useCallback, useState } from 'react';
import { Forward, Reply, ReplyAll, StickyNote } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { getTranslations } from '@/lib/i18n';

/** WeldMail's reply-bar button. */
const BAR_BUTTON =
  'flex-1 md:flex-initial px-3 py-2 md:py-1.5 border border-gray-200 dark:border-border text-gray-600 dark:text-muted-foreground rounded-lg hover:bg-gray-50 dark:hover:bg-secondary transition-colors flex items-center justify-center gap-2';

/** What the bar opens the reply box as. */
export type EmailReplyChoice = 'reply' | 'replyAll' | 'forward' | 'note';

/**
 * The buttons under the newest email, as WeldMail has them: Reply, Reply all
 * (when the customer's email went to others too), Forward, and here Internal
 * note, each opening the reply box in that mode. The bar stays at the bottom
 * of the pane while the thread scrolls under it, with a line above it only
 * while it floats there.
 */
export function EmailReplyBar({
  canReplyAll,
  canForward,
  onChoose,
}: Readonly<{ canReplyAll: boolean; canForward: boolean; onChoose: (choice: EmailReplyChoice) => void }>) {
  const t = getTranslations('deskInbox2');
  const tm = getTranslations('mail');
  const [floating, setFloating] = useState(false);
  // The bar sits 1px past the bottom edge while stuck, so it is never fully in view then.
  const barRef = useCallback((bar: HTMLDivElement | null) => {
    if (!bar) return;
    const observer = new IntersectionObserver(([entry]) => setFloating(entry.intersectionRatio < 1), {
      root: bar.parentElement,
      threshold: [1],
    });
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <div
        ref={barRef}
        data-floating={floating}
        className="sticky -bottom-px z-10 border-t border-transparent data-[floating=true]:border-border bg-white dark:bg-background px-3 md:px-4 py-3"
        data-testid="desk-email-reply-bar"
      >
        <div className="flex items-center justify-start gap-2">
          <Button variant="ghost" onClick={() => onChoose('reply')} className={BAR_BUTTON} data-testid="desk-email-reply">
            <Reply className="h-4 w-4" />
            <span className="text-sm">{tm.compose.reply}</span>
          </Button>
          {canReplyAll && (
            <Button variant="ghost" onClick={() => onChoose('replyAll')} className={BAR_BUTTON} data-testid="desk-email-reply-all">
              <ReplyAll className="h-4 w-4" />
              <span className="text-sm">{tm.compose.replyAll}</span>
            </Button>
          )}
          {canForward && (
            <Button variant="ghost" onClick={() => onChoose('forward')} className={BAR_BUTTON} data-testid="desk-email-forward">
              <Forward className="h-4 w-4" />
              <span className="text-sm">{tm.compose.forward}</span>
            </Button>
          )}
          <Button variant="ghost" onClick={() => onChoose('note')} className={BAR_BUTTON} data-testid="desk-email-note">
            <StickyNote className="h-4 w-4" />
            <span className="text-sm">{t.pane.internalNote}</span>
          </Button>
        </div>
      </div>
      <div aria-hidden className="h-3" />
    </>
  );
}
