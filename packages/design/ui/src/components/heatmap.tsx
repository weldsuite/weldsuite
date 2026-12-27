/**
 * A heatmap of values by two dimensions, such as weekday by hour: rounded
 * cells in steps of one colour, the largest at full strength, row names on
 * the left, a few column names underneath and, optionally, a Less–More key.
 * Under the pointer a cell gets a ring and a card with its name and value, in
 * the style of dub.co's analytics.
 *
 * With `showValues` it is a grid to read rather than a pattern to see, such
 * as retention by cohort: each cell writes its value, every column is named
 * above the grid, a `rowNote` column can follow the row names (each cohort's
 * size) and a bold `summary` row can lead (the average). A `null` value is a
 * blank cell, such as a period a cohort hasn't reached yet. A grid wider than
 * its space scrolls sideways with the row names pinned.
 *
 * With `squares` it is a calendar of days, as on a contribution chart: weekdays
 * as rows, weeks as columns, small square cells, any value above zero clearly
 * apart from none, and only the row names in `rowTicks` written out.
 *
 * Cell text keeps the page's text colour: on every shade of the chart colours
 * that reads at 4.5:1 or better (dark on light, light on dark), so it never
 * switches to white on the strong cells.
 *
 * It is a table: each row has a row header, each column a column header and
 * each cell its value as text, so assistive tech reads every value. The
 * component holds no text of its own: names, the value's label and the key's
 * words come in as props.
 */

import { useRef, useState, type CSSProperties } from 'react';
import { ChartHoverCard } from '@weldsuite/ui/components/chart-hover-card';
import { ChartTooltipRow } from '@weldsuite/ui/components/chart-tooltip-row';
import { cn } from '@weldsuite/ui/lib/utils';

export interface HeatmapProps {
  /** The row names, such as weekdays or cohorts. */
  rows: string[];
  /** The column names, such as hours or periods. */
  columns: string[];
  /** Values as `values[row][column]`; a missing cell counts as zero and a `null` one is left blank. */
  values: ReadonlyArray<ReadonlyArray<number | null>>;
  /** The columns whose names show under the grid; four spread across by default. Not used with `showValues`. */
  columnTicks?: number[];
  /** The cells' colour; `--chart-1` by default. */
  color?: string;
  /** A value as text: in the cells (`showValues`), in the card and for assistive tech. */
  formatValue?: (value: number) => string;
  /** What a value is, in the card: "Tickets". */
  valueLabel: string;
  /** The card's title for a cell; the row and column names by default. */
  cellTitle?: (row: string, column: string) => string;
  /** The card's value for a cell of `rows` ("56% · 1,215 of 2,169"); `formatValue` by default. */
  cellDetail?: (row: number, column: number, value: number) => string;
  /** Words at the ends of the key; no key without them. */
  legend?: { less: string; more: string };
  /** Names the table for assistive tech, and the scrolling region with `showValues`. */
  caption?: string;
  /** Writes each value in its cell, in taller cells, with every column named above the grid. */
  showValues?: boolean;
  /** Small square cells, with zero set apart from the smallest value. Not used with `showValues`. */
  squares?: boolean;
  /** The rows whose names are written with `squares`; every row by default. */
  rowTicks?: number[];
  /** The value shaded at full strength (1 for shares); the largest value by default. */
  max?: number;
  /** The heading above the row names, shown with `showValues`: "Cohort". */
  rowLabel?: string;
  /** A column of text between the row names and the cells, such as each cohort's size. */
  rowNote?: { label: string; values: string[] };
  /** A bold row above the others, such as each column's average. */
  summary?: { label: string; values: ReadonlyArray<number | null> };
  className?: string;
}

/** The cell colour at a 0-1 intensity: the faintest still shows the grid. */
const shade = (color: string, intensity: number) =>
  `color-mix(in oklab, ${color} ${Math.round(8 + intensity * 92)}%, transparent)`;

function defaultTicks(count: number): number[] {
  if (count <= 4) return Array.from({ length: count }, (_, i) => i);
  const step = Math.ceil(count / 4);
  return Array.from({ length: Math.ceil(count / step) }, (_, i) => i * step);
}

/** Which cell the card is for: a row of `rows`, or the summary row (-1). */
type Hovered = { row: number; column: number; left: number; top: number };

const SUMMARY = -1;

