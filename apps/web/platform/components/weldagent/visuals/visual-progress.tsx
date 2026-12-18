/**
 * Progress from a `show_progress` spec, drawn as WeldFlow's project list draws
 * a project (`app/weldflow/projects/all-projects-client.tsx`): the project's
 * square icon and name, then its thin progress bar and percentage. A wider
 * chat adds the AI's short fact ("Due Friday") where the list has its status.
 * A row with a project id opens the project; one without asks about it.
 */

import { FolderKanban } from 'lucide-react';
import type { ProgressItem, ProgressVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { Progress } from '@weldsuite/ui/components/progress';
import { formatNumber } from './format';
import { useChatVisualActions } from './visual-actions-context';
import { useRecordOpener } from './visual-records';
import { appRowClass, RowOverlay } from './visual-rows';

export interface ProgressLabels {
  doneOfTotal: (done: string, total: string) => string;
  open: (name: string) => string;
  askAbout: (label: string) => string;
}

interface ProgressRowProps {
  item: ProgressItem;
  labels: ProgressLabels;
  locale: string;
  columns: { detail: boolean };
  onAsk?: (label: string, value?: string) => void;
}

function ProgressRow({ item, labels, locale, columns, onAsk }: Readonly<ProgressRowProps>) {
  const { sampleRecords = false } = useChatVisualActions();
  const opener = useRecordOpener('project', item.projectId ?? '');
  const openable = !sampleRecords && Boolean(item.projectId) && opener.canOpen;
  const share = Math.min(Math.max(item.done / item.total, 0), 1);
  const percent = Math.round(share * 100);
  let action: ((event: React.MouseEvent) => void) | undefined;
  if (openable) action = opener.open;
  else if (onAsk) action = () => onAsk(item.label, `${percent}%`);
  return (
    <div className={appRowClass(Boolean(action))}>
      {action && (
        <RowOverlay
          label={openable ? labels.open(item.label) : labels.askAbout(item.label)}
          onClick={action}
          onMouseDown={openable ? opener.captureIntent : undefined}
        />
      )}
      {/* Project name */}
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <div className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-[8px] bg-muted">
          <FolderKanban className="h-3.5 w-3.5 text-muted-foreground" />
        </div>
        <span className="truncate text-sm font-medium text-foreground">{item.label}</span>
      </div>
      {/* The AI's fact, where the list has the project's status */}
      {columns.detail && (
        <div className="hidden w-[120px] shrink-0 @[30rem]:block">
          <span className="block truncate text-sm text-muted-foreground">{item.detail}</span>
        </div>
      )}
      {/* Progress */}
      <div
        className="flex w-[120px] shrink-0 items-center gap-3 @[36rem]:w-[200px] @[36rem]:pr-8"
        title={labels.doneOfTotal(formatNumber(item.done, undefined, locale), formatNumber(item.total, undefined, locale))}
      >
        <Progress
          value={share * 100}
          getValueLabel={() => `${percent}%`}
          aria-label={item.label}
          className="h-[5px] flex-1 bg-muted"
          indicatorClassName="bg-foreground"
        />
        <span className="w-9 flex-shrink-0 text-left text-[12px] font-medium tabular-nums text-muted-foreground">{percent}%</span>
      </div>
    </div>
  );
}

interface VisualProgressProps {
  visual: ProgressVisual;
  labels: ProgressLabels;
  locale: string;
  onAsk?: (label: string, value?: string) => void;
}

export function VisualProgress({ visual, labels, locale, onAsk }: Readonly<VisualProgressProps>) {
  const columns = { detail: visual.items.some((item) => item.detail) };
  return (
    // The last row's bottom border would double the card's; the card clips it.
    <div className="@container -mb-px">
      {visual.items.map((item, i) => (
        <ProgressRow key={`${item.label}:${i}`} item={item} labels={labels} locale={locale} columns={columns} onAsk={onAsk} />
      ))}
    </div>
  );
}
