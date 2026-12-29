import type { MouseEvent, ReactNode } from 'react';
import { Lock } from 'lucide-react';
import type { WorkVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { AppIcon } from '@/components/app-icon';
import { useChatVisualActions } from '@/components/weldagent/visuals/visual-actions-context';
import { useWorkspaceMemberDirectory } from '@/hooks/queries/use-settings-queries';
import { useUser } from '@/lib/auth';
import { getLocale } from '@/lib/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { useRouter } from '@/lib/router';
import { cn } from '@/lib/utils';
import { toPublicPath } from '@/lib/workspace-url-rewrite';
import { formatNumber } from '../visuals/format';
import { fill } from '../visuals/fill';
import { useWork } from './work-context';
import { useReplyTime } from './reply-context';
import { useWorkItem, WORK_APP, workPath, type WorkItem } from './work-item';
import { getWorkStrings, workName, workSummary } from './work-text';

type Cell = NonNullable<WorkVisual['preview']>[number][number];

function cellText(cell: Cell, locale: string): string {
  return typeof cell === 'number' ? formatNumber(cell, undefined, locale) : String(cell ?? '');
}

/** The first cells of a spreadsheet, as the card shows them while it is closed. */
function Preview({ rows }: Readonly<{ rows: NonNullable<WorkVisual['preview']> }>) {
  const locale = getLocale();
  const width = Math.max(0, ...rows.map((row) => row.length));
  const columns = Array.from({ length: width }, (_, column) => column);
  const isNumber = (row: Cell[], column: number) => typeof row[column] === 'number';
  // Decorative: the spreadsheet itself opens with everything in it.
  return (
    <table className="w-full table-fixed border-t text-xs" aria-hidden="true">
      <tbody>
        {rows.map((row, r) => (
          // Rows of a fixed picture: their place is their identity.
          <tr key={`row-${r + 1}`} className={cn('border-t first:border-t-0', r === 0 && 'text-muted-foreground')}>
            {columns.map((column) => (
              <td
                key={column}
                className={cn(
                  'truncate px-3.5 py-1.5',
                  column === 0 && width > 1 && 'w-2/5',
                  rows.slice(1).some((below) => isNumber(below, column)) && 'text-right tabular-nums',
                )}
              >
                {cellText(row[column] ?? null, locale)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Who changed the item after the reply that shows it, when that was someone else. */
function ChangedSince({ item }: Readonly<{ item: WorkItem }>) {
  const shownAt = useReplyTime();
  const { user } = useUser();
  if (!shownAt || !item.updatedAt || !item.updatedById || item.updatedById === user?.id) return null;
  const at = new Date(item.updatedAt);
  return at > new Date(shownAt) ? <ChangedBy userId={item.updatedById} at={at} /> : null;
}

function ChangedBy({ userId, at }: Readonly<{ userId: string; at: Date }>) {
  const t = getWorkStrings();
  const members = useWorkspaceMemberDirectory();
  const member = members.data?.data.find((m) => m.userId === userId);
  if (!member) return null;
  const time = at.toLocaleString(getIntlLocale(getLocale()), { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <p className="border-t px-3.5 py-2 text-xs text-muted-foreground">
      {fill(t.changedBy, { name: member.name || member.email || '', time })}
    </p>
  );
}

interface WorkCardProps {
  visual: WorkVisual;
  /** Who shows it, in a chat with several agents. */
  agentName?: string;
  className?: string;
  /** Under the card: in WeldChat, who else can open the item. */
  foot?: (item: WorkItem) => ReactNode;
  /** Beside the line that says this person cannot open it. */
  missingAction?: (name: string) => ReactNode;
}

/**
 * A spreadsheet, presentation or board an agent shows in its reply. Clicking
 * it opens the item next to the chat (or its own page, where the chat has no
 * room for it); while it is open the card says so.
 */
export function WorkCard({ visual, agentName, className, foot, missingAction }: Readonly<WorkCardProps>) {
  const t = getWorkStrings();
  const work = useWork();
  const router = useRouter();
  const { sampleRecords = false } = useChatVisualActions();
  const item = useWorkItem(visual.kind, visual.id, !sampleRecords);
  const showing = work?.isShowing(visual) ?? false;
  const name = item.name ?? workName(visual);

  if (item.status === 'missing') {
    return (
      <div className={cn('not-prose my-3 flex items-center gap-3 rounded-xl border bg-card p-3 text-muted-foreground', className)}>
        <Lock className="size-[22px] shrink-0" aria-hidden="true" />
        <p className="min-w-0 flex-1 text-[13px]">{fill(t.missing, { name })}</p>
        {missingAction?.(name)}
      </div>
    );
  }

  const open = (event: MouseEvent) => {
    if (sampleRecords) return;
    const path = workPath(visual.kind, visual.id);
    if (event.metaKey || event.ctrlKey) window.open(toPublicPath(path), '_blank', 'noopener');
    else if (!work) router.push(path);
    else if (showing && work.open) work.close();
    else work.show({ ...visual, title: name }, { by: agentName });
  };

  return (
    <div
      className={cn(
        'not-prose my-3 overflow-hidden rounded-xl border bg-card text-card-foreground transition-colors',
        showing && 'border-agent',
        className,
      )}
      data-visual-type="work"
      data-showing={showing || undefined}
    >
      <button
        type="button"
        onClick={open}
        aria-label={fill(t.openNamed, { name })}
        aria-expanded={work ? showing : undefined}
        className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-accent/50"
      >
        <span aria-hidden="true" className="shrink-0">
          <AppIcon icon={WORK_APP[visual.kind].code} className="size-7" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{name}</span>
          <span className="block truncate text-xs text-muted-foreground">{workSummary(visual)}</span>
        </span>
        <span className={cn('shrink-0 text-xs font-medium', showing ? 'text-agent-ink' : 'text-muted-foreground')}>
          {showing ? t.showing : t.open}
        </span>
      </button>
      {!showing && visual.preview && visual.preview.length > 0 && <Preview rows={visual.preview} />}
      <ChangedSince item={item} />
      {foot?.(item)}
    </div>
  );
}
