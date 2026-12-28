/**
 * Tasks › Backlog: sprint planning for an agile project (ADR FLOW-022), as one
 * list in the task list's design. The sprints (when the approach has them) and
 * the ordered backlog are its groups and take items by drag and drop, by menu
 * or in bulk; the epic and release pickers in the toolbar filter it, and it can
 * be grouped by release instead. Where the project is a
 * task list, or the edition has no agile delivery, this sends you to the List.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { ItemType, TaskAgileInput } from '@weldsuite/app-api-client/schemas/flow-agile';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { SubNavSwitch } from '@/app/weldflow/components/sub-nav';
import { useTaskViewItems } from '@/app/weldflow/components/use-task-view-items';
import { useProjectPermissions } from '@/app/weldflow/contexts/project-permission-context';
import { EMPTY_FILTER, NO_EPIC, NO_RELEASE, isFiltering, nextSprintDraft, quickCreateInput, typeChangeInput, type BacklogFilter } from '@/app/weldflow/lib/backlog';
import { isContainerType } from '@/app/weldflow/lib/item-types';
import { useObjectPanel } from '@/components/object-panel';
import { useCreateItem, useDeleteItems } from '@/hooks/queries/use-flow-agile-backlog-queries';
import {
  useBulkUpdateTaskAgile,
  useCreateSprint,
  useProjectDelivery,
} from '@/hooks/queries/use-flow-agile-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useShiftRangeSelect } from '@/hooks/use-shift-range-select';
import { withRangeSelected } from '@/lib/range-selection';
import { useParams, useRouter } from '@/lib/router';
import { apiMessage } from '../../close/_lib/api-error';
import { BacklogEnvProvider, type BacklogActions, type BacklogEnv } from './_components/backlog-context';
import { BulkBar } from './_components/bulk-bar';
import { EpicMenu } from './_components/epic-menu';
import { ReleaseMenu } from './_components/release-menu';
import { BacklogBoard, DeleteBacklogItemsDialog } from './_components/backlog-sections';
import { useBacklogData } from './_components/use-backlog-data';
import { FlowProjectBacklogSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

const NO_RELEASES: BacklogEnv['releasesById'] = new Map();

export default function BacklogPage() {
  const params = useParams();
  const projectId = params.projectId as string;
  const router = useRouter();
  const { t, plural } = useI18n();
  const copy = t.flowAgileBacklog;
  const { canWrite } = useProjectPermissions();
  const { open: openPanel } = useObjectPanel();
  const viewItems = useTaskViewItems();

  const delivery = useProjectDelivery(projectId);
  const available = delivery.available && delivery.usesItemTypes;
  const settings = delivery.settings;

  // A task list (or an edition without agile delivery) has no backlog.
  useEffect(() => {
    if (!delivery.isLoading && !available) router.replace(`/weldflow/project/${projectId}/tasks`);
  }, [delivery.isLoading, available, projectId, router]);

  const createItem = useCreateItem(projectId);
  const deleteItems = useDeleteItems(projectId);
  const createSprint = useCreateSprint(projectId);
  const bulkUpdate = useBulkUpdateTaskAgile(projectId);

  const [filter, setFilter] = useState<BacklogFilter>(EMPTY_FILTER);
  const [byRelease, setByRelease] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [pendingDelete, setPendingDelete] = useState<string[] | null>(null);

  const {
    itemsQuery,
    epicsQuery,
    itemsById,
    allSprints,
    epics,
    epicsById,
    releases,
    releasesById,
    activeSprint,
    plannedSprints,
    openSprints,
    forecast,
    types,
    sections,
  } = useBacklogData({ projectId, available, usesSprints: delivery.usesSprints, enabledTypes: delivery.enabledTypes, filter, byRelease });

  // Selection follows what exists: an item that was deleted or moved away from the view leaves it.
  const selectedIds = useMemo(() => [...selected].filter((id) => itemsById.has(id)), [selected, itemsById]);

  // ── Actions ───────────────────────────────────────────────────────────────

  const clearSelection = useCallback(() => setSelected(new Set()), []);

  const runUpdate = useCallback(
    async (ids: string[], input: TaskAgileInput) => {
      try {
        await bulkUpdate.mutateAsync({ taskIds: ids, input });
        if (ids.length > 1) toast.success(plural(ids.length, copy.bulk.updated));
        setSelected(new Set());
      } catch (error) {
        toast.error(apiMessage(error, ids.length > 1 ? copy.bulk.failed : copy.backlog.updateFailed));
      }
    },
    [bulkUpdate, plural, copy.bulk.updated, copy.bulk.failed, copy.backlog.updateFailed],
  );

  const actions = useMemo<BacklogActions>(
    () => ({
      open: (id) => openPanel({ type: 'task', id }),
      changeType: (ids, type: ItemType) => void runUpdate(ids, typeChangeInput(type)),
      moveToSprint: (ids, sprintId) => void runUpdate(ids, { sprintId }),
      setEpic: (ids, epicId) => void runUpdate(ids, { epicId }),
      setRelease: (ids, releaseId) => void runUpdate(ids, { releaseId }),
      turnIntoEpic: (id) => void runUpdate([id], typeChangeInput('epic')),
      requestDelete: (ids) => setPendingDelete(ids),
    }),
    [openPanel, runUpdate],
  );

  const { checkboxProps } = useShiftRangeSelect({
    isSelected: (id) => selected.has(id),
    setSelected: (ids, on) => setSelected((previous) => withRangeSelected(previous, ids, on)),
  });

  const env = useMemo<BacklogEnv>(
    () => ({
      projectId,
      canWrite,
      naming: settings.itemTypes.naming,
      featureLevel: settings.itemTypes.featureLevel,
      usesSprints: delivery.usesSprints,
      types,
      sprints: delivery.usesSprints ? openSprints : [],
      epics,
      epicsById,
      releases: releases.filter((release) => release.status === 'planned'),
      releasesById: byRelease ? NO_RELEASES : releasesById,
      selected,
      toggleSelected: (id) =>
        setSelected((previous) => {
          const next = new Set(previous);
          if (!next.delete(id)) next.add(id);
          return next;
        }),
      checkboxProps,
      targetsFor: (id) => (selected.has(id) && selected.size > 1 ? selectedIds : [id]),
      actions,
    }),
    [projectId, canWrite, settings.itemTypes, delivery.usesSprints, types, openSprints, epics, epicsById, releases, releasesById, byRelease, selected, selectedIds, checkboxProps, actions],
  );

  const confirmDelete = async () => {
    const ids = pendingDelete;
    if (!ids) return;
    try {
      await deleteItems.mutateAsync(ids);
      toast.success(copy.delete.deleted);
      setSelected(new Set());
    } catch (error) {
      toast.error(apiMessage(error, copy.delete.failed));
    } finally {
      setPendingDelete(null);
    }
  };

  const createInSection = (sectionId: string | null) => async ({ title, type }: { title: string; type: ItemType }) => {
    try {
      const filtered = filter.epicId && filter.epicId !== NO_EPIC ? epicsById.get(filter.epicId) : undefined;
      const filteredRelease = filter.releaseId === NO_RELEASE ? null : (filter.releaseId ?? null);
      const releaseId = byRelease ? sectionId : filteredRelease;
      await createItem.mutateAsync({
        title,
        ...quickCreateInput(type, byRelease ? null : sectionId, filtered),
        releaseId: isContainerType(type) ? null : releaseId,
      });
    } catch (error) {
      toast.error(apiMessage(error, copy.quick.failed));
      throw error;
    }
  };

  const createEpic = async (title: string) => {
    try {
      await createItem.mutateAsync({ title, type: 'epic' });
    } catch (error) {
      toast.error(apiMessage(error, copy.epics.createFailed));
      throw error;
    }
  };

  const newSprint = () => {
    if (createSprint.isPending) return;
    const draft = nextSprintDraft(allSprints, settings.sprintLengthDays, new Date(), copy.sprint.newName);
    createSprint.mutate(draft, {
      onSuccess: () => toast.success(copy.backlog.sprintCreated),
      onError: (error) => toast.error(apiMessage(error, copy.backlog.newSprintFailed)),
    });
  };

  // ── Render ────────────────────────────────────────────────────────────────

  const viewSwitch = (
    <SubNavSwitch label={copy.switchLabel} basePath={`/weldflow/project/${projectId}/tasks`} items={viewItems} activeId="backlog" />
  );

  if (delivery.isLoading || !available) return <FlowProjectBacklogSkeleton />;

  const createProps = {
    canWrite,
    types,
    naming: settings.itemTypes.naming,
    featureLevel: settings.itemTypes.featureLevel,
    createInSection,
  };
  const epicMenu = (
    <EpicMenu
      epics={epics}
      loading={epicsQuery.isLoading}
      failed={epicsQuery.isError}
      selected={filter.epicId}
      onSelect={(epicId) => setFilter((previous) => ({ ...previous, epicId }))}
      naming={settings.itemTypes.naming}
      featureLevel={settings.itemTypes.featureLevel}
      projectId={projectId}
      canCreate={canWrite && types.includes('epic')}
      onCreate={createEpic}
    />
  );

  const releaseMenu = (
    <ReleaseMenu
      projectId={projectId}
      releases={releases}
      selected={filter.releaseId ?? null}
      onSelect={(releaseId) => setFilter((previous) => ({ ...previous, releaseId }))}
      grouped={byRelease}
      onGroupedChange={setByRelease}
    />
  );

  return (
    <BacklogEnvProvider value={env}>
      <div className="flex min-h-0 flex-1 flex-col">
        {itemsQuery.isLoading ? <FlowProjectBacklogSkeleton /> : null}
        {itemsQuery.isError && !itemsQuery.data ? (
          <div className="px-3 pt-4 md:px-4">
            <ErrorState message={copy.backlog.loadFailed} onRetry={() => void itemsQuery.refetch()} retryLabel={t.flowAgile.shared.retry} />
          </div>
        ) : null}

        {!itemsQuery.isLoading && !(itemsQuery.isError && !itemsQuery.data) ? (
          <BacklogBoard
            projectId={projectId}
            sections={sections}
            itemsById={itemsById}
            allSprints={allSprints}
            usesSprints={delivery.usesSprints}
            activeSprint={activeSprint}
            plannedSprints={plannedSprints}
            forecast={forecast}
            releases={byRelease ? releases : undefined}
            filtering={isFiltering(filter)}
            toolbar={{
              leftActionButtons: (
                <>
                  {viewSwitch}
                  {epicMenu}
                  {releaseMenu}
                </>
              ),
              search: filter.search,
              onSearchChange: (search) => setFilter((previous) => ({ ...previous, search })),
              searchPlaceholder: copy.backlog.searchPlaceholder,
              createButton: canWrite && delivery.usesSprints && !byRelease ? { label: copy.backlog.newSprint, onClick: newSprint } : undefined,
            }}
            {...createProps}
          />
        ) : null}

        <BulkBar ids={selectedIds} onClear={clearSelection} />
      </div>

      <DeleteBacklogItemsDialog
        pendingDelete={pendingDelete}
        itemsById={itemsById}
        loading={deleteItems.isPending}
        onCancel={() => setPendingDelete(null)}
        onConfirm={confirmDelete}
      />
    </BacklogEnvProvider>
  );
}
