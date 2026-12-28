import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useRowNavigate } from '@/hooks/use-row-navigate';
import { getLocale } from '@weldsuite/i18n';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { cn } from '@weldsuite/ui/lib/utils';
import { DeskWidgetListSkeleton } from '@/app/settings/apps/welddesk/skeletons';
import { ExpandingSearchInput } from '@/components/settings/expanding-search-input';
import { useDeskWidgets, useCreateDeskWidget, useDeleteDeskWidget } from '@/hooks/queries/use-desk-queries';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';

interface Widget {
  id: string;
  widgetId: string;
  widgetName: string;
  createdAt: string;
}

/**
 * Settings → Apps → WeldDesk → Chat widget: the workspace's widgets, as a
 * settings list (title, toolbar, framed table). A row opens its editor.
 */
export default function ChatWidgetPage() {
  const { t } = useI18n();
  const td = t.settings.welddesk;
  const tw = t.helpdesk.chatWidget;
  const { data, isLoading, isError, refetch } = useDeskWidgets();
  const createWidget = useCreateDeskWidget();
  const deleteWidget = useDeleteDeskWidget();
  const navigate = useRowNavigate();

  const [search, setSearch] = useState('');
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState<string | null>(null);
  const [newWidgetName, setNewWidgetName] = useState('');

  const widgets: Widget[] = useMemo(() =>
    (data?.data ?? []).map((w) => ({
      id: w.widgetId || '',
      widgetId: w.widgetId || '',
      widgetName: w.widgetName || tw.unnamedWidget,
      createdAt: w.createdAt ? String(w.createdAt) : '',
    })),
    [data, tw.unnamedWidget],
  );

  const query = search.trim().toLowerCase();
  const rows = query
    ? widgets.filter((w) => w.widgetName.toLowerCase().includes(query) || w.widgetId.toLowerCase().includes(query))
    : widgets;

  const openWidget = (widget: Widget) =>
    navigate({ to: '/settings/apps/welddesk/chat-widget/$widgetId', params: { widgetId: widget.widgetId } });

  const handleCreate = async () => {
    try {
      const result = await createWidget.mutateAsync({ widgetName: newWidgetName || tw.newWidget });
      if (result.data?.widgetId) {
        setShowCreateDialog(false);
        setNewWidgetName('');
        toast.success(tw.widgetCreated);
        navigate({ to: '/settings/apps/welddesk/chat-widget/$widgetId', params: { widgetId: result.data.widgetId } });
      }
    } catch {
      toast.error(tw.failedToCreateWidget);
    }
  };

  const handleDelete = async (widgetId: string) => {
    try {
      await deleteWidget.mutateAsync(widgetId);
      setShowDeleteDialog(null);
      toast.success(tw.widgetDeleted);
    } catch {
      toast.error(tw.failedToDeleteWidget);
    }
  };

  const columns: ListTableColumn<Widget>[] = [
    {
      id: 'name',
      header: tw.name,
      width: 'min-w-[160px] flex-1',
      cell: (widget) => <span className="block truncate text-sm font-medium">{widget.widgetName}</span>,
    },
    {
      id: 'widgetId',
      header: tw.widgetId,
      width: 'w-[200px]',
      cell: (widget) => (
        <code className="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">{widget.widgetId}</code>
      ),
    },
    {
      id: 'created',
      header: tw.created,
      width: 'w-[100px]',
      cell: (widget) => (
        <span className={cn('whitespace-nowrap text-sm tabular-nums', !widget.createdAt && 'text-muted-foreground')}>
          {widget.createdAt ? new Date(widget.createdAt).toLocaleDateString(getIntlLocale(getLocale())) : '—'}
        </span>
      ),
    },
  ];

  // The last widget can be deleted too; the list then shows its empty line.
  const actions: ListTableAction<Widget>[] = [
    {
      id: 'delete',
      label: tw.delete,
      icon: Trash2,
      variant: 'destructive',
      onClick: (widget) => setShowDeleteDialog(widget.widgetId),
    },
  ];

  if (isLoading) return <DeskWidgetListSkeleton />;
  if (isError && !data) return <ErrorState onRetry={() => void refetch()} />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{td.chatWidgetTitle}</h1>
        <p className="text-muted-foreground">{td.chatWidgetDescription}</p>
      </div>

      <div className="space-y-3">
        {/* Toolbar right above the list, as on the other settings lists. */}
        <div className="flex items-center justify-end gap-2">
          <ExpandingSearchInput value={search} onChange={setSearch} placeholder={tw.searchWidgets} />
          <Button size="sm" onClick={() => setShowCreateDialog(true)}>
            <Plus />
            {tw.newWidget}
          </Button>
        </div>
        <ListTable
          columns={columns}
          data={rows}
          // Framed like the other settings lists, and kept as a table (frame and
          // column headers) with one line inside when there is nothing to list.
          className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
          rowKey={(widget) => widget.id}
          onRowClick={openWidget}
          rowLabel={(widget) => widget.widgetName}
          actions={actions}
          emptyMessage={<span className="text-sm">{query ? tw.noWidgetsMatch : tw.noWidgetsYet}</span>}
          headerWhenEmpty
        />
      </div>

      <Dialog open={showCreateDialog} onOpenChange={setShowCreateDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tw.createWidget}</DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <Label htmlFor="widget-name">{tw.widgetName}</Label>
            <Input
              id="widget-name"
              placeholder={tw.widgetNamePlaceholder}
              value={newWidgetName}
              onChange={(e) => setNewWidgetName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
              className="mt-1.5"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCreateDialog(false)}>{tw.cancel}</Button>
            <Button onClick={handleCreate} disabled={createWidget.isPending}>
              {createWidget.isPending ? tw.creating : tw.createWidget}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!showDeleteDialog}
        onOpenChange={(next) => !next && setShowDeleteDialog(null)}
        title={tw.deleteWidget}
        description={tw.deleteWidgetConfirm}
        confirmLabel={tw.delete}
        cancelLabel={tw.cancel}
        variant="destructive"
        loading={deleteWidget.isPending}
        onConfirm={() => (showDeleteDialog ? handleDelete(showDeleteDialog) : undefined)}
      />
    </div>
  );
}
