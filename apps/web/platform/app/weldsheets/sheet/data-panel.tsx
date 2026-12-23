import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertCircle, ChevronLeft, Clock, EllipsisVertical, MapPin, RefreshCw, Rows3, User, X } from 'lucide-react';
import { usePermissions } from '@weldsuite/permissions/react';
import { SHEET_DATA_OBJECT_KEYS, SHEET_DATA_OBJECTS, type SheetDataObjectKey } from '@weldsuite/app-api-client/schemas/sheet-data';
import type { SheetDataRefreshResult, SheetDataSource } from '@weldsuite/app-api-client/schemas/sheets';
import { findDataTable, formatA1 } from '@weldsuite/sheets-engine';
import { Button } from '@weldsuite/ui/components/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { PanelRow } from '@/components/objects/_shared/record-panel-parts';
import { tabBodyClassName } from '@/components/objects/_shared/tab-empty-state';
import { useAppApi } from '@/lib/api/use-app-api';
import { useIsAppInstalled } from '@/hooks/use-is-app-installed';
import { weldformsKeys } from '@/hooks/queries/use-weldforms-queries';
import { defaultFormResponseColumns, sheetFormColumns, type SheetFormColumn } from '@/app/weldforms/lib/sheet-columns';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import type { Person } from '../editor/comments/comment-cards';
import type { SheetController } from '../editor/model/sheet-controller';
import { sheetsQueryKey } from '../store/use-sheet-store';
import { definitionOf, draftOf, newDraft, type SourceDraft } from './data-source-draft';
import { DataSourceForm, useFieldLabel, type FormPicker } from './data-source-form';
import { DataSourceList, TableMenuItems, useTableSearch, type TableActions, type TableRow } from './data-source-list';

export const dataSourcesQueryKey = (sheetId: string) => [...sheetsQueryKey, 'data-sources', sheetId] as const;

/** The sheet's connected tables (the panel lists them; the grid names their chips after them). */
export function useDataSources(sheetId: string) {
  const sheets = useAppApi().sheets;
  return useQuery({ queryKey: dataSourcesQueryKey(sheetId), queryFn: async () => (await sheets.dataSources(sheetId)).data });
}

/** The published forms, plus the table's own form when it is no longer published. */
function withCurrent(forms: { id: string; title: string }[], current: { id: string; title: string } | undefined) {
  return current && !forms.some((f) => f.id === current.id) ? [...forms, { id: current.id, title: current.title }] : forms;
}

/** The table being connected (source null), or an existing one's own view. */
interface Editing {
  source: SheetDataSource | null;
  draft: SourceDraft;
}

/** Where a connected table sits now ("Deals!B2:F120"), or null before its first refresh. */
function placeOf(controller: SheetController, id: string): string | null {
  const placed = findDataTable(controller.engine, id);
  if (!placed) return null;
  const tab = controller.engine.workbook.sheets.find((s) => s.id === placed.sheetId);
  const { r1, c1, r2, c2 } = placed.range;
  return `${tab?.name ?? ''}!${formatA1(r1, c1)}:${formatA1(r2, c2)}`;
}

/** Selects a connected table's block, on its tab. */
function showTable(controller: SheetController, id: string): void {
  const placed = findDataTable(controller.engine, id);
  if (!placed) return;
  const { r1, c1 } = placed.range;
  controller.goTo(placed.sheetId, r1, c1);
  if (controller.activeSheetId !== placed.sheetId) return;
  controller.select({ ranges: [placed.range], active: { row: r1, col: c1 }, anchor: { row: r1, col: c1 } });
}

/**
 * Connected tables beside the grid: WeldSuite records (companies, tickets,
 * invoices, …) listed into a range of the sheet, refreshed by hand or on a
 * schedule. A table lists what the person who connected it may read; whoever
 * changes what it lists becomes that person.
 *
 * Laid out as a record's panel: the tables are a list as in its Tasks tab, and
 * a table (or a new one) opens in place, with a back arrow.
 */
