/**
 * WeldDesk service catalogue settings: the items in the order readers see them
 * (move up / down, switch on or off, edit, delete) and the item editor. Items
 * are `/api/desk/catalog` rows (desk-api); the rules are
 * `@weldsuite/db/lib/desk-catalog`.
 */

import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ConciergeBell, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { LucideDynamicIcon } from '@weldsuite/ui/components/lucide-dynamic-icon';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { Switch } from '@weldsuite/ui/components/switch';
import { getTranslations } from '@/lib/i18n';
import { useTicketTypes } from '@/hooks/queries/use-helpdesk-queries';
import { useDeskTeamMembers, useDeskTeams } from '@/hooks/queries/use-desk-routing-queries';
import {
  deskCatalogErrorMessage,
  deskCatalogRefusal,
  deskCatalogRefusalCount,
  useCreateDeskCatalogItem,
  useDeleteDeskCatalogItem,
  useDeskCatalogItems,
  useUpdateDeskCatalogItem,
  type DeskCatalogItem,
} from '@/hooks/queries/use-desk-catalog-queries';
import { CatalogItemEditor, type CatalogEditorOptions } from './catalog-item-editor';
import { approverSummary, categoriesOf, reorderPatches, valuesToInput, type CatalogFormValues } from './catalog-form';
import { plural } from '@/lib/i18n/plural';
import { getLocale } from '@weldsuite/i18n';
import { SettingsTabListSkeleton } from '@/app/settings/apps/skeletons';

