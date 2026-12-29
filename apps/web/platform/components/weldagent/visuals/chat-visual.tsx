/**
 * One visual in an AI reply: a chart, stat tiles, a table, record cards, or a
 * list of tasks, meetings, tickets, emails, invoices, pipeline stages,
 * progress or activity (ADR AGENT-017). The frame carries the title and, on a
 * table or record cards, the actions: expand to a dialog and download the
 * data. Where the chat allows it, a bar, slice, row or tile can be asked
 * about.
 */

import { useState, type ReactNode } from 'react';
import { Download, Maximize2 } from 'lucide-react';
import {
  visualTitle,
  type ChatVisual as ChatVisualSpec,
  type TableCell,
} from '@weldsuite/app-api-client/schemas/chat-visuals';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { cn } from '@/lib/utils';
import { getLocale, getTranslations } from '@/lib/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { plural } from '@/lib/i18n/plural';
import { downloadVisualCsv } from './download';
import { fill } from './fill';
import { formatNumber } from './format';
import { useChatVisualActions } from './visual-actions-context';
import { ChartDataTable, VisualChart, type ChartPick } from './visual-chart';
import { isPeopleList, VisualRecords, type RecordCardLabels } from './visual-records';
import { VisualStats } from './visual-stats';
import { INLINE_TABLE_ROWS, VisualTable } from './visual-table';
import { VisualTasks, type TaskListLabels } from './visual-tasks';
import { VisualActivity } from './visual-activity';
import { VisualEmails } from './visual-emails';
import { VisualEvents } from './visual-events';
import { VisualInvoices } from './visual-invoices';
import { VisualPipeline } from './visual-pipeline';
import { VisualProgress } from './visual-progress';
import { VisualTickets } from './visual-tickets';
import { WorkCard } from '@/components/weldagent/work/work-card';
import { WorkChangeLine } from '@/components/weldagent/work/work-change-line';

function useVisualStrings() {
  return getTranslations('common').ai.visuals;
}

/** The first cells of a row, as the thing to ask about. */
function rowLabel(row: TableCell[]): string {
  return row
    .filter((cell) => cell !== null && cell !== '')
    .slice(0, 3)
    .map(String)
    .join(' · ');
}

interface VisualBodyProps {
  visual: ChatVisualSpec;
  expanded: boolean;
  locale: string;
  onAsk?: (label: string, value?: string) => void;
  onShowAll?: () => void;
}

function VisualBody({ visual, expanded, locale, onAsk, onShowAll }: Readonly<VisualBodyProps>) {
  const t = useVisualStrings();
  const askAbout = (label: string) => fill(t.askAbout, { label });
  switch (visual.type) {
    case 'chart':
      return (
        <>
          <VisualChart
            visual={visual}
            locale={locale}
            otherLabel={t.other}
            onPick={
              onAsk
                ? (pick: ChartPick) =>
                    onAsk(pick.label, pick.value === undefined ? undefined : formatNumber(pick.value, visual.format, locale))
                : undefined
            }
          />
          <ChartDataTable visual={visual} locale={locale} />
        </>
      );
    case 'stats':
      return (
        <VisualStats
          visual={visual}
          locale={locale}
          onPick={onAsk ? (item, value) => onAsk(item.label, value) : undefined}
          askLabel={(label) => fill(t.askAbout, { label })}
        />
      );
    case 'table':
      return (
        <>
          <VisualTable
            visual={visual}
            locale={locale}
            expanded={expanded}
            sortLabel={(column) => fill(t.sortBy, { column })}
            onPickRow={onAsk ? (row) => onAsk(rowLabel(row)) : undefined}
          />
          {!expanded && visual.rows.length > INLINE_TABLE_ROWS && onShowAll && (
            <Button variant="ghost" size="sm" className="mt-1 h-7 px-2 text-xs text-muted-foreground" onClick={onShowAll}>
              {fill(t.showAllRows, { count: visual.rows.length })}
            </Button>
          )}
        </>
      );
    case 'records': {
      const labels: RecordCardLabels = {
        open: (name) => fill(t.openRecord, { name }),
        noAccess: (name) => fill(t.noAccess, { name }),
        deleted: (name) => fill(t.deleted, { name }),
      };
      return <VisualRecords visual={visual} labels={labels} />;
    }
    case 'tasks': {
      const labels: TaskListLabels = {
        complete: (name) => fill(t.tasks.complete, { name }),
        reopen: (name) => fill(t.tasks.reopen, { name }),
        updateFailed: t.tasks.updateFailed,
        overdue: t.tasks.overdue,
        priority: getTranslations('projects').myTasks.priorityLabels,
      };
      return <VisualTasks visual={visual} labels={labels} locale={getIntlLocale(getLocale())} />;
    }
    case 'events':
      return (
        <VisualEvents
          visual={visual}
          labels={{
            allDay: t.events.allDay,
            join: t.events.join,
            joinMeeting: (name) => fill(t.events.joinMeeting, { name }),
            askAbout,
          }}
          onAsk={onAsk}
        />
      );
    case 'tickets':
      return (
        <VisualTickets
          visual={visual}
          labels={{ priority: getTranslations('deskInbox2').ticket.priorities }}
          onAsk={onAsk}
        />
      );
    case 'emails':
      return <VisualEmails visual={visual} onAsk={onAsk} />;
    case 'invoices':
      return (
        <VisualInvoices
          visual={visual}
          labels={{ status: getTranslations('accounting').statusLabels.invoice, askAbout }}
          onAsk={onAsk}
        />
      );
    case 'pipeline':
      return (
        <VisualPipeline
          visual={visual}
          labels={{
            deals: (count) => plural(count, t.pipeline.deals, getLocale()),
            total: t.pipeline.total,
            askAbout,
          }}
          locale={locale}
          onAsk={onAsk}
        />
      );
    case 'progress':
      return (
        <VisualProgress
          visual={visual}
          labels={{
            doneOfTotal: (done, total) => fill(t.progress.doneOfTotal, { done, total }),
            open: (name) => fill(t.openRecord, { name }),
            askAbout,
          }}
          locale={locale}
          onAsk={onAsk}
        />
      );
    case 'activity':
      return (
        <VisualActivity
          visual={visual}
          labels={{ kinds: t.activity.kinds, askAbout }}
          onAsk={onAsk}
        />
      );
    default:
      return null;
  }
}

