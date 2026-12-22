import { useEffect, useState } from 'react';
import { Edit2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { MailRuleRow } from '@weldsuite/app-api-client/domains/mail-rules';
import { Button } from '@weldsuite/ui/components/button';
import { Switch } from '@weldsuite/ui/components/switch';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ListTable, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { useI18n } from '@/lib/i18n/provider';
import { useMailAccounts, useMailLabels } from '@/hooks/queries/use-mail-queries';
import {
  useDeleteMailRule,
  useMailRules,
  useToggleMailRule,
} from '@/hooks/queries/use-mail-rule-queries';
import { isSystemLabel } from '@/app/weldmail/lib/label-config';
import { clearRulePrefill, readRulePrefill } from '@/app/weldmail/lib/rule-prefill';
import { SettingsTabListSkeleton } from '../../skeletons';
import { RuleDialog } from './rule-dialog';
import { newRuleDraft, ruleDraftOf, type RuleDraft } from './rule-form';

/** A rule's name, and what it does in words. */
function RuleCell({ rule }: Readonly<{ rule: MailRuleRow }>) {
  const { t } = useI18n();
  const strings = t.mail.settingsRules;
  const fieldNames: Record<string, string> = strings.fields;
  const operatorNames: Record<string, string> = strings.operators;
  const actionNames: Record<string, string> = strings.actions;

  const conditions = rule.conditions
    .map((c) =>
      [fieldNames[c.field] ?? c.field, operatorNames[c.operator] ?? c.operator, [c.value].flat().join(',')]
        .filter(Boolean)
        .join(' '),
    )
    .join(rule.matchType === 'any' ? ` ${strings.or} ` : ` ${strings.and} `);
  const actions = ruleDraftOf(rule)
    .actions.map((a) => [actionNames[a.choice] ?? a.choice, a.label].filter(Boolean).join(' '))
    .join(', ');

  return (
    <div className="min-w-0 flex-1">
      <div className="truncate text-sm font-medium">{rule.name}</div>
      <div className="truncate text-sm text-muted-foreground">{`${conditions} → ${actions}`}</div>
    </div>
  );
}

function ruleColumns(header: string): ListTableColumn<MailRuleRow>[] {
  return [
    { id: 'name', header, width: 'min-w-0 flex-1', cell: (rule) => <RuleCell rule={rule} /> },
  ];
}

/**
 * WeldMail settings → Rules: the filters applied to a mailbox's incoming mail.
 */
export default function MailRulesSettingsPage() {
  const { t } = useI18n();
  const strings = t.mail.settingsRules;

  // Set by "Filter messages like this" on the way here; used once.
  const [prefill] = useState(readRulePrefill);
  useEffect(() => clearRulePrefill(), []);

  const [chosenAccount, setChosenAccount] = useState(prefill?.accountId);
  const [editing, setEditing] = useState<RuleDraft | null>(() =>
    prefill
      ? newRuleDraft(prefill.from, strings.prefillName.replace('{email}', prefill.from))
      : null,
  );
  const [deleting, setDeleting] = useState<MailRuleRow | null>(null);

  const { data: accountsData, isLoading: accountsLoading } = useMailAccounts();
  const accounts = accountsData?.data ?? [];
  const account =
    accounts.find((a) => a.id === chosenAccount) ??
    accounts.find((a) => a.isDefault) ??
    accounts[0];
  const accountId = account?.id;

  const { data: rulesData, isLoading: rulesLoading } = useMailRules(accountId);
  const { data: labelsData } = useMailLabels(accountId, !!accountId);
  const labelNames = (labelsData?.data ?? [])
    .filter((l) => !l.isSystem && !isSystemLabel(l.name.toLowerCase()))
    .map((l) => l.name);

  const toggle = useToggleMailRule();
  const remove = useDeleteMailRule();

  if (accountsLoading || rulesLoading) return <SettingsTabListSkeleton />;

  if (!accountId) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">{strings.description}</p>
        <div className="text-center py-12 text-muted-foreground">{strings.noAccount}</div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{strings.description}</p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Select value={accountId} onValueChange={setChosenAccount}>
          <SelectTrigger aria-label={strings.mailbox} className="w-full sm:w-80">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {accounts.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {a.email}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button size="sm" onClick={() => setEditing(newRuleDraft())}>
          <Plus />
          {strings.create}
        </Button>
      </div>

      <ListTable
        columns={ruleColumns(strings.name)}
        data={rulesData?.data ?? []}
        rowKey={(rule) => rule.id}
        className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
        actionsRenderer={(rule) => (
          <div className="flex items-center gap-1">
            <Switch
              aria-label={strings.enabled.replace('{name}', rule.name)}
              checked={rule.isActive}
              disabled={toggle.isPending}
              onCheckedChange={() =>
                toggle.mutate(rule.id, { onError: () => toast.error(strings.saveFailed) })
              }
            />
            <Button
              size="sm"
              variant="ghost"
              aria-label={strings.edit.replace('{name}', rule.name)}
              onClick={() => setEditing(ruleDraftOf(rule))}
            >
              <Edit2 className="h-4 w-4" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label={strings.delete.replace('{name}', rule.name)}
              className="text-destructive hover:text-destructive"
              onClick={() => setDeleting(rule)}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        )}
        emptyMessage={<span className="text-sm">{strings.empty}</span>}
      />

      {editing && (
        <RuleDialog
          accountId={accountId}
          initial={editing}
          labelNames={labelNames}
          onClose={() => setEditing(null)}
        />
      )}

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={strings.deleteTitle}
        description={strings.deleteDescription.replace('{name}', deleting?.name ?? '')}
        variant="destructive"
        confirmLabel={t.common.actions.delete}
        onConfirm={() => {
          if (!deleting) return;
          remove.mutate(deleting.id, {
            onSuccess: () => toast.success(strings.deleted),
            onError: () => toast.error(strings.deleteFailed),
          });
          setDeleting(null);
        }}
      />
    </div>
  );
}
