/** "Done for you": everything booked without asking, why, and one click to take it back. */
import { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ScreenSkeleton, SectionCardSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { AppIcon } from '@/components/app-icon';
import { EditionUnavailablePage } from '@/components/edition-unavailable-page';
import { useObjectPanelUrlSync } from '@/components/object-panel';
import { RecordLink } from '@/components/object-panel/record-link';
import { isBooksAssistantAvailable, useDoneForYou, useUndoAnswer } from '@/hooks/queries/use-weldbooks-assistant-queries';
import type { DoneDirection, DoneItem } from '@/lib/api/domains/weldbooks-assistant';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { changeText, doneReason, fill } from '../question-model';
import { AssistantSettingsLink } from '../settings-link';

const DIRECTIONS = ['all', 'in', 'out'] as const satisfies readonly DoneDirection[];

/** One booked payment: what it was, where it went and why. `onUndo` is absent for who may not. */
export function DoneRow({ item, busy, onUndo }: Readonly<{ item: DoneItem; busy: boolean; onUndo?: () => void }>) {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.done;
  const { formatMoney, formatDate } = useWeldbooksFormat();
  const change = changeText(item, copy, { money: (amount, currency) => formatMoney(amount, currency), date: formatDate });
  const reason = doneReason(item, copy);
  // A name can end in a full stop of its own: "You taught me: KPN B.V."
  const why = item.account ? `${reason.replace(/\.$/, '')}. ${fill(copy.to, { account: item.account.name })}` : reason;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t py-3 pl-5 pr-3 first:border-t-0">
      <div className="min-w-0 flex-1 basis-44 space-y-0.5 text-[15px]">
        <RecordLink type="bank_transaction" id={item.id} label={item.counterpartyName?.trim() || item.description?.trim() || '—'} />
        <p className="text-[13px] text-muted-foreground">
          {why}
        </p>
      </div>
      {change ? <span className="rounded-full bg-agent-soft px-2.5 py-0.5 text-[13px] font-medium text-agent-ink">{change}</span> : null}
      <div className="ml-auto text-right text-sm">
        <p className="font-medium tabular-nums">{formatMoney(item.amount, item.currency)}</p>
        <p className="text-[13px] text-muted-foreground">{formatDate(item.date)}</p>
      </div>
      {onUndo ? (
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          aria-label={`${copy.undo}: ${item.counterpartyName ?? item.description ?? ''} ${formatDate(item.date)}`}
          onClick={onUndo}
        >
          {copy.undo}
        </Button>
      ) : null}
    </li>
  );
}

export default function DoneForYouPage() {
  const { t } = useI18n();
  const copy = t.weldbooksAssistant.done;
  useObjectPanelUrlSync('/weldbooks/today/done');
  const [direction, setDirection] = useState<DoneDirection>('all');
  const query = useDoneForYou(direction);
  const undo = useUndoAnswer();
  const canUndo = useCan('banking:update');
  const [notice, setNotice] = useState<string | null>(null);

  if (!isBooksAssistantAvailable()) return <EditionUnavailablePage />;

  const takeBack = (item: DoneItem) => {
    undo.mutate(
      { lineIds: [item.id] },
      {
        onSuccess: () => setNotice(copy.undone),
        onError: (error) => setNotice(`${copy.undoFailed}: ${error instanceof Error ? error.message : ''}`),
      },
    );
  };

  let body;
  if (query.isError && !query.data) {
    body = <ErrorState message={copy.loadFailed} onRetry={() => void query.refetch()} />;
  } else if (!query.data) {
    body = (
      <ScreenSkeleton>
        <SectionCardSkeleton lines={6} />
      </ScreenSkeleton>
    );
  } else if (query.data.items.length === 0) {
    body = <EmptyState icon={CheckCircle2} title={copy.emptyTitle} description={copy.emptyDescription} />;
  } else {
    body = (
      <>
        <ul className="overflow-hidden rounded-2xl border bg-card text-card-foreground">
          {query.data.items.map((item) => (
            <DoneRow key={item.id} item={item} busy={undo.isPending} onUndo={canUndo ? () => takeBack(item) : undefined} />
          ))}
        </ul>
        {query.hasNextPage ? (
          <Button variant="outline" size="sm" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
            {copy.more}
          </Button>
        ) : null}
      </>
    );
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-6 pb-10 pt-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="flex items-center gap-2.5 text-[29px] font-medium leading-tight tracking-tight">
            <span aria-hidden="true" className="shrink-0">
              <AppIcon icon="weldagent" className="size-7" />
            </span>
            {copy.title}
          </h1>
          <p className="text-sm text-muted-foreground">{copy.description}</p>
        </div>
        <AssistantSettingsLink />
      </header>
      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl
          ariaLabel={copy.filterLabel}
          value={direction}
          onChange={setDirection}
          options={DIRECTIONS.map((value) => ({ value, label: copy.filter[value] }))}
        />
        {query.data ? (
          <p className="text-sm tabular-nums text-muted-foreground">{plural(query.data.total, copy.count, getLocale())}</p>
        ) : null}
        <p role="status" className="text-sm">
          {notice}
        </p>
      </div>
      {body}
    </div>
  );
}
