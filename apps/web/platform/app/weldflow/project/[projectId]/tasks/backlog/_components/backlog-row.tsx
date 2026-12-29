/**
 * One row of the Backlog, in the task list's row design: select box, type
 * badge, number and title, then the Epic, Assignee and Points columns and the
 * ⋮ menu. The whole row opens the item; right-click (or ⋮) opens the item
 * menu, and dragging the row (or space and the arrow keys) moves it between
 * and within sections.
 */

import type { KeyboardEvent } from 'react';
import { EllipsisVertical } from 'lucide-react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { MemberAvatar } from '@/components/member-avatar';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { ContextMenu, ContextMenuTrigger } from '@weldsuite/ui/components/context-menu';
import type { HeaderColumn } from '@/components/entity-list';
import { Link } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { TaskNumberBadge } from '@/components/weldflow/task-number-badge';
import { TaskTypeBadge } from '@/components/weldflow/agile/task-type-badge';
import { epicPageHref } from '@/components/weldflow/agile/task-agile-fields';
import type { BacklogItem } from '@/app/weldflow/lib/backlog';
import { BacklogItemMenu } from './backlog-item-menu';
import { useBacklogEnv } from './backlog-context';

// Column widths, shared by the header and the rows.
const SELECT_COLUMN = 'w-4 flex-shrink-0';
const TITLE_COLUMN = 'min-w-[200px] flex-1 max-md:min-w-0';
const EPIC_COLUMN = 'w-[160px] max-md:hidden';
const ASSIGNEE_COLUMN = 'w-[120px] max-md:hidden';
const POINTS_COLUMN = 'w-[60px]';

/** The Backlog list's column header (the list adds the ⋮ column itself). */
export function useBacklogColumns(canWrite: boolean): HeaderColumn[] {
  const { t } = useI18n();
  const copy = t.flowAgileBacklog.backlog.columns;
  return [
    // Like the task list, the first header sits over the select box and runs on over the title.
    ...(canWrite ? [{ id: 'select', header: copy.item, width: SELECT_COLUMN }] : []),
    { id: 'item', header: canWrite ? '' : copy.item, width: TITLE_COLUMN },
    { id: 'epic', header: copy.epic, width: EPIC_COLUMN },
    { id: 'assignee', header: copy.assignee, width: ASSIGNEE_COLUMN },
    { id: 'points', header: copy.points, width: POINTS_COLUMN },
  ];
}

/** The points as a pill; a dashed one when the item is not estimated. */
export function PointsChip({ points }: Readonly<{ points: number | null }>) {
  const { t, plural } = useI18n();
  const copy = t.flowAgileBacklog.row;
  return (
    <span
      role="img"
      aria-label={points === null ? copy.estimateNone : plural(points, copy.points)}
      className={cn(
        'inline-flex h-[22px] min-w-7 flex-none items-center justify-center rounded-full px-2 text-xs font-semibold tabular-nums',
        points === null ? 'border border-dashed border-muted-foreground/50 text-muted-foreground' : 'bg-muted text-foreground',
      )}
    >
      <span aria-hidden="true">{points === null ? '–' : points}</span>
    </span>
  );
}

function AssigneeCell({ item }: Readonly<{ item: BacklogItem }>) {
  const { t, format } = useI18n();
  const copy = t.flowAgileBacklog.row;
  if (!item.assigneeName) {
    return (
      <span role="img" aria-label={copy.unassigned} className="text-sm text-muted-foreground">
        <span aria-hidden="true">—</span>
      </span>
    );
  }
  return (
    <span role="img" aria-label={format(copy.assignedTo, { name: item.assigneeName })} className="flex min-w-0 items-center gap-1.5">
      <MemberAvatar
        aria-hidden
        userId={item.assigneeId}
        name={item.assigneeName}
        picture={item.assigneeAvatar}
        className="h-5 w-5"
        fallbackClassName="bg-gray-200 text-[10px] font-medium text-gray-600 dark:bg-accent dark:text-muted-foreground"
      />
      <span aria-hidden="true" className="truncate text-sm text-gray-600 dark:text-muted-foreground">
        {item.assigneeName.split(' ')[0]}
      </span>
    </span>
  );
}

