import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useState } from 'react';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { Button } from '@weldsuite/ui/components/button';
import { Switch } from '@weldsuite/ui/components/switch';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import {
  Plus,
  Pencil,
  Trash2,
  ArrowLeft,
  Bug,
  HelpCircle,
  FileText,
  Settings,
  MessageSquare,
  Shield,
  Zap,
  Star,
  AlertTriangle,
  Package,
  CreditCard,
  RotateCcw,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { Link } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import {
  useTicketTypes,
  useCreateTicketType,
  useUpdateTicketType,
  useDeleteTicketType,
  type TicketTypeConfig,
} from '@/hooks/queries/use-helpdesk-queries';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { TicketTypeEditor } from './ticket-type-editor';
import { SettingsTabListSkeleton } from '@/app/settings/apps/skeletons';

const ICON_MAP: Record<string, LucideIcon> = {
  bug: Bug,
  'help-circle': HelpCircle,
  'file-text': FileText,
  settings: Settings,
  'message-square': MessageSquare,
  shield: Shield,
  zap: Zap,
  star: Star,
  'alert-triangle': AlertTriangle,
  package: Package,
  'credit-card': CreditCard,
  'rotate-ccw': RotateCcw,
};

function getIcon(iconName?: string): LucideIcon {
  if (!iconName) return FileText;
  return ICON_MAP[iconName] || FileText;
}

export function TicketTypesSettings() {
  const { t } = useI18n();
  const { data: ticketTypes, isLoading, isError, refetch } = useTicketTypes();
  const createTicketType = useCreateTicketType();
  const updateTicketType = useUpdateTicketType();
  const deleteTicketType = useDeleteTicketType();

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingType, setEditingType] = useState<TicketTypeConfig | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const ttp = t.helpdesk.ticketTypesPage;

  useBreadcrumbs([
    { label: ttp.helpdeskBreadcrumb, href: '/welddesk' },
    { label: ttp.settingsBreadcrumb },
    { label: ttp.breadcrumb },
  ]);

  const handleCreate = () => {
    setEditingType(null);
    setEditorOpen(true);
  };

  const handleEdit = (type: TicketTypeConfig) => {
    setEditingType(type);
    setEditorOpen(true);
  };

  const handleToggleActive = async (type: TicketTypeConfig) => {
    try {
      await updateTicketType.mutateAsync({
        id: type.id,
        isActive: !type.isActive,
      });
      toast.success((type.isActive ? t.helpdesk.ticketTypesSettings.ticketTypeDisabled : t.helpdesk.ticketTypesSettings.ticketTypeEnabled).replace('{name}', type.name));
    } catch {
      toast.error(t.helpdesk.ticketTypesSettings.failedToUpdateTicketType);
    }
  };

  /** Resolves true once the write succeeded; the editor only then says so and closes. */
  const handleSaveType = async (type: TicketTypeConfig): Promise<boolean> => {
    try {
      if (editingType) {
        await updateTicketType.mutateAsync(type);
      } else {
        await createTicketType.mutateAsync(type);
      }
      return true;
    } catch {
      toast.error(
        editingType
          ? t.helpdesk.ticketTypesSettings.failedToUpdateTicketType
          : t.helpdesk.ticketTypesSettings.failedToCreateTicketType,
      );
      return false;
    }
  };

  const handleDelete = async () => {
    if (!deleteId) return;
    try {
      await deleteTicketType.mutateAsync(deleteId);
      toast.success(t.helpdesk.ticketTypesSettings.ticketTypeDeleted);
      setDeleteId(null);
    } catch {
      toast.error(t.helpdesk.ticketTypesSettings.failedToDeleteTicketType);
    }
  };

  const columns: ListTableColumn<TicketTypeConfig>[] = [
    {
      id: 'type',
      header: ttp.columns.type,
      width: 'min-w-[200px] flex-1',
      cell: (type) => {
        const Icon = getIcon(type.icon);
        return (
          <div className="flex min-w-0 items-center gap-3">
            <div
              className="flex size-8 shrink-0 items-center justify-center rounded-md"
              style={{
                backgroundColor: type.color ? `${type.color}15` : undefined,
                color: type.color || undefined,
              }}
            >
              <Icon className="size-4" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{type.name}</p>
              <p className="truncate text-xs text-muted-foreground">{type.description || ttp.noDescription}</p>
            </div>
          </div>
        );
      },
    },
    {
      id: 'fields',
      header: ttp.columns.fields,
      width: 'w-[80px]',
      cell: (type) => <span className="text-sm tabular-nums">{type.fields?.length ?? 0}</span>,
    },
    {
      id: 'active',
      header: ttp.columns.active,
      width: 'w-[80px]',
      cell: (type) => (
        <Switch
          checked={type.isActive}
          onCheckedChange={() => handleToggleActive(type)}
          aria-label={ttp.toggleTypeAria.replace('{name}', type.name)}
        />
      ),
    },
  ];

  const actions: ListTableAction<TicketTypeConfig>[] = [
    { id: 'edit', label: t.common.actions.edit, icon: Pencil, onClick: handleEdit },
    {
      id: 'delete',
      label: ttp.deleteConfirm,
      icon: Trash2,
      variant: 'destructive',
      separatorAbove: true,
      onClick: (type) => setDeleteId(type.id),
    },
  ];

  let listContent = (
    <ListTable
      columns={columns}
      data={ticketTypes ?? []}
      // Framed like the other settings lists, and kept as a table (frame and
      // column headers) with one line inside when there is nothing to list.
      className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
      rowKey={(type) => type.id}
      onRowClick={handleEdit}
      rowLabel={(type) => ttp.editTypeAria.replace('{name}', type.name)}
      actions={actions}
      emptyMessage={<span className="text-sm">{ttp.noTicketTypesTitle}</span>}
      headerWhenEmpty
    />
  );
  if (isLoading) listContent = <SettingsTabListSkeleton header={false} />;
  else if (isError && !ticketTypes) listContent = <ErrorState onRetry={() => void refetch()} />;

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" asChild className="shrink-0">
            <Link href="/welddesk/inbox">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div className="flex-1">
            <h1 className="text-2xl font-bold tracking-tight">{ttp.title}</h1>
            <p className="text-sm text-muted-foreground">
              {ttp.description}
            </p>
          </div>
          <Button size="sm" className="shrink-0" onClick={handleCreate}>
            <Plus />
            {ttp.createType}
          </Button>
        </div>

        {/* List */}
        {listContent}
      </div>

      {/* Editor Dialog */}
      <TicketTypeEditor
        open={editorOpen}
        onOpenChange={setEditorOpen}
        editingType={editingType}
        onSave={handleSaveType}
      />

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={(open) => !open && setDeleteId(null)}
        title={ttp.deleteTitle}
        description={ttp.deleteDescription}
        confirmLabel={ttp.deleteConfirm}
        variant="destructive"
        onConfirm={handleDelete}
      />
    </div>
  );
}
