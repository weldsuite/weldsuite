/**
 * "What I was not sure about", for who checks the books: the payments a
 * colleague answered, to agree with or to ask about. Agreeing sets the review
 * mark of the booking, so a payment shows here until somebody looked at it.
 */
import { useState } from 'react';
import { Check } from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { AskQuestionDialog } from '@/components/accounting/questions/ask-question-dialog';
import { AppIcon } from '@/components/app-icon';
import { RecordLink } from '@/components/object-panel/record-link';
import { useAnswersToReview } from '@/hooks/queries/use-weldbooks-assistant-queries';
import {
  isQuestionsAvailable,
  useReviewJournalEntriesBulk,
  useSetJournalEntryReview,
} from '@/hooks/queries/use-weldbooks-questions-queries';
import { useWorkspaceMembers } from '@/hooks/queries/use-weldchat-queries';
import type { DoneItem } from '@/lib/api/domains/weldbooks-assistant';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { fill, plainAmount } from './question-model';

type Said = 'agreed' | 'asked';

/** "a colleague said" starts the line when the name is not known. */
const upperFirst = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

const nameOf = (item: DoneItem) => item.counterpartyName?.trim() || item.description?.trim() || '—';

function AnswerRow({
  item,
  by,
  said,
  busy,
  onAgree,
  onAsk,
  onUndo,
}: Readonly<{
  item: DoneItem;
  by: string;
  said: Said | undefined;
  busy: boolean;
  onAgree: () => void;
  onAsk?: () => void;
  onUndo: () => void;
}>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.review;
  const { formatMoney, formatDate } = useWeldbooksFormat();
  const lines: Record<Said | 'open', string> = {
    open: upperFirst(fill(copy.why, { name: by, account: item.account?.name ?? '—' })),
    agreed: copy.agreed,
    asked: fill(copy.asked, { name: by }),
  };
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t py-3 pl-5 pr-3">
      <div className="min-w-0 flex-1 basis-44 space-y-0.5 text-[15px]">
        <RecordLink type="bank_transaction" id={item.id} label={nameOf(item)} />
        <p role={said ? 'status' : undefined} className="text-[13px] text-muted-foreground">
          {lines[said ?? 'open']}
        </p>
      </div>
      <div className="ml-auto text-right text-sm">
        <p className="font-medium tabular-nums">{formatMoney(item.amount, item.currency)}</p>
        <p className="text-[13px] text-muted-foreground">{formatDate(item.date)}</p>
      </div>
      <div className="flex min-w-44 justify-end gap-1.5">
        {said === 'agreed' ? (
          <Button variant="outline" size="sm" disabled={busy} onClick={onUndo} aria-label={`${copy.undo}: ${nameOf(item)}`}>
            {copy.undo}
          </Button>
        ) : (
          <>
            <Button variant="outline" size="sm" disabled={busy} onClick={onAgree} aria-label={`${copy.agree}: ${nameOf(item)}`}>
              <Check className="size-4" aria-hidden="true" />
              {copy.agree}
            </Button>
            {onAsk && !said ? (
              <Button variant="ghost" size="sm" onClick={onAsk}>
                {fill(copy.ask, { name: by })}
              </Button>
            ) : null}
          </>
        )}
      </div>
    </li>
  );
}

export function AnswersToReview() {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.review;
  const { formatMoney } = useWeldbooksFormat();
  const mayReview = useCan('journal:update') && isQuestionsAvailable();
  const { data } = useAnswersToReview({ enabled: mayReview });
  const { data: members } = useWorkspaceMembers();
  const review = useSetJournalEntryReview();
  const reviewAll = useReviewJournalEntriesBulk();
  const [said, setSaid] = useState<Record<string, Said>>({});
  // What was agreed with leaves the server's list; it stays here with its Undo until the visit ends.
  const [kept, setKept] = useState<readonly DoneItem[]>([]);
  const [asking, setAsking] = useState<DoneItem | null>(null);

  const waiting = data?.items ?? [];
  const items = [...kept, ...waiting.filter((item) => !kept.some((other) => other.id === item.id))];
  if (!mayReview || items.length === 0) return null;

  const rows: Array<{ userId?: string; name?: string }> = members?.data ?? [];
  const byName = (item: DoneItem) =>
    rows.find((row) => row.userId === item.bookedBy)?.name?.trim().split(/\s+/)[0] || copy.someone;
  const open = items.filter((item) => said[item.id] !== 'agreed');
  const mark = (changed: readonly DoneItem[], value: Said | null) =>
    setSaid((current) => {
      const next = { ...current };
      for (const { id } of changed) {
        if (value) next[id] = value;
        else delete next[id];
      }
      return next;
    });
  const failed = () => toast.error(copy.failed);
  const set = (item: DoneItem, reviewed: boolean) => {
    if (!item.journalEntryId) return;
    if (reviewed) setKept(items);
    review.mutate(
      { journalEntryId: item.journalEntryId, reviewed },
      { onSuccess: () => mark([item], reviewed ? 'agreed' : null), onError: failed },
    );
  };
  const agreeWithAll = () => {
    setKept(items);
    reviewAll.mutate(
      open.flatMap((item) => item.journalEntryId ?? []),
      { onSuccess: () => mark(open, 'agreed'), onError: failed },
    );
  };
  const busy = review.isPending || reviewAll.isPending;

  return (
    <section aria-labelledby="books-review" className="mb-6">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="books-review" className="flex items-center gap-2 text-sm font-medium">
          <span aria-hidden="true">
            <AppIcon icon="weldagent" className="size-4" />
          </span>
          {copy.title}
        </h2>
        {open.length > 1 ? (
          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-muted-foreground" disabled={busy} onClick={agreeWithAll}>
            {copy.more}
          </Button>
        ) : null}
      </div>
      <div className="overflow-hidden rounded-2xl border bg-card text-card-foreground">
        <p className="px-5 py-3 text-[15px] font-medium leading-snug">
          {open.length > 0 ? plural(Math.max(data?.total ?? 0, open.length), copy.hint, getLocale()) : copy.none}
        </p>
        <ul>
          {items.map((item) => (
            <AnswerRow
              key={item.id}
              item={item}
              by={byName(item)}
              said={said[item.id]}
              busy={busy}
              onAgree={() => set(item, true)}
              onAsk={() => setAsking(item)}
              onUndo={() => set(item, false)}
            />
          ))}
        </ul>
      </div>
      {asking ? (
        <AskQuestionDialog
          open
          onOpenChange={(next) => {
            if (!next) setAsking(null);
          }}
          recordType="bank_transaction"
          recordId={asking.id}
          choosePeople
          defaultText={fill(copy.askText, {
            payment: nameOf(asking),
            amount: formatMoney(plainAmount(asking.amount), asking.currency),
            account: asking.account?.name ?? '—',
          })}
          onAsked={() => mark([asking], 'asked')}
        />
      ) : null}
    </section>
  );
}
