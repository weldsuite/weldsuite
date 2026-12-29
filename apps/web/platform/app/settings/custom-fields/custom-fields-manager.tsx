
import { useEffect, useState, useMemo, useCallback } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import {
  type Column,
  type ColumnDef,
  type ColumnFiltersState,
  type Row,
  type SortingState,
  type VisibilityState,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
} from '@tanstack/react-table';
import { Button } from '@weldsuite/ui/components/button';
import { FilterPills, type ActiveFilter, type FilterConfig } from '@/components/entity-list';
import { cn } from '@/lib/utils';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@weldsuite/ui/components/table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { Plus, EllipsisVertical, Pencil, Trash2, Copy, ArrowUpDown, Check, ChevronsUpDown, LayoutGrid } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@weldsuite/ui/components/command';
import { toast } from 'sonner';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { isApiError } from '@weldsuite/api-client';
import { ENTITY_TYPES, FIELD_TYPES, getEntityTypeLabel, getFieldTypeLabel } from './entity-types';
import { FieldDefinitionDialog } from './field-definition-dialog';
import { ExpandingSearchInput } from '@/components/settings/expanding-search-input';
import {
  useCustomFields,
  useCreateCustomField,
  useUpdateCustomField,
  useDeleteCustomField,
  type CustomFieldDefinition,
  type CreateCustomFieldData,
  type UpdateCustomFieldData,
} from '@/hooks/queries/use-settings-queries';
import { useCustomObjects } from '@/hooks/queries/use-custom-objects-queries';
import { ReadOnlyNotice } from '@/components/settings/read-only-notice';
import { useMayChange } from '@/hooks/use-may-change';
import { ErrorState } from '@weldsuite/ui/components/error-banner';

/** Sentinel entity value for the "All" view (every object type at once). */
const ALL_ENTITY = 'all';

type Translator = ReturnType<typeof useI18n>['t'];
type StringTranslator = ReturnType<typeof useTranslations>;
type CustomFieldStrings = Translator['settings']['customFields'];

function SortableHeader({
  column,
  label,
}: Readonly<{ column: Column<CustomFieldDefinition, unknown>; label: string }>) {
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
      // Pulled left by its own padding, so the heading stands above the column's text.
      className="-ml-2.5 inline-flex h-8 items-center gap-1 px-2.5 has-[>svg]:px-2.5 hover:text-foreground transition-colors"
    >
      {label}
      <ArrowUpDown className="h-3 w-3 opacity-30" />
    </Button>
  );
}

function NameCell({
  row,
  isAll,
}: Readonly<{ row: Row<CustomFieldDefinition>; isAll: boolean }>) {
  const cfg = isAll ? ENTITY_TYPES.find((et) => et.value === row.original.entityType) : undefined;
  const Icon = cfg?.icon;
  return (
    <span className="flex max-w-[260px] items-center gap-1.5 text-sm">
      {Icon && <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
      <span className="truncate" title={row.getValue('name')}>{row.getValue('name')}</span>
    </span>
  );
}

function FieldTypeCell({ row, ts }: Readonly<{ row: Row<CustomFieldDefinition>; ts: CustomFieldStrings }>) {
  return (
    <span className="inline-flex items-center h-[22px] px-2 rounded text-xs leading-none font-normal border border-border bg-background text-foreground">
      {getFieldTypeLabel(ts, row.getValue('fieldType'))}
    </span>
  );
}

function SlugCell({ row }: Readonly<{ row: Row<CustomFieldDefinition> }>) {
  return <span className="block max-w-[180px] truncate font-mono text-sm text-muted-foreground" title={row.getValue('slug')}>{row.getValue('slug')}</span>;
}

function RequiredCell({
  row,
  yesLabel,
  noLabel,
}: Readonly<{ row: Row<CustomFieldDefinition>; yesLabel: string; noLabel: string }>) {
  return row.getValue('required') ? (
    <span className="inline-flex items-center h-[22px] px-2 rounded text-xs leading-none bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300">{yesLabel}</span>
  ) : (
    <span className="inline-flex items-center h-[22px] px-2 rounded text-xs leading-none bg-gray-100 dark:bg-secondary text-gray-700 dark:text-muted-foreground">{noLabel}</span>
  );
}

function ActionsCell({
  field,
  t,
  duplicateLabel,
  onEdit,
  onDuplicate,
  onDelete,
}: Readonly<{
  field: CustomFieldDefinition;
  t: Translator;
  duplicateLabel: string;
  onEdit: (field: CustomFieldDefinition) => void;
  onDuplicate: (field: CustomFieldDefinition) => void;
  onDelete: (field: CustomFieldDefinition) => void;
}>) {
  return (
    <div className="flex justify-end">
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity"
        >
          <span className="sr-only">{t.common.actions.openMenu}</span>
          <EllipsisVertical className="h-3.5 w-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => onEdit(field)}>
          <Pencil className="h-4 w-4 mr-0.5" />
          {t.common.actions.edit}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onDuplicate(field)}>
          <Copy className="h-4 w-4 mr-0.5" />
          {duplicateLabel}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() => onDelete(field)}
          className="text-red-600 hover:!bg-red-50 hover:!text-red-600 dark:text-red-400 dark:hover:!bg-red-950 dark:hover:!text-red-400"
        >
          <Trash2 className="h-4 w-4 mr-0.5 text-red-500" />
          {t.common.actions.delete}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    </div>
  );
}

