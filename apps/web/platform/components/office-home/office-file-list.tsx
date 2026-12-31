import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { EllipsisVertical, FolderInput, Pencil, Trash2, type LucideIcon } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { PromptDialog } from '@weldsuite/ui/components/prompt-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { EntityList, type ActiveFilter, type FilterConfig, type GroupConfig, type HeaderColumn } from '@/components/entity-list';
import { RowOverlayButton } from '@/components/shared/row-overlay-button';
import { toCalendarDay } from '@/lib/calendar-day';
import { formatMediumDateNow } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';

/** What the list needs of a document or a spreadsheet. */
export interface OfficeFile {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** The caller may rename and delete it. */
  canEdit: boolean;
  /** The caller's role on it; missing for one kept in the browser (the preview). */
  role?: 'owner' | 'editor' | 'viewer';
}

/** Whether a file passes one filter; one without a value yet lets everything through. */
function passes(file: OfficeFile, { field, operator, value }: ActiveFilter): boolean {
  if (!value) return true;
  if (field === 'owner') return (file.role === 'owner') === (value === 'me');
  const day = toCalendarDay(new Date(field === 'created' ? file.createdAt : file.updatedAt));
  if (operator === 'before') return day < value;
  if (operator === 'after') return day > value;
  return day === value;
}

/** The files that pass every filter. */
export function applyFilters<T extends OfficeFile>(files: T[], filters: ActiveFilter[]): T[] {
  return files.filter((file) => filters.every((filter) => passes(file, filter)));
}

/** What the row menu does to a file by itself. */
export type OfficeFileAction = 'rename' | 'move' | 'delete';

/** A row menu item of the app's own. */
export interface OfficeFileMenuItem {
  key: string;
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
}

/** A column of the app's own, between the name and the dates. */
export interface OfficeFileColumn<T> {
  id: string;
  header: string;
  /** Its width, and where it is left out. */
  width: string;
  cell: (file: T) => ReactNode;
}

/** The list's texts: the module's `home` strings fit as they are. */
export interface OfficeFileListLabels {
  untitled: string;
  columns: { name: string; updated: string; created: string };
  rename: string;
  renamePrompt: string;
  /** The row menu button's name, with `{name}`. */
  moreActions: string;
  delete: string;
  deleteTitle: string;
  deleteDescription: string;
  deletePermanently: string;
  search: string;
  noResultsTitle: string;
  noResultsDescription: string;
  emptyTitle: string;
  emptyDescription: string;
}

export interface OfficeFileListProps<T extends OfficeFile> {
  files: T[];
  labels: OfficeFileListLabels;
  /** The create button's label ("New document"); with `onCreate`. */
  createLabel?: string;
  /** The empty state's picture. */
  illustration: ReactNode;
  onOpen: (file: T) => void;
  /** A picture before the name, for a list with more than one kind of file. */
  icon?: (file: T) => ReactNode;
  onRename?: (file: T, name: string) => void;
  /** Opens the choice of a WeldDrive folder to move it to. */
  onMove?: (file: T) => void;
  onDelete?: (file: T) => void;
  /** Refuses one of these for a file the caller may edit. */
  allows?: (file: T, action: OfficeFileAction) => boolean;
  /** The app's own menu items, after renaming and moving. */
  menuItems?: (file: T) => OfficeFileMenuItem[];
  columns?: OfficeFileColumn<T>[];
  groups?: GroupConfig<T>[];
  /** Toolbar button and empty-state action. */
  onCreate?: () => void;
  /** Shown next to the search box. */
  notice?: ReactNode;
  emptyStateClassName?: string;
  deletePermanently?: boolean;
}

/**
 * WeldDocs' documents, WeldSheets' spreadsheets, WeldBoard's boards and
 * WeldSlides' decks as the standard list: toolbar, column header, one row per
 * file with its menu.
 */