function Header({ visual, actions }: Readonly<{ visual: ChatVisualSpec; actions?: ReactNode }>) {
  const title = visual.title;
  const description = visual.type === 'chart' ? visual.description : undefined;
  if (!title && !description && !actions) return null;
  return (
    <div className="mb-2 flex items-start justify-between gap-2">
      <div className="min-w-0">
        {title && <p className="text-sm font-medium leading-snug text-foreground">{title}</p>}
        {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
      </div>
      {actions}
    </div>
  );
}

/**
 * What a visual is drawn in. `card`: a card with a title row (download,
 * expand). `open`: the title row with no card around it, for a table, which
 * is a bordered card of its own. `bare`: a card of only its rows, edge to edge
 * (every list: tasks, meetings, tickets, emails, invoices, pipeline stages,
 * progress, activity, companies and people). `none`: no card at all (stat
 * tiles, which are flat tiles of their own). Neither `bare` nor `none` has a
 * title row.
 */
function frameOf(visual: ChatVisualSpec): 'card' | 'open' | 'bare' | 'none' {
  switch (visual.type) {
    case 'stats':
      return 'none';
    case 'table':
      return 'open';
    case 'chart':
      return 'card';
    case 'records':
      return isPeopleList(visual) ? 'bare' : 'card';
    default:
      return 'bare';
  }
}

/** One visual of a reply. The work an agent shows has a card of its own: it opens the item itself. */
export function ChatVisual({ visual, className }: Readonly<{ visual: ChatVisualSpec; className?: string }>) {
  if (visual.type === 'work') return <WorkCard visual={visual} className={className} />;
  if (visual.type === 'work-change') return <WorkChangeLine changes={[visual]} />;
  return <DataVisual visual={visual} className={className} />;
}

function DataVisual({ visual, className }: Readonly<{ visual: ChatVisualSpec; className?: string }>) {
  const t = useVisualStrings();
  const locale = getLocale();
  const { ask } = useChatVisualActions();
  const [expanded, setExpanded] = useState(false);
  const title = visualTitle(visual) || t.kinds[visual.type];
  const caption = visual.type === 'chart' ? visual.caption : undefined;
  // Charts show only their title: no download or expand.
  const hasActions = visual.type !== 'chart';

  const onAsk = ask
    ? (label: string, value?: string) => {
        setExpanded(false);
        ask(value ? fill(t.askPromptValue, { label, value, title }) : fill(t.askPrompt, { label, title }));
      }
    : undefined;

  const csvHeaders = t.csv;
  const actions = (
    <div className="flex shrink-0 items-center gap-0.5 opacity-70 transition-opacity group-hover/visual:opacity-100 group-focus-within/visual:opacity-100">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-7" title={t.download} aria-label={t.download}>
            <Download className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => downloadVisualCsv(visual, csvHeaders)}>{t.downloadCsv}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        variant="ghost"
        size="icon"
        className="size-7"
        title={t.expand}
        aria-label={t.expand}
        onClick={() => setExpanded(true)}
      >
        <Maximize2 className="size-3.5" />
      </Button>
    </div>
  );

  const frame = frameOf(visual);
  const hasHeader = frame === 'card' || frame === 'open';

  return (
    <figure
      className={cn(
        'not-prose group/visual my-3',
        (frame === 'card' || frame === 'bare') && 'rounded-xl border bg-card text-card-foreground',
        frame === 'bare' && 'overflow-hidden',
        frame === 'card' && 'p-3',
        className,
      )}
      data-visual-type={visual.type}
    >
      {hasHeader ? (
        <Header visual={visual} actions={hasActions ? actions : undefined} />
      ) : (
        // Tiles and lists show no title: screen readers still get it.
        <figcaption className="sr-only">{title}</figcaption>
      )}
      <VisualBody
        visual={visual}
        expanded={false}
        locale={locale}
        onAsk={onAsk}
        onShowAll={() => setExpanded(true)}
      />
      {caption && <figcaption className="mt-2 text-xs text-muted-foreground">{caption}</figcaption>}

      {hasActions && (
        <Dialog open={expanded} onOpenChange={setExpanded}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-5xl">
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription className="sr-only">{t.kinds[visual.type]}</DialogDescription>
            </DialogHeader>
            {expanded && <VisualBody visual={visual} expanded locale={locale} onAsk={onAsk} />}
          </DialogContent>
        </Dialog>
      )}
    </figure>
  );
}

/** Where a visual is still streaming in. */
export function ChatVisualPlaceholder() {
  const t = useVisualStrings();
  return (
    <div className="not-prose my-3 rounded-xl border p-3" aria-busy="true">
      <Skeleton className="mb-3 h-4 w-40" />
      <Skeleton className="h-40 w-full" />
      <span className="sr-only">{t.drawing}</span>
    </div>
  );
}

