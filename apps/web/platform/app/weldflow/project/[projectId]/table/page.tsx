import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { formatMediumDateNow } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { Trash2, EllipsisVertical, Pencil, Table2, Copy } from 'lucide-react';
import { isToday, isYesterday, isThisWeek, isThisMonth, subMonths, isAfter } from 'date-fns';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { EntityList, EmptyStateIllustration, type HeaderColumn, type FilterConfig, type GroupConfig } from '@/components/entity-list';
import { useParams, useRouter } from '@/lib/router';
import { useProjectPermissions } from '@/app/weldflow/contexts/project-permission-context';
import { tablesApi } from '@/app/weldflow/lib/api-client';
import { useAppApi } from '@/lib/api/use-app-api';
import type { SheetSummary } from '@weldsuite/app-api-client/schemas/sheets';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { toast } from 'sonner';
import { FlowProjectListSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

interface TableItem {
  /** The drive file (what the editor's URL names). */
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  /** The WeldSheets spreadsheet; null for a sheet of the old grid not opened since (an .xlsx file). */
  weldsheetId: string | null;
}

function itemOf(sheet: SheetSummary): TableItem {
  return { id: sheet.fileId, name: sheet.name, createdAt: sheet.createdAt, updatedAt: sheet.updatedAt, weldsheetId: sheet.id };
}

function formatDate(date: string) {
  return formatMediumDateNow(date);
}

export default function ProjectTablePage() {
  const params = useParams();
  const router = useRouter();
  const projectId = params.projectId as string;
  const { canWrite } = useProjectPermissions();
  const { t } = useI18n();
  const sheets = useAppApi().sheets;

  const [items, setItems] = useState<TableItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Each workbook has its own dedicated route — `/.../table/[fileId]` —
  // so opening a sheet is just a navigation. This makes refresh, deep links,
  // and back/forward work naturally, and isolates the editor's auto-save
  // lifecycle from the list view.
  const openTable = useCallback(
    (id: string) => {
      router.push(`/weldflow/project/${projectId}/table/${id}`);
    },
    [router, projectId],
  );

  // Create dialog
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [newTableName, setNewTableName] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const createInputRef = useRef<HTMLInputElement>(null);

  // Rename dialog
  const [renameDialogOpen, setRenameDialogOpen] = useState(false);
  const [renameTableId, setRenameTableId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [isRenaming, setIsRenaming] = useState(false);
  const renameInputRef = useRef<HTMLInputElement>(null);

  const loadTables = useCallback(async () => {
    setIsLoading(true);
    const result = await tablesApi.listTables(projectId);
    if (result.success && result.data) {
      setItems(result.data);
    }
    setIsLoading(false);
  }, [projectId]);

  useEffect(() => {
    void loadTables();
  }, [loadTables]);

  const filterConfigs: FilterConfig[] = useMemo(() => [], []);

  const groupConfigs: GroupConfig<TableItem>[] = useMemo(() => {
    const now = new Date();
    const oneMonthAgo = subMonths(now, 1);
    const threeMonthsAgo = subMonths(now, 3);

    return [
      { id: 'today', label: t.projects.table.groupToday, filter: (d) => isToday(new Date(d.updatedAt)), sortOrder: 0 },
      { id: 'yesterday', label: t.projects.table.groupYesterday, filter: (d) => isYesterday(new Date(d.updatedAt)), sortOrder: 1 },
      {
        id: 'this-week', label: t.projects.table.groupThisWeek, sortOrder: 2,
        filter: (d) => { const date = new Date(d.updatedAt); return isThisWeek(date, { weekStartsOn: 1 }) && !isToday(date) && !isYesterday(date); },
      },
      {
        id: 'this-month', label: t.projects.table.groupThisMonth, sortOrder: 3,
        filter: (d) => { const date = new Date(d.updatedAt); return isThisMonth(date) && !isThisWeek(date, { weekStartsOn: 1 }); },
      },
      {
        id: 'last-month', label: t.projects.table.groupLastMonth, sortOrder: 4,
        filter: (d) => { const date = new Date(d.updatedAt); return !isThisMonth(date) && isAfter(date, oneMonthAgo); },
      },
      {
        id: 'last-3-months', label: t.projects.table.groupLast3Months, sortOrder: 5,
        filter: (d) => { const date = new Date(d.updatedAt); return !isAfter(date, oneMonthAgo) && isAfter(date, threeMonthsAgo); },
      },
      { id: 'older', label: t.projects.table.groupOlder, filter: (d) => !isAfter(new Date(d.updatedAt), threeMonthsAgo), sortOrder: 6 },
    ];
  }, [t]);

  const applyFilters = useCallback((items: TableItem[]) => {
    return items;
  }, []);

  const headerColumns: HeaderColumn[] = useMemo(() => [
    { id: 'name', header: t.projects.table.headerName, width: 'flex-1 min-w-[300px]' },
    { id: 'updated', header: t.projects.table.headerLastUpdated, width: 'w-[140px]' },
    { id: 'created', header: t.projects.table.headerCreated, width: 'w-[140px]' },
  ], [t]);

  // Deleting has no undo, so the menu only sets the target; the confirm dialog deletes.
  const [deleteTarget, setDeleteTarget] = useState<TableItem | null>(null);

  // A copy is made in WeldSheets: an old .xlsx sheet becomes a spreadsheet first (as opening it would).
  const handleDuplicateTable = useCallback(async (item: TableItem) => {
    try {
      const sourceId = item.weldsheetId ?? (await sheets.convertProjectSheet({ fileId: item.id, firstTabName: t.weldsheets.home.firstTab })).data.id;
      const { data } = await sheets.create({ name: t.projects.table.tableCopyName.replace('{name}', item.name), projectId, copyFromSheetId: sourceId });
      setItems(prev => [itemOf(data), ...prev.map(it => (it.id === item.id ? { ...it, weldsheetId: sourceId } : it))]);
      toast.success(t.projects.table.tableDuplicated);
    } catch {
      toast.error(t.projects.table.failedToDuplicateTable);
    }
  }, [projectId, sheets, t.projects.table.tableCopyName, t.projects.table.tableDuplicated, t.projects.table.failedToDuplicateTable, t.weldsheets.home.firstTab]);

  const deleteSheet = useCallback(async (item: TableItem): Promise<boolean> => {
    if (!item.weldsheetId) return (await tablesApi.deleteTable(projectId, item.id)).success;
    try {
      await sheets.remove(item.weldsheetId);
      return true;
    } catch {
      return false;
    }
  }, [projectId, sheets]);

  const handleDeleteTable = useCallback(async (item: TableItem) => {
    const deleted = await deleteSheet(item);
    setDeleteTarget(null);
    if (deleted) {
      setItems(prev => prev.filter(it => it.id !== item.id));
      toast.success(t.projects.table.tableDeleted);
    } else {
      toast.error(t.projects.table.failedToDeleteTable);
    }
  }, [deleteSheet, t.projects.table.failedToDeleteTable, t.projects.table.tableDeleted]);

  const openRenameDialog = useCallback((item: TableItem) => {
    setRenameTableId(item.id);
    setRenameValue(item.name);
    setRenameDialogOpen(true);
    setTimeout(() => renameInputRef.current?.focus(), 0);
  }, []);

  const renameSheet = useCallback(async (item: TableItem, name: string): Promise<boolean> => {
    if (!item.weldsheetId) return (await tablesApi.updateTable(projectId, item.id, { name })).success;
    try {
      await sheets.update(item.weldsheetId, { name });
      return true;
    } catch {
      return false;
    }
  }, [projectId, sheets]);

  const handleRenameTable = useCallback(async () => {
    const item = items.find(it => it.id === renameTableId);
    if (!item || !renameValue.trim()) return;
    setIsRenaming(true);
    const renamed = await renameSheet(item, renameValue.trim());
    setIsRenaming(false);
    if (renamed) {
      setItems(prev => prev.map(t => t.id === renameTableId ? { ...t, name: renameValue.trim() } : t));
      setRenameDialogOpen(false);
      toast.success(t.projects.table.tableRenamed);
    } else {
      toast.error(t.projects.table.failedToRenameTable);
    }
  }, [items, renameSheet, renameTableId, renameValue, t.projects.table.failedToRenameTable, t.projects.table.tableRenamed]);

  const renderRow = useCallback((item: TableItem) => {
    return (
      <div
        key={item.id}
        className="relative flex items-center gap-4 px-4 py-3 hover:bg-gray-50 dark:hover:bg-secondary/50 cursor-pointer border-b border-gray-200/70 dark:border-border group"
      >
        <button
          type="button"
          className="flex-1 min-w-[300px] flex items-center gap-2 text-left outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-primary/50"
          onClick={() => openTable(item.id)}
        >
          <Table2 className="h-4 w-4 text-muted-foreground shrink-0" />
          <span className="block text-sm font-medium text-gray-900 dark:text-foreground truncate">
            {item.name || t.projects.table.untitled}
          </span>
        </button>

        <div className="w-[140px]">
          <span className="text-sm tabular-nums">{formatDate(item.updatedAt)}</span>
        </div>

        <div className="w-[140px]">
          <span className="text-sm tabular-nums">{formatDate(item.createdAt)}</span>
        </div>

        <div className="relative z-10 w-[40px] flex justify-end">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 w-7 p-0 opacity-0 group-hover:opacity-100 data-[state=open]:opacity-100 text-gray-400 hover:text-gray-600"
              >
                <EllipsisVertical className="h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => openRenameDialog(item)}>
                <Pencil className="h-4 w-4 mr-0.5" />
                {t.projects.table.renameTable}
              </DropdownMenuItem>
              {canWrite && (
                <DropdownMenuItem onClick={() => handleDuplicateTable(item)}>
                  <Copy className="h-4 w-4 mr-0.5" />
                  {t.projects.table.duplicateTable}
                </DropdownMenuItem>
              )}
              {canWrite && (
                <DropdownMenuItem
                  onClick={() => setDeleteTarget(item)}
                  className="text-destructive focus:text-destructive focus:bg-destructive/10"
                >
                  <Trash2 className="h-4 w-4 mr-0.5 text-destructive" />
                  {t.projects.table.deleteTable}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    );
  }, [canWrite, handleDuplicateTable, openRenameDialog, openTable, t]);

  const openCreateDialog = () => {
    setNewTableName('');
    setCreateDialogOpen(true);
    setTimeout(() => createInputRef.current?.focus(), 0);
  };

  const handleCreateTable = async () => {
    const name = newTableName.trim() || t.projects.table.untitled;
    setIsCreating(true);
    try {
      const { data } = await sheets.create({ name, projectId, firstTabName: t.weldsheets.home.firstTab });
      setCreateDialogOpen(false);
      openTable(data.fileId);
    } catch {
      toast.error(t.projects.table.failedToCreateTable);
    } finally {
      setIsCreating(false);
    }
  };

  // List view
  if (isLoading) return <FlowProjectListSkeleton />;

  return (
    <>
      <EntityList<TableItem>
        items={items}
        isLoading={false}
        error={null}
        headerColumns={headerColumns}
        filters={filterConfigs}
        groups={groupConfigs}
        maxFilters={3}
        applyFilters={applyFilters}
        renderRow={renderRow}
        searchPlaceholder={t.projects.table.searchPlaceholder}
        searchFields={['name']}
        topBarClassName="pt-2 pb-2"
        emptyStateClassName="min-h-[calc(100dvh-350px)]"
        createButton={canWrite ? {
          label: t.projects.table.newTableBtn,
          onClick: openCreateDialog,
        } : undefined}
        emptyState={{
          icon: (
            <EmptyStateIllustration width={260} height={170}>
              <svg width="150" height="120" viewBox="0 0 150 120" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ marginLeft: 3 }}>
                <rect x="10" y="14" width="130" height="92" rx="6" className="fill-white dark:fill-white/[0.03]" />
                <rect x="10" y="14" width="130" height="92" rx="6" className="stroke-gray-200 dark:stroke-white/15" strokeWidth="1" />
                {/* Row dividers */}
                <line x1="10" y1="34" x2="140" y2="34" className="stroke-gray-200 dark:stroke-white/10" strokeWidth="1" />
                <line x1="10" y1="52" x2="140" y2="52" className="stroke-gray-200 dark:stroke-white/10" strokeWidth="1" opacity="0.6" />
                <line x1="10" y1="70" x2="140" y2="70" className="stroke-gray-200 dark:stroke-white/10" strokeWidth="1" opacity="0.5" />
                <line x1="10" y1="88" x2="140" y2="88" className="stroke-gray-200 dark:stroke-white/10" strokeWidth="1" opacity="0.4" />
                {/* Column dividers */}
                <line x1="55" y1="14" x2="55" y2="106" className="stroke-gray-200 dark:stroke-white/10" strokeWidth="1" opacity="0.5" />
                <line x1="100" y1="14" x2="100" y2="106" className="stroke-gray-200 dark:stroke-white/10" strokeWidth="1" opacity="0.3" />
                {/* Header cells */}
                <rect x="18" y="20" width="28" height="8" rx="2" className="fill-gray-200 dark:fill-white/10" opacity="0.8" />
                <rect x="63" y="20" width="22" height="8" rx="2" className="fill-gray-200 dark:fill-white/10" opacity="0.6" />
                <rect x="108" y="20" width="18" height="8" rx="2" className="fill-gray-200 dark:fill-white/10" opacity="0.4" />
              </svg>
            </EmptyStateIllustration>
          ),
          title: t.projects.table.noTablesTitle,
          description: t.projects.table.noTablesDesc,
          action: canWrite ? {
            label: t.projects.table.newTableBtn,
            onClick: openCreateDialog,
          } : undefined,
        }}
        noResultsState={{
          title: t.projects.table.noTablesTitle,
          description: t.projects.table.noResultsDesc,
        }}
      />

      {/* Create dialog */}
      <Dialog open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>{t.projects.table.createDialogTitle}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="table-name">{t.projects.table.nameLabel}</Label>
              <Input
                id="table-name"
                ref={createInputRef}
                placeholder={t.projects.table.namePlaceholder}
                value={newTableName}
                onChange={(e) => setNewTableName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isCreating) {
                    void handleCreateTable();
                  }
                }}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateDialogOpen(false)}>
              {t.projects.table.cancelBtn}
            </Button>
            <Button onClick={handleCreateTable} disabled={isCreating}>
              {isCreating ? t.projects.table.creatingBtn : t.projects.table.createBtn}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}
        title={t.projects.table.deleteTableConfirmTitle}
        description={t.projects.table.deleteTableConfirmDesc.replace('{name}', deleteTarget?.name ?? '')}
        confirmLabel={t.projects.table.deleteTable}
        cancelLabel={t.projects.table.cancelBtn}
        variant="destructive"
        onConfirm={() => (deleteTarget ? handleDeleteTable(deleteTarget) : undefined)}
      />

      {/* Rename dialog */}
      <Dialog open={renameDialogOpen} onOpenChange={setRenameDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.projects.table.renameDialogTitle}</DialogTitle>
            <DialogDescription>
              {t.projects.table.renameDialogDesc}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="rename-table">{t.projects.table.nameLabel}</Label>
              <Input
                id="rename-table"
                ref={renameInputRef}
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isRenaming) {
                    void handleRenameTable();
                  }
                }}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameDialogOpen(false)}>
              {t.projects.table.cancelBtn}
            </Button>
            <Button onClick={handleRenameTable} disabled={isRenaming}>
              {isRenaming ? t.projects.table.savingBtn : t.projects.table.saveBtn}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
