/** The floor, drawn from the bins: darker is picked more, the move to consider and the walk are marked. */
import type { KeyboardEvent } from 'react';
import type { MapBin, MoveIdea } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { fill } from '@/components/weldagent/visuals/fill';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { CELL, layoutMap } from './layout-map';

export function WarehouseSvg({
  name,
  bins,
  walk,
  move,
  selected,
  onSelect,
}: Readonly<{
  name: string;
  bins: readonly MapBin[];
  walk: readonly string[];
  move: MoveIdea | undefined;
  selected: string | null;
  onSelect: (id: string) => void;
}>) {
  const copy = useI18n().t.weldstashAssistant.warehouse;
  const layout = layoutMap(bins);
  if (layout.cells.length === 0) return null;
  const most = Math.max(1, ...layout.cells.map((cell) => cell.bin.picks));
  const width = Math.max(layout.width, 160);
  const height = layout.height + 36;
  const keyDown = (id: string) => (event: KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    onSelect(id);
  };
  return (
    <div className="overflow-x-auto">
      <svg role="group" aria-label={fill(copy.mapLabel, { name })} viewBox={`-6 0 ${width + 12} ${height}`} width={width + 12} height={height} className="mx-auto block text-foreground">
        {layout.aisles.map((aisle) => (
          <text key={aisle.name} x={aisle.x + aisle.width / 2} y={14} textAnchor="middle" className="fill-muted-foreground text-[11px]">
            {fill(copy.aisle, { name: aisle.name })}
          </text>
        ))}
        {layout.cells.map(({ bin, x, y }) => {
          const step = walk.indexOf(bin.id);
          const moving = move?.from.id === bin.id || move?.to.id === bin.id;
          const label = bin.items.length > 0 ? fill(copy.binLabel, { code: bin.code, items: bin.items.map((item) => item.name).join(', ') }) : fill(copy.binEmpty, { code: bin.code });
          return (
            <g key={bin.id} role="button" tabIndex={0} aria-label={label} aria-pressed={selected === bin.id} onClick={() => onSelect(bin.id)} onKeyDown={keyDown(bin.id)} className="cursor-pointer outline-none [&:focus-visible>rect]:stroke-ring [&:focus-visible>rect]:[stroke-width:3]">
              <title>{label}</title>
              <rect x={x} y={y} width={CELL} height={CELL} rx={6} className={cn('fill-background stroke-border', selected === bin.id && 'stroke-foreground [stroke-width:2]')} />
              {/* One hue, stronger the more it is picked from. */}
              {bin.picks > 0 ? <rect x={x} y={y} width={CELL} height={CELL} rx={6} fill="var(--agent)" fillOpacity={0.12 + 0.55 * (bin.picks / most)} stroke="none" pointerEvents="none" /> : null}
              {moving ? <rect x={x - 2} y={y - 2} width={CELL + 4} height={CELL + 4} rx={8} fill="none" strokeWidth={2} strokeDasharray="4 3" className="stroke-amber-600 dark:stroke-amber-400" /> : null}
              {step >= 0 ? (
                <text x={x + CELL / 2} y={y + CELL / 2 + 4} textAnchor="middle" className="fill-foreground text-[12px] font-semibold">
                  {step + 1}
                </text>
              ) : null}
            </g>
          );
        })}
        <rect x={0} y={layout.height + 4} width={Math.min(width, 160)} height={26} rx={6} className="fill-muted stroke-border" />
        <text x={Math.min(width, 160) / 2} y={layout.height + 21} textAnchor="middle" className="fill-muted-foreground text-[11px]">
          {copy.packingTable}
        </text>
      </svg>
    </div>
  );
}
