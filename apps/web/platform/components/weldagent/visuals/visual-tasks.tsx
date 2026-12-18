/**
 * A task list from a `show_tasks` spec: the AI's answer to "what should I do
 * first?", one WeldFlow task row per task in the order it advises. The
 * checkbox ticks a task off (or reopens it) from the chat and the title opens
 * the task beside the chat. The title is looked
 * up live like a record card's; status, priority and due date are what the AI
 * saw, until the reader ticks the task here.
 *
 * In the WeldAgent panel a row is checkbox, title and priority label (as My
 * Tasks shows it); a wider chat adds the task number and the due date. No
 * title row: the rows are the whole frame. The project is in the spec for the
 * AI and the CSV, not shown.
 */

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { TaskItem, TaskPriority, TasksVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { cn } from '@/lib/utils';
import { tasksApi } from '@/app/weldflow/lib/api-client';
import { taskKeys } from '@/hooks/queries/use-task-queries';
import { useEntityTitle } from '@/app/weldchat/hooks/use-entity-title';
import { useChatVisualActions } from './visual-actions-context';
import { useRecordOpener } from './visual-records';

/** My Tasks' priority label colours. */
export const PRIORITY_LABEL: Record<TaskPriority, string> = {
  low: 'text-gray-600 dark:text-muted-foreground bg-gray-100 dark:bg-secondary',
  medium: 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950',
  high: 'text-orange-600 dark:text-orange-400 bg-orange-50 dark:bg-orange-950',
  urgent: 'text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950',
  critical: 'text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950',
};

export interface TaskListLabels {
  complete: (name: string) => string;
  reopen: (name: string) => string;
  updateFailed: string;
  overdue: string;
  priority: Record<TaskPriority, string>;
}

/** A due date as the AI passed it: a plain `2026-12-16` is that day here, a timestamp its local day. */
function parseDue(value: string): Date | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (day) return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/**
 * A due date as a task row shows it: "Yesterday", "Today" and "Tomorrow", else
 * "Fri, 19 Dec" (with the year when it is not this year), and how many days
 * from today it is (negative: past). Null when the date does not parse.
 */
export function formatDue(value: string, now: Date, locale: string): { text: string; days: number } | null {
  const due = parseDue(value);
  if (!due) return null;
  const days = Math.round((startOfDay(due) - startOfDay(now)) / 86_400_000);
  if (Math.abs(days) <= 1) {
    const text = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day');
    return { text: text.charAt(0).toLocaleUpperCase(locale) + text.slice(1), days };
  }
  const text = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(due.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  }).format(due);
  return { text, days };
}

interface TaskRowProps {
  item: TaskItem;
  labels: TaskListLabels;
  locale: string;
  now: Date;
  /** Which columns the list has: one any of its tasks fills is kept in every row, empty or not. */
  columns: { priority: boolean; due: boolean };
}

function TaskRow({ item, labels, locale, now, columns }: Readonly<TaskRowProps>) {
  const { sampleRecords = false } = useChatVisualActions();
  const queryClient = useQueryClient();
  const opener = useRecordOpener('task', item.id);
  // Sample tasks (the gallery) don't exist: no lookup, no opening, and ticking only changes the row.
  const { status: lookup, title } = useEntityTitle('task', sampleRecords ? '' : item.id);
  const name = !sampleRecords && lookup === 'ok' && title ? title : item.title;
  const unavailable = !sampleRecords && (lookup === 'forbidden' || lookup === 'notfound');
  const openable = !sampleRecords && !unavailable && opener.canOpen;

  const [status, setStatus] = useState(item.status ?? 'todo');
  const [saving, setSaving] = useState(false);
  const done = status === 'done';
  const closed = done || status === 'cancelled';
  const due = item.dueDate ? formatDue(item.dueDate, now, locale) : null;
  const overdue = due !== null && due.days < 0 && !closed;

  const toggle = async () => {
    const before = status;
    setStatus(done ? 'todo' : 'done');
    if (sampleRecords) return;
    setSaving(true);
    const result = await tasksApi.toggleById(item.id, before);
    setSaving(false);
    if (!result.success) {
      setStatus(before);
      toast.error(labels.updateFailed);
      return;
    }
    if (result.data?.status) setStatus(result.data.status);
    void queryClient.invalidateQueries({ queryKey: taskKeys.all });
  };

  const titleClass = cn(
    'min-w-0 flex-1 truncate text-left font-medium',
    (closed || unavailable) && 'text-muted-foreground line-through',
  );

  return (
    <li className={cn('relative flex items-center gap-3 border-t px-3 py-3 text-sm first:border-t-0', openable && 'hover:bg-muted/50')}>
      <Checkbox
        checked={done}
        disabled={saving || unavailable}
        onCheckedChange={() => void toggle()}
        aria-label={done ? labels.reopen(name) : labels.complete(name)}
        // Above the row's stretched open button, with a 24px target around the 16px box.
        className="relative z-10 size-4 after:absolute after:-inset-1"
      />
      {item.number !== undefined && (
        <span className="hidden h-[18px] shrink-0 items-center rounded bg-gray-100 px-1.5 font-mono text-[11px] leading-none text-gray-500 @[30rem]:inline-flex dark:bg-secondary dark:text-muted-foreground">
          {item.number}
        </span>
      )}
      {openable ? (
        <button
          type="button"
          onMouseDown={opener.captureIntent}
          onAuxClick={opener.captureIntent}
          onClick={opener.open}
          // The whole row opens the task: the button's ::after covers it.
          className={cn(
            titleClass,
            'after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring',
          )}
        >
          {name}
        </button>
      ) : (
        <span className={titleClass}>{name}</span>
      )}
      {/* Priority and due date are columns of a fixed width, so they line up down the list. */}
      {columns.priority && (
        // Flush right in a narrow chat, where it ends the row; a column before the due date in a wider one.
        <span className="flex min-w-[72px] shrink-0 justify-end @[30rem]:justify-start">
          {item.priority && (
            <span className={cn('whitespace-nowrap rounded px-2 py-0.5 text-[12px] font-medium', PRIORITY_LABEL[item.priority])}>
              {labels.priority[item.priority]}
            </span>
          )}
        </span>
      )}
      {columns.due && (
        <span
          className={cn(
            // Not in a narrow chat (the WeldAgent panel, a phone): the title needs the room.
            'relative z-10 hidden min-w-[80px] shrink-0 whitespace-nowrap text-right tabular-nums text-muted-foreground @[30rem]:block',
            overdue && 'text-red-600 dark:text-red-400',
          )}
          title={overdue ? labels.overdue : undefined}
        >
          {due?.text}
          {overdue && <span className="sr-only"> ({labels.overdue})</span>}
        </span>
      )}
    </li>
  );
}

interface VisualTasksProps {
  visual: TasksVisual;
  labels: TaskListLabels;
  locale: string;
}

export function VisualTasks({ visual, labels, locale }: Readonly<VisualTasksProps>) {
  const [now] = useState(() => new Date());
  const columns = {
    priority: visual.items.some((item) => item.priority),
    due: visual.items.some((item) => item.dueDate),
  };
  return (
    <div className="@container">
      <ul>
        {visual.items.map((item, i) => (
          <TaskRow key={`${item.id}:${i}`} item={item} labels={labels} locale={locale} now={now} columns={columns} />
        ))}
      </ul>
    </div>
  );
}
