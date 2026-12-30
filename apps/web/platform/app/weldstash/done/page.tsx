/** "Done for you": everything a fixed rule did without asking, why, and one press to take it back. */
import { useState } from 'react';
import { CheckCircle2, SlidersHorizontal } from 'lucide-react';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { toast } from 'sonner';
import { DoneTable } from '@/components/app-assistant/done-table';
import { useStashDone, useUndoStashDone } from '@/hooks/queries/use-stash-assistant-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { StashListSkeleton } from '../skeletons';
import { doneRow } from '../assistant/done-text';
import { useStashFormat } from '../assistant/format';
import { StashGate } from '../assistant/gate';

export default function StashDonePage() {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.done;
  const format = useStashFormat();
  const { can } = usePermissions();
  const query = useStashDone();
  const undo = useUndoStashDone();
  const [busy, setBusy] = useState<string | null>(null);

  const takeBack = (id: string) => {
    setBusy(id);
    undo.mutate(id, {
      onSuccess: () => toast.success(copy.undoneToast),
      onError: (error) => toast.error(copy.undoFailed, { description: error.message }),
      onSettled: () => setBusy(null),
    });
  };

  return (
    <div className="h-full overflow-y-auto">
      <StashGate permission="inventory:read" query={query} skeleton={<StashListSkeleton />}>
        {(data) => (
          <div className="mx-auto w-full max-w-5xl space-y-6 px-6 pb-10 pt-6">
            <header className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h1 className="text-[29px] font-medium leading-tight tracking-tight">
                  {data.sinceYesterday > 0 ? format.plural(data.sinceYesterday, copy.title) : copy.titleNone}
                </h1>
                <p className="text-sm text-muted-foreground">{copy.subtitle}</p>
              </div>
              {can('inventory:manage') ? (
                <Button asChild variant="outline">
                  <Link href="/settings/apps/weldstash">
                    <SlidersHorizontal aria-hidden="true" />
                    {copy.settings}
                  </Link>
                </Button>
              ) : null}
            </header>
            {data.items.length === 0 ? (
              <EmptyState icon={CheckCircle2} title={copy.emptyTitle} description={copy.emptyText} />
            ) : (
              <DoneTable
                rows={data.items.map((item) => doneRow(item, copy))}
                locale={format.locale}
                busyId={busy}
                onUndo={can('inventory:update') ? takeBack : undefined}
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
                {t.weldstashAssistant.common.more}
              </Button>
            ) : null}
          </div>
        )}
      </StashGate>
    </div>
  );
}
