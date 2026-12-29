'use client';

import * as React from 'react';
import { ExternalLink, Box, Trash2 } from 'lucide-react';
import { useParams, useRouter, useSearchParams } from '@/lib/router';
import { EntityGrid, type GridColumnDef } from '@/components/entity-grid';
import { usePersistedGridSort } from '@/components/entity-grid/use-persisted-grid-sort';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { customFieldsToGridColumns } from '@/components/custom-fields/to-grid-columns';
import { useCustomFields } from '@/hooks/use-custom-fields';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ContextMenuItem } from '@weldsuite/ui/components/context-menu';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n/provider';
import {
  useCustomObjectBySlug,
  useCustomObjectRecordPages,
  useCreateCustomObjectRecord,
  useUpdateCustomObjectRecord,
  useDeleteCustomObjectRecord,
  type CustomObjectRecord,
} from '@/hooks/queries/use-custom-objects-queries';
import { RecordFormDialog } from './record-form-dialog';
import { ObjectImportDialog } from './object-import-dialog';
import { usePermissions } from '@weldsuite/permissions/react';
import { LoadFailed } from './load-failed';
import { ObjectListSkeleton } from './skeletons';
import { usePageTitle } from '@/hooks/use-page-title';
import { titleFieldOf } from './title-field';
import { useExportRecords } from './use-export-records';

/** Records fetched per page. */
const PAGE_SIZE = 50;

/**
 * WeldObjects record list — generic over every custom object.
 *
 * The grid is the platform's existing `EntityGrid`; the columns come from the
 * object's `custom_field_definitions` via the already-written
 * `customFieldsToGridColumns`. That reuse is the point of storing values in the
 * shared EAV table: a custom object's list gets inline editing, the column
 * picker, per-user column persistence and CSV export without a line of
 * object-specific code.
 *
 * Column visibility persists under `grid_views.grid_name = co_<slug>`, so each
 * object keeps its own layout per user.
 */
export default function CustomObjectListPage() {
  const slug = (useParams()?.slug as string) ?? '';
  // Another object is another list: its own sort, search and open dialogs.
  return <CustomObjectList key={slug} slug={slug} />;
}

