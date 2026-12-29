/**
 * Tasks › Releases: the project's releases, the fix versions of its items, as
 * one list in the task list's design. The planned ones come first, by target
 * date, then the released ones. A row opens the release's page. Where the
 * project is a task list, this sends you to the List.
 */

import { useEffect, useMemo, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import type { ProjectRelease } from '@weldsuite/app-api-client/schemas/flow-agile';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { EntityList, type GroupConfig } from '@/components/entity-list';
import {
  LIST_CELL_CLASS,
  LIST_MENU_CELL_CLASS,
  LIST_ROW_CLASS,
  ListRowMenuButton,
  ListRowTarget,
  ListText,
  ListTitle,
} from '@/app/weldflow/components/list-cells';
import { SubNavSwitch } from '@/app/weldflow/components/sub-nav';
import { useTaskViewItems } from '@/app/weldflow/components/use-task-view-items';
import { useProjectPermissions } from '@/app/weldflow/contexts/project-permission-context';
import { releasePercent, sortReleases } from '@/app/weldflow/lib/releases';
import { FlowProjectReleasesSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';
import { useProjectDelivery, useProjectReleases } from '@/hooks/queries/use-flow-agile-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useParams, useRouter } from '@/lib/router';
import { cn } from '@/lib/utils';
import { DeleteReleaseDialog } from './_components/delete-release-dialog';
import { ReleaseFormDialog } from './_components/release-form-dialog';
import { ReleaseProgressBar, ReleaseStatusBadge, releasesHref, useReleaseDate } from './_components/release-parts';

// Column widths, shared by the header and the rows.
const NAME_COLUMN = 'min-w-0 flex-1';
const STATUS_COLUMN = 'w-[110px]';
const TARGET_COLUMN = 'w-[130px] max-md:hidden';
const PROGRESS_COLUMN = 'w-[170px] max-md:hidden';
const ITEMS_COLUMN = 'w-[130px] max-md:hidden';

export default function ReleasesPage() {
  const projectId = useParams().projectId as string;
  const router = useRouter();
  const { t, format } = useI18n();
  const copy = t.flowReleases;
  const { canWrite } = useProjectPermissions();
  const releaseDate = useReleaseDate();
  const views = useTaskViewItems();

  const delivery = useProjectDelivery(projectId);
  const available = delivery.available && delivery.usesItemTypes;
  useEffect(() => {
    if (!delivery.isLoading && !available) router.replace(`/weldflow/project/${projectId}/tasks`);
  }, [delivery.isLoading, available, projectId, router]);

  const query = useProjectReleases(projectId, available);
  const releases = useMemo(() => sortReleases(query.data ?? []), [query.data]);
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<ProjectRelease | null>(null);
  const [deleting, setDeleting] = useState<ProjectRelease | null>(null);

  if (delivery.isLoading || !available || query.isLoading) return <FlowProjectReleasesSkeleton />;
  if (query.isError && !query.data) {
    return (
      <div className="px-3 pt-4 md:px-4">
        <ErrorState message={copy.list.loadFailed} onRetry={() => void query.refetch()} retryLabel={t.flowAgile.shared.retry} />
      </div>
    );
  }

  const groups: GroupConfig<ProjectRelease>[] = (['planned', 'released'] as const).map((status, index) => ({
    id: status,
    label: copy.status[status],
    sortOrder: index,
    filter: (release) => release.status === status,
  }));

  const renderRow = (release: ProjectRelease) => (
    <div key={release.id} className={LIST_ROW_CLASS}>
      <ListRowTarget label={format(copy.list.open, { name: release.name })} onClick={() => router.push(releasesHref(projectId, release.id))} />
      <div className={cn(LIST_CELL_CLASS, NAME_COLUMN)}>
        <ListTitle title={release.name} />
      </div>
      <div className={cn(LIST_CELL_CLASS, STATUS_COLUMN)}>
        <ReleaseStatusBadge release={release} />
      </div>
      <div className={cn(LIST_CELL_CLASS, TARGET_COLUMN)}>
        <ListText text={releaseDate(release)} />
      </div>
      <div className={cn(LIST_CELL_CLASS, PROGRESS_COLUMN)}>
        <ReleaseProgressBar progress={release.progress} label={format(copy.percentDone, { percent: releasePercent(release.progress) })} />
      </div>
      <div className={cn(LIST_CELL_CLASS, ITEMS_COLUMN)}>
        <ListText text={format(copy.itemsDone, { done: release.progress.done, total: release.progress.items })} />
      </div>
      <div className={LIST_MENU_CELL_CLASS}>
        {canWrite ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <ListRowMenuButton label={format(copy.list.actions, { name: release.name })} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setEditing(release)}>
                <Pencil className="h-4 w-4" />
                {copy.actions.edit}
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(release)}>
                <Trash2 className="h-4 w-4" />
                {copy.actions.delete}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <EntityList<ProjectRelease>
        items={releases}
        isLoading={false}
        error={null}
        headerColumns={[
          { id: 'name', header: copy.list.columns.name, width: NAME_COLUMN },
          { id: 'status', header: copy.page.status, width: STATUS_COLUMN },
          { id: 'target', header: copy.list.columns.target, width: TARGET_COLUMN },
          { id: 'progress', header: copy.list.columns.progress, width: PROGRESS_COLUMN },
          { id: 'items', header: copy.list.columns.items, width: ITEMS_COLUMN },
        ]}
        filters={[]}
        hideFilter
        groups={groups}
        renderRow={renderRow}
        leftActionButtons={
          <SubNavSwitch label={t.flowAgileBacklog.switchLabel} basePath={`/weldflow/project/${projectId}/tasks`} items={views} activeId="releases" />
        }
        searchPlaceholder={copy.list.searchPlaceholder}
        searchFields={['name']}
        searchQuery={search}
        onSearchChange={setSearch}
        createButton={canWrite ? { label: copy.list.new, onClick: () => setCreating(true) } : undefined}
        noResultsState={{ title: copy.list.noMatches, description: '' }}
        emptyState={{
          title: copy.list.emptyTitle,
          description: copy.list.emptyDescription,
          action: canWrite ? { label: copy.list.new, onClick: () => setCreating(true) } : undefined,
        }}
        topBarClassName="pt-2 pb-2"
      />
      <ReleaseFormDialog open={creating} onOpenChange={setCreating} projectId={projectId} />
      <ReleaseFormDialog open={editing !== null} onOpenChange={(open) => (open ? undefined : setEditing(null))} projectId={projectId} release={editing ?? undefined} />
      <DeleteReleaseDialog projectId={projectId} release={deleting} onClose={() => setDeleting(null)} />
    </div>
  );
}
