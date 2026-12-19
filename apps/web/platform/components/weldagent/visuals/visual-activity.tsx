/**
 * A timeline from a `show_activity` spec, drawn as a CRM record's Activity tab
 * draws one (`components/customer-detail/sections/activity-section.tsx`): a
 * section per day ("YESTERDAY", none for today) on a rail, each entry its
 * tinted icon square, what happened, and when in the tab's own words ("2
 * hours ago", "Monday at 14:30") with who did it. Clicking an entry asks
 * about it.
 */

import { isToday } from 'date-fns';
import type { ActivityItem, ActivityKind, ActivityVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { activityDayLabel, activityMeta, activityTime } from '@/components/customer-detail/sections/activity-section';
import { cn } from '@/lib/utils';
import { parseMoment } from './visual-rows';

export interface ActivityLabels {
  kinds: Record<ActivityKind, string>;
  askAbout: (label: string) => string;
}

/** The CRM activity type whose icon and colour an entry takes. */
const CRM_TYPE: Record<ActivityKind, string> = {
  call: 'call',
  email: 'email',
  meeting: 'meeting',
  note: 'note',
  task: 'task',
  deal: 'deal_stage_changed',
  ticket: 'comment',
  change: 'customer_updated',
};

interface Entry {
  item: ActivityItem;
  at: Date | null;
}

interface Day {
  key: string;
  /** Empty for today and for entries without a time: neither gets a header. */
  label: string;
  entries: Entry[];
}

/** The entries by day, newest day first, as the tab sorts them; ones without a time go last. */
function byDay(items: readonly ActivityItem[]): Day[] {
  const days = new Map<string, Day & { time: number }>();
  for (const item of items) {
    const at = parseMoment(item.at);
    const key = at ? `${at.getFullYear()}-${at.getMonth()}-${at.getDate()}` : '';
    const day = days.get(key) ?? { key, label: at && !isToday(at) ? activityDayLabel(at) : '', entries: [], time: at?.getTime() ?? -Infinity };
    day.entries.push({ item, at });
    days.set(key, day);
  }
  return [...days.values()].sort((a, b) => b.time - a.time);
}

function EntryRow({
  entry,
  labels,
  isFirst,
  onAsk,
}: Readonly<{ entry: Entry; labels: ActivityLabels; isFirst: boolean; onAsk?: (label: string, value?: string) => void }>) {
  const { item, at } = entry;
  const meta = activityMeta(CRM_TYPE[item.kind]);
  const Icon = meta.icon;
  const when = at ? activityTime(at) : '';
  const body = (
    <>
      <p className="flex min-w-0 flex-wrap items-center gap-x-1 whitespace-normal break-words text-[13px] leading-snug text-foreground">
        <span className="sr-only">{labels.kinds[item.kind]}: </span>
        <span>{item.title}</span>
      </p>
      {item.detail && <p className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{item.detail}</p>}
      {(when || item.by) && (
        <div className="mt-0.5 flex items-center gap-2 font-mono text-[12px] text-muted-foreground">
          {at && (
            <time dateTime={item.at} title={at.toLocaleString()}>
              {when}
            </time>
          )}
          {at && item.by && <span aria-hidden>·</span>}
          {item.by && <span className="truncate">{item.by}</span>}
        </div>
      )}
    </>
  );
  const padding = cn('flex w-full min-w-0 flex-col items-stretch pl-11 pr-6 py-2.5 text-left', isFirst && 'pt-0');
  return (
    <li className="group relative">
      <span
        className={cn(
          'absolute left-0 z-10 flex items-center justify-center',
          isFirst ? 'top-0' : 'top-[10px]',
          'h-[18px] w-[18px] rounded-[6px] ring-[3px] ring-background',
          meta.tones.dotFill,
        )}
        aria-hidden
      >
        <Icon className={cn('h-[10px] w-[10px]', meta.tones.dotIcon)} strokeWidth={2.75} />
      </span>
      <div className={cn('-ml-4 w-[calc(100%+32px)] min-w-0 transition-colors', onAsk && 'group-hover:bg-muted/60')}>
        {onAsk ? (
          <button
            type="button"
            onClick={() => onAsk(item.title)}
            title={labels.askAbout(item.title)}
            className={cn(padding, 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring')}
          >
            {body}
          </button>
        ) : (
          <div className={padding}>{body}</div>
        )}
      </div>
    </li>
  );
}

interface VisualActivityProps {
  visual: ActivityVisual;
  labels: ActivityLabels;
  onAsk?: (label: string, value?: string) => void;
}

export function VisualActivity({ visual, labels, onAsk }: Readonly<VisualActivityProps>) {
  const days = byDay(visual.items);
  return (
    <div className="px-4 pb-4 pt-[18px]">
      {days.map((day, index) => (
        <section key={day.key || 'undated'} className="relative">
          {day.label && (
            <div className={cn('flex items-center gap-3', index === 0 ? 'pb-2 pt-2' : 'pb-2 pt-8')}>
              <span className="whitespace-nowrap text-[11px] font-medium uppercase tracking-wider text-gray-400 dark:text-muted-foreground">
                {day.label}
              </span>
              <div className="h-px flex-1 bg-gray-100 dark:bg-border" />
            </div>
          )}
          <ol className="relative">
            {/* Timeline rail */}
            <div className="pointer-events-none absolute bottom-1 left-[8px] top-1 w-px bg-border" aria-hidden />
            {day.entries.map((entry, i) => (
              <EntryRow
                key={`${entry.item.at}:${i}`}
                entry={entry}
                labels={labels}
                isFirst={index === 0 && i === 0}
                onAsk={onAsk}
              />
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}
