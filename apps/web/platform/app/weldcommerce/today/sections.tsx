/** The parts of Today: what was done alone, and the question card a phone answers in place. */
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import type { CommerceToday, OrderQuestion } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import { LeadIsland } from '@/components/weldagent/work/lead-island';
import { useUndoCommerceDone } from '@/hooks/queries/use-commerce-assistant-queries';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { doneText } from '../lib/assistant-text';
import { errorMessage } from '../lib/text';
import { useOrderAnswering } from '../orders/use-order-answering';

export function QuestionCard({ question }: Readonly<{ question: OrderQuestion }>) {
  const { t } = useI18n();
  const answering = useOrderAnswering(question, () => toast.success(t.weldcommerceAssistant.common.answered));
  return (
    <>
      <LeadIsland
        headline={answering.headline}
        detail={answering.detail}
        actions={answering.actions}
        busy={answering.busy}
        onSay={answering.onSay}
        sayPlaceholder={t.weldcommerceAssistant.question.say}
      >
        {answering.children}
      </LeadIsland>
      {answering.dialog}
    </>
  );
}

export function DoneSection({ done }: Readonly<{ done: CommerceToday['done'] }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.today;
  const doneCopy = t.weldcommerceAssistant.done;
  const canUndo = useCan('orders:update');
  const undo = useUndoCommerceDone();
  return (
    <section aria-labelledby="commerce-done" className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="commerce-done" className="text-sm font-medium">
          {copy.doneTitle}
        </h2>
        <Link href="/weldcommerce/done" className="text-[13px] text-muted-foreground underline-offset-4 hover:underline">
          {copy.doneAll}
        </Link>
      </div>
      <p className="text-[13px] text-muted-foreground">{done.count > 0 ? plural(done.count, copy.doneHint, getLocale()) : copy.doneNone}</p>
      {done.latest.length > 0 ? (
        <ul className="divide-y rounded-2xl border bg-card">
          {done.latest.map((item) => {
            const text = doneText(item, doneCopy);
            return (
              <li key={item.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block">{text.what}</span>
                  <span className="block text-xs text-muted-foreground">{text.why}</span>
                </span>
                {item.undone ? (
                  <span className="text-muted-foreground">{doneCopy.table.undone}</span>
                ) : item.canUndo && canUndo ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={undo.isPending}
                    aria-label={doneCopy.table.undoFor.replace('{what}', text.what)}
                    onClick={() =>
                      undo.mutate(item.id, {
                        onSuccess: () => toast.success(doneCopy.undone),
                        onError: (error) => toast.error(errorMessage(error, doneCopy.undoFailed)),
                      })
                    }
                  >
                    {doneCopy.table.undo}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
