import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { CRM_MAX_RULES, type CrmSignalRule } from '@weldsuite/app-api-client/schemas/crm-signals';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { SettingsSection } from '@weldsuite/ui/components/settings-layout';
import { Switch } from '@weldsuite/ui/components/switch';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { apiMessage } from '@/app/weldflow/project/[projectId]/close/_lib/api-error';
import { useCrmSignalRules, useDeleteCrmSignalRule, useSaveCrmSignalRule } from '@/hooks/queries/use-crm-signals-queries';
import { useI18n } from '@/lib/i18n/provider';
import { RuleDialog, type RuleEdit } from './rule-dialog';
import { defaultDays, ruleFormOf, ruleInput, SUGGESTED_TRIGGERS } from './rule-form';

/** The Inbox tab's own rules: what the workspace wants to follow up besides the kinds above. */
export function InboxRules() {
  const { t, plural } = useI18n();
  const copy = t.crmInboxRules.settings;
  const canManage = usePermissions().can('settings:manage');
  const rules = useCrmSignalRules();
  const save = useSaveCrmSignalRule();
  const remove = useDeleteCrmSignalRule();
  const [edit, setEdit] = useState<RuleEdit | null>(null);
  const [deleting, setDeleting] = useState<CrmSignalRule | null>(null);

  const list = rules.data ?? [];
  const full = list.length >= CRM_MAX_RULES;
  const suggestions = SUGGESTED_TRIGGERS.filter((trigger) => !list.some((rule) => rule.trigger === trigger));

  const toggle = (rule: CrmSignalRule, enabled: boolean) =>
    save.mutate(
      { id: rule.id, rule: { ...ruleInput(ruleFormOf(rule), rule.name), enabled } },
      { onSuccess: () => toast.success(copy.saved), onError: (error) => toast.error(apiMessage(error, copy.saveFailed)) },
    );

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await remove.mutateAsync(deleting.id);
      toast.success(copy.deleted);
      setDeleting(null);
    } catch (error) {
      toast.error(apiMessage(error, copy.deleteFailed));
    }
  };

  const content = () => {
    if (rules.isError) return <ErrorState message={copy.loadFailed} onRetry={() => void rules.refetch()} />;
    if (!rules.data) return <InlineSpinner />;
    if (list.length === 0) return <EmptyText>{copy.empty}</EmptyText>;
    return (
      <ul className="divide-y rounded-lg border">
        {list.map((rule) => {
          const nameId = `crm-inbox-rule-${rule.id}`;
          return (
            <li key={rule.id} className="flex items-center gap-2 p-3">
              <div className="min-w-0 flex-1">
                <p id={nameId} className="truncate text-sm font-medium">
                  {rule.name}
                </p>
                <p id={`${nameId}-what`} className="text-sm text-muted-foreground">
                  {copy.triggers[rule.trigger]} · {plural(rule.days, copy.days)} · {t.crmInbox.actions[rule.action]}
                </p>
              </div>
              <Switch
                checked={rule.enabled}
                onCheckedChange={(on) => toggle(rule, on)}
                disabled={!canManage || save.isPending}
                aria-labelledby={nameId}
                aria-describedby={`${nameId}-what`}
              />
              {canManage && (
                <>
                  <Button variant="ghost" size="icon" aria-label={`${copy.edit}: ${rule.name}`} onClick={() => setEdit({ rule })}>
                    <Pencil />
                  </Button>
                  <Button variant="ghost" size="icon" aria-label={`${copy.delete}: ${rule.name}`} onClick={() => setDeleting(rule)}>
                    <Trash2 />
                  </Button>
                </>
              )}
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <SettingsSection title={copy.title} description={copy.description}>
      {content()}
      {canManage && rules.data && (
        <>
          {full && <p className="text-sm text-muted-foreground">{fillTemplate(copy.limit, { count: CRM_MAX_RULES })}</p>}
          {!full && suggestions.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-medium">{copy.suggestions}</h3>
              <div className="flex flex-wrap gap-2">
                {suggestions.map((trigger) => (
                  <Button key={trigger} variant="outline" size="sm" onClick={() => setEdit({ start: trigger })}>
                    <Plus />
                    {copy.triggers[trigger]} · {plural(defaultDays(trigger), copy.days)}
                  </Button>
                ))}
              </div>
            </div>
          )}
          <Button onClick={() => setEdit({ start: 'no_contact' })} disabled={full}>
            <Plus />
            {copy.add}
          </Button>
        </>
      )}
      <RuleDialog edit={edit} onClose={() => setEdit(null)} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => (open ? undefined : setDeleting(null))}
        title={fillTemplate(copy.deleteTitle, { name: deleting?.name ?? '' })}
        description={copy.deleteDescription}
        confirmLabel={copy.delete}
        variant="destructive"
        loading={remove.isPending}
        onConfirm={confirmDelete}
      />
    </SettingsSection>
  );
}
