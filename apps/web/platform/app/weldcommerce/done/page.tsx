/** WeldCommerce → Done for you: what a fixed rule did without asking, and a way to take it back. */
import { useMemo } from 'react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { DoneTable } from '@/components/app-assistant/done-table';
import { useCommerceDone, useUndoCommerceDone } from '@/hooks/queries/use-commerce-assistant-queries';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { CommerceListSkeleton } from '@/app/weldcommerce/skeletons';
import { doneText } from '../lib/assistant-text';
import { errorMessage } from '../lib/text';

export default function CommerceDonePage() {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.done;
  const canUndo = useCan('orders:update');
  const query = useCommerceDone();
  const undo = useUndoCommerceDone();
  const items = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);

  if (query.isError && !query.data) {
    return (
      <div className="p-6">
        <ErrorState message={copy.loadFailed} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (query.isPending) return <CommerceListSkeleton />;

  const since = query.data.pages[0]?.sinceYesterday ?? 0;
  const rows = items.map((item) => ({ id: item.id, ...doneText(item, copy), at: item.at, canUndo: item.canUndo, undone: item.undone }));

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-4xl space-y-6 p-4 md:p-6">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1">
            <h1 className="text-[29px] font-medium leading-tight tracking-tight">{plural(since, copy.title, getLocale())}</h1>
            <p className="max-w-xl text-sm text-muted-foreground">{copy.description}</p>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/settings/apps/weldcommerce">{copy.settings}</Link>
          </Button>
        </header>
        {rows.length === 0 ? (
          <EmptyState title={copy.emptyTitle} description={copy.emptyDescription} />
        ) : (
          <DoneTable
            rows={rows}
            labels={copy.table}
            locale={getLocale()}
            busyId={undo.isPending ? undo.variables : null}
            onUndo={
              canUndo
                ? (id) =>
                    undo.mutate(id, {
                      onSuccess: () => toast.success(copy.undone),
                      onError: (error) => toast.error(errorMessage(error, copy.undoFailed)),
                    })
                : undefined
            }
          />
        )}
        {query.hasNextPage ? (
          <div className="flex justify-center">
            <Button variant="outline" size="sm" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
              {t.weldcommerceAssistant.orders.loadMore}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
