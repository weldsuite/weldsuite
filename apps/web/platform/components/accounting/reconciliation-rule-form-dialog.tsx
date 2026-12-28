import { useEffect, useState } from 'react';
import { Plus, Trash2, Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { useTranslations } from '@weldsuite/i18n/client';
import {
  useCreateReconciliationRule,
  useUpdateReconciliationRule,
  useAccountingAccounts,
  useAccountingTaxRates,
  useAccountingCustomers,
} from '@/hooks/queries/use-accounting-queries';
import { useBankAccounts } from '@/hooks/queries/use-weldbooks-banking-queries';
import { isBankProcessingAvailable } from '@/hooks/queries/use-weldbooks-processing-queries';
import type {
  Account,
  ReconciliationRule,
  ReconciliationRuleCondition,
  TaxRate,
} from '@/lib/api/domains/weldbooks';
import { taxRateLabel, taxRatesFor } from '@/lib/weldbooks/tax-rate-options';
import type { RuleFormPrefill } from '@/lib/api/domains/weldbooks-processing';

type FieldType = 'text' | 'number' | 'direction' | 'bankAccount';

const BASE_FIELD_VALUES: Array<{ value: ReconciliationRuleCondition['field']; type: FieldType }> = [
  { value: 'description', type: 'text' },
  { value: 'counterpartyName', type: 'text' },
  { value: 'counterpartyIban', type: 'text' },
  { value: 'reference', type: 'text' },
  { value: 'amount', type: 'number' },
];

/** Conditions on the direction of the money and the bank account: the Rust backend only. */
const PROCESSING_FIELD_VALUES: Array<{ value: ReconciliationRuleCondition['field']; type: FieldType }> = [
  { value: 'direction', type: 'direction' },
  { value: 'bankAccountId', type: 'bankAccount' },
];

const TEXT_OPERATORS = ['contains', 'equals', 'starts_with', 'ends_with'] as const;
const NUMBER_OPERATORS = ['equals', 'greater_than', 'less_than', 'between'] as const;
const EQUALS_ONLY = ['equals'] as const;

function operatorsFor(type: FieldType): readonly ReconciliationRuleCondition['operator'][] {
  if (type === 'number') return NUMBER_OPERATORS;
  if (type === 'direction' || type === 'bankAccount') return EQUALS_ONLY;
  return TEXT_OPERATORS;
}

interface RuleFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rule?: ReconciliationRule | null;
  /** A rule that is not saved yet to start from (a suggestion made from a booked line). Ignored while editing. */
  prefill?: RuleFormPrefill | null;
  /** Called with the saved rule once a new one was created. */
  onCreated?: (rule: ReconciliationRule) => void;
}

/** Content-based row keys (field + operator + occurrence counter) so rows are not keyed by array index. */
function conditionRowKeys(conditions: ReconciliationRuleCondition[]): string[] {
  const seen = new Map<string, number>();
  return conditions.map((c) => {
    const base = `${c.field}:${c.operator}`;
    const occurrence = seen.get(base) ?? 0;
    seen.set(base, occurrence + 1);
    return `${base}:${occurrence}`;
  });
}

function newEmptyCondition(): ReconciliationRuleCondition {
  return { field: 'description', operator: 'contains', value: '' };
}

/** The rates a rule may book: those of its category's side of the VAT return, or every active one while there is no category. */
function ratesForCategory(rates: readonly TaxRate[], categoryType: Account['type'] | undefined): TaxRate[] {
  if (!categoryType) return rates.filter((rate) => rate.isActive !== false);
  return taxRatesFor(rates, categoryType === 'revenue' ? 'sales' : 'purchase');
}

