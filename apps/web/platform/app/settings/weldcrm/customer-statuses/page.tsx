import { useState } from 'react';
import {
  DndContext,
  DragEndEvent,
  PointerSensor,
  useSensor,
  useSensors,
  closestCenter,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { Plus, Lock } from 'lucide-react';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Button } from '@weldsuite/ui/components/button';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { usePermissions } from '@weldsuite/permissions/react';
import { useTranslations } from '@weldsuite/i18n/client';
import { useI18n } from '@/lib/i18n/provider';
import { getTranslations } from '@/lib/i18n';
import { isBuiltInStatus, statusLabel } from '@/lib/crm/crm-labels';
import {
  useCustomerStatusesQuery,
  useCreateCustomerStatusMutation,
  useUpdateCustomerStatusMutation,
  useDeleteCustomerStatusMutation,
  useReorderCustomerStatusesMutation,
} from '@/hooks/queries/use-weldcrm-customer-statuses';
import type { CustomerStatus, CreateCustomerStatusInput } from '@weldsuite/core-api-client/schemas/customer-statuses';
import { StatusRow } from './status-row';
import { StatusFormDialog, isSlugConflict } from './status-form-dialog';

const TH_CLASS =
  'h-[42px] px-3 text-left font-medium text-[13.5px] text-foreground bg-white dark:bg-background';

export default function CustomerStatusesPage() {
  const { t } = useI18n();
  const tr = useTranslations();
  const ts = t.crm.settings.customerStatuses;
  const settingsT = getTranslations('settings');
  const { can } = usePermissions();
  const canManage = can('settings:manage');

  const { data, isLoading, isError, refetch } = useCustomerStatusesQuery();
  const createMutation = useCreateCustomerStatusMutation();
  const updateMutation = useUpdateCustomerStatusMutation();
  const deleteMutation = useDeleteCustomerStatusMutation();
  const reorderMutation = useReorderCustomerStatusesMutation();

  const [formOpen, setFormOpen] = useState(false);
  const [editingStatus, setEditingStatus] = useState<CustomerStatus | undefined>(undefined);
  const [deletingStatus, setDeletingStatus] = useState<CustomerStatus | undefined>(undefined);

  // Every status, the built-in ones included, in the workspace's order: the
  // first is what a new company gets.
  const statuses = [...(data?.data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = statuses.findIndex((s) => s.id === active.id);
    const newIndex = statuses.findIndex((s) => s.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    const reordered = arrayMove(statuses, oldIndex, newIndex);
    reorderMutation.mutate(reordered.map((s) => s.id));
  }

  // A slug conflict (409: already used by another status) is re-thrown so the
  // dialog shows the reason on the Slug field; any other failure is a toast.
  async function handleFormSubmit(values: CreateCustomerStatusInput) {
    if (editingStatus) {
      // An unchanged name isn't sent: a built-in status keeps showing in each
      // reader's language until someone really renames it.
      const { name, ...rest } = values;
      const patch = name === statusLabel(editingStatus, tr) ? rest : values;
      try {
        await updateMutation.mutateAsync({ id: editingStatus.id, data: patch });
        toast.success(ts.messages.updated);
        setFormOpen(false);
        setEditingStatus(undefined);
      } catch (err) {
        if (isSlugConflict(err)) throw err;
        toast.error(ts.messages.updateError);
      }
      return;
    }
    try {
      await createMutation.mutateAsync(values);
      toast.success(ts.messages.created);
      setFormOpen(false);
    } catch (err) {
      if (isSlugConflict(err)) throw err;
      toast.error(ts.messages.createError);
    }
  }

  function handleEdit(status: CustomerStatus) {
    setEditingStatus(status);
    setFormOpen(true);
  }

  function handleDeleteConfirm() {
    if (!deletingStatus) return;
    deleteMutation.mutate(deletingStatus.id, {
      onSuccess: () => {
        toast.success(ts.messages.deleted);
        setDeletingStatus(undefined);
      },
      onError: () => toast.error(ts.messages.deleteError),
    });
  }

  const isPending = createMutation.isPending || updateMutation.isPending;

  if (!canManage) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <Lock className="h-8 w-8 text-muted-foreground mb-3" />
        <p className="text-sm text-muted-foreground">{ts.noAccess}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* The tab above already names the page: only what it is for, and the button. */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground">{ts.subtitle}</p>
        <Button
          size="sm"
          onClick={() => {
            setEditingStatus(undefined);
            setFormOpen(true);
          }}
        >
          <Plus />
          {ts.addStatus}
        </Button>
      </div>

      {isLoading && <div className="text-sm text-muted-foreground">{ts.loading}</div>}
      {isError && !data && <ErrorState onRetry={() => void refetch()} />}
      {data && (
        // DndContext/SortableContext wrap the whole <table> rather than
        // sitting between <thead> and <tbody>. @dnd-kit renders hidden
        // accessibility nodes (a <div> live region) at the context's
        // location; placing the context as a direct child of <table> made
        // that <div> an invalid child of <table> (React 19 hydration error).
        // Wrapping the table keeps those nodes as siblings of <table>.
        <div className="border rounded-md overflow-hidden bg-white dark:bg-background">
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={statuses.map((s) => s.id)}
              strategy={verticalListSortingStrategy}
            >
              <table className="w-full bg-white dark:bg-background text-sm">
                <thead className="bg-white dark:bg-background">
                  <tr className="border-b bg-white dark:bg-background">
                    <th className={TH_CLASS}>{settingsT.weldcrm.customerStatuses.nameColumn}</th>
                    <th className={TH_CLASS}>{settingsT.weldcrm.customerStatuses.slugColumn}</th>
                    <th className={cn(TH_CLASS, 'w-[120px]')}>{settingsT.weldcrm.customerStatuses.typeColumn}</th>
                    <th className={cn(TH_CLASS, 'w-[60px] text-right')} />
                  </tr>
                </thead>
                <tbody className="bg-white dark:bg-background">
                  {statuses.map((status, idx) => (
                    <StatusRow
                      key={status.id}
                      status={status}
                      label={statusLabel(status, tr)}
                      builtIn={isBuiltInStatus(status.slug)}
                      isLast={idx === statuses.length - 1}
                      onEdit={handleEdit}
                      onDelete={setDeletingStatus}
                    />
                  ))}
                  {statuses.length === 0 && (
                    <tr>
                      <td colSpan={4} className="h-[42px] px-3 align-middle text-sm text-muted-foreground">
                        {ts.emptyState}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </SortableContext>
          </DndContext>
        </div>
      )}

      {/* Add / Edit dialog */}
      <StatusFormDialog
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) setEditingStatus(undefined);
        }}
        status={editingStatus}
        onSubmit={handleFormSubmit}
        isPending={isPending}
      />

      {/* Delete confirmation dialog */}
      <Dialog open={!!deletingStatus} onOpenChange={(open) => !open && setDeletingStatus(undefined)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{ts.deleteDialog.title}</DialogTitle>
            <DialogDescription>
              {ts.deleteDialog.description.replace('{name}', deletingStatus ? statusLabel(deletingStatus, tr) : '')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDeletingStatus(undefined)}
              className="shadow-none"
            >
              {ts.deleteDialog.cancel}
            </Button>
            <Button
              variant="destructive"
              onClick={handleDeleteConfirm}
              disabled={deleteMutation.isPending}
            >
              {ts.deleteDialog.confirm}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