export function DataPanel({
  sheetId,
  controller,
  canEdit,
  people,
  onClose,
}: {
  sheetId: string;
  controller: SheetController;
  canEdit: boolean;
  people: Person[];
  onClose: () => void;
}) {
  // The page made this element once: follow the workbook (where tables are) and requests from the grid here.
  const version = useSyncExternalStore(controller.subscribe, controller.getVersion);
  const { t } = useI18n();
  const td = t.weldsheets.dataSources;
  const sheets = useAppApi().sheets;
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const label = useFieldLabel();
  const key = dataSourcesQueryKey(sheetId);
  const list = useDataSources(sheetId);
  // `form_responses` is a form's responses (definition.formId), offered once WeldForms is installed.
  const formsInstalled = useIsAppInstalled('weldforms');
  const readable = SHEET_DATA_OBJECT_KEYS.filter((k) => (k !== 'form_responses' || formsInstalled) && can(SHEET_DATA_OBJECTS[k].permission));
  const weldforms = useAppApi().weldforms;
  const [editing, setEditing] = useState<Editing | null>(null);
  const [removing, setRemoving] = useState<SheetDataSource | null>(null);
  const search = useTableSearch();
  /** A table just connected: shown (its new tab opened) once its first refresh reaches the workbook. */
  const [arriving, setArriving] = useState<string | null>(null);
  const refetch = () => queryClient.invalidateQueries({ queryKey: key });

  // Forms to pick from (published ones) and the picked form's columns.
  const formResponses = editing?.draft.objectType === 'form_responses';
  const formId = editing?.draft.formId ?? '';
  const forms = useQuery({
    queryKey: [...weldformsKeys.lists(), 'sheet-picker'],
    queryFn: async () => (await weldforms.list({ status: 'published', sort: 'title', limit: 100 })).data,
    enabled: formResponses,
  });
  const formDetail = useQuery({
    queryKey: weldformsKeys.form(formId),
    queryFn: () => weldforms.get(formId),
    select: (res) => res.data,
    enabled: formResponses && formId !== '',
  });
  const formColumns: SheetFormColumn[] = formDetail.data ? sheetFormColumns(formDetail.data.definition) : [];
  const metaLabel = (field: string) => label('form_responses', field);
  const pickForm = async (id: string) => {
    if (!editing) return;
    const { data: detail } = await queryClient.fetchQuery({ queryKey: weldformsKeys.form(id), queryFn: () => weldforms.get(id) });
    const { columns, headers } = defaultFormResponseColumns(detail.definition, metaLabel);
    setEditing((current) => (current ? { ...current, draft: { ...current.draft, formId: id, columns: columns.map((field, i) => ({ field, header: headers[i]! })) } } : current));
  };
  const formPicker: FormPicker | undefined = formResponses
    ? {
        forms: withCurrent(forms.data ?? [], formDetail.data),
        loading: forms.isLoading,
        locked: !!editing?.source,
        onPick: (id) => void pickForm(id).catch(() => toast.error(td.failed)),
        columns: formColumns,
      }
    : undefined;

  const report = (result: SheetDataRefreshResult) => {
    if (result.refreshed) toast.success(td.refreshed.replace('{count}', String(result.source.rowCount)));
    else toast.error(td.errors[result.source.lastError ?? 'failed']);
  };

  const save = useMutation({
    mutationFn: async ({ source, draft }: Editing) => {
      const definition = definitionOf(draft);
      if (source) return (await sheets.updateDataSource(sheetId, source.id, { definition, refresh: draft.refresh })).data;
      const target = { newTab: t.sheetData.objects[draft.objectType] };
      return (await sheets.createDataSource(sheetId, { objectType: draft.objectType, definition, refresh: draft.refresh, target })).data;
    },
    onSuccess: (result, { source }) => {
      setEditing(null);
      report(result);
      if (!source && result.refreshed) setArriving(result.source.id);
      void refetch();
    },
    onError: () => toast.error(td.failed),
  });
  const refresh = useMutation({
    mutationFn: async (source: SheetDataSource) => (await sheets.refreshDataSource(sheetId, source.id)).data,
    onSuccess: (result) => {
      report(result);
      void refetch();
    },
    onError: () => toast.error(td.failed),
  });
  const remove = useMutation({
    mutationFn: (source: SheetDataSource) => sheets.removeDataSource(sheetId, source.id),
    onSuccess: (_, source) => {
      setRemoving(null);
      // Its own view has nothing left to show; another table's stays open.
      setEditing((current) => (current?.source?.id === source.id ? null : current));
      void refetch();
    },
    onError: () => toast.error(td.failed),
  });

  const connect = () => {
    const first = readable[0];
    if (first) setEditing({ source: null, draft: newDraft(first, label) });
  };
  const sources = list.data;

  // The new table's tab arrives over the room, after the request that wrote it.
  useEffect(() => {
    if (!arriving || !findDataTable(controller.engine, arriving)) return;
    setArriving(null);
    showTable(controller, arriving);
  }, [arriving, controller, version]);

  // A refresh, edit or disconnect asked for from a table's chip on the grid.
  const refreshSource = refresh.mutate;
  useEffect(() => {
    if (!sources || !controller.tableRequest) return;
    const request = controller.takeTableRequest()!;
    const source = sources.find((s) => s.id === request.id);
    if (!source || !canEdit) return;
    if (request.action === 'refresh') refreshSource(source);
    else if (request.action === 'edit') setEditing({ source, draft: draftOf(source) });
    else setRemoving(source);
  }, [sources, controller, canEdit, refreshSource, version]);

  const rowOf = (source: SheetDataSource): TableRow => ({
    id: source.id,
    source,
    name: t.sheetData.objects[source.objectType],
    place: placeOf(controller, source.id),
    placing: arriving === source.id,
    by: people.find((p) => p.id === source.createdById)?.name,
    busy: refresh.isPending && refresh.variables?.id === source.id,
  });
  const open = (row: TableRow) => setEditing({ source: row.source, draft: draftOf(row.source) });
  const actions: TableActions = {
    onRefresh: (row) => refresh.mutate(row.source),
    onEdit: open,
    onShow: (row) => showTable(controller, row.id),
    onRemove: (row) => setRemoving(row.source),
  };
  // The open table as it is now: a refresh changes it while its view is open.
  const opened = editing?.source ? rowOf(sources?.find((s) => s.id === editing.source?.id) ?? editing.source) : null;
  const details = opened && <TableDetails row={opened} withRefresh={!canEdit} />;

  let title: string = td.title;
  if (editing) title = opened ? opened.name : td.addTable;

  return (
    <aside className="flex min-h-0 w-[400px] max-w-full shrink-0 flex-col border-l bg-background" aria-label={td.title}>
      <PanelHeader
        title={title}
        onBack={editing ? () => setEditing(null) : undefined}
        onClose={onClose}
        menu={opened && (canEdit || opened.place) ? <TableMenuItems row={opened} canEdit={canEdit} actions={{ ...actions, onEdit: undefined }} /> : null}
      />
      {!editing && (
        <div className={cn('min-h-0 flex-1 overflow-y-auto', tabBodyClassName('panel'))}>
          <DataSourceList
            rows={(sources ?? []).map(rowOf)}
            loading={list.isLoading}
            error={list.error}
            canEdit={canEdit}
            search={search}
            actions={actions}
            onOpen={open}
            onAdd={canEdit && readable.length > 0 ? connect : undefined}
          />
        </div>
      )}
      {editing && canEdit && (
        <DataSourceForm
          draft={editing.draft}
          onChange={(draft) => setEditing({ ...editing, draft })}
          objects={editing.source ? [] : readable}
          onObjectChange={(objectType: SheetDataObjectKey) => setEditing({ ...editing, draft: newDraft(objectType, label) })}
          at={editing.source ? undefined : t.sheetData.objects[editing.draft.objectType]}
          intro={details ?? <p className="text-sm text-muted-foreground">{td.intro}</p>}
          saving={save.isPending}
          formPicker={formPicker}
          onSave={() => save.mutate(editing)}
          onCancel={() => setEditing(null)}
        />
      )}
      {editing && !canEdit && <div className="min-h-0 flex-1 overflow-y-auto p-4">{details}</div>}
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={td.disconnectTitle}
        description={td.disconnectDescription}
        confirmLabel={td.disconnect}
        variant="destructive"
        loading={remove.isPending}
        onConfirm={() => {
          if (removing) remove.mutate(removing);
        }}
      />
    </aside>
  );
}

