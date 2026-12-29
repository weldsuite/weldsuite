
import { useMemo, useState } from 'react';
import { useParams } from '@/lib/router';
import { TasksClient } from './tasks-client';
import { useInfiniteProjectTasks, type ProjectTaskFilters } from '@/hooks/queries/use-projects-queries';
import { useTaskListUrlState } from '@/app/weldflow/hooks/use-task-list-url-state';
import { useI18n } from '@/lib/i18n/provider';
import { ListLoadError } from '@/app/weldflow/components/list-load-error';
import type { ActiveFilter, SortState } from '@/components/entity-list';
import { FlowProjectListSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

type ServerFilterKeys =
  | 'status' | 'priority' | 'dueDateBucket' | 'labelIds' | 'assigneeId'
  | 'excludeStatus' | 'excludePriority' | 'excludeLabelIds' | 'excludeAssigneeId' | 'excludeDueDateBucket';

function activeFiltersToServer(filters: ActiveFilter[]): Pick<ProjectTaskFilters, ServerFilterKeys> {
  const out: Pick<ProjectTaskFilters, ServerFilterKeys> = {};
  const labels: string[] = [];
  const excludeStatus: string[] = [];
  const excludePriority: string[] = [];
  const excludeLabels: string[] = [];
  for (const f of filters) {
    if (!f.operator || !f.value) continue;
    // The filter pill emits the operators 'is' and 'is not'.
    if (f.operator === 'is') {
      switch (f.field) {
        case 'status': out.status = f.value; break;
        case 'priority': out.priority = f.value; break;
        case 'assignee': out.assigneeId = f.value; break;
        case 'dueDate': out.dueDateBucket = f.value as ProjectTaskFilters['dueDateBucket']; break;
        case 'label': labels.push(f.value); break;
      }
    } else if (f.operator === 'is not') {
      switch (f.field) {
        case 'status': excludeStatus.push(f.value); break;
        case 'priority': excludePriority.push(f.value); break;
        case 'assignee': out.excludeAssigneeId = f.value; break;
        case 'dueDate': out.excludeDueDateBucket = f.value as ProjectTaskFilters['excludeDueDateBucket']; break;
        case 'label': excludeLabels.push(f.value); break;
      }
    }
  }
  if (labels.length > 0) out.labelIds = labels;
  if (excludeStatus.length > 0) out.excludeStatus = excludeStatus;
  if (excludePriority.length > 0) out.excludePriority = excludePriority;
  if (excludeLabels.length > 0) out.excludeLabelIds = excludeLabels;
  return out;
}

function sortStateToServer(state: SortState | null): Pick<ProjectTaskFilters, 'sortField' | 'sortDirection'> {
  if (!state) return {};
  const fieldMap: Record<string, ProjectTaskFilters['sortField']> = {
    task: 'title',
    title: 'title',
    status: 'status',
    priority: 'priority',
    dueDate: 'dueDate',
    assignee: 'assignee',
  };
  const sortField = fieldMap[state.columnId];
  if (!sortField) return {};
  return { sortField, sortDirection: state.direction };
}

export default function TasksPage() {
  const params = useParams();
  const projectId = params.projectId as string;
  // Another project starts with its own search, not with the one typed here.
  return <ProjectTasks key={projectId} projectId={projectId} />;
}

function ProjectTasks({ projectId }: Readonly<{ projectId: string }>) {
  const { t } = useI18n();

  const { searchQuery, setSearchQuery, debouncedSearch, activeFilters, setActiveFilters } = useTaskListUrlState();
  const [sortState, setSortState] = useState<SortState | null>(null);

  const filters = useMemo<ProjectTaskFilters>(() => ({
    search: debouncedSearch || undefined,
    includeSubtasks: true,
    ...activeFiltersToServer(activeFilters),
    ...sortStateToServer(sortState),
  }), [debouncedSearch, activeFilters, sortState]);

  const {
    data,
    isLoading,
    isError,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteProjectTasks(projectId, filters, 50);

  // Dedupe by id: a task reordered between two page loads can shift across the
  // page boundary and come back in the next page too.
  const allTasks = useMemo(() => {
    const seen = new Set<string>();
    return (data?.pages.flatMap(p => p.data) ?? []).filter((task) => {
      if (seen.has(task.id)) return false;
      seen.add(task.id);
      return true;
    });
  }, [data]);

  if (isLoading) return <FlowProjectListSkeleton />;
  if (isError && !data) {
    return (
      <ListLoadError
        message={t.projects.tasks.failedToLoad}
        retryLabel={t.projects.tasks.retry}
        onRetry={() => { void refetch(); }}
      />
    );
  }

  return (
    <TasksClient
      projectId={projectId}
      initialTasks={allTasks}
      hasNextPage={!!hasNextPage}
      isFetchingNextPage={isFetchingNextPage}
      onLoadMore={() => fetchNextPage()}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      activeFilters={activeFilters}
      onFiltersChange={setActiveFilters}
      sortState={sortState}
      onSortChange={setSortState}
    />
  );
}