function CustomObjectList({ slug }: Readonly<{ slug: string }>) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { t: i18n } = useI18n();
  const t = i18n.weldobjects;

  const search = searchParams?.get('search') ?? undefined;

  // Remembered per object under the grid's name (`object.entityKey`).
  const { sort, sortDir } = usePersistedGridSort(`co_${slug}`);

  const { data: object, isLoading: objectLoading, loadFailed: objectFailed, refetch: refetchObject } = useCustomObjectBySlug(slug);
  const fields = useCustomFields(object?.entityKey, !!object);
  const fieldDefs = fields.data;
  // The page draws its own header, so no breadcrumb trail names the browser tab.
  usePageTitle([object?.labelPlural ?? '']);

  const {
    data: pages,
    hasNextPage: hasMore,
    isFetchingNextPage,
    fetchNextPage,
    isError: recordsFailed,
    refetch: refetchRecords,
  } = useCustomObjectRecordPages(slug, { search, sort, direction: sortDir, limit: PAGE_SIZE });

  const exportRecords = useExportRecords(object, { search, sort, direction: sortDir });

  const createRecord = useCreateCustomObjectRecord(slug);
  const updateRecord = useUpdateCustomObjectRecord(slug);
  const deleteRecord = useDeleteCustomObjectRecord(slug);

  const [createOpen, setCreateOpen] = React.useState(false);
  const [importOpen, setImportOpen] = React.useState(false);
  const { can } = usePermissions();
  const canCreate = can(`weldobjects:${slug}:create`);
  const canUpdate = can(`weldobjects:${slug}:update`);
  const canDelete = can(`weldobjects:${slug}:delete`);
  const [recordToDelete, setRecordToDelete] = React.useState<CustomObjectRecord | null>(null);

  // Pages are read by offset: a record added in between shifts the last one of
  // a page onto the next, so each record is shown once.
  const records = React.useMemo(() => {
    const byId = new Map<string, CustomObjectRecord>();
    for (const record of pages?.pages.flatMap((page) => page.data) ?? []) {
      if (!byId.has(record.id)) byId.set(record.id, record);
    }
    return [...byId.values()];
  }, [pages]);
  const totalCount = pages?.pages.at(-1)?.pagination.totalCount ?? 0;

  const renderRowContextMenu = React.useCallback(
    (record: CustomObjectRecord) => (
      <>
        <ContextMenuItem onSelect={() => router.push(`/objects/${slug}/${record.id}`)}>
          <ExternalLink className="h-4 w-4" />
          {t.list.open}
        </ContextMenuItem>
        {canDelete && (
          <ContextMenuItem variant="destructive" onSelect={() => setRecordToDelete(record)}>
            <Trash2 className="h-4 w-4" />
            {t.detail.delete}
          </ContextMenuItem>
        )}
      </>
    ),
    [canDelete, router, slug, t.detail.delete, t.list.open],
  );

  async function deleteOne(id: string) {
    try {
      await deleteRecord.mutateAsync(id);
      return { success: true };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : t.errors.deleteFailed };
    }
  }

  async function deleteMany(ids: string[]) {
    let deleted = 0;
    let firstError: string | undefined;
    for (const id of ids) {
      const result = await deleteOne(id);
      if (result.success) deleted += 1;
      else firstError ??= result.error;
    }
    const failed = ids.length - deleted;
    if (failed === 0) {
      toast.success(deleted === 1 ? t.detail.deleted : t.list.deletedMany.replace('{count}', String(deleted)));
      return;
    }
    toast.error(
      t.errors.deletePartial.replace('{deleted}', String(deleted)).replace('{failed}', String(failed)),
      // A relationship can prevent deletion: the API says which one.
      { description: firstError },
    );
  }

  // The title column is built-in; everything else comes from the object's own
  // field definitions. `getCustomFields` points at `record.fields` rather than a
  // `customFields` blob — the mapper is agnostic about where the map lives.
  const titleFieldSlug = titleFieldOf(object, fieldDefs)?.slug;
  const columns = React.useMemo<GridColumnDef<CustomObjectRecord>[]>(() => {
    const titleColumn: GridColumnDef<CustomObjectRecord> = {
      id: 'title',
      name: object?.labelSingular ?? t.list.nameColumn,
      // The name column: it opens the record and holds the row's checkbox and menu.
      type: 'company',
      width: 260,
      icon: Box,
      visible: true,
      editable: false,
      sortable: true,
      getValue: (record) => record.title ?? '',
    };

    const customColumns = customFieldsToGridColumns<CustomObjectRecord>(fieldDefs, {
      getCustomFields: (record) => record.fields,
      // The API takes `{ fields: { … } }`, not a `customFields` blob.
      buildPatch: (_record, next) => ({ fields: next }),
    }).map((column) => ({
      ...column,
      // Custom fields on a custom object ARE the record, so they're visible by
      // default — unlike custom fields bolted onto a built-in entity, where
      // hiding them preserves existing users' column sets. The one that names
      // the record is the first column already.
      visible: column.id !== `custom:${titleFieldSlug}`,
      sortable: true,
    }));

    return [titleColumn, ...customColumns];
  }, [fieldDefs, titleFieldSlug, object?.labelSingular, t.list.nameColumn]);

  useBreadcrumbs([{ label: object?.labelPlural ?? '' }], { enabled: !!object });

  if (objectLoading) {
    return <ObjectListSkeleton />;
  }

  if (objectFailed) {
    return <LoadFailed onRetry={() => void refetchObject()} />;
  }

  if (!object) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
        <Box className="h-10 w-10 text-muted-foreground" />
        <h2 className="text-lg font-semibold">{t.list.notFoundTitle}</h2>
        <p className="text-sm text-muted-foreground">{t.list.notFoundBody}</p>
      </div>
    );
  }

  // Before "no fields yet": that is only true once they have loaded.
  if (fields.isLoading) return <ObjectListSkeleton />;
  if (fields.isError && !fieldDefs) return <LoadFailed onRetry={() => void fields.refetch()} />;
  if (recordsFailed && !pages) return <LoadFailed onRetry={() => void refetchRecords()} />;

  const hasFields = (fieldDefs?.length ?? 0) > 0;

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-6 py-4">
        <h1 className="text-xl font-semibold">{object.labelPlural}</h1>
        {object.description ? (
          <p className="text-sm text-muted-foreground">{object.description}</p>
        ) : null}
      </div>

      {!hasFields ? (
        // An object with no fields can't hold anything meaningful, and the
        // create form would be empty. Point at the builder instead of showing
        // an empty grid that looks broken.
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <Box className="h-10 w-10 text-muted-foreground" />
          <div>
            <h2 className="text-lg font-semibold">{t.list.noFieldsTitle}</h2>
            <p className="text-sm text-muted-foreground">
              {t.list.noFieldsBody.replace('{object}', object.labelSingular)}
            </p>
          </div>
          <Button
            variant="outline"
            onClick={() => router.push(`/settings/custom-objects/${object.id}`)}
          >
            {t.list.addFields}
          </Button>
        </div>
      ) : (
        <div className="min-h-0 flex-1">
          <EntityGrid<CustomObjectRecord>
            persistSort
            config={{
              entityName: object.labelSingular,
              entityNamePlural: object.labelPlural,
              createButtonLabel: t.list.create.replace('{object}', object.labelSingular),
              searchPlaceholder: t.list.search.replace('{objects}', object.labelPlural.toLowerCase()),
              // Per-object, per-user column layout.
              gridViewName: object.entityKey,
              columns,
              getEntityId: (record) => record.id,
              getEntityName: (record) => record.title ?? record.id,
              enableInlineEditing: canUpdate,
              enableRowSelection: true,
              renderRowContextMenu,
              enableExport: true,
            }}
            actions={{
              // A failed edit is reported by the grid, which also takes it back.
              onUpdateEntity: async (id, updates) => {
                try {
                  await updateRecord.mutateAsync({
                    id,
                    fields: (updates.fields as Record<string, unknown>) ?? undefined,
                  });
                  return { success: true };
                } catch (err) {
                  return { success: false, error: err instanceof Error ? err.message : t.errors.updateFailed };
                }
              },
              onDeleteEntity: deleteOne,
              onBulkDelete: canDelete ? deleteMany : undefined,
              onRowClick: (record) => router.push(`/objects/${slug}/${record.id}`),
              ...(canCreate && { onCreateEntity: () => setCreateOpen(true), onImport: () => setImportOpen(true) }),
              onExportCSV: (view) => exportRecords('csv', view),
              onExportExcel: (view) => exportRecords('xlsx', view),
            }}
            entities={records}
            searchParams={{ search, sort, sortDir }}
            pagination={{
              // Advances with the accumulated pages; `totalPages` is derived
              // from the full count, so a fixed 1 would read as "page 1 of 7"
              // no matter how much the user had loaded.
              page: Math.max(1, Math.ceil(records.length / PAGE_SIZE)),
              pageSize: PAGE_SIZE,
              totalCount,
              totalPages: Math.max(1, Math.ceil(totalCount / PAGE_SIZE)),
              hasMore,
            }}
            onLoadMore={() => {
              if (hasMore && !isFetchingNextPage) void fetchNextPage();
            }}
            hasMore={hasMore}
            isFetchingMore={isFetchingNextPage}
          />
        </div>
      )}

      <ObjectImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        object={object}
        fields={fieldDefs ?? []}
      />

      <ConfirmDialog
        open={recordToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setRecordToDelete(null);
        }}
        title={t.detail.deleteTitle.replace('{object}', object.labelSingular)}
        description={t.detail.deleteBody}
        confirmLabel={t.detail.delete}
        variant="destructive"
        onConfirm={async () => {
          if (!recordToDelete) return;
          const result = await deleteOne(recordToDelete.id);
          if (result.success) {
            toast.success(t.detail.deleted);
            setRecordToDelete(null);
          } else {
            toast.error(result.error);
          }
        }}
      />

      <RecordFormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        object={object}
        fields={fieldDefs ?? []}
        onSubmit={async (values) => {
          await createRecord.mutateAsync({ fields: values });
          toast.success(t.list.created.replace('{object}', object.labelSingular));
        }}
      />
    </div>
  );
}