/** The panel's title row, as a record's panel has it: back (in a table's own view), the title, its menu and close. */
function PanelHeader({
  title,
  onBack,
  onClose,
  menu,
}: Readonly<{ title: string; onBack?: () => void; onClose: () => void; menu: ReactNode }>) {
  const { t } = useI18n();
  const td = t.weldsheets.dataSources;
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(title);
  // The view swapped in place and took the focused row or button with it: focus goes to the new view's title.
  useEffect(() => {
    if (shown.current === title) return;
    shown.current = title;
    heading.current?.focus();
  }, [title]);
  return (
    <div className="flex h-[53px] shrink-0 items-center gap-2 border-b px-4">
      {onBack && (
        <Button variant="ghost" size="icon-sm" className="size-7" aria-label={t.common.actions.back} onClick={onBack}>
          <ChevronLeft className="text-muted-foreground" />
        </Button>
      )}
      <h2 ref={heading} tabIndex={-1} className="min-w-0 flex-1 truncate text-[15px] font-medium outline-none">
        {title}
      </h2>
      <div className="flex items-center gap-1.5">
        {menu && (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" className="size-7 data-[state=open]:bg-accent" aria-label={td.actions}>
                <EllipsisVertical className="text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">{menu}</DropdownMenuContent>
          </DropdownMenu>
        )}
        <Button variant="ghost" size="icon-sm" className="size-7" aria-label={td.close} onClick={onClose}>
          <X className="size-[18px] text-muted-foreground" strokeWidth={1.78} />
        </Button>
      </div>
    </div>
  );
}

/** Where a connected table is, what its last refresh did, and whose access it lists with. */
function TableDetails({ row, withRefresh }: Readonly<{ row: TableRow; withRefresh: boolean }>) {
  const { t, language } = useI18n();
  const td = t.weldsheets.dataSources;
  const { source } = row;
  const when = source.lastRefreshedAt
    ? new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(source.lastRefreshedAt))
    : td.never;
  return (
    <div>
      {source.lastError && (
        <p role="alert" className="mb-2 flex items-start gap-2 text-sm text-destructive">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          {td.errors[source.lastError]}
        </p>
      )}
      <PanelRow icon={MapPin} label={td.location} value={row.place ?? (row.placing ? td.placing : td.notPlaced)} />
      <PanelRow icon={Rows3} label={td.records} value={String(source.rowCount)} tabular />
      {/* An editor changes this in the form below. */}
      {withRefresh && <PanelRow icon={RefreshCw} label={td.refresh} value={td.refreshModes[source.refresh]} />}
      <PanelRow icon={Clock} label={td.lastRefreshed} value={row.busy ? td.refreshing : when} tabular />
      <PanelRow icon={User} label={td.connectedBy} value={row.by} />
    </div>
  );
}
