/** Stock, the ones that need a person on top, with the chosen product looked ahead beside the list. */
import { useState } from 'react';
import { Boxes, CheckCircle2, Plus, Search, X } from 'lucide-react';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@weldsuite/ui/components/sheet';
import type { StockRow } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { withCreateIntent } from '@/hooks/use-create-intent';
import { useDebounce } from '@/hooks/use-debounce';
import { useMediaQuery } from '@/hooks/use-media-query';
import { useInfiniteStashStock } from '@/hooks/queries/use-stash-assistant-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useSearchParams } from '@/lib/router';
import { cn } from '@/lib/utils';
import { useStashFormat } from '../assistant/format';
import { ItemThumb } from '../assistant/item-thumb';
import { StashTabs } from '../components/section-tabs';
import { StashListSkeleton } from '../skeletons';
import { LookAhead } from './look-ahead';
import { stateText, stockKey } from './stock-text';

/** Fewer days of stock than this is written in red. */
const URGENT_DAYS = 7;

function Rows({ rows, selected, onSelect }: Readonly<{ rows: readonly StockRow[]; selected: string | null; onSelect: (row: StockRow) => void }>) {
  const copy = useI18n().t.weldstashAssistant.stock;
  const format = useStashFormat();
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b text-left text-[13px] text-muted-foreground">
          <th scope="col" className="px-4 py-2 font-normal">{copy.product}</th>
          <th scope="col" className="px-3 py-2 text-right font-normal">{copy.free}</th>
          <th scope="col" className="px-3 py-2 text-right font-normal">{copy.daysLeft}</th>
          <th scope="col" className="px-4 py-2 font-normal max-sm:hidden">{copy.doing}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const key = stockKey(row.item);
          const urgent = row.daysLeft !== null && row.daysLeft < URGENT_DAYS;
          return (
            <tr key={key} className={cn('relative border-b', key === selected && 'bg-muted/60')}>
              <th scope="row" className="px-4 py-2.5 text-left font-normal">
                <span className="flex items-center gap-3">
                  <ItemThumb url={row.item.imageUrl} />
                  <span className="min-w-0">
                    {/* The button stretches over the row. */}
                    <button type="button" aria-current={key === selected ? 'true' : undefined} onClick={() => onSelect(row)} className="block text-left font-medium after:absolute after:inset-0">
                      {row.item.name}
                    </button>
                    <span className="block text-[13px] text-muted-foreground">{row.locationCodes.join(', ') || copy.noBin}</span>
                    <span className="block text-[13px] text-muted-foreground sm:hidden">{stateText(row, copy, format)}</span>
                  </span>
                </span>
              </th>
              <td className={cn('px-3 py-2.5 text-right tabular-nums', row.free <= 0 && 'text-destructive')}>{format.number(row.free)}</td>
              <td className={cn('px-3 py-2.5 text-right tabular-nums', urgent && 'text-destructive')}>
                {row.daysLeft === null ? '—' : format.number(row.daysLeft)}
              </td>
              <td className="px-4 py-2.5 text-muted-foreground max-sm:hidden">{stateText(row, copy, format)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function StockOverview({ view }: Readonly<{ view: 'needs' | 'all' }>) {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.stock;
  const { can, isLoading: permissionsLoading } = usePermissions();
  const params = useSearchParams();
  const [search, setSearch] = useState(params.get('search') ?? '');
  const [searching, setSearching] = useState(search !== '');
  const debounced = useDebounce(search, 300);
  const [chosen, setChosen] = useState<StockRow | null>(null);
  const wide = useMediaQuery('(min-width: 1024px)');
  const query = useInfiniteStashStock({ view, limit: 50, ...(debounced ? { search: debounced } : {}) });
  const rows = query.data?.pages.flatMap((page) => page.data) ?? [];
  const total = query.data?.pages[0]?.pagination.totalCount;
  // On a wide screen the first product is already open.
  const selected = chosen ?? (wide ? (rows[0] ?? null) : null);

  const tabs = (
    <StashTabs
      group="stock"
      active={view === 'all' ? 'all' : 'needsFirst'}
      counts={view === 'all' && total !== undefined ? { all: total } : undefined}
      actions={
        <>
          {searching ? (
            <Input type="search" autoFocus aria-label={copy.search} placeholder={copy.search} value={search} onChange={(event) => setSearch(event.target.value)} className="h-8 w-52" />
          ) : null}
          <Button
            variant="outline"
            size="icon"
            className="size-8"
            aria-label={copy.search}
            aria-expanded={searching}
            onClick={() => {
              setSearching(!searching);
              setSearch('');
            }}
          >
            {searching ? <X aria-hidden="true" /> : <Search aria-hidden="true" />}
          </Button>
          {can('products:create') ? (
            <Button asChild variant="outline" size="sm">
              <Link href={withCreateIntent('/weldstash/products')}>
                <Plus aria-hidden="true" />
                {copy.newProduct}
              </Link>
            </Button>
          ) : null}
        </>
      }
    />
  );

  let body;
  if (permissionsLoading || (!query.data && !query.isError)) body = <StashListSkeleton />;
  else if (!can('inventory:read')) {
    body = <EmptyState className="m-6 border-0" icon={Boxes} title={t.weldstashAssistant.common.noAccessTitle} description={t.weldstashAssistant.common.noAccessText} />;
  } else if (!query.data) {
    body = (
      <div className="p-6">
        <ErrorState message={t.weldstashAssistant.common.loadFailed} onRetry={() => void query.refetch()} />
      </div>
    );
  } else if (rows.length === 0) {
    const nothingNeeds = view === 'needs' && !debounced;
    body = (
      <EmptyState
        className="m-6"
        icon={nothingNeeds ? CheckCircle2 : Boxes}
        title={debounced ? copy.noMatch : nothingNeeds ? copy.nothingNeedsTitle : copy.emptyTitle}
        description={debounced ? undefined : nothingNeeds ? copy.nothingNeedsText : copy.emptyText}
        action={
          nothingNeeds ? (
            <Button asChild variant="outline">
              <Link href="/weldstash/stock?view=all">{copy.showAll}</Link>
            </Button>
          ) : undefined
        }
      />
    );
  } else {
    body = (
      <>
        <Rows rows={rows} selected={selected ? stockKey(selected.item) : null} onSelect={setChosen} />
        {query.hasNextPage ? (
          <div className="p-4">
            <Button variant="outline" size="sm" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
              {t.weldstashAssistant.common.more}
            </Button>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        {tabs}
        <div className="min-h-0 flex-1 overflow-y-auto">{body}</div>
      </div>
      {wide && selected ? (
        <aside aria-label={copy.panelLabel} className="w-[32rem] max-w-[45%] shrink-0 overflow-y-auto border-l">
          <LookAhead key={stockKey(selected.item)} item={selected.item} locationCodes={selected.locationCodes} />
        </aside>
      ) : null}
      {!wide ? (
        <Sheet open={chosen !== null} onOpenChange={(open) => !open && setChosen(null)}>
          <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
            <SheetHeader className="sr-only">
              <SheetTitle>{copy.panelLabel}</SheetTitle>
              <SheetDescription>{chosen?.item.name}</SheetDescription>
            </SheetHeader>
            {chosen ? <LookAhead item={chosen.item} locationCodes={chosen.locationCodes} /> : null}
          </SheetContent>
        </Sheet>
      ) : null}
    </div>
  );
}
