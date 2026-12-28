/**
 * The items of a release with the merged pull requests of each. A click opens
 * the item in the task panel, a pull request opens where it lives.
 */

import { GitMerge } from 'lucide-react';
import type { ItemTypeNaming, ReleaseItem, ReleasePullRequest } from '@weldsuite/app-api-client/schemas/flow-agile';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { TaskTypeBadge } from '@/components/weldflow/agile/task-type-badge';
import { isOpenStatus } from '@/app/weldflow/lib/backlog';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { PointsChip } from '../../../backlog/_components/backlog-row';

function PullRequestLink({ pull }: Readonly<{ pull: ReleasePullRequest }>) {
  const { t, format } = useI18n();
  const label = format(t.flowReleases.page.pullRequest, { number: pull.number, title: pull.title });
  const content = (
    <>
      <GitMerge aria-hidden className="h-3.5 w-3.5 flex-none text-violet-600 dark:text-violet-400" />
      <span className="truncate">
        {pull.repository ? `${pull.repository} ` : ''}#{pull.number}
      </span>
    </>
  );
  const className = 'inline-flex max-w-full items-center gap-1 text-xs text-muted-foreground';
  if (!pull.url?.startsWith('https://')) {
    return (
      <span title={label} className={className}>
        {content}
      </span>
    );
  }
  return (
    <a
      href={pull.url}
      target="_blank"
      rel="noopener noreferrer"
      title={pull.title}
      aria-label={label}
      className={cn(className, 'rounded outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50')}
    >
      {content}
    </a>
  );
}

export function ReleaseItems({
  items,
  naming,
  featureLevel,
  statusLabel,
  onOpen,
}: Readonly<{
  items: readonly ReleaseItem[];
  naming: ItemTypeNaming;
  featureLevel: boolean;
  statusLabel: (status: string) => string;
  onOpen: (id: string) => void;
}>) {
  return (
    <ol aria-labelledby="release-items-heading" className="m-0 list-none overflow-hidden rounded-lg border border-border p-0">
      {items.map((item) => (
        <li key={item.id} className="border-b border-border/70 px-4 py-2 text-sm last:border-b-0">
          <div className="flex items-center gap-2.5">
            <TaskTypeBadge type={item.type} naming={naming} featureLevel={featureLevel} className="flex-none" />
            <span className="w-12 flex-none text-xs tabular-nums text-muted-foreground">{item.number === null ? '' : `#${item.number}`}</span>
            <button
              type="button"
              onClick={() => onOpen(item.id)}
              className={cn(
                'min-w-0 flex-1 truncate rounded text-left outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50',
                !isOpenStatus(item.status) && 'text-muted-foreground',
              )}
            >
              {item.title}
            </button>
            <SoftBadge tone={item.status === 'done' ? 'success' : 'neutral'} className="hidden flex-none sm:inline-flex">
              {statusLabel(item.status)}
            </SoftBadge>
            <PointsChip points={item.storyPoints} />
          </div>
          {item.pullRequests.length > 0 ? (
            <ul className="m-0 mt-1 flex list-none flex-wrap gap-x-3 gap-y-1 p-0 pl-8">
              {item.pullRequests.map((pull) => (
                <li key={pull.id} className="min-w-0">
                  <PullRequestLink pull={pull} />
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