export function OfficeFileList<T extends OfficeFile>({
  files,
  labels,
  createLabel,
  illustration,
  icon,
  onOpen,
  onRename,
  onMove,
  onDelete,
  allows,
  menuItems,
  columns,
  groups,
  onCreate,
  notice,
  emptyStateClassName,
  deletePermanently,
}: Readonly<OfficeFileListProps<T>>) {
  const { t, format } = useI18n();
  const [deleting, setDeleting] = useState<T | null>(null);
  const [renaming, setRenaming] = useState<T | null>(null);

  const headerColumns: HeaderColumn[] = useMemo(
    () => [
      { id: 'name', header: labels.columns.name, width: 'flex-1 min-w-0' },
      ...(columns ?? []).map(({ id, header, width }) => ({ id, header, width })),
      { id: 'updated', header: labels.columns.updated, width: 'w-[140px] shrink-0 max-sm:w-auto' },
      { id: 'created', header: labels.columns.created, width: 'w-[140px] shrink-0 max-sm:hidden @max-[640px]:hidden' },
    ],
    [labels, columns],
  );

  // The owner only tells files apart in a list with both your own and other people's.
  const mixedOwners = files.some((f) => f.role === 'owner') && files.some((f) => f.role && f.role !== 'owner');
  const filters: FilterConfig[] = useMemo(() => {
    const own = t.common.officeFiles;
    return [
      ...(mixedOwners
        ? [{ field: 'owner', label: own.owner, operators: ['is'], options: [{ value: 'me', label: own.ownerMe }, { value: 'others', label: own.ownerOthers }] }]
        : []),
      { field: 'updated', label: labels.columns.updated, filterType: 'date' as const, options: [] },
      { field: 'created', label: labels.columns.created, filterType: 'date' as const, options: [] },
    ];
  }, [labels, mixedOwners, t]);

  const renderRow = useCallback(
    (file: T) => {
      const name = file.name || labels.untitled;
      const may = (action: OfficeFileAction) => file.canEdit && (allows?.(file, action) ?? true);
      const canRename = !!onRename && may('rename');
      const canMove = !!onMove && may('move');
      const canDelete = !!onDelete && may('delete');
      const own = menuItems?.(file) ?? [];
      return (
        <div
          key={file.id}
          className="group relative flex cursor-pointer items-center gap-4 border-b border-gray-200/70 px-4 py-3 hover:bg-gray-50 dark:border-border dark:hover:bg-secondary/50"
        >
          <RowOverlayButton label={name} onClick={() => onOpen(file)} />
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {icon && <span className="shrink-0 text-muted-foreground [&_svg]:size-4">{icon(file)}</span>}
            <p className="truncate text-sm font-medium text-gray-900 dark:text-foreground">{name}</p>
          </div>
          {columns?.map((column) => (
            <div key={column.id} className={`${column.width} truncate text-sm text-muted-foreground`}>
              {column.cell(file)}
            </div>
          ))}
          {/* On a phone only the last change shows, on one line; the menu then stays visible (no hover on touch). */}
          <div className="w-[140px] shrink-0 text-sm whitespace-nowrap tabular-nums max-sm:w-auto">{formatMediumDateNow(file.updatedAt)}</div>
          {/* Left out when the list itself is narrow (a small window, or a panel beside it), so the menu stays in view. */}
          <div className="w-[140px] shrink-0 text-sm whitespace-nowrap tabular-nums max-sm:hidden @max-[640px]:hidden">{formatMediumDateNow(file.createdAt)}</div>
          {/* h-7 holds the task row's 53px height on rows without a menu too. */}
          <div className="relative z-[1] flex h-7 w-[40px] items-center justify-end">
            {(canRename || canMove || canDelete || own.length > 0) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={format(labels.moreActions, { name })}
                    className="h-7 w-7 p-0 text-gray-400 opacity-0 hover:text-gray-600 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100"
                  >
                    <EllipsisVertical className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {canRename && (
                    <DropdownMenuItem onSelect={() => setRenaming(file)}>
                      <Pencil className="mr-0.5 h-4 w-4" />
                      {labels.rename}
                    </DropdownMenuItem>
                  )}
                  {canMove && (
                    <DropdownMenuItem onSelect={() => onMove(file)}>
                      <FolderInput className="mr-0.5 h-4 w-4" />
                      {t.welddrive.page.actions.moveToFolder}
                    </DropdownMenuItem>
                  )}
                  {own.map(({ key, label, icon: Icon, onSelect }) => (
                    <DropdownMenuItem key={key} onSelect={onSelect}>
                      <Icon className="mr-0.5 h-4 w-4" />
                      {label}
                    </DropdownMenuItem>
                  ))}
                  {canDelete && (
                    <DropdownMenuItem onSelect={() => setDeleting(file)} className="text-destructive focus:bg-destructive/10 focus:text-destructive">
                      <Trash2 className="mr-0.5 h-4 w-4 text-destructive" />
                      {labels.delete}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
      );
    },
    [labels, icon, onOpen, onRename, onMove, onDelete, allows, menuItems, columns, format, t],
  );

  return (
    // The columns go by the list's own width, which panels beside it take from.
    <div className="@container">
      <EntityList<T>
        items={files}
        isLoading={false}
        error={null}
        headerColumns={headerColumns}
        filters={filters}
        applyFilters={applyFilters}
        groups={groups}
        renderRow={renderRow}
        searchPlaceholder={labels.search}
        searchFields={['name']}
        topBarClassName="pt-2 pb-2"
        leftActionButtons={notice}
        emptyStateClassName={emptyStateClassName}
        createButton={onCreate && createLabel ? { label: createLabel, onClick: onCreate } : undefined}
        emptyState={{
          icon: illustration,
          title: labels.emptyTitle,
          description: labels.emptyDescription,
          action: onCreate && createLabel ? { label: createLabel, onClick: onCreate } : undefined,
        }}
        noResultsState={{ title: labels.noResultsTitle, description: labels.noResultsDescription, clearLabel: t.common.actions.clearSearch }}
      />
      <PromptDialog
        open={!!renaming}
        onOpenChange={(o) => !o && setRenaming(null)}
        title={labels.rename}
        label={labels.renamePrompt}
        defaultValue={renaming?.name ?? ''}
        onConfirm={(name) => {
          if (renaming && name !== renaming.name) onRename?.(renaming, name);
        }}
      />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={labels.deleteTitle}
        description={format(deletePermanently ? labels.deletePermanently : labels.deleteDescription, { name: deleting?.name ?? '' })}
        confirmLabel={labels.delete}
        variant="destructive"
        onConfirm={() => {
          if (deleting) onDelete?.(deleting);
          setDeleting(null);
        }}
      />
    </div>
  );
}
