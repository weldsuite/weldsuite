/** "Done for you": everything booked without asking, why, and one click to take it back. */
import { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { PageColumn } from '@weldsuite/ui/components/page-layout';
import { ScreenSkeleton, SectionCardSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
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
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-44 space-y-1">
        <RecordLink type="bank_transaction" id={item.id} label={item.counterpartyName?.trim() || item.description?.trim() || '—'} />
        <p className="text-sm text-muted-foreground">
          {doneReason(item, copy)}
          {item.account ? `. ${fill(copy.to, { account: item.account.name })}` : ''}
        </p>
      </div>
      {change ? <SoftBadge tone="warning">{change}</SoftBadge> : null}
      <div className="ml-auto text-right text-sm">
        <p className="font-medium tabular-nums">{formatMoney(item.amount, item.currency)}</p>
        <p className="text-muted-foreground">{formatDate(item.date)}</p>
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
        <ul className="divide-y border-y">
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
    <PageColumn className="space-y-6 py-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-semibold leading-tight">{copy.title}</h1>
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
    </PageColumn>
  );
}
