/** "Done for you": what the assistant changed on the pages, why, and one press to take it back. */
import { useState } from 'react';
import { CheckCircle2, SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import type { KnowAnswerCounts } from '@weldsuite/app-api-client/schemas/know-assistant';
import { DoneTable } from '@/components/app-assistant/done-table';
import { fill } from '@/components/weldagent/visuals/fill';
import { useKnowDone, useUndoKnowDone } from '@/hooks/queries/use-know-assistant-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { doneRow } from '../assistant/done-text';
import { useKnowFormat } from '../assistant/format';
import { KnowGate } from '../assistant/gate';
import { WeldKnowListSkeleton } from '../skeletons';

type Shown = 'all' | 'changed' | 'written';

function Counts({ answers }: Readonly<{ answers: KnowAnswerCounts }>) {
  const copy = useI18n().t.weldknowAssistant.done;
  const { plural } = useKnowFormat();
  if (answers.answered === 0) return null;
  return (
    <p className="text-sm text-muted-foreground">
      {fill(copy.counts, { answered: plural(answers.answered, copy.answeredCount), pages: plural(answers.pages, copy.pagesCount) })}
    </p>
  );
}

export default function KnowDonePage() {
  const { t } = useI18n();
  const copy = t.weldknowAssistant.done;
  const { locale } = useKnowFormat();
  const { can } = usePermissions();
  const query = useKnowDone();
  const undo = useUndoKnowDone();
  const [busy, setBusy] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown>('all');

  const takeBack = (id: string) => {
    setBusy(id);
    undo.mutate([id], {
      onSuccess: () => toast.success(copy.undoneToast),
      onError: (error) => toast.error(copy.undoFailed, { description: error.message }),
      onSettled: () => setBusy(null),
    });
  };

  return (
    <div className="h-full overflow-y-auto">
      <KnowGate permission="knowledge:read" query={query} skeleton={<WeldKnowListSkeleton />}>
        {(data) => {
          const items = data.items.filter((item) => shown === 'all' || (item.what === 'page_written') === (shown === 'written'));
          return (
            <div className="mx-auto w-full max-w-4xl space-y-6 px-6 pb-10 pt-6">
              <header className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <h1 className="text-[29px] font-medium leading-tight tracking-tight">{copy.title}</h1>
                  <p className="text-sm text-muted-foreground">{copy.subtitle}</p>
                  <Counts answers={data.answers} />
                </div>
                {can('knowledge:manage') ? (
                  <Button asChild variant="outline">
                    <Link href="/settings/apps/weldknow">
                      <SlidersHorizontal aria-hidden="true" />
                      {copy.settings}
                    </Link>
                  </Button>
                ) : null}
              </header>
              {data.items.length > 0 ? (
                <SegmentedControl
                  ariaLabel={copy.filterLabel}
                  value={shown}
                  onChange={setShown}
                  options={[
                    { value: 'all', label: copy.all },
                    { value: 'changed', label: copy.changed },
                    { value: 'written', label: copy.written },
                  ]}
                />
              ) : null}
              {items.length === 0 ? (
                <EmptyState icon={CheckCircle2} title={copy.emptyTitle} description={copy.emptyText} />
              ) : (
                <DoneTable
                  rows={items.map((item) => doneRow(item, copy))}
                  locale={locale}
                  busyId={busy}
                  onUndo={can('knowledge:update') ? takeBack : undefined}
                  labels={{
                    what: copy.colWhat,
                    why: copy.colWhy,
                    when: copy.colWhen,
                    undo: copy.undo,
                    undone: copy.undone,
                    today: copy.today,
                    yesterday: copy.yesterday,
                    undoFor: copy.undoFor,
                  }}
                />
              )}
              {query.hasNextPage ? (
                <Button variant="outline" size="sm" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
                  {t.weldknowAssistant.common.more}
                </Button>
              ) : null}
            </div>
          );
        }}
      </KnowGate>
    </div>
  );
}