/** The row menu stays at the right edge while a table wider than the page scrolls under it. */
const STICKY_MENU_COLUMN = 'sticky right-0 w-12 bg-background transition-colors';

interface ColumnDeps {
  t: Translator;
  ts: Translator['settings']['customFields'];
  st: StringTranslator;
  objectLabel: (entityType: string) => string;
  isAll: boolean;
  canChange: boolean;
  onEdit: (field: CustomFieldDefinition) => void;
  onDuplicate: (field: CustomFieldDefinition) => void;
  onDelete: (field: CustomFieldDefinition) => void;
}

/** `objectLabel` names the object a field belongs to, as the object filter does. */
function buildColumns({
  t,
  ts,
  st,
  objectLabel,
  isAll,
  canChange,
  onEdit,
  onDuplicate,
  onDelete,
}: ColumnDeps): ColumnDef<CustomFieldDefinition>[] {
  return [
    {
      accessorKey: 'name',
      header: ({ column }) => <SortableHeader column={column} label={t.common.labels.name} />,
      cell: ({ row }) => <NameCell row={row} isAll={isAll} />,
    },
    // With "All objects" selected, say which object each field belongs to (TASK-1426).
    ...(isAll
      ? [
          {
            id: 'entityType',
            accessorFn: (field: CustomFieldDefinition) => objectLabel(field.entityType),
            header: ({ column }: { column: Column<CustomFieldDefinition, unknown> }) => (
              <SortableHeader column={column} label={ts.object} />
            ),
            cell: ({ getValue }: { getValue: () => unknown }) => (
              <span className="text-sm text-muted-foreground">{String(getValue())}</span>
            ),
          } satisfies ColumnDef<CustomFieldDefinition>,
        ]
      : []),
    {
      accessorKey: 'fieldType',
      header: ({ column }) => <SortableHeader column={column} label={t.common.labels.type} />,
      filterFn: (row, columnId, filterValue) =>
        row.getValue(columnId) === filterValue,
      cell: ({ row }) => <FieldTypeCell row={row} ts={ts} />,
    },
    {
      accessorKey: 'slug',
      header: ts.slug,
      cell: ({ row }) => <SlugCell row={row} />,
    },
    {
      accessorKey: 'required',
      header: ts.required,
      filterFn: (row, columnId, filterValue) =>
        row.getValue(columnId) === filterValue,
      cell: ({ row }) => (
        <RequiredCell
          row={row}
          yesLabel={st('sweep.settings.customFieldsExtra.yes')}
          noLabel={st('sweep.settings.customFieldsExtra.no')}
        />
      ),
    },
    ...(canChange
      ? [
          {
            id: 'actions',
            enableHiding: false,
            cell: ({ row }: { row: Row<CustomFieldDefinition> }) => (
              <ActionsCell
                field={row.original}
                t={t}
                duplicateLabel={ts.duplicate}
                onEdit={onEdit}
                onDuplicate={onDuplicate}
                onDelete={onDelete}
              />
            ),
          } satisfies ColumnDef<CustomFieldDefinition>,
        ]
      : []),
  ];
}

