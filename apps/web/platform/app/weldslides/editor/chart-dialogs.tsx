import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { BarChart3, ChartArea, ChartBar, ChartColumn, ChartLine, ChartNoAxesCombined, ChartPie, Plus, Minus } from 'lucide-react';
import type { ChartCell } from '@weldsuite/slides-engine';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { Label } from '@weldsuite/ui/components/label';
import { useI18n } from '@/lib/i18n/provider';
import { CHART_TYPE_LIST, gridLimits, gridRows, parseCell, showCell, tidyRows, type ChartType } from './model/charts';
import type { SlidesController } from './model/slides-controller';

const TYPE_ICON: Record<ChartType, typeof BarChart3> = {
  column: ChartColumn,
  bar: ChartBar,
  line: ChartLine,
  area: ChartArea,
  pie: ChartPie,
  doughnut: ChartPie,
  scatter: ChartNoAxesCombined,
};

function Shell({ title, description, onClose, children, footer, wide }: { title: string; description?: string; onClose: () => void; children: ReactNode; footer: ReactNode; wide?: boolean }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={wide ? 'max-w-3xl' : 'max-w-md'} onKeyDown={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <div className="flex flex-col gap-3 text-sm">{children}</div>
        <DialogFooter>{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Insert → Chart: pick the type; the chart starts with sample data to edit. */
export function ChartDialog({ controller: ctl, onClose }: { controller: SlidesController; onClose: () => void }) {
  const { t } = useI18n();
  const tc = t.weldslides.chart;
  const [type, setType] = useState<ChartType>('column');
  const insert = () => {
    ctl.insertChart(type, { category: tc.category, series: tc.series });
    onClose();
  };
  return (
    <Shell
      title={tc.insertTitle}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button onClick={insert}>{tc.insert}</Button>
        </>
      }
    >
      <ul role="radiogroup" aria-label={tc.pick} className="grid grid-cols-4 gap-2">
        {CHART_TYPE_LIST.map((id) => {
          const Icon = TYPE_ICON[id];
          return (
            <li key={id}>
              <button
                type="button"
                role="radio"
                aria-checked={type === id}
                onClick={() => setType(id)}
                onDoubleClick={insert}
                className={`flex min-h-11 w-full flex-col items-center gap-1 rounded-lg border p-2 text-xs hover:bg-accent ${type === id ? 'border-primary bg-accent' : ''}`}
              >
                <Icon className="size-6" aria-hidden />
                {t.weldslides.chartTypes[id]}
              </button>
            </li>
          );
        })}
      </ul>
    </Shell>
  );
}

/**
 * The data of the selected chart as a table of inputs. Up and down arrows and
 * Enter move between rows; left and right stay with the text. Applying writes
 * the whole table back in one step.
 */
export function ChartDataDialog({ controller: ctl, onClose }: { controller: SlidesController; onClose: () => void }) {
  const { t, format } = useI18n();
  const tc = t.weldslides.chart;
  const chart = ctl.selectedChart();
  const limits = gridLimits();
  const [rows, setRows] = useState<ChartCell[][]>(() => (chart ? gridRows(chart.value).map((r) => [...r]) : [['']]));
  const table = useRef<HTMLTableElement>(null);
  if (!chart) return null;
  const cols = Math.max(1, ...rows.map((r) => r.length));

  const set = (r: number, c: number, text: string) =>
    setRows((prev) => prev.map((row, i) => (i === r ? Array.from({ length: Math.max(cols, row.length) }, (_, j) => (j === c ? parseCell(text) : (row[j] ?? null))) : row)));

  const focusCell = (r: number, c: number) => table.current?.querySelector<HTMLInputElement>(`[data-cell="${r}:${c}"]`)?.focus();
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>, r: number, c: number) => {
    e.stopPropagation();
    const step = e.key === 'ArrowDown' || (e.key === 'Enter' && !e.shiftKey) ? 1 : e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    focusCell(Math.max(0, Math.min(rows.length - 1, r + step)), c);
  };

  const apply = () => {
    ctl.setChartTable(chart.el.id, tidyRows(rows));
    onClose();
  };

  return (
    <Shell
      wide
      title={tc.dataTitle}
      description={tc.dataHint}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button onClick={apply}>{tc.apply}</Button>
        </>
      }
    >
      <div className="max-h-[50vh] overflow-auto rounded-md border">
        <table ref={table} className="w-full border-collapse text-sm" aria-label={tc.grid}>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {Array.from({ length: cols }, (_, c) => (
                  <td key={c} className="border p-0">
                    <input
                      data-cell={`${r}:${c}`}
                      aria-label={format(tc.cell, { row: r + 1, col: c + 1 })}
                      className={`h-9 w-full min-w-24 bg-transparent px-2 outline-none focus-visible:bg-accent ${r === 0 || c === 0 ? 'font-medium' : ''}`}
                      defaultValue={showCell(row[c] ?? null)}
                      inputMode={r > 0 && c > 0 ? 'decimal' : 'text'}
                      onChange={(e) => set(r, c, e.target.value)}
                      onKeyDown={(e) => onKeyDown(e, r, c)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={rows.length >= limits.rows} onClick={() => setRows((p) => [...p, Array.from({ length: cols }, () => null)])}>
          <Plus className="size-4" /> {tc.addRow}
        </Button>
        <Button variant="outline" size="sm" disabled={rows.length <= 2} onClick={() => setRows((p) => p.slice(0, -1))}>
          <Minus className="size-4" /> {tc.removeRow}
        </Button>
        <Button variant="outline" size="sm" disabled={cols >= limits.cols} onClick={() => setRows((p) => p.map((row) => [...Array.from({ length: cols }, (_, j) => row[j] ?? null), null]))}>
          <Plus className="size-4" /> {tc.addColumn}
        </Button>
        <Button variant="outline" size="sm" disabled={cols <= 2} onClick={() => setRows((p) => p.map((row) => Array.from({ length: cols - 1 }, (_, j) => row[j] ?? null)))}>
          <Minus className="size-4" /> {tc.removeColumn}
        </Button>
      </div>
    </Shell>
  );
}

/** Alternative text of the selected element. */
export function AltTextDialog({ controller: ctl, onClose }: { controller: SlidesController; onClose: () => void }) {
  const { t } = useI18n();
  const ta = t.weldslides.altText;
  const el = ctl.single;
  const [text, setText] = useState(el?.alt ?? '');
  if (!el) return null;
  const save = () => {
    ctl.setAlt(el.id, text);
    onClose();
  };
  return (
    <Shell
      title={ta.title}
      description={ta.description}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button onClick={save}>{ta.save}</Button>
        </>
      }
    >
      <Label htmlFor="slides-alt-text">{ta.label}</Label>
      <Textarea id="slides-alt-text" value={text} maxLength={500} rows={4} autoFocus onChange={(e) => setText(e.target.value)} />
    </Shell>
  );
}