function RowBody({ item, interactive = true }: Readonly<{ item: BacklogItem; interactive?: boolean }>) {
  const { t, format } = useI18n();
  const copy = t.flowAgileBacklog.row;
  const env = useBacklogEnv();
  const epic = item.epicId ? env.epicsById.get(item.epicId) : undefined;
  const release = item.releaseId ? env.releasesById.get(item.releaseId) : undefined;
  const selected = env.selected.has(item.id);
  const done = item.status === 'done' || item.status === 'cancelled';

  return (
    <div
      data-backlog-row
      data-selected={selected || undefined}
      className={cn(
        'group relative flex items-center gap-4 border-b border-gray-200/70 bg-background px-4 py-3 dark:border-border',
        'max-md:flex-wrap max-md:gap-x-3 max-md:gap-y-1.5',
        'data-[selected]:bg-blue-50 dark:data-[selected]:bg-blue-500/10',
        interactive && 'cursor-pointer hover:bg-gray-50 dark:hover:bg-secondary/50',
      )}
    >
      {/* Row click target: a stretched button; the interactive cells sit above it. */}
      {interactive ? (
        <button
          type="button"
          onClick={() => env.actions.open(item.id)}
          aria-label={format(copy.open, { title: item.title })}
          data-row-overlay=""
          className="absolute inset-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        />
      ) : null}
      {env.canWrite ? (
        <div className={cn('relative z-[1] translate-y-[1px]', SELECT_COLUMN)}>
          <Checkbox
            checked={selected}
            onCheckedChange={() => env.toggleSelected(item.id)}
            {...env.checkboxProps(item.id)}
            aria-label={format(copy.select, { title: item.title })}
            className="h-4 w-4"
            disabled={!interactive}
          />
        </div>
      ) : null}

      <div className={cn('flex items-center gap-2 max-md:basis-[calc(100%-2rem)]', TITLE_COLUMN)}>
        <TaskTypeBadge type={item.type} naming={env.naming} featureLevel={env.featureLevel} className="flex-shrink-0" />
        {item.number != null ? <TaskNumberBadge number={item.number} className="h-[18px] flex-shrink-0 py-0" /> : null}
        <span className={cn('min-w-0 truncate text-sm font-medium', done ? 'text-muted-foreground line-through' : 'text-gray-900 dark:text-foreground')}>
          {item.title}
        </span>
        {release ? (
          <span
            title={format(t.flowReleases.backlog.inRelease, { name: release.name })}
            className="max-w-32 flex-none truncate rounded border border-border px-1.5 py-0.5 text-xs text-muted-foreground max-md:hidden"
          >
            {release.name}
          </span>
        ) : null}
      </div>

      <div className={EPIC_COLUMN}>
        {epic ? (
          <Link
            href={epicPageHref(env.projectId, epic.id)}
            aria-label={format(copy.epic, { name: epic.title })}
            className="relative z-[1] inline-block max-w-full truncate rounded-md bg-violet-100 px-2 py-0.5 align-middle text-xs font-medium text-violet-800 hover:underline dark:bg-violet-500/20 dark:text-violet-200"
          >
            {epic.title}
          </Link>
        ) : (
          <span aria-hidden="true" className="text-sm text-muted-foreground">
            —
          </span>
        )}
      </div>

      <div className={ASSIGNEE_COLUMN}>
        <AssigneeCell item={item} />
      </div>

      <div className={POINTS_COLUMN}>
        <PointsChip points={item.storyPoints} />
      </div>

      <div className="relative z-[1] flex w-[40px] justify-end">
        {interactive ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={format(copy.actions, { title: item.title })}
            aria-haspopup="menu"
            className="h-7 w-7 p-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            onClick={(event) => {
              // The same menu as a right-click, opened at the button.
              const rect = event.currentTarget.getBoundingClientRect();
              event.currentTarget.closest('[data-backlog-row]')?.dispatchEvent(
                new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left, clientY: rect.bottom }),
              );
            }}
          >
            <EllipsisVertical aria-hidden className="h-4 w-4" />
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** The row as it floats under the pointer while dragged. */
export function BacklogRowOverlay({ item }: Readonly<{ item: BacklogItem }>) {
  return (
    <div className="overflow-hidden rounded-md border border-border shadow-lg">
      <RowBody item={item} interactive={false} />
    </div>
  );
}

export function SortableBacklogRow({ item }: Readonly<{ item: BacklogItem }>) {
  const { t, format } = useI18n();
  const env = useBacklogEnv();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled: !env.canWrite,
  });
  // The row itself picks up with the keyboard; Space and Enter on the select box,
  // the title or the ⋮ button inside it keep doing what those do.
  const { onKeyDown, ...pointerListeners } = listeners ?? {};
  const dragProps = env.canWrite
    ? {
        ...attributes,
        ...pointerListeners,
        onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
          if (event.target === event.currentTarget) onKeyDown?.(event);
        },
        'aria-label': format(t.flowAgileBacklog.row.drag, { title: item.title }),
      }
    : {};
  return (
    <li className="list-none">
      <div
        ref={setNodeRef}
        style={{ transform: CSS.Translate.toString(transform), transition }}
        className={cn('outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring', isDragging && 'relative z-10 opacity-40')}
        {...dragProps}
      >
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div>
              <RowBody item={item} />
            </div>
          </ContextMenuTrigger>
          <BacklogItemMenu item={item} />
        </ContextMenu>
      </div>
    </li>
  );
}
