/**
 * The warehouse: a map drawn from the real bins (`?view=bins` for the list), with
 * what stands in each, and one move worth considering.
 */
import { useState } from 'react';
import { Map as MapIcon } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { KpiCard } from '@weldsuite/ui/components/kpi-card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import type { MapBin, WarehouseMap } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { AssistantDock } from '@/components/app-assistant/dock';
import { fill } from '@/components/weldagent/visuals/fill';
import { LeadIsland } from '@/components/weldagent/work/lead-island';
import { useAnswerMove, useWarehouseMap } from '@/hooks/queries/use-stash-assistant-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useSearchParams } from '@/lib/router';
import { useStashFormat } from '../assistant/format';
import { StashGate } from '../assistant/gate';
import { StashTabs } from '../components/section-tabs';
import { StashListSkeleton } from '../skeletons';
import { layoutMap } from './layout-map';
import { WarehouseSvg } from './warehouse-map';

function BinTable({ bins, caption, onSelect }: Readonly<{ bins: readonly MapBin[]; caption: string; onSelect?: (id: string) => void }>) {
  const copy = useI18n().t.weldstashAssistant.warehouse;
  const format = useStashFormat();
  return (
    // A scrolling table is focusable so the keyboard can scroll it.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div role="region" aria-label={caption} tabIndex={0} className="overflow-x-auto rounded-2xl border">
      <table className="w-full min-w-[34rem] text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b text-left text-[13px] text-muted-foreground">
            <th scope="col" className="px-4 py-2 font-normal">{copy.bin}</th>
            <th scope="col" className="px-3 py-2 font-normal">{copy.product}</th>
            <th scope="col" className="px-3 py-2 text-right font-normal">{copy.units}</th>
            <th scope="col" className="px-3 py-2 text-right font-normal">{copy.picks}</th>
            <th scope="col" className="px-4 py-2 font-normal">{copy.counted}</th>
          </tr>
        </thead>
        <tbody>
          {bins.map((bin) => (
            <tr key={bin.id} className="border-b last:border-b-0">
              <th scope="row" className="px-4 py-2 text-left font-medium">
                {onSelect ? (
                  <button type="button" className="underline-offset-4 hover:underline" onClick={() => onSelect(bin.id)}>
                    {bin.code}
                  </button>
                ) : (
                  bin.code
                )}
              </th>
              <td className="px-3 py-2">{bin.items.map((item) => item.name).join(', ') || '—'}</td>
              <td className="px-3 py-2 text-right tabular-nums">{format.number(bin.units)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{format.number(bin.picks)}</td>
              <td className="px-4 py-2">{bin.lastCountedOn ? format.day(bin.lastCountedOn) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Legend() {
  const copy = useI18n().t.weldstashAssistant.warehouse;
  return (
    <ul className="flex flex-wrap justify-center gap-x-5 gap-y-1 text-[13px] text-muted-foreground">
      <li className="flex items-center gap-1.5">
        <span aria-hidden="true" className="size-3 rounded-sm bg-agent/60" />
        {copy.legendPicked}
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden="true" className="size-3 rounded-sm border-2 border-dashed border-amber-600 dark:border-amber-400" />
        {copy.legendMove}
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden="true" className="flex size-4 items-center justify-center rounded-sm border text-[10px] font-semibold text-foreground">1</span>
        {copy.legendWalk}
      </li>
    </ul>
  );
}

function Floor({ data, view, warehouseId, onWarehouse }: Readonly<{ data: WarehouseMap; view: 'map' | 'bins'; warehouseId: string | undefined; onWarehouse: (id: string) => void }>) {
  const { t } = useI18n();
  const copy = t.weldstashAssistant.warehouse;
  const format = useStashFormat();
  const { can } = usePermissions();
  const answer = useAnswerMove();
  const [selected, setSelected] = useState<string | null>(null);
  const move = can('inventory:update') ? data.moves[0] : undefined;
  const bin = data.bins.find((entry) => entry.id === selected);
  const layout = layoutMap(data.bins);
  const name = data.warehouse?.name ?? '';

  const respond = (how: 'moved' | 'leave') => {
    if (!move) return;
    answer.mutate({ id: move.id, input: { how } }, { onError: (error) => toast.error(copy.moveFailed, { description: error.message }) });
  };

  const tabs = (
    <StashTabs
      group="warehouse"
      active={view}
      actions={
        data.warehouses.length > 1 ? (
          <Select value={warehouseId ?? data.warehouse?.id} onValueChange={onWarehouse}>
            <SelectTrigger aria-label={copy.select} className="h-8 w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {data.warehouses.map((warehouse) => (
                <SelectItem key={warehouse.id} value={warehouse.id}>
                  {warehouse.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null
      }
    />
  );

  if (data.bins.length === 0) {
    return (
      <>
        {tabs}
        <EmptyState
          className="m-6"
          icon={MapIcon}
          title={copy.emptyTitle}
          description={copy.emptyText}
          action={
            <Button asChild variant="outline">
              <Link href="/weldstash/warehouses">{copy.open}</Link>
            </Button>
          }
        />
      </>
    );
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {tabs}
      <div className={`min-h-0 flex-1 overflow-y-auto ${move ? 'scroll-pb-60 pb-60' : 'pb-8'}`}>
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 pt-5 sm:px-6">
          <h1 className="text-2xl font-medium tracking-tight">{name}</h1>
          <div className="grid gap-3 max-sm:order-last sm:grid-cols-3">
            <KpiCard label={copy.binsInUse} value={fill(copy.binsOf, { used: format.number(data.binsInUse), total: format.number(data.bins.length) })} />
            <KpiCard label={copy.picksYesterday} value={format.number(data.picksYesterday)} />
            {data.lastCountedAll ? <KpiCard label={copy.lastCounted} value={format.day(data.lastCountedAll)} /> : null}
          </div>
          {view === 'bins' || layout.cells.length === 0 ? (
            <BinTable bins={data.bins} caption={copy.binsTitle} />
          ) : (
            <>
              <WarehouseSvg name={name} bins={data.bins} walk={data.walk} move={move} selected={selected} onSelect={setSelected} />
              <Legend />
              <div role="status">
                {bin ? <BinTable bins={[bin]} caption={bin.code} /> : <p className="text-center text-sm text-muted-foreground">{copy.selectedEmpty}</p>}
              </div>
              {layout.noAisle.length > 0 ? (
                <section aria-label={copy.noAisle} className="space-y-2">
                  <h2 className="font-medium">{copy.noAisle}</h2>
                  <BinTable bins={layout.noAisle} caption={copy.noAisle} />
                </section>
              ) : null}
            </>
          )}
        </div>
      </div>
      {move ? (
        <AssistantDock>
          <LeadIsland
            key={move.id}
            foldOnPhone
            headline={fill(copy.moveTitle, { name: move.item.name, from: move.from.code, to: move.to.code })}
            detail={format.plural(move.picks, copy.moveText)}
            busy={answer.isPending}
            actions={[
              { label: copy.moveYes, onSelect: () => respond('moved') },
              { label: copy.moveNo, plain: true, onSelect: () => respond('leave') },
            ]}
          />
        </AssistantDock>
      ) : null}
    </div>
  );
}

export default function StashWarehousePage() {
  const view = useSearchParams().get('view') === 'bins' ? 'bins' : 'map';
  const [warehouseId, setWarehouseId] = useState<string | undefined>(undefined);
  const query = useWarehouseMap(warehouseId);
  return (
    <div className="h-full min-h-0">
      <StashGate permission="warehouses:read" query={query} skeleton={<StashListSkeleton />}>
        {(data) => <Floor data={data} view={view} warehouseId={warehouseId} onWarehouse={setWarehouseId} />}
      </StashGate>
    </div>
  );
}