export function Heatmap({
  rows,
  columns,
  values,
  columnTicks,
  color = 'var(--chart-1)',
  formatValue = String,
  valueLabel,
  cellTitle = (row, column) => `${row} ${column}`,
  cellDetail,
  legend,
  caption,
  showValues = false,
  squares: squaresAsked = false,
  rowTicks,
  max: fullAt,
  rowLabel,
  rowNote,
  summary,
  className,
}: Readonly<HeatmapProps>) {
  const squares = squaresAsked && !showValues;
  const boxRef = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<Hovered | null>(null);
  const valueAt = (row: number, column: number): number | null => {
    if (row === SUMMARY) return summary?.values[column] ?? null;
    const value = values[row]?.[column];
    return value === undefined ? 0 : value;
  };
  const largest = Math.max(0, ...values.flatMap((row) => row.map((value) => value ?? 0)), ...(summary?.values ?? []).map((value) => value ?? 0));
  const max = fullAt ?? largest;
  const ticks = new Set(columnTicks ?? defaultTicks(columns.length));
  const intensity = (value: number) => {
    const share = max > 0 ? Math.min(Math.max(value, 0) / max, 1) : 0;
    return squares && share > 0 ? 0.25 + share * 0.75 : share;
  };

  const show = (row: number, column: number, cell: HTMLElement) => {
    const box = boxRef.current?.getBoundingClientRect();
    if (!box) return;
    const rect = cell.getBoundingClientRect();
    // Keep the card's middle 5rem from the edges so it stays inside the chart.
    const left = Math.min(Math.max(rect.left - box.left + rect.width / 2, 80), box.width - 80);
    setHovered({ row, column, left, top: rect.bottom - box.top + 6 });
  };

  const cell = (row: number, column: number) => {
    const value = valueAt(row, column);
    const key = columns[column];
    if (value === null) return <td key={key} className="p-0" />;
    const active = hovered?.row === row && hovered.column === column;
    return (
      <td key={key} className="p-0">
        <div
          aria-hidden={!showValues}
          className={cn(
            squares ? 'aspect-square rounded-[3px]' : 'rounded-[4px]',
            showValues && 'flex h-8 items-center justify-center px-1 text-xs tabular-nums',
            !showValues && !squares && 'h-5',
            active && 'ring-1 ring-foreground',
          )}
          style={{ backgroundColor: shade(color, intensity(value)) }}
          onPointerEnter={(event) => show(row, column, event.currentTarget)}
          onPointerLeave={() => setHovered(null)}
        >
          {showValues && formatValue(value)}
        </div>
        {!showValues && <span className="sr-only">{formatValue(value)}</span>}
      </td>
    );
  };

  // The row names stay in view while a wide grid scrolls; the shadow fills the
  // gaps between the cells (the table's spacing), so nothing shows through them.
  const rowHeader = cn(
    'truncate p-0 pr-2 text-left text-xs font-normal text-muted-foreground',
    squares && 'text-[10px] leading-none',
    showValues && 'sticky left-0 z-[1] bg-background shadow-[0_0_0_0.25rem_var(--background)]',
  );
  const tableStyle: CSSProperties | undefined = showValues
    ? { minWidth: `${7 + (rowNote ? 4 : 0) + columns.length * 3.25}rem` }
    : undefined;

  const table = (
    <table
      className={cn('w-full table-fixed border-separate', showValues ? 'border-spacing-1' : 'border-spacing-0.5')}
      style={tableStyle}
    >
      {caption && <caption className="sr-only">{caption}</caption>}
      <thead>
        <tr>
          {showValues ? (
            <th scope="col" className={cn(rowHeader, 'w-28 pb-1')}>
              {rowLabel}
            </th>
          ) : (
            <td className="w-10 p-0" />
          )}
          {rowNote && (
            <th scope="col" className="w-16 p-0 pr-2 pb-1 text-right text-xs font-normal text-muted-foreground">
              {rowNote.label}
            </th>
          )}
          {columns.map((column) => (
            <th
              key={column}
              scope="col"
              className={cn('p-0', showValues && 'truncate pb-1 text-center text-xs font-normal text-muted-foreground')}
            >
              <span className={cn(!showValues && 'sr-only')}>{column}</span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {summary && (
          <>
            <tr className="font-medium">
              <th scope="row" className={cn(rowHeader, 'font-medium text-foreground')}>
                {summary.label}
              </th>
              {rowNote && <td className="p-0" />}
              {columns.map((_, c) => cell(SUMMARY, c))}
            </tr>
            <tr aria-hidden className="h-1" />
          </>
        )}
        {rows.map((row, r) => (
          <tr key={row}>
            <th scope="row" className={rowHeader}>
              <span className={cn(squares && rowTicks && !rowTicks.includes(r) && 'sr-only')}>{row}</span>
            </th>
            {rowNote && (
              <td className="truncate p-0 pr-2 text-right text-xs tabular-nums text-muted-foreground">{rowNote.values[r]}</td>
            )}
            {columns.map((_, c) => cell(r, c))}
          </tr>
        ))}
      </tbody>
      {!showValues && (
        <tfoot aria-hidden>
          <tr>
            <td className="p-0" />
            {columns.map((column, c) => (
              <td key={column} className="overflow-visible p-0 pt-1 text-xs whitespace-nowrap text-muted-foreground">
                {ticks.has(c) ? column : null}
              </td>
            ))}
          </tr>
        </tfoot>
      )}
    </table>
  );

  const hoveredValue = hovered ? valueAt(hovered.row, hovered.column) : null;
  return (
    <div ref={boxRef} className={cn('relative grid gap-2', className)}>
      {showValues ? (
        // A focusable region, so a keyboard can scroll a grid wider than its space.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scroll container needs focus to scroll by keyboard
        <div role="region" aria-label={caption} tabIndex={0} className="overflow-x-auto rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {table}
        </div>
      ) : (
        table
      )}
      {legend && (
        <div aria-hidden className="flex items-center justify-end gap-1.5 text-xs text-muted-foreground">
          <span className="mr-1">{legend.less}</span>
          {[0, 0.25, 0.5, 0.75, 1].map((step) => (
            <span key={step} className="size-3 rounded-[3px]" style={{ backgroundColor: shade(color, step) }} />
          ))}
          <span className="ml-1">{legend.more}</span>
        </div>
      )}
      {hovered && hoveredValue !== null && (
        <ChartHoverCard
          aria-hidden
          title={cellTitle(hovered.row === SUMMARY ? (summary?.label ?? '') : rows[hovered.row], columns[hovered.column])}
          className="pointer-events-none absolute z-10 w-max -translate-x-1/2"
          style={{ left: hovered.left, top: hovered.top }}
        >
          <ChartTooltipRow
            swatch="square"
            color={color}
            label={valueLabel}
            value={hovered.row !== SUMMARY && cellDetail ? cellDetail(hovered.row, hovered.column, hoveredValue) : formatValue(hoveredValue)}
          />
        </ChartHoverCard>
      )}
    </div>
  );
}