export function ReconciliationRuleFormDialog({
  open,
  onOpenChange,
  rule,
  prefill,
  onCreated,
}: Readonly<RuleFormDialogProps>) {
  const st = useTranslations();
  const isEdit = !!rule;
  const processing = isBankProcessingAvailable();
  const FIELD_VALUES = processing ? [...BASE_FIELD_VALUES, ...PROCESSING_FIELD_VALUES] : BASE_FIELD_VALUES;

  const FIELDS: Array<{ value: ReconciliationRuleCondition['field']; label: string; type: FieldType }> =
    FIELD_VALUES.map((f) => ({
      ...f,
      label: st(`sweep.weldbooks.reconciliationRuleForm.field.${f.value}`),
    }));

  const OPERATOR_LABELS: Record<string, string> = {
    contains: st('sweep.weldbooks.reconciliationRuleForm.operator.contains'),
    equals: st('sweep.weldbooks.reconciliationRuleForm.operator.equals'),
    starts_with: st('sweep.weldbooks.reconciliationRuleForm.operator.startsWith'),
    ends_with: st('sweep.weldbooks.reconciliationRuleForm.operator.endsWith'),
    greater_than: st('sweep.weldbooks.reconciliationRuleForm.operator.greaterThan'),
    less_than: st('sweep.weldbooks.reconciliationRuleForm.operator.lessThan'),
    between: st('sweep.weldbooks.reconciliationRuleForm.operator.between'),
  };

  const [name, setName] = useState('');
  const [priority, setPriority] = useState(0);
  const [matchMode, setMatchMode] = useState<'all' | 'any'>('all');
  const [isActive, setIsActive] = useState(true);
  const [conditions, setConditions] = useState<ReconciliationRuleCondition[]>([
    newEmptyCondition(),
  ]);
  const [categoryAccountId, setCategoryAccountId] = useState<string>('');
  const [taxRateId, setTaxRateId] = useState<string>('');
  const [contactId, setContactId] = useState<string>('');
  const [descriptionOverride, setDescriptionOverride] = useState('');

  const { data: accountsRes } = useAccountingAccounts();
  const { data: taxRatesRes } = useAccountingTaxRates();
  const { data: contactsRes } = useAccountingCustomers({ pageSize: 100 });
  const { data: bankAccountsRes } = useBankAccounts(undefined, { enabled: open && processing });
  const bankAccountOptions = bankAccountsRes?.data ?? [];

  const accountOptions = (accountsRes?.data ?? []).filter(
    (a) => a.type === 'expense' || a.type === 'revenue',
  );
  // The category says whether the rule books a sale or a purchase: only the rates of that side are offered.
  // A rate that is not (or no longer) offered stays listed on the rule that already uses it.
  const categoryType = accountOptions.find((account) => account.id === categoryAccountId)?.type;
  const allRates = taxRatesRes?.data ?? [];
  const offeredRates = ratesForCategory(allRates, categoryType);
  const taxRateOptions = allRates.filter((rate) => rate.id === taxRateId || offeredRates.includes(rate));
  const contactOptions = contactsRes?.data ?? [];

  useEffect(() => {
    if (!open) return;
    if (rule) {
      setName(rule.name ?? '');
      setPriority(rule.priority ?? 0);
      setMatchMode(rule.matchMode ?? 'all');
      setIsActive(rule.isActive !== false);
      setConditions(
        rule.conditions && rule.conditions.length > 0
          ? rule.conditions
          : [newEmptyCondition()],
      );
      setCategoryAccountId(rule.actions?.categoryAccountId ?? '');
      setTaxRateId(rule.actions?.taxRateId ?? '');
      setContactId(rule.actions?.contactId ?? '');
      setDescriptionOverride(rule.actions?.description ?? '');
    } else if (prefill) {
      setName(prefill.name ?? '');
      setPriority(0);
      setMatchMode(prefill.matchMode ?? 'all');
      setIsActive(true);
      setConditions(prefill.conditions.length > 0 ? prefill.conditions : [newEmptyCondition()]);
      setCategoryAccountId(prefill.actions?.categoryAccountId ?? '');
      setTaxRateId(prefill.actions?.taxRateId ?? '');
      setContactId(prefill.actions?.contactId ?? '');
      setDescriptionOverride(prefill.actions?.description ?? '');
    } else {
      setName('');
      setPriority(0);
      setMatchMode('all');
      setIsActive(true);
      setConditions([newEmptyCondition()]);
      setCategoryAccountId('');
      setTaxRateId('');
      setContactId('');
      setDescriptionOverride('');
    }
  }, [open, rule, prefill]);

  const createMutation = useCreateReconciliationRule();
  const updateMutation = useUpdateReconciliationRule();
  const pending = createMutation.isPending || updateMutation.isPending;
  const errorMessage =
    (createMutation.error as Error | null)?.message ??
    (updateMutation.error as Error | null)?.message ??
    null;

  const actionsEmpty =
    !categoryAccountId && !taxRateId && !contactId && !descriptionOverride;
  const conditionsInvalid = conditions.some(
    (c) => c.value === '' || c.value === null || c.value === undefined,
  );
  const canSubmit = !!name && !actionsEmpty && !conditionsInvalid && !pending;
  const rowKeys = conditionRowKeys(conditions);
  const saveLabel = isEdit
    ? st('sweep.weldbooks.reconciliationRuleForm.saveRule')
    : st('sweep.weldbooks.reconciliationRuleForm.createRule');

  const updateCondition = (idx: number, patch: Partial<ReconciliationRuleCondition>) => {
    setConditions((prev) =>
      prev.map((c, i) => (i === idx ? ({ ...c, ...patch } as ReconciliationRuleCondition) : c)),
    );
  };

  const addCondition = () => setConditions((prev) => [...prev, newEmptyCondition()]);
  const removeCondition = (idx: number) =>
    setConditions((prev) => prev.filter((_, i) => i !== idx));

  const handleSubmit = () => {
    const payload = {
      name,
      priority,
      matchMode,
      isActive,
      conditions: conditions.map((c) => ({
        ...c,
        // coerce numeric fields stored as strings in inputs
        value: c.field === 'amount' ? Number(c.value) : c.value,
        ...(c.operator === 'between' && c.value2 !== undefined
          ? { value2: Number(c.value2) }
          : {}),
      })),
      actions: {
        ...(categoryAccountId ? { categoryAccountId } : {}),
        ...(taxRateId ? { taxRateId } : {}),
        ...(contactId ? { contactId } : {}),
        ...(descriptionOverride ? { description: descriptionOverride } : {}),
      },
    };
    if (isEdit && rule) {
      updateMutation.mutate(
        { id: rule.id, data: payload },
        { onSuccess: () => onOpenChange(false) },
      );
    } else {
      createMutation.mutate(payload, {
        onSuccess: (res) => {
          onOpenChange(false);
          if (res?.data) onCreated?.(res.data);
        },
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? st('sweep.weldbooks.reconciliationRuleForm.editTitle') : st('sweep.weldbooks.reconciliationRuleForm.newTitle')}</DialogTitle>
          <DialogDescription>
            {st('sweep.weldbooks.reconciliationRuleForm.description')}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <Label htmlFor="rule-name">{st('sweep.weldbooks.name')}</Label>
              <Input
                id="rule-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={st('accounting.reconciliationRuleForm.namePlaceholder')}
                autoFocus
              />
            </div>
            <div>
              <Label htmlFor="rule-priority">{st('sweep.weldbooks.reconciliationRuleForm.priorityLabel')}</Label>
              <Input
                id="rule-priority"
                type="number"
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value))}
              />
            </div>
          </div>

          <div>
            <Label>{st('sweep.weldbooks.reconciliationRuleForm.matchModeLabel')}</Label>
            <RadioGroup
              value={matchMode}
              onValueChange={(v) => setMatchMode(v as 'all' | 'any')}
              className="flex gap-4 mt-1"
            >
              <label className="flex items-center gap-2 text-sm">
                <RadioGroupItem value="all" />
                {st('sweep.weldbooks.reconciliationRuleForm.matchAll')}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <RadioGroupItem value="any" />
                {st('sweep.weldbooks.reconciliationRuleForm.matchAny')}
              </label>
            </RadioGroup>
          </div>

          <div className="space-y-2">
            <Label>{st('sweep.weldbooks.reconciliationRuleForm.conditionsLabel')}</Label>
            {conditions.map((c, idx) => {
              const rowKey = rowKeys[idx];
              const fieldDef = FIELDS.find((f) => f.value === c.field) ?? FIELDS[0]!;
              const operators = operatorsFor(fieldDef.type);
              return (
                <div key={rowKey} className="flex items-start gap-2">
                  <Select
                    value={c.field}
                    onValueChange={(v) => {
                      const newField = v as ReconciliationRuleCondition['field'];
                      const newDef = FIELDS.find((f) => f.value === newField) ?? FIELDS[0]!;
                      const validOps = operatorsFor(newDef.type);
                      updateCondition(idx, {
                        field: newField,
                        operator: validOps.includes(c.operator) ? c.operator : validOps[0]!,
                        value: '',
                        value2: undefined,
                      });
                    }}
                  >
                    <SelectTrigger
                      className="w-48"
                      aria-label={st('sweep.weldbooks.reconciliationRuleForm.conditionFieldLabel').replace('{n}', String(idx + 1))}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {FIELDS.map((f) => (
                        <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select
                    value={c.operator}
                    onValueChange={(v) =>
                      updateCondition(idx, {
                        operator: v as ReconciliationRuleCondition['operator'],
                        value2: v === 'between' ? c.value2 ?? 0 : undefined,
                      })
                    }
                  >
                    <SelectTrigger
                      className="w-40"
                      aria-label={st('sweep.weldbooks.reconciliationRuleForm.conditionOperatorLabel').replace('{n}', String(idx + 1))}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {operators.map((op) => (
                        <SelectItem key={op} value={op}>
                          {OPERATOR_LABELS[op]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {fieldDef.type === 'direction' || fieldDef.type === 'bankAccount' ? (
                    <Select
                      value={String(c.value ?? '')}
                      onValueChange={(v) => updateCondition(idx, { value: v })}
                    >
                      <SelectTrigger
                        className="flex-1"
                        aria-label={st('sweep.weldbooks.reconciliationRuleForm.conditionValueLabel').replace('{n}', String(idx + 1))}
                      >
                        <SelectValue placeholder={st('sweep.weldbooks.reconciliationRuleForm.chooseValuePlaceholder')} />
                      </SelectTrigger>
                      <SelectContent>
                        {fieldDef.type === 'direction' ? (
                          <>
                            <SelectItem value="in">{st('sweep.weldbooks.reconciliationRuleForm.directionIn')}</SelectItem>
                            <SelectItem value="out">{st('sweep.weldbooks.reconciliationRuleForm.directionOut')}</SelectItem>
                          </>
                        ) : (
                          bankAccountOptions.map((ba) => (
                            <SelectItem key={ba.id} value={ba.id}>
                              {ba.name}
                            </SelectItem>
                          ))
                        )}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input
                      type={fieldDef.type === 'number' ? 'number' : 'text'}
                      value={String(c.value ?? '')}
                      onChange={(e) =>
                        updateCondition(idx, { value: e.target.value })
                      }
                      placeholder={st('sweep.weldbooks.reconciliationRuleForm.valuePlaceholder')}
                      aria-label={st('sweep.weldbooks.reconciliationRuleForm.conditionValueLabel').replace('{n}', String(idx + 1))}
                      className="flex-1"
                    />
                  )}
                  {c.operator === 'between' ? (
                    <Input
                      type="number"
                      value={String(c.value2 ?? '')}
                      onChange={(e) =>
                        updateCondition(idx, { value2: Number(e.target.value) })
                      }
                      placeholder={st('sweep.weldbooks.reconciliationRuleForm.andPlaceholder')}
                      aria-label={st('sweep.weldbooks.reconciliationRuleForm.conditionValue2Label').replace('{n}', String(idx + 1))}
                      className="w-28"
                    />
                  ) : null}
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => removeCondition(idx)}
                    disabled={conditions.length === 1}
                    aria-label={st('sweep.weldbooks.reconciliationRuleForm.removeCondition').replace('{n}', String(idx + 1))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              );
            })}
            <Button variant="outline" size="sm" onClick={addCondition}>
              <Plus className="h-4 w-4 mr-1" />
              {st('sweep.weldbooks.reconciliationRuleForm.addCondition')}
            </Button>
          </div>

          <div className="space-y-2 border-t pt-4">
            <div>
              <Label>{st('sweep.weldbooks.reconciliationRuleForm.actionsLabel')}</Label>
              <p className="text-xs text-muted-foreground">
                {st('sweep.weldbooks.reconciliationRuleForm.actionsDescription')}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="rule-category-account" className="text-xs">{st('sweep.weldbooks.reconciliationRuleForm.categoryAccountLabel')}</Label>
                <Select value={categoryAccountId} onValueChange={setCategoryAccountId}>
                  <SelectTrigger id="rule-category-account">
                    <SelectValue placeholder={st('sweep.weldbooks.reconciliationRuleForm.nonePlaceholder')} />
                  </SelectTrigger>
                  <SelectContent>
                    {accountOptions.map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.code} — {a.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="rule-tax-rate" className="text-xs">{st('sweep.weldbooks.reconciliationRuleForm.taxRateLabel')}</Label>
                <Select value={taxRateId} onValueChange={setTaxRateId}>
                  <SelectTrigger id="rule-tax-rate">
                    <SelectValue placeholder={st('sweep.weldbooks.reconciliationRuleForm.nonePlaceholder')} />
                  </SelectTrigger>
                  <SelectContent>
                    {taxRateOptions.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {taxRateLabel(t)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="rule-contact" className="text-xs">{st('sweep.weldbooks.reconciliationRuleForm.contactLabel')}</Label>
                <Select value={contactId} onValueChange={setContactId}>
                  <SelectTrigger id="rule-contact">
                    <SelectValue placeholder={st('sweep.weldbooks.reconciliationRuleForm.nonePlaceholder')} />
                  </SelectTrigger>
                  <SelectContent>
                    {contactOptions.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.companyName || c.name || c.email || c.id}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="rule-description-override" className="text-xs">{st('sweep.weldbooks.reconciliationRuleForm.descriptionOverrideLabel')}</Label>
                <Input
                  id="rule-description-override"
                  value={descriptionOverride}
                  onChange={(e) => setDescriptionOverride(e.target.value)}
                  placeholder={st('sweep.weldbooks.reconciliationRuleForm.optionalPlaceholder')}
                />
              </div>
            </div>
            {actionsEmpty ? (
              <p className="text-xs text-muted-foreground">
                {st('sweep.weldbooks.reconciliationRuleForm.actionsEmptyHint')}
              </p>
            ) : null}
          </div>

          <label className="flex items-center gap-2 border-t pt-4">
            <Checkbox checked={isActive} onCheckedChange={(v) => setIsActive(!!v)} />
            <span className="text-sm">{st('sweep.weldbooks.reconciliationRuleForm.activeLabel')}</span>
          </label>
        </div>

        {errorMessage ? (
          <p className="text-sm text-destructive">{errorMessage}</p>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            {st('sweep.weldbooks.cancel')}
          </Button>
          <Button onClick={handleSubmit} disabled={!canSubmit}>
            {pending ? (
              <><Loader2 className="h-4 w-4 mr-1 animate-spin" />{st('sweep.weldbooks.saving')}</>
            ) : (
              saveLabel
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