export function CustomFieldsManager() {
  const { t } = useI18n();
  const st = useTranslations();
  const ts = t.settings.customFields;
  const [selectedEntityType, setSelectedEntityType] = useState<string>(ALL_ENTITY);
  const [entityTypeOpen, setEntityTypeOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingField, setEditingField] = useState<CustomFieldDefinition | null>(null);
  // Deleting a field deletes its value on every record: ask first (TASK-1426).
  const [deletingField, setDeletingField] = useState<CustomFieldDefinition | null>(null);

  // TanStack Table state
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});

  // Standard filter row state
  const [activeFilters, setActiveFilters] = useState<ActiveFilter[]>([]);
  const [searchQuery, setSearchQuery] = useState('');

  const filterConfigs: FilterConfig[] = useMemo(() => [
    {
      field: 'fieldType',
      label: t.common.labels.type,
      filterType: 'select',
      searchable: true,
      options: FIELD_TYPES.map((ft) => ({ value: ft, label: getFieldTypeLabel(ts, ft) })),
      getDisplayValue: (value: string) => getFieldTypeLabel(ts, value),
    },
    {
      field: 'required',
      label: ts.required,
      filterType: 'boolean',
      options: [
        { value: 'true', label: st('sweep.settings.customFieldsExtra.yes') },
        { value: 'false', label: st('sweep.settings.customFieldsExtra.no') },
      ],
    },
  ], [t, ts, st]);

  // Sync FilterPills + search → react-table column filters
  useEffect(() => {
    const next: ColumnFiltersState = [];
    if (searchQuery.trim()) {
      next.push({ id: 'name', value: searchQuery.trim() });
    }
    for (const f of activeFilters) {
      if (!f.value) continue;
      if (f.field === 'fieldType') next.push({ id: 'fieldType', value: f.value });
      else if (f.field === 'required') next.push({ id: 'required', value: f.value === 'true' });
    }
    setColumnFilters(next);
  }, [activeFilters, searchQuery]);

  // "All" shows every object type's custom fields at once (no entityType filter).
  const isAll = selectedEntityType === ALL_ENTITY;
  // In "All" mode, new fields default to the first object type.
  const createEntityType = isAll ? ENTITY_TYPES[0].value : selectedEntityType;

  // TanStack Query hooks
  const { data: fieldsResult, isLoading, isError, refetch } = useCustomFields(isAll ? undefined : selectedEntityType);
  const canChange = useMayChange('settings:manage');
  const createMutation = useCreateCustomField();
  const updateMutation = useUpdateCustomField();
  const deleteMutation = useDeleteCustomField();

  // Fields of the workspace's own objects name the object as it was labelled.
  const { data: customObjects } = useCustomObjects();
  const objectLabel = useCallback(
    (entityType: string) =>
      customObjects?.find((object) => object.entityKey === entityType)?.labelPlural ?? getEntityTypeLabel(ts, entityType),
    [customObjects, ts],
  );

  const fields = useMemo(() => fieldsResult ?? [], [fieldsResult]);
  const isPending = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  const handleCreate = useCallback(async (data: CreateCustomFieldData) => {
    try {
      await createMutation.mutateAsync(data);
      toast.success(ts.messages.created);
      setDialogOpen(false);
    } catch (err) {
      // A taken slug is shown on the dialog's Slug field instead of a toast.
      if (isApiError(err) && err.status === 409) throw err;
      toast.error(ts.messages.createFailed);
    }
  }, [createMutation, ts]);

  const handleUpdate = useCallback(async (id: string, data: UpdateCustomFieldData) => {
    try {
      await updateMutation.mutateAsync({ id, data });
      toast.success(ts.messages.updated);
      setDialogOpen(false);
      setEditingField(null);
    } catch {
      toast.error(ts.messages.updateFailed);
    }
  }, [updateMutation, ts]);

  const handleDelete = useCallback(async () => {
    if (!deletingField) return;
    try {
      await deleteMutation.mutateAsync(deletingField.id);
      toast.success(ts.messages.deleted);
      setDeletingField(null);
    } catch {
      toast.error(ts.messages.deleteFailed);
    }
  }, [deleteMutation, deletingField, ts]);

  const handleDuplicate = useCallback((field: CustomFieldDefinition) => {
    setEditingField(null);
    setDialogOpen(true);
    setTimeout(() => {
      setEditingField({
        ...field,
        id: '',
        name: `${field.name} (copy)`,
        slug: `${field.slug}_copy`,
      });
    }, 0);
  }, []);

  const handleEdit = useCallback((field: CustomFieldDefinition) => {
    setEditingField(field);
    setDialogOpen(true);
  }, []);

  const handleOpenCreate = useCallback(() => {
    setEditingField(null);
    setDialogOpen(true);
  }, []);

  // Column definitions — memoized to prevent infinite re-render loop
  const columns: ColumnDef<CustomFieldDefinition>[] = useMemo(
    () =>
      buildColumns({
        t,
        ts,
        st,
        objectLabel,
        isAll,
        canChange,
        onEdit: handleEdit,
        onDuplicate: handleDuplicate,
        onDelete: setDeletingField,
      }),
    [handleEdit, handleDuplicate, t, ts, isAll, canChange, st, objectLabel],
  );

  const table = useReactTable({
    data: fields,
    columns,
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    state: {
      sorting,
      columnFilters,
      columnVisibility,
    },
  });

  const selectedEntityConfig = ENTITY_TYPES.find(et => et.value === selectedEntityType);
  const selectedEntityLabel = selectedEntityConfig ? getEntityTypeLabel(ts, selectedEntityConfig.value) : null;
  // Names of the columns in the "Columns" menu, by column id.
  const columnMenuLabels: Record<string, string> = {
    name: t.common.labels.name,
    entityType: ts.object,
    fieldType: t.common.labels.type,
    slug: ts.slug,
    required: ts.required,
  };

  const renderBody = () => {
    if (isLoading) {
      return (
        <TableRow>
          <TableCell colSpan={columns.length} className="h-24 text-center">
            <span className="text-sm text-muted-foreground">{ts.loading}</span>
          </TableCell>
        </TableRow>
      );
    }

    if (isError && !fieldsResult) {
      return (
        <TableRow>
          <TableCell colSpan={columns.length}>
            <ErrorState onRetry={() => void refetch()} className="border-0 bg-transparent" />
          </TableCell>
        </TableRow>
      );
    }

    const rows = table.getRowModel().rows;
    if (rows?.length) {
      return rows.map((row) => (
        <TableRow
          key={row.id}
          className="group h-[50px]"
        >
          {row.getVisibleCells().map((cell) => (
            <TableCell
              key={cell.id}
              className={cn(cell.column.id === 'actions' && [STICKY_MENU_COLUMN, 'group-hover:bg-muted'])}
            >
              {flexRender(cell.column.columnDef.cell, cell.getContext())}
            </TableCell>
          ))}
        </TableRow>
      ));
    }

    const entityLabel = isAll
      ? st('sweep.settings.customFieldsExtra.anyObject')
      : (selectedEntityLabel?.toLowerCase() ?? '');
    return (
      <TableRow>
        <TableCell colSpan={columns.length} className="h-24 text-center">
          <p className="text-sm text-muted-foreground">
            {ts.noFields.replace('{entityType}', entityLabel)}
          </p>
        </TableCell>
      </TableRow>
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{ts.title}</h1>
        <p className="text-muted-foreground">
          {ts.description}
        </p>
      </div>

      {!canChange && <ReadOnlyNotice />}

      {/* Toolbar + table grouped tight */}
      <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <FilterPills
            filters={activeFilters}
            filterConfigs={filterConfigs}
            maxFilters={5}
            onFiltersChange={setActiveFilters}
          />
          <Popover open={entityTypeOpen} onOpenChange={setEntityTypeOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                role="combobox"
                aria-expanded={entityTypeOpen}
                aria-label={ts.objectFilterLabel}
                className="h-8 justify-between font-normal min-w-[160px]"
              >
                {isAll ? ts.allObjects : (selectedEntityLabel ?? st('sweep.settings.customFieldsExtra.selectEntityType'))}
                <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              className="w-[var(--radix-popover-trigger-width)] min-w-[var(--radix-popover-trigger-width)] p-0"
              align="start"
            >
              <Command>
                <CommandInput placeholder={st('sweep.settings.customFieldsExtra.searchEntityPlaceholder')} />
                <CommandList>
                  <CommandEmpty>{st('sweep.settings.customFieldsExtra.noEntityFound')}</CommandEmpty>
                  <CommandGroup>
                    <CommandItem
                      value="All"
                      onSelect={() => {
                        setSelectedEntityType(ALL_ENTITY);
                        setEntityTypeOpen(false);
                      }}
                      className="flex items-center justify-between"
                    >
                      <span className="flex items-center gap-1.5">
                        <LayoutGrid className="h-3.5 w-3.5" />
                        {ts.allObjects}
                      </span>
                      <Check className={cn('h-4 w-4', isAll ? 'opacity-100' : 'opacity-0')} />
                    </CommandItem>
                    {ENTITY_TYPES.map((et) => {
                      const Icon = et.icon;
                      const isCurrent = selectedEntityType === et.value;
                      return (
                        <CommandItem
                          key={et.value}
                          value={getEntityTypeLabel(ts, et.value)}
                          onSelect={() => {
                            setSelectedEntityType(et.value);
                            setEntityTypeOpen(false);
                          }}
                          className="flex items-center justify-between"
                        >
                          <span className="flex items-center gap-1.5">
                            <Icon className="h-3.5 w-3.5" />
                            {getEntityTypeLabel(ts, et.value)}
                          </span>
                          <Check
                            className={cn(
                              'h-4 w-4',
                              isCurrent ? 'opacity-100' : 'opacity-0',
                            )}
                          />
                        </CommandItem>
                      );
                    })}
                  </CommandGroup>
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ExpandingSearchInput value={searchQuery} onChange={setSearchQuery} placeholder={ts.filterPlaceholder} />

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-8">
                {ts.columns}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-[160px]">
              {table
                .getAllColumns()
                .filter((column) => column.getCanHide())
                .map((column) => {
                  const label = columnMenuLabels[column.id] ?? column.id;
                  const checked = column.getIsVisible();
                  return (
                    <DropdownMenuItem
                      key={column.id}
                      onSelect={(e) => {
                        e.preventDefault();
                        column.toggleVisibility(!checked);
                      }}
                      className="flex items-center justify-between pl-2 pr-2"
                    >
                      <span>{label}</span>
                      <Check className={cn('h-4 w-4', checked ? 'opacity-100' : 'opacity-0')} />
                    </DropdownMenuItem>
                  );
                })}
            </DropdownMenuContent>
          </DropdownMenu>
          {canChange && (
            <Button size="sm" className="h-8" onClick={handleOpenCreate}>
              <Plus className="h-4 w-4 mr-0.5" />
              {ts.addField}
            </Button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden border rounded-lg">
        <Table>
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id}>
                {headerGroup.headers.map((header) => (
                  <TableHead
                    key={header.id}
                    className={cn('text-[13.5px]', header.column.id === 'actions' && STICKY_MENU_COLUMN)}
                  >
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {renderBody()}
          </TableBody>
        </Table>
      </div>
      </div>

      <FieldDefinitionDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) setEditingField(null);
        }}
        entityType={editingField?.entityType ?? createEntityType}
        field={editingField}
        selectableEntity={isAll}
        onSubmit={(data) => {
          if (editingField?.id) {
            return handleUpdate(editingField.id, data);
          }
          return handleCreate({ ...data, entityType: data.entityType ?? createEntityType } as CreateCustomFieldData);
        }}
        isPending={isPending}
      />

      <ConfirmDialog
        open={deletingField !== null}
        onOpenChange={(open) => {
          if (!open) setDeletingField(null);
        }}
        title={ts.deleteDialog.title}
        description={
          deletingField
            ? ts.deleteDialog.description
                .replace('{name}', deletingField.name)
                .replace('{object}', objectLabel(deletingField.entityType))
            : ''
        }
        confirmLabel={t.common.actions.delete}
        variant="destructive"
        loading={deleteMutation.isPending}
        onConfirm={handleDelete}
      />
    </div>
  );
}
