import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Mail, Pencil, Plus, Trash2 } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import type { MailGroupRow } from '@weldsuite/app-api-client/domains/mail-groups';
import { useDeleteMailGroup, useMailGroups } from '@/hooks/queries/use-mail-group-queries';
import { useMailAppSettings } from '@/hooks/queries/use-app-settings-queries';
import { getTranslations } from '@/lib/i18n';
import { GroupDialog, type GroupMailboxOption } from './group-dialog';
import { memberCountLabel } from './group-form';
import { SettingsTabListSkeleton } from '../../skeletons';

/**
 * WeldMail settings → Groups. A group address (info@ …) delivers every message
 * into the mailboxes of its members, and members can send as it.
 */
export default function MailGroupsSettingsPage() {
  const tg = getTranslations('settings').weldmail.groups;
  const common = getTranslations('common');
  const canCreate = useCan('weldmail:accounts:create');
  const canUpdate = useCan('weldmail:accounts:update');
  const canDelete = useCan('weldmail:accounts:delete');
  const groupsQuery = useMailGroups();
  const settingsQuery = useMailAppSettings();
  const deleteGroup = useDeleteMailGroup();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<MailGroupRow | null>(null);
  const [deleting, setDeleting] = useState<MailGroupRow | null>(null);

  const mailboxes: GroupMailboxOption[] = useMemo(
    () =>
      (settingsQuery.data?.accounts ?? []).map((account) => ({
        id: account.id,
        email: account.email,
        name: account.displayName ?? account.email,
      })),
    [settingsQuery.data?.accounts],
  );
  const mailboxById = useMemo(() => new Map(mailboxes.map((m) => [m.id, m])), [mailboxes]);

  const openDialog = (group: MailGroupRow | null) => {
    setEditing(group);
    setDialogOpen(true);
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await deleteGroup.mutateAsync(deleting.id);
      toast.success(tg.messages.deleted);
      setDeleting(null);
    } catch {
      toast.error(tg.messages.deleteFailed);
    }
  };

  if (groupsQuery.isLoading || settingsQuery.isLoading) return <SettingsTabListSkeleton />;
  if (groupsQuery.isError) {
    return <ErrorState message={tg.messages.loadFailed} onRetry={() => void groupsQuery.refetch()} />;
  }

  const groups = groupsQuery.data?.data ?? [];
  const noMailboxes = mailboxes.length === 0;

  const columns: ListTableColumn<MailGroupRow>[] = [
    {
      id: 'name',
      header: tg.dialog.name,
      width: 'min-w-[200px] flex-1',
      cell: (group) => (
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{group.name}</p>
          <p className="truncate text-xs text-muted-foreground">{group.email}</p>
        </div>
      ),
    },
    {
      id: 'members',
      header: tg.dialog.members,
      width: 'min-w-[200px] flex-1',
      cell: (group) => {
        const names = group.memberAccountIds
          .map((id) => mailboxById.get(id)?.email)
          .filter((e): e is string => Boolean(e));
        return (
          <div className="min-w-0" title={names.join(', ')}>
            <p className="truncate text-sm">{memberCountLabel(group.memberAccountIds.length, tg)}</p>
            <p className="truncate text-xs text-muted-foreground">
              {group.allowSendAs ? tg.sendAsOn : tg.sendAsOff}
            </p>
          </div>
        );
      },
    },
    {
      id: 'status',
      header: tg.status,
      width: 'w-[120px]',
      cell: (group) => (
        <SoftBadge tone={group.isActive ? 'success' : 'neutral'}>
          {group.isActive ? tg.active : tg.inactive}
        </SoftBadge>
      ),
    },
  ];

  const actions: ListTableAction<MailGroupRow>[] = [
    ...(canUpdate
      ? [{ id: 'edit', label: common.actions.edit, icon: Pencil, onClick: (group: MailGroupRow) => openDialog(group) }]
      : []),
    ...(canDelete
      ? [
          {
            id: 'delete',
            label: common.actions.delete,
            icon: Trash2,
            variant: 'destructive' as const,
            separatorAbove: canUpdate,
            onClick: (group: MailGroupRow) => setDeleting(group),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <p className="text-sm text-muted-foreground max-w-xl">{tg.description}</p>
        {canCreate && !noMailboxes && (
          <Button size="sm" onClick={() => openDialog(null)} className="shrink-0" data-testid="group-new-btn">
            <Plus />
            {tg.newGroup}
          </Button>
        )}
      </div>

      {groups.length === 0 && noMailboxes ? (
        <EmptyState icon={Mail} title={tg.needsMailAccountsTitle} description={tg.needsMailAccountsDescription} />
      ) : (
        <ListTable
          columns={columns}
          data={groups}
          className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
          rowKey={(group) => group.id}
          onRowClick={canUpdate ? (group) => openDialog(group) : undefined}
          rowLabel={(group) => `${common.actions.edit} ${group.name}`}
          actions={actions}
          emptyMessage={<span className="text-sm">{tg.noGroups}</span>}
          headerWhenEmpty
        />
      )}

      <GroupDialog open={dialogOpen} onOpenChange={setDialogOpen} group={editing} mailboxes={mailboxes} />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={tg.deleteTitle}
        description={tg.deleteDescription.replace('{name}', deleting?.email ?? '')}
        confirmLabel={common.actions.delete}
        variant="destructive"
        loading={deleteGroup.isPending}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
