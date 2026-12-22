/**
 * WeldDesk routing rules: the ordered list (move up / down, switch on or off,
 * edit, delete) and the rule editor. Every change saves the whole list
 * (`PUT /api/desk/routing`, desk-api); the engine is
 * `@weldsuite/db/lib/desk-routing`.
 */

import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { Switch } from '@weldsuite/ui/components/switch';
import { getTranslations } from '@/lib/i18n';
import { useDeskAttributeOptions } from '@/hooks/queries/use-desk-queries';
import {
  useDeskRoutingRules,
  useDeskTeamMembers,
  useDeskTeams,
  useSaveDeskRoutingRules,
  type DeskRoutingRule,
} from '@/hooks/queries/use-desk-routing-queries';
import { RoutingRuleEditor, type RoutingOptions } from './routing-rule-editor';
import {
  moveRule,
  newRuleId,
  ruleSummary,
  valuesToRule,
  type RoutingChannel,
  type RoutingFormValues,
  type RoutingPriority,
} from './routing-form';
import { SettingsTabListSkeleton } from '@/app/settings/apps/skeletons';

export function RoutingSettings() {
  const t = getTranslations('helpdesk').routing;
  const canEdit = useCan('welddesk:settings:update');
  const { data: rules, isLoading, isError, refetch } = useDeskRoutingRules();
  const { data: teams = [] } = useDeskTeams();
  const { data: members = [] } = useDeskTeamMembers();
  const { data: attributes } = useDeskAttributeOptions();
  const save = useSaveDeskRoutingRules();

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<DeskRoutingRule | null>(null);
  const [deleting, setDeleting] = useState<DeskRoutingRule | null>(null);

  const options: RoutingOptions = useMemo(
    () => ({
      ticketTypes: (attributes?.ticketTypes ?? []).map((type) => ({ value: type.id, label: type.name })),
      teams: teams.filter((team) => team.isActive).map((team) => ({ value: team.id, label: team.name })),
      // The email tells apart teammates who share a name.
      members: members.map((member) => ({
        value: member.userId,
        label: member.name,
        description: member.email && member.email !== member.name ? member.email : undefined,
      })),
      tags: (attributes?.tags ?? []).map((tag) => tag.tag),
    }),
    [attributes, teams, members],
  );

  const names = useMemo(() => {
    const typeName = new Map((attributes?.ticketTypes ?? []).map((type) => [type.id, type.name]));
    const teamName = new Map(teams.map((team) => [team.id, team.name]));
    const memberName = new Map(members.map((member) => [member.userId, member.name]));
    return {
      channel: (id: string) => t.channels[id as RoutingChannel] ?? id,
      priority: (id: string) => t.priorities[id as RoutingPriority] ?? id,
      type: (id: string) => typeName.get(id) ?? id,
      team: (id: string) => teamName.get(id) ?? id,
      member: (id: string) => memberName.get(id) ?? id,
    };
  }, [attributes, teams, members, t]);

  const persist = async (next: DeskRoutingRule[], success: string): Promise<boolean> => {
    try {
      await save.mutateAsync(next);
      toast.success(success);
      return true;
    } catch {
      toast.error(t.toast.saveFailed);
      return false;
    }
  };

  const list = rules ?? [];

  const onSave = (values: RoutingFormValues) => {
    if (editing) {
      const rule = valuesToRule(editing.id, values);
      return persist(
        list.map((r) => (r.id === editing.id ? rule : r)),
        t.toast.saved,
      );
    }
    return persist([...list, valuesToRule(newRuleId(list), values)], t.toast.saved);
  };

  const openEditor = (rule: DeskRoutingRule | null) => {
    setEditing(rule);
    setEditorOpen(true);
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    if (await persist(list.filter((r) => r.id !== deleting.id), t.toast.deleted)) setDeleting(null);
  };

  const indexOf = (rule: DeskRoutingRule) => list.findIndex((r) => r.id === rule.id);

  const columns: ListTableColumn<DeskRoutingRule>[] = [
    {
      id: 'order',
      header: '#',
      width: 'w-[32px]',
      cell: (rule) => (
        <span className="text-xs tabular-nums text-muted-foreground" title={t.list.orderTitle}>
          {indexOf(rule) + 1}
        </span>
      ),
    },
    {
      id: 'rule',
      header: t.list.columns.rule,
      width: 'min-w-[200px] flex-1',
      cell: (rule) => {
        const summary = ruleSummary(rule, t, names);
        return (
          <div className="min-w-0" data-testid="routing-rule-row">
            <p className="truncate text-sm font-medium">{rule.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {summary.when} {t.summary.then} {summary.then}
            </p>
          </div>
        );
      },
    },
    {
      id: 'enabled',
      header: t.list.columns.active,
      width: 'w-[72px]',
      cell: (rule) => (
        <Switch
          checked={rule.enabled}
          disabled={!canEdit || save.isPending}
          onCheckedChange={(on) =>
            void persist(
              list.map((r) => (r.id === rule.id ? { ...r, enabled: on } : r)),
              t.toast.saved,
            )
          }
          aria-label={t.list.enabledToggle.replace('{name}', rule.name)}
        />
      ),
    },
  ];

  const actions: ListTableAction<DeskRoutingRule>[] = [
    {
      id: 'up',
      label: t.list.moveUp,
      icon: ArrowUp,
      hidden: () => !canEdit,
      disabled: (rule) => indexOf(rule) === 0 || save.isPending,
      onClick: (rule) => void persist(moveRule(list, indexOf(rule), -1), t.toast.saved),
    },
    {
      id: 'down',
      label: t.list.moveDown,
      icon: ArrowDown,
      hidden: () => !canEdit,
      disabled: (rule) => indexOf(rule) === list.length - 1 || save.isPending,
      onClick: (rule) => void persist(moveRule(list, indexOf(rule), 1), t.toast.saved),
    },
    {
      id: 'edit',
      label: getTranslations('common').actions.edit,
      icon: Pencil,
      separatorAbove: true,
      hidden: () => !canEdit,
      onClick: (rule) => openEditor(rule),
    },
    {
      id: 'delete',
      label: t.delete.confirm,
      icon: Trash2,
      variant: 'destructive',
      separatorAbove: true,
      hidden: () => !canEdit,
      onClick: (rule) => setDeleting(rule),
    },
  ];

  let body: React.ReactNode;
  if (isLoading) {
    body = <SettingsTabListSkeleton header={false} />;
  } else if (isError) {
    body = <ErrorState message={t.loadError} onRetry={() => void refetch()} />;
  } else {
    body = (
      <div data-testid="routing-rule-list">
        <ListTable
          columns={columns}
          data={list}
          // Framed like the other settings lists, and kept as a table (frame and
          // column headers) with one line inside when there is nothing to list.
          className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
          rowKey={(rule) => rule.id}
          onRowClick={canEdit ? (rule) => openEditor(rule) : undefined}
          rowLabel={(rule) => t.list.edit.replace('{name}', rule.name)}
          actions={actions}
          emptyMessage={<span className="text-sm">{t.empty.title}</span>}
          headerWhenEmpty
        />
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="space-y-6" data-testid="routing-settings">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
            <p className="text-sm text-muted-foreground">{t.description}</p>
          </div>
          {canEdit && (
            <Button size="sm" className="shrink-0" onClick={() => openEditor(null)} data-testid="routing-rule-new">
              <Plus />
              {t.newRule}
            </Button>
          )}
        </div>

        <InfoBanner variant="info">{t.appliesNote}</InfoBanner>
        {body}
      </div>

      <RoutingRuleEditor
        open={editorOpen}
        onOpenChange={setEditorOpen}
        rule={editing}
        options={options}
        saving={save.isPending}
        onSave={onSave}
      />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t.delete.title}
        description={t.delete.description.replace('{name}', deleting?.name ?? '')}
        confirmLabel={t.delete.confirm}
        variant="destructive"
        loading={save.isPending}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
