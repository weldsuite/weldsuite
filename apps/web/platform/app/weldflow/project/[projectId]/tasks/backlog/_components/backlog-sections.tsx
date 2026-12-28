/**
 * The Backlog as one list in the task list's design: a group per sprint (the
 * active one first, then the planned ones) and the ordered backlog last, each
 * a drop target with its own add-item row that folds from its name, plus the
 * delete confirmation. Grouped by release, the groups are the releases and the
 * items without one.
 */

import { useState, type ReactNode } from 'react';
import { DndContext, DragOverlay } from '@dnd-kit/core';
import type { ItemType, ItemTypeNaming, ProjectRelease, Sprint } from '@weldsuite/app-api-client/schemas/flow-agile';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { EntityList, type GroupConfig } from '@/components/entity-list';
import { BACKLOG_SECTION, countUnestimated, sumPoints, type BacklogItem } from '@/app/weldflow/lib/backlog';
import { QuickCreateItem } from '@/components/weldflow/agile/quick-create-item';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { SectionDropZone, SectionEmptyRow } from './backlog-list';
import { BacklogRowOverlay, SortableBacklogRow, useBacklogColumns } from './backlog-row';
import { ReleaseStatusBadge, releasesHref, useReleaseDate } from '../../releases/_components/release-parts';
import { ActiveSprintHeader, PlannedSprintHeader } from './sprint-sections';
import { useBacklogDnd } from './use-backlog-dnd';

interface CreateProps {
  canWrite: boolean;
  types: readonly ItemType[];
  naming: ItemTypeNaming;
  featureLevel: boolean;
  /** Adds an item to a sprint or release, or with null to neither. */
  createInSection: (sectionId: string | null) => (input: { title: string; type: ItemType }) => Promise<void>;
}

/** The toolbar of the list: the view switch and pickers, the search and New sprint. */
export interface BacklogToolbar {
  leftActionButtons: ReactNode;
  search: string;
  onSearchChange: (search: string) => void;
  searchPlaceholder: string;
  createButton?: { label: string; onClick: () => void };
}

