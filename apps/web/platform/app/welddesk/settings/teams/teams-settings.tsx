/**
 * WeldDesk teams: list, create, edit, switch on or off, delete. Rows are
 * `helpdesk_departments` via `/api/helpdesk-departments` (desk-api). A team's
 * members take the conversations routed to it (auto-assignment), and its
 * escalation rules run on the SLA sweep (`@weldsuite/db/lib/desk-escalation`).
 */

import { useMemo, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { Switch } from '@weldsuite/ui/components/switch';
import { getTranslations } from '@/lib/i18n';
import {
  useDeleteDeskTeam,
  useDeskTeamMembers,
  useDeskTeams,
  useUpdateDeskTeam,
  type DeskTeam,
} from '@/hooks/queries/use-desk-routing-queries';
import { TeamEditor } from './team-editor';
import { plural } from '@/lib/i18n/plural';
import { getLocale } from '@weldsuite/i18n';
import { SettingsTabListSkeleton } from '@/app/settings/apps/skeletons';

export function TeamsSettings() {
  const t = getTranslations('helpdesk').teamsSettings;
  const canCreate = useCan('departments:create');
  const canUpdate = useCan('departments:update');
  const canDelete = useCan('departments:delete');
  const { data: teams, isLoading, isError, refetch } = useDeskTeams();
  const { data: members = [] } = useDeskTeamMembers();
  const updateTeam = useUpdateDeskTeam();
  const deleteTeam = useDeleteDeskTeam();

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<DeskTeam | null>(null);
  const [deleting, setDeleting] = useState<DeskTeam | null>(null);

  const managerName = useMemo(() => {
    const byId = new Map<string, string>();
    for (const m of members) {
      byId.set(m.memberId, m.name);
      byId.set(m.userId, m.name);
    }
    return (team: DeskTeam) => (team.managerId ? (byId.get(team.managerId) ?? team.managerName) : null);
  }, [members]);

  const openEditor = (team: DeskTeam | null) => {
    setEditing(team);
    setEditorOpen(true);
  };

  const toggleActive = async (team: DeskTeam) => {
    try {
      await updateTeam.mutateAsync({ id: team.id, isActive: !team.isActive });
      toast.success((team.isActive ? t.toast.deactivated : t.toast.activated).replace('{name}', team.name));
    } catch {
      toast.error(t.toast.saveFailed);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await deleteTeam.mutateAsync(deleting.id);
      toast.success(t.toast.deleted);
      setDeleting(null);
    } catch {
      toast.error(t.toast.deleteFailed);
    }
  };

  const summary = (team: DeskTeam): string[] => {
    const parts: string[] = [];
    const count = team.agentIds.length;
    if (count === 0) parts.push(t.list.noMembers);
    else parts.push(plural(count, t.list.memberCountForms, getLocale()));
    const manager = managerName(team);
    if (manager) parts.push(t.list.manager.replace('{name}', manager));
    const rules = team.escalationRules.length;
    if (rules > 0) parts.push(plural(rules, t.list.escalationCountForms, getLocale()));
    return parts;
  };

  const order = new Map((teams ?? []).map((team, index) => [team.id, index + 1]));

  const columns: ListTableColumn<DeskTeam>[] = [
    {
      id: 'order',
      header: '#',
      width: 'w-[32px]',
      cell: (team) => (
        <span className="text-xs tabular-nums text-muted-foreground" title={t.list.orderTitle}>
          {order.get(team.id)}
        </span>
      ),
    },
    {
      id: 'team',
      header: t.list.columns.team,
      width: 'min-w-[200px] flex-1',
      cell: (team) => (
        <div className="min-w-0" data-testid="team-row">
          <p className="truncate text-sm font-medium">{team.name}</p>
          <p className="truncate text-xs text-muted-foreground">{summary(team).join(' · ')}</p>
        </div>
      ),
    },
    {
      id: 'active',
      header: t.list.columns.active,
      width: 'w-[72px]',
      cell: (team) => (
        <Switch
          checked={team.isActive}
          disabled={!canUpdate || updateTeam.isPending}
          onCheckedChange={() => void toggleActive(team)}
          aria-label={t.list.activeToggle.replace('{name}', team.name)}
        />
      ),
    },
  ];

  const actions: ListTableAction<DeskTeam>[] = [
    { id: 'edit', label: getTranslations('common').actions.edit, icon: Pencil, hidden: () => !canUpdate, onClick: (team) => openEditor(team) },
    {
      id: 'delete',
      label: t.delete.confirm,
      icon: Trash2,
      variant: 'destructive',
      separatorAbove: true,
      hidden: () => !canDelete,
      onClick: (team) => setDeleting(team),
    },
  ];

  let body: React.ReactNode;
  if (isLoading) {
    body = <SettingsTabListSkeleton header={false} />;
  } else if (isError) {
    body = <ErrorState message={t.loadError} onRetry={() => void refetch()} />;
  } else {
    body = (
      <div data-testid="team-list">
        <ListTable
          columns={columns}
          data={teams ?? []}
          // Framed like the other settings lists, and kept as a table (frame and
          // column headers) with one line inside when there is nothing to list.
          className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
          rowKey={(team) => team.id}
          onRowClick={canUpdate ? (team) => openEditor(team) : undefined}
          rowLabel={(team) => t.list.edit.replace('{name}', team.name)}
          actions={actions}
          emptyMessage={<span className="text-sm">{t.empty.title}</span>}
          headerWhenEmpty
        />
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="space-y-6" data-testid="teams-settings">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
            <p className="text-sm text-muted-foreground">{t.description}</p>
          </div>
          {canCreate && (
            <Button size="sm" className="shrink-0" onClick={() => openEditor(null)} data-testid="team-new">
              <Plus />
              {t.newTeam}
            </Button>
          )}
        </div>
        {body}
      </div>

      <TeamEditor open={editorOpen} onOpenChange={setEditorOpen} team={editing} teams={teams ?? []} members={members} />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t.delete.title}
        description={t.delete.description.replace('{name}', deleting?.name ?? '')}
        confirmLabel={t.delete.confirm}
        variant="destructive"
        loading={deleteTeam.isPending}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
