import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Mail, Pencil, Plus, Trash2, Users } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import type { MailGroupRow } from '@weldsuite/app-api-client/domains/mail-groups';
import { useDeleteMailGroup, useMailGroups } from '@/hooks/queries/use-mail-group-queries';
import { useMailAppSettings } from '@/hooks/queries/use-app-settings-queries';
import { getTranslations } from '@/lib/i18n';
import { GroupDialog, type GroupMailboxOption } from './group-dialog';
import { memberCountLabel } from './group-form';

type GroupLabels = ReturnType<typeof getTranslations<'settings'>>['weldmail']['groups'];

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

  if (groupsQuery.isLoading || settingsQuery.isLoading) return <PageLoader fullScreen={false} />;
  if (groupsQuery.isError) {
    return <ErrorState message={tg.messages.loadFailed} onRetry={() => void groupsQuery.refetch()} />;
  }

  const groups = groupsQuery.data?.data ?? [];
  const noMailboxes = mailboxes.length === 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <p className="text-sm text-muted-foreground max-w-xl">{tg.description}</p>
        {canCreate && !noMailboxes && (
          <Button onClick={() => openDialog(null)} className="shrink-0" data-testid="group-new-btn">
            <Plus className="h-4 w-4" />
            {tg.newGroup}
          </Button>
        )}
      </div>

      {groups.length === 0 ? (
        <GroupsEmptyState
          noMailboxes={noMailboxes}
          labels={tg}
          onCreate={canCreate ? () => openDialog(null) : undefined}
        />
      ) : (
        <ul className="divide-y rounded-lg border" data-testid="group-list">
          {groups.map((group) => (
            <GroupRow
              key={group.id}
              group={group}
              memberNames={group.memberAccountIds.map((id) => mailboxById.get(id)?.email).filter((e): e is string => Boolean(e))}
              labels={tg}
              editLabel={common.actions.edit}
              deleteLabel={common.actions.delete}
              canUpdate={canUpdate}
              canDelete={canDelete}
              onEdit={() => openDialog(group)}
              onDelete={() => setDeleting(group)}
            />
          ))}
        </ul>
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

/**
 * No groups yet: a group needs mailboxes to deliver into, so without any the
 * page says to add one first; otherwise it offers to create a group
 * (`onCreate`, when the person may).
 */
function GroupsEmptyState({
  noMailboxes,
  labels,
  onCreate,
}: Readonly<{ noMailboxes: boolean; labels: GroupLabels; onCreate?: () => void }>) {
  if (noMailboxes) {
    return <EmptyState icon={Mail} title={labels.needsMailAccountsTitle} description={labels.needsMailAccountsDescription} />;
  }
  const action = onCreate && (
    <Button onClick={onCreate}>
      <Plus className="h-4 w-4" />
      {labels.newGroup}
    </Button>
  );
  return <EmptyState icon={Users} title={labels.noGroups} description={labels.noGroupsDescription} action={action} />;
}

function GroupRow({
  group,
  memberNames,
  labels,
  editLabel,
  deleteLabel,
  canUpdate,
  canDelete,
  onEdit,
  onDelete,
}: Readonly<{
  group: MailGroupRow;
  memberNames: string[];
  labels: GroupLabels;
  editLabel: string;
  deleteLabel: string;
  canUpdate: boolean;
  canDelete: boolean;
  onEdit: () => void;
  onDelete: () => void;
}>) {
  return (
    <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between" data-testid="group-row">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium truncate">{group.name}</span>
          <SoftBadge tone={group.isActive ? 'success' : 'neutral'}>
            {group.isActive ? labels.active : labels.inactive}
          </SoftBadge>
        </div>
        <p className="text-sm text-muted-foreground truncate">{group.email}</p>
        <p className="text-xs text-muted-foreground" title={memberNames.join(', ')}>
          {memberCountLabel(group.memberAccountIds.length, labels)}
          {' · '}
          {group.allowSendAs ? labels.sendAsOn : labels.sendAsOff}
        </p>
      </div>
      {(canUpdate || canDelete) && (
        <div className="flex items-center gap-1">
          {canUpdate && (
            <Button variant="ghost" size="icon" onClick={onEdit} title={editLabel} aria-label={editLabel}>
              <Pencil className="h-4 w-4" />
            </Button>
          )}
          {canDelete && (
            <Button variant="ghost" size="icon" onClick={onDelete} title={deleteLabel} aria-label={deleteLabel}>
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
