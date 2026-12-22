import { useState, type FormEvent } from 'react';
import { Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Switch } from '@weldsuite/ui/components/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { useI18n } from '@/lib/i18n/provider';
import { useSaveMailRule } from '@/hooks/queries/use-mail-rule-queries';
import {
  FLAG_OPERATORS,
  RULE_ACTIONS,
  RULE_FIELDS,
  TEXT_OPERATORS,
  emptyAction,
  emptyCondition,
  invalidField,
  isFlagField,
  needsLabel,
  ruleInput,
  type ActionDraft,
  type ConditionDraft,
  type RuleDraft,
} from './rule-form';

/** `values`, and `current` when a stored rule holds one that isn't offered. */
const withCurrent = <T extends string>(values: readonly T[], current: T): T[] =>
  values.includes(current) ? [...values] : [...values, current];

interface RuleDialogProps {
  accountId: string;
  /** What the dialog opens with. */
  initial: RuleDraft;
  labelNames: string[];
  onClose: () => void;
}

/** Create or edit one rule. Mount it to open it. */
export function RuleDialog({ accountId, initial, labelNames, onClose }: Readonly<RuleDialogProps>) {
  const { t } = useI18n();
  const strings = t.mail.settingsRules;
  const save = useSaveMailRule();
  const [draft, setDraft] = useState(initial);
  const [invalid, setInvalid] = useState<string | null>(null);

  const fieldNames: Record<string, string> = strings.fields;
  const operatorNames: Record<string, string> = strings.operators;
  const actionNames: Record<string, string> = strings.actions;

  const update = (patch: Partial<RuleDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setInvalid(null);
  };
  const updateCondition = (key: number, patch: Partial<ConditionDraft>) =>
    update({ conditions: draft.conditions.map((c) => (c.key === key ? { ...c, ...patch } : c)) });
  const updateAction = (key: number, patch: Partial<ActionDraft>) =>
    update({ actions: draft.actions.map((a) => (a.key === key ? { ...a, ...patch } : a)) });

  const changeField = (condition: ConditionDraft, field: ConditionDraft['field']) => {
    const flag = isFlagField(field);
    const keepOperator = flag === isFlagField(condition.field);
    const fallback = flag ? 'is_true' : 'contains';
    updateCondition(condition.key, {
      field,
      operator: keepOperator ? condition.operator : fallback,
    });
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const missing = invalidField(draft);
    if (missing) {
      setInvalid(missing);
      document.getElementById(missing)?.focus();
      return;
    }
    save.mutate(
      { id: draft.id, data: ruleInput(accountId, draft) },
      {
        onSuccess: () => {
          toast.success(draft.id ? strings.updated : strings.created);
          onClose();
        },
        onError: () => toast.error(strings.saveFailed),
      },
    );
  };

  const errorProps = (id: string) =>
    invalid === id ? { 'aria-invalid': true, 'aria-describedby': 'rule-error' } : {};

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{draft.id ? strings.editTitle : strings.createTitle}</DialogTitle>
          <DialogDescription>{strings.dialogDescription}</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="rule-name">{strings.name}</Label>
            <Input
              id="rule-name"
              required
              maxLength={255}
              value={draft.name}
              onChange={(e) => update({ name: e.target.value })}
              {...errorProps('rule-name')}
            />
          </div>

          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">{strings.conditions}</legend>
            {draft.conditions.length > 1 && (
              <Select
                value={draft.matchType}
                onValueChange={(v) => update({ matchType: v === 'any' ? 'any' : 'all' })}
              >
                <SelectTrigger aria-label={strings.matchType} className="w-full sm:w-64">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{strings.matchAll}</SelectItem>
                  <SelectItem value="any">{strings.matchAny}</SelectItem>
                </SelectContent>
              </Select>
            )}
            {draft.conditions.map((condition) => (
              <div key={condition.key} className="flex flex-wrap items-center gap-2">
                <Select
                  value={condition.field}
                  onValueChange={(v) => changeField(condition, v as ConditionDraft['field'])}
                >
                  <SelectTrigger aria-label={strings.field} className="w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {withCurrent<string>(RULE_FIELDS, condition.field).map((field) => (
                      <SelectItem key={field} value={field}>
                        {fieldNames[field] ?? field}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={condition.operator}
                  onValueChange={(v) =>
                    updateCondition(condition.key, { operator: v as ConditionDraft['operator'] })
                  }
                >
                  <SelectTrigger aria-label={strings.operator} className="w-44">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {withCurrent<string>(
                      isFlagField(condition.field) ? FLAG_OPERATORS : TEXT_OPERATORS,
                      condition.operator,
                    ).map((operator) => (
                      <SelectItem key={operator} value={operator}>
                        {operatorNames[operator] ?? operator}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!isFlagField(condition.field) && (
                  <Input
                    id={`rule-condition-value-${condition.key}`}
                    aria-label={strings.value}
                    required
                    className="min-w-40 flex-1"
                    value={condition.value}
                    onChange={(e) => updateCondition(condition.key, { value: e.target.value })}
                    {...errorProps(`rule-condition-value-${condition.key}`)}
                  />
                )}
                {draft.conditions.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={strings.removeCondition}
                    onClick={() =>
                      update({ conditions: draft.conditions.filter((c) => c.key !== condition.key) })
                    }
                  >
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </div>
            ))}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => update({ conditions: [...draft.conditions, emptyCondition()] })}
            >
              <Plus />
              {strings.addCondition}
            </Button>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">{strings.actionsLegend}</legend>
            {draft.actions.map((action) => (
              <div key={action.key} className="flex flex-wrap items-center gap-2">
                <Select
                  value={action.choice}
                  onValueChange={(v) =>
                    updateAction(action.key, { choice: v as ActionDraft['choice'] })
                  }
                >
                  <SelectTrigger aria-label={strings.action} className="w-56">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {withCurrent<string>(RULE_ACTIONS, action.choice).map((choice) => (
                      <SelectItem key={choice} value={choice}>
                        {actionNames[choice] ?? choice}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {needsLabel(action.choice) && (
                  <Select
                    value={action.label}
                    onValueChange={(label) => updateAction(action.key, { label })}
                  >
                    <SelectTrigger
                      id={`rule-action-label-${action.key}`}
                      aria-label={strings.label}
                      className="min-w-40 flex-1"
                      {...errorProps(`rule-action-label-${action.key}`)}
                    >
                      <SelectValue placeholder={strings.chooseLabel} />
                    </SelectTrigger>
                    <SelectContent>
                      {(action.label ? withCurrent(labelNames, action.label) : labelNames).map(
                        (name) => (
                          <SelectItem key={name} value={name}>
                            {name}
                          </SelectItem>
                        ),
                      )}
                    </SelectContent>
                  </Select>
                )}
                {draft.actions.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={strings.removeAction}
                    onClick={() =>
                      update({ actions: draft.actions.filter((a) => a.key !== action.key) })
                    }
                  >
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </div>
            ))}
            {labelNames.length === 0 && draft.actions.some((a) => needsLabel(a.choice)) && (
              <p className="text-sm text-muted-foreground">{strings.noLabels}</p>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => update({ actions: [...draft.actions, emptyAction()] })}
            >
              <Plus />
              {strings.addAction}
            </Button>
          </fieldset>

          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="rule-stop">{strings.stopProcessing}</Label>
            <Switch
              id="rule-stop"
              checked={draft.stopProcessing}
              onCheckedChange={(stopProcessing) => update({ stopProcessing })}
            />
          </div>

          {invalid && (
            <p id="rule-error" role="alert" className="text-sm text-destructive">
              {strings.incomplete}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t.common.actions.cancel}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {t.common.actions.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
