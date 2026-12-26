import { useCallback, useMemo, useState } from 'react';
import type { Layout } from 'react-grid-layout';
import { Button } from '@weldsuite/ui/components/button';
import { cn } from '@/lib/utils';

export const CHARTS_PER_ROW = [1, 2, 3, 4] as const;
export type ChartsPerRow = (typeof CHARTS_PER_ROW)[number];
export type ChartArrangement = 'custom' | ChartsPerRow;

const GRID_COLUMNS = 12;
const PRESET_HEIGHTS: Record<ChartsPerRow, number> = { 1: 12, 2: 10, 3: 7, 4: 6 };

function presetBox(index: number, perRow: ChartsPerRow) {
  const w = GRID_COLUMNS / perRow;
  const h = PRESET_HEIGHTS[perRow];
  return { x: (index % perRow) * w, y: Math.floor(index / perRow) * h, w, h };
}

/** The preset the layout is exactly, else `custom`. */
export function detectArrangement(layouts: readonly Layout[]): ChartArrangement {
  if (layouts.length === 0) return 'custom';
  const preset = CHARTS_PER_ROW.find((perRow) =>
    layouts.every((layout, index) => {
      const box = presetBox(index, perRow);
      return layout.x === box.x && layout.y === box.y && layout.w === box.w && layout.h === box.h;
    }),
  );
  return preset ?? 'custom';
}

/**
 * The layout of a report's charts while it is edited. It remembers the last
 * layout that is not one of the presets (the saved one, or what the person
 * dragged together), so choosing a preset can be undone with "Custom".
 */
export function useChartArrangement() {
  const [layouts, setLayouts] = useState<Layout[]>([]);
  const [custom, setCustom] = useState<Layout[] | null>(null);
  const arrangement = useMemo(() => detectArrangement(layouts), [layouts]);

  /** Starts over from the stored layout: what was remembered goes. */
  const resetLayouts = useCallback((stored: Layout[]) => {
    setLayouts(stored);
    setCustom(detectArrangement(stored) === 'custom' ? stored : null);
  }, []);

  /** The grid's own changes: a chart dragged or resized. */
  const changeLayouts = (next: Layout[]) => {
    setLayouts(next);
    if (detectArrangement(next) === 'custom') setCustom(next);
  };

  const arrangeCharts = (perRow: ChartsPerRow) => {
    setLayouts((current) => current.map(({ i }, index) => ({ i, ...presetBox(index, perRow), minW: 3, minH: 4 })));
  };

  /** Puts the remembered layout back; a chart it doesn't know stays where it is. */
  const restoreCustom = () => {
    if (!custom) return;
    setLayouts((current) => current.map((layout) => custom.find(({ i }) => i === layout.i) ?? layout));
  };

  return {
    layouts,
    setLayouts,
    resetLayouts,
    changeLayouts,
    arrangement,
    arrangeCharts,
    restoreCustom,
    hasCustom: custom !== null,
  };
}

interface ChartArrangementButtonsProps {
  chartArrangement: ReturnType<typeof useChartArrangement>;
  customLabel: string;
  /** A button changed the layout. */
  onChange: () => void;
}

/** "Custom | 1 | 2 | 3 | 4": how many charts go on a row, or the person's own layout. */
export function ChartArrangementButtons({ chartArrangement, customLabel, onChange }: Readonly<ChartArrangementButtonsProps>) {
  const { arrangement, arrangeCharts, restoreCustom, hasCustom } = chartArrangement;
  const choose = (value: ChartArrangement) => {
    if (value === 'custom') {
      if (arrangement === 'custom') return;
      restoreCustom();
    } else {
      arrangeCharts(value);
    }
    onChange();
  };
  const button = (value: ChartArrangement, label: string, disabled = false) => (
    <Button
      key={value}
      type="button"
      variant="ghost"
      aria-pressed={arrangement === value}
      disabled={disabled}
      onClick={() => choose(value)}
      className={cn(
        'px-3 py-1.5 text-sm font-medium transition-colors',
        value !== 4 && 'border-r',
        arrangement === value
          ? 'bg-primary text-primary-foreground'
          : 'text-gray-600 dark:text-muted-foreground hover:bg-gray-100 dark:hover:bg-secondary',
      )}
    >
      {label}
    </Button>
  );
  return (
    <div className="flex border rounded-md overflow-hidden bg-white dark:bg-background">
      {/* Nothing to go back to when the report was saved as a preset and not rearranged since. */}
      {button('custom', customLabel, !hasCustom && arrangement !== 'custom')}
      {CHARTS_PER_ROW.map((perRow) => button(perRow, String(perRow)))}
    </div>
  );
}
