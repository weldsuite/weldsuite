import { MoreHorizontal } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { useI18n } from '@/lib/i18n/provider';
import { CHART_HEIGHTS, CHART_WIDTHS, moveChart, resizeChart, sameLayout, stepSize, type ChartBox } from '../lib/chart-layout';

interface ChartArrangeMenuProps {
  chart: { id: string; title: string };
  boxes: ChartBox[];
  /** The new positions, and what was done to the chart, for the screen reader. */
  onArrange: (boxes: ChartBox[], action: string) => void;
  /** Left out when the person may not add charts. */
  onDuplicate?: () => void;
  /** Left out when the person may not delete charts. */
  onDelete?: () => void;
  /** What `onDelete` is called where the chart can come back. */
  deleteLabel?: string;
}

/** What can be done to a chart: move and resize it without dragging, duplicate it, delete it. */
export function ChartArrangeMenu({ chart, boxes, onArrange, onDuplicate, onDelete, deleteLabel }: Readonly<ChartArrangeMenuProps>) {
  const { t } = useI18n();
  const tr = t.projects.analyticsReports;
  const box = boxes.find(({ id }) => id === chart.id);
  if (!box) return null;
  const wider = (step: 1 | -1) => resizeChart(boxes, chart.id, { w: stepSize(CHART_WIDTHS, box.w, step), h: box.h });
  const taller = (step: 1 | -1) => resizeChart(boxes, chart.id, { w: box.w, h: stepSize(CHART_HEIGHTS, box.h, step) });
  const item = (label: string, next: ChartBox[]) => (
    <DropdownMenuItem disabled={sameLayout(next, boxes)} onSelect={() => onArrange(next, label)}>
      {label}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="size-7" aria-label={tr.arrangeChart.replace('{title}', chart.title)}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {item(tr.moveLeft, moveChart(boxes, chart.id, 'left'))}
        {item(tr.moveRight, moveChart(boxes, chart.id, 'right'))}
        {item(tr.moveUp, moveChart(boxes, chart.id, 'up'))}
        {item(tr.moveDown, moveChart(boxes, chart.id, 'down'))}
        <DropdownMenuSeparator />
        {item(tr.wider, wider(1))}
        {item(tr.narrower, wider(-1))}
        {item(tr.taller, taller(1))}
        {item(tr.shorter, taller(-1))}
        {(onDuplicate || onDelete) && <DropdownMenuSeparator />}
        {onDuplicate && <DropdownMenuItem onSelect={onDuplicate}>{tr.duplicateChart}</DropdownMenuItem>}
        {onDelete && (
          <DropdownMenuItem variant="destructive" onSelect={onDelete}>
            {deleteLabel ?? tr.deleteChart}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