export function CatalogSettings() {
  const t = getTranslations('deskCatalog').settings;
  const canEdit = useCan('welddesk:settings:update');
  const { data: items, isLoading, isError, refetch } = useDeskCatalogItems({ all: true });
  const { data: types = [] } = useTicketTypes();
  const { data: teams = [] } = useDeskTeams();
  const { data: members = [] } = useDeskTeamMembers();
  const create = useCreateDeskCatalogItem();
  const update = useUpdateDeskCatalogItem();
  const remove = useDeleteDeskCatalogItem();

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<DeskCatalogItem | null>(null);
  const [deleting, setDeleting] = useState<DeskCatalogItem | null>(null);
  const [ordering, setOrdering] = useState(false);

  const list = useMemo(() => items ?? [], [items]);

  const options: CatalogEditorOptions = useMemo(
    () => ({
      ticketTypes: types
        .filter((type) => (type.category ?? 'customer') === 'customer' && type.isActive !== false)
        .map((type) => ({ value: type.id, label: type.name })),
      teams: teams.filter((team) => team.isActive).map((team) => ({ value: team.id, label: team.name })),
      members: members.map((member) => ({ value: member.userId, label: member.name })),
      categories: categoriesOf(list),
    }),
    [types, teams, members, list],
  );

  const names = useMemo(() => {
    const typeName = new Map(types.map((type) => [type.id, type.name]));
    const teamName = new Map(teams.map((team) => [team.id, team.name]));
    const memberName = new Map(members.map((member) => [member.userId, member.name]));
    return {
      type: (id: string) => typeName.get(id),
      team: (id: string) => teamName.get(id),
      member: (id: string) => memberName.get(id),
    };
  }, [types, teams, members]);

  const saving = create.isPending || update.isPending;

  const onSave = async (values: CatalogFormValues): Promise<boolean> => {
    const input = valuesToInput(values);
    try {
      if (editing) await update.mutateAsync({ id: editing.id, ...input });
      else await create.mutateAsync({ ...input, sortOrder: list.length });
      toast.success(editing ? t.toast.saved : t.toast.created);
      return true;
    } catch (err) {
      toast.error(deskCatalogErrorMessage(err) ?? t.toast.saveFailed);
      return false;
    }
  };

  const toggleActive = async (item: DeskCatalogItem, isActive: boolean) => {
    try {
      await update.mutateAsync({ id: item.id, isActive });
    } catch (err) {
      toast.error(deskCatalogErrorMessage(err) ?? t.toast.saveFailed);
    }
  };

  const move = async (index: number, by: -1 | 1) => {
    const patches = reorderPatches(list, index, by);
    if (patches.length === 0) return;
    setOrdering(true);
    try {
      await Promise.all(patches.map((patch) => update.mutateAsync(patch)));
    } catch {
      toast.error(t.toast.orderFailed);
    } finally {
      setOrdering(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await remove.mutateAsync(deleting.id);
      toast.success(t.toast.deleted);
      setDeleting(null);
    } catch (err) {
      if (deskCatalogRefusal(err) === 'has_pending_requests') {
        // Requests of this item wait for a decision: the item stays, the dialog closes.
        const count = deskCatalogRefusalCount(err) ?? 0;
        toast.error(plural(count, t.toast.inUseForms, getLocale()));
        setDeleting(null);
        return;
      }
      toast.error(deskCatalogErrorMessage(err) ?? t.toast.saveFailed);
    }
  };

  const openEditor = (item: DeskCatalogItem | null) => {
    setEditing(item);
    setEditorOpen(true);
  };

  const labels = {
    managerOf: t.list.managerOf,
    requestTeamManager: t.list.requestTeamManager,
    unknownMember: t.list.unknownMember,
  };

  const indexOf = (item: DeskCatalogItem) => list.findIndex((i) => i.id === item.id);

  const columns: ListTableColumn<DeskCatalogItem>[] = [
    {
      id: 'order',
      header: '#',
      width: 'w-[32px]',
      cell: (item) => (
        <span className="text-xs tabular-nums text-muted-foreground" title={t.list.orderTitle}>
          {indexOf(item) + 1}
        </span>
      ),
    },
    {
      id: 'item',
      header: t.list.columns.item,
      width: 'min-w-[220px] flex-1',
      cell: (item) => {
        const typeName = names.type(item.ticketTypeId);
        const taskCount = item.fulfilmentTasks.length;
        let tasksLabel = t.list.noTasks;
        if (taskCount === 1) tasksLabel = t.list.tasksOne;
        else if (taskCount > 1) tasksLabel = t.list.tasksOther.replace('{count}', String(taskCount));
        return (
          <div className="flex min-w-0 items-center gap-3" data-testid="catalog-item-row">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
              {item.icon ? <LucideDynamicIcon name={item.icon} className="size-4" /> : <ConciergeBell className="size-4" />}
            </span>
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-2">
                <p className="truncate text-sm font-medium">{item.name}</p>
                {item.category && <SoftBadge tone="neutral">{item.category}</SoftBadge>}
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {typeName ? t.list.form.replace('{name}', typeName) : t.list.formMissing}
                {' · '}
                {item.approvalSteps.length === 0
                  ? t.list.noApproval
                  : t.list.approvalBy.replace('{names}', approverSummary(item.approvalSteps, names, labels))}
                {' · '}
                {tasksLabel}
              </p>
            </div>
          </div>
        );
      },
    },
    {
      id: 'active',
      header: t.list.columns.active,
      width: 'w-[72px]',
      cell: (item) => (
        <Switch
          checked={item.isActive}
          disabled={!canEdit || update.isPending}
          onCheckedChange={(on) => void toggleActive(item, on)}
          aria-label={t.list.activeToggle.replace('{name}', item.name)}
        />
      ),
    },
  ];

  const actions: ListTableAction<DeskCatalogItem>[] = [
    {
      id: 'up',
      label: t.list.moveUp,
      icon: ArrowUp,
      hidden: () => !canEdit,
      disabled: (item) => indexOf(item) === 0 || ordering,
      onClick: (item) => void move(indexOf(item), -1),
    },
    {
      id: 'down',
      label: t.list.moveDown,
      icon: ArrowDown,
      hidden: () => !canEdit,
      disabled: (item) => indexOf(item) === list.length - 1 || ordering,
      onClick: (item) => void move(indexOf(item), 1),
    },
    {
      id: 'edit',
      label: getTranslations('common').actions.edit,
      icon: Pencil,
      separatorAbove: true,
      hidden: () => !canEdit,
      onClick: (item) => openEditor(item),
    },
    {
      id: 'delete',
      label: t.delete.confirm,
      icon: Trash2,
      variant: 'destructive',
      separatorAbove: true,
      hidden: () => !canEdit,
      onClick: (item) => setDeleting(item),
    },
  ];

  let body: React.ReactNode;
  if (isLoading) {
    body = <SettingsTabListSkeleton header={false} />;
  } else if (isError) {
    body = <ErrorState message={t.loadError} onRetry={() => void refetch()} />;
  } else {
    body = (
      <div data-testid="catalog-item-list">
        <ListTable
          columns={columns}
          data={list}
          // Framed like the other settings lists, and kept as a table (frame and
          // column headers) with one line inside when there is nothing to list.
          className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
          rowKey={(item) => item.id}
          onRowClick={canEdit ? (item) => openEditor(item) : undefined}
          rowLabel={(item) => t.list.edit.replace('{name}', item.name)}
          actions={actions}
          emptyMessage={<span className="text-sm">{t.empty.title}</span>}
          headerWhenEmpty
        />
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="space-y-6" data-testid="catalog-settings">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
            <p className="text-sm text-muted-foreground">{t.description}</p>
          </div>
          {canEdit && (
            <Button size="sm" className="shrink-0" onClick={() => openEditor(null)} data-testid="catalog-item-new">
              <Plus />
              {t.newItem}
            </Button>
          )}
        </div>

        <InfoBanner variant="info">{t.appliesNote}</InfoBanner>
        {body}
      </div>

      <CatalogItemEditor
        open={editorOpen}
        onOpenChange={setEditorOpen}
        item={editing}
        options={options}
        saving={saving}
        onSave={onSave}
      />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t.delete.title}
        description={t.delete.description.replace('{name}', deleting?.name ?? '')}
        confirmLabel={t.delete.confirm}
        variant="destructive"
        loading={remove.isPending}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
