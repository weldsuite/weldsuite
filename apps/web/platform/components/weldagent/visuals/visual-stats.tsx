/**
 * Stat tiles from a `show_stats` spec: flat gray tiles without borders or a
 * card around them (the chat visual draws no frame or title row for them).
 * A tile is the label, the value and, under it, the change as a coloured
 * label with what it compares to. Two across in the WeldAgent panel, up to
 * four in a wider chat.
 */

import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import type { StatItem, StatsVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import { cn } from '@/lib/utils';
import { formatChange, formatValue } from './format';

/** A tile's value: a whole currency amount without cents (€48,210, not €48,210.00). */
export function statValue(item: StatItem, locale: string): string {
  const { format, value } = item;
  if (format?.style === 'currency' && format.decimals === undefined && typeof value === 'number' && Number.isInteger(value)) {
    return formatValue(value, { ...format, decimals: 0 }, locale);
  }
  return formatValue(value, format, locale);
}

/** The change's tone: green when it went the good way, red when not, gray when flat. */
function changeTone(item: StatItem & { change: number }): SoftTone {
  if (item.change === 0) return 'neutral';
  const good = item.positiveIsGood === false ? item.change < 0 : item.change > 0;
  return good ? 'success' : 'danger';
}

function ChangeIcon({ change }: Readonly<{ change: number }>) {
  if (change > 0) return <ArrowUpRight aria-hidden />;
  if (change < 0) return <ArrowDownRight aria-hidden />;
  return <Minus aria-hidden />;
}

/** The line under a value: the change as a coloured label, then what it compares to. */
function ChangeLine({ item, locale }: Readonly<{ item: StatItem; locale: string }>) {
  const { change, changeLabel } = item;
  if (change === undefined && !changeLabel) return null;
  return (
    <span className="mt-1.5 flex min-w-0 items-center gap-1.5 text-xs">
      {change !== undefined && (
        <SoftBadge tone={changeTone({ ...item, change })} className="gap-0.5 rounded px-1.5 tabular-nums">
          <ChangeIcon change={change} />
          {formatChange(change, locale)}
        </SoftBadge>
      )}
      {changeLabel && <span className="truncate text-muted-foreground">{changeLabel}</span>}
    </span>
  );
}

/** Columns in a wider chat: one per tile, at most four. */
const WIDE_COLUMNS = ['', '@[36rem]:grid-cols-1', '@[36rem]:grid-cols-2', '@[36rem]:grid-cols-3', '@[36rem]:grid-cols-4'];

interface VisualStatsProps {
  visual: StatsVisual;
  locale: string;
  /** A tile was clicked: ask about it. */
  onPick?: (item: StatItem, formatted: string) => void;
  askLabel?: (label: string) => string;
}

export function VisualStats({ visual, locale, onPick, askLabel }: Readonly<VisualStatsProps>) {
  const count = visual.items.length;
  return (
    <div className="@container">
      <div className={cn('grid gap-2', count === 1 ? 'grid-cols-1' : 'grid-cols-2', WIDE_COLUMNS[Math.min(count, 4)])}>
        {visual.items.map((item, i) => {
          const value = statValue(item, locale);
          const body = (
            <>
              <span className="block truncate text-xs text-muted-foreground">{item.label}</span>
              <span className="mt-1 block truncate text-2xl font-semibold tabular-nums tracking-tight" title={value}>
                {value}
              </span>
              <ChangeLine item={item} locale={locale} />
            </>
          );
          const tile = 'block min-w-0 rounded-xl bg-muted/60 p-3 text-left';
          if (!onPick) {
            return (
              <div key={`${item.label}-${i}`} className={tile}>
                {body}
              </div>
            );
          }
          return (
            <button
              key={`${item.label}-${i}`}
              type="button"
              className={cn(tile, 'transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}
              onClick={() => onPick(item, value)}
              title={askLabel?.(item.label)}
            >
              {body}
            </button>
          );
        })}
      </div>
    </div>
  );
}
