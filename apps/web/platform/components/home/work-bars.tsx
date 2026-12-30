import { parseRange } from '@weldsuite/sheets-engine';
import type { WorkVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { formatNumber } from '@/components/weldagent/visuals/format';
import { cn } from '@/lib/utils';
import { getLocale } from '@/lib/i18n';

export interface Bars {
  values: number[];
  /** Rows the finding is about. */
  marked: ReadonlySet<number>;
}

/** The numbers a spreadsheet's finding is about, from the first rows its card carries: the column its places point in, else the last with numbers. */
export function barsOf(work: WorkVisual): Bars | null {
  const rows = work.preview?.slice(1) ?? [];
  if (work.kind !== 'sheet' || rows.length < 2) return null;
  const places = (work.points ?? []).flatMap((point) => (point.range ? (parseRange(point.range) ?? []) : []));
  const width = Math.max(...rows.map((row) => row.length));
  const isNumbers = (column: number) => rows.every((row) => typeof row[column] === 'number' && row[column] >= 0);
  const candidates = [...places.map((place) => place.c1), ...Array.from({ length: width }, (_, i) => width - 1 - i)];
  const column = candidates.find((c) => c < width && isNumbers(c));
  if (column === undefined) return null;
  const marked = new Set(
    places.filter((place) => place.c1 === column && place.r1 === place.r2).map((place) => place.r1 - 1),
  );
  return { values: rows.map((row) => Number(row[column])), marked };
}

/** A small chart of them, the rows the finding is about in the agent's colour. */
export function WorkBars({ bars }: Readonly<{ bars: Bars }>) {
  const most = Math.max(...bars.values, 1);
  return (
    <div className="flex flex-col gap-[7px] rounded-[10px] border bg-background p-3.5">
      {bars.values.map((value, i) => (
        // Rows of a fixed picture: their place is their identity.
        <div key={`row-${i + 1}`} className="flex items-center gap-2 text-[11px] tabular-nums text-muted-foreground">
          <span className="flex-1">
            <span
              className={cn('block h-2.5 min-w-0.5 rounded-sm', bars.marked.has(i) ? 'bg-agent' : 'bg-muted-foreground/25')}
              style={{ width: `${(value / most) * 100}%` }}
            />
          </span>
          <span className="w-10 text-right">{formatNumber(value, undefined, getLocale())}</span>
        </div>
      ))}
    </div>
  );
}