export function DeleteBacklogItemsDialog({
  pendingDelete,
  itemsById,
  loading,
  onCancel,
  onConfirm,
}: Readonly<{
  pendingDelete: string[] | null;
  itemsById: ReadonlyMap<string, BacklogItem>;
  loading: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}>) {
  const { t, plural, format } = useI18n();
  const copy = t.flowAgileBacklog;
  const single = pendingDelete !== null && pendingDelete.length === 1;
  const title = single ? copy.delete.title : plural(pendingDelete?.length ?? 0, copy.delete.titleMany);
  const description = single
    ? format(copy.delete.description, { title: itemsById.get(pendingDelete[0] ?? '')?.title ?? '' })
    : copy.delete.descriptionMany;
  return (
    <ConfirmDialog
      open={pendingDelete !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title={title}
      description={description}
      confirmLabel={copy.delete.confirm}
      cancelLabel={t.flowAgile.shared.cancel}
      variant="destructive"
      loading={loading}
      onConfirm={onConfirm}
    />
  );
}

/** The add-item row under a section's rows. */
function AddItemRow({ placeholder, target, ...create }: Readonly<CreateProps & { placeholder: string; target: string | null }>) {
  if (!create.canWrite) return null;
  return (
    <div className="border-b border-gray-200/70 dark:border-border">
      <QuickCreateItem
        types={create.types}
        naming={create.naming}
        featureLevel={create.featureLevel}
        placeholder={placeholder}
        onCreate={create.createInSection(target)}
      />
    </div>
  );
}

/** The right-hand side of the backlog's header row: its points, and how many items have none. */
function BacklogHeader({ items }: Readonly<{ items: readonly BacklogItem[] }>) {
  const { t, plural, format } = useI18n();
  const copy = t.flowAgileBacklog.backlog;
  const unestimated = countUnestimated(items);
  return (
    <div className="flex items-center gap-3 text-xs text-muted-foreground">
      {unestimated > 0 ? <span className="max-md:hidden">{plural(unestimated, copy.unestimated)}</span> : null}
      <span className="tabular-nums">{format(copy.pointsEstimated, { points: plural(sumPoints(items), t.flowAgile.points) })}</span>
    </div>
  );
}

/** The right-hand side of a release's header row: its status, date and points, and its page. */
function ReleaseHeader({ release, projectId }: Readonly<{ release: ProjectRelease; projectId: string }>) {
  const { t, format } = useI18n();
  const copy = t.flowReleases;
  const date = useReleaseDate()(release);
  const { progress } = release;
  return (
    <div className="flex min-w-0 items-center gap-3 text-xs text-muted-foreground">
      <ReleaseStatusBadge release={release} />
      {date ? <span className="max-md:hidden">{date}</span> : null}
      <span className="tabular-nums">{format(copy.itemsDone, { done: progress.done, total: progress.items })}</span>
      <Link href={releasesHref(projectId, release.id)} className="font-medium text-primary hover:underline">
        {copy.field.open}
      </Link>
    </div>
  );
}

/** The sprints and the backlog as one list of drop targets, with the drag overlay. */
export function BacklogBoard({
  projectId,
  sections,
  itemsById,
  allSprints,
  usesSprints,
  activeSprint,
  plannedSprints,
  forecast,
  releases,
  filtering,
  toolbar,
  ...createProps
}: Readonly<
  CreateProps & {
    projectId: string;
    sections: Record<string, BacklogItem[]>;
    itemsById: ReadonlyMap<string, BacklogItem>;
    allSprints: readonly Sprint[];
    usesSprints: boolean;
    activeSprint: Sprint | undefined;
    plannedSprints: readonly Sprint[];
    forecast: number | null;
    /** The releases to group by; left out, the list is grouped by sprint. */
    releases?: readonly ProjectRelease[];
    filtering: boolean;
    toolbar: BacklogToolbar;
  }
>) {
  const { t, format } = useI18n();
  const copy = t.flowAgileBacklog;
  const columns = useBacklogColumns(createProps.canWrite);
  const dnd = useBacklogDnd({ projectId, sections, itemsById, allSprints, releases });
  // Folded sections show their header row only; each one folds from its name.
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const toggleFolded = (id: string) =>
    setFolded((previous) => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const draggingItem = dnd.draggingId ? itemsById.get(dnd.draggingId) : undefined;

  // The sections in list order, and the items of each in that order.
  const order: { id: string; label: string; sprint?: Sprint; release?: ProjectRelease }[] = [];
  const bySprint = usesSprints && !releases;
  for (const release of releases ?? []) order.push({ id: release.id, label: release.name, release });
  if (bySprint && activeSprint) order.push({ id: activeSprint.id, label: activeSprint.name, sprint: activeSprint });
  if (bySprint) for (const sprint of plannedSprints) order.push({ id: sprint.id, label: sprint.name, sprint });
  order.push({ id: BACKLOG_SECTION, label: releases ? t.flowReleases.backlog.noneSection : copy.backlog.sectionTitle });

  const sectionOf = new Map<string, string>();
  const items: BacklogItem[] = [];
  for (const section of order) {
    for (const item of sections[section.id] ?? []) {
      sectionOf.set(item.id, section.id);
      items.push(item);
    }
  }

  const groups: GroupConfig<BacklogItem>[] = order.map((section, index) => {
    const sectionItems = sections[section.id] ?? [];
    const base = {
      id: section.id,
      label: section.label,
      sortOrder: index,
      filter: (item: BacklogItem) => sectionOf.get(item.id) === section.id,
      showWhenEmpty: true,
      collapsed: folded.has(section.id),
      onToggleCollapsed: () => toggleFolded(section.id),
      renderItems: (content: ReactNode) => (
        <SectionDropZone sectionId={section.id} items={sectionItems} label={section.label}>
          {content}
        </SectionDropZone>
      ),
    };
    if (section.release) {
      const { release } = section;
      return {
        ...base,
        rightContent: <ReleaseHeader release={release} projectId={projectId} />,
        emptyContent: <SectionEmptyRow>{filtering ? copy.backlog.noMatches : t.flowReleases.backlog.emptySection}</SectionEmptyRow>,
        footer:
          release.status === 'planned' ? (
            <AddItemRow {...createProps} target={release.id} placeholder={format(copy.quick.placeholderSprint, { name: release.name })} />
          ) : undefined,
      };
    }
    if (!section.sprint) {
      const empty = releases ? t.flowReleases.backlog.emptyNone : copy.backlog.dropBacklog;
      return {
        ...base,
        rightContent: <BacklogHeader items={sectionItems} />,
        emptyContent: <SectionEmptyRow>{filtering ? copy.backlog.noMatches : empty}</SectionEmptyRow>,
        footer: <AddItemRow {...createProps} target={null} placeholder={copy.quick.placeholder} />,
      };
    }
    const sprint = section.sprint;
    if (sprint.id === activeSprint?.id) {
      return {
        ...base,
        rightContent: <ActiveSprintHeader sprint={sprint} items={sectionItems} projectId={projectId} canWrite={createProps.canWrite} />,
        emptyContent: <SectionEmptyRow>{copy.backlog.dropHere}</SectionEmptyRow>,
      };
    }
    return {
      ...base,
      rightContent: (
        <PlannedSprintHeader
          sprint={sprint}
          items={sectionItems}
          forecast={forecast}
          activeSprint={activeSprint}
          projectId={projectId}
          canWrite={createProps.canWrite}
        />
      ),
      emptyContent: <SectionEmptyRow>{copy.sprint.emptySprint}</SectionEmptyRow>,
      footer: (
        <AddItemRow {...createProps} target={sprint.id} placeholder={format(copy.quick.placeholderSprint, { name: sprint.name })} />
      ),
    };
  });

  return (
    <DndContext
      sensors={dnd.sensors}
      collisionDetection={dnd.collisionDetection}
      onDragStart={dnd.onDragStart}
      onDragEnd={(event) => void dnd.onDragEnd(event)}
      onDragCancel={dnd.onDragCancel}
      accessibility={{
        announcements: dnd.announcements,
        screenReaderInstructions: { draggable: copy.dnd.instructions },
      }}
    >
      <EntityList<BacklogItem>
        items={items}
        isLoading={false}
        error={null}
        headerColumns={columns}
        filters={[]}
        hideFilter
        groups={groups}
        renderRow={(item) => <SortableBacklogRow key={item.id} item={item} />}
        leftActionButtons={toolbar.leftActionButtons}
        searchPlaceholder={toolbar.searchPlaceholder}
        // The page searches (with the epic filter), so `searchQuery` is controlled; the
        // field list only switches the desktop search button on.
        searchFields={['title']}
        searchQuery={toolbar.search}
        onSearchChange={toolbar.onSearchChange}
        createButton={toolbar.createButton}
        topBarClassName="pt-2 pb-2"
      />

      <DragOverlay>{draggingItem ? <BacklogRowOverlay item={draggingItem} /> : null}</DragOverlay>
    </DndContext>
  );
}
