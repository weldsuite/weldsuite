import { useState } from 'react';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { useI18n } from '@/lib/i18n/provider';
import { currencyOptions } from '@/lib/weldbooks/currencies';
import { budgetErrors, type BudgetForm, type BudgetLocks } from '../lib/budget';

interface BudgetFieldsProps {
  value: BudgetForm;
  onChange: (next: BudgetForm) => void;
  locks?: BudgetLocks;
}

/** Budget amount, currency and budgeted hours, on the new-project dialog and in the project's settings. */
export function BudgetFields({ value, onChange, locks }: Readonly<BudgetFieldsProps>) {
  const { t } = useI18n();
  const copy = t.flowFinance.budget;
  const errors = budgetErrors(value);
  // An error shows once the person is done with the field, not while they type ("12." on the way to "12.5").
  const [done, setDone] = useState({ amount: false, hours: false });
  const set = (patch: Partial<BudgetForm>) => onChange({ ...value, ...patch });
  const numberField = (key: 'amount' | 'hours', label: string) => {
    const invalid = done[key] && errors[key];
    const finish = () => setDone((prev) => ({ ...prev, [key]: true }));
    return (
    <div className="space-y-2">
      <Label htmlFor={`budget-${key}`} className="text-[13px]">{label}</Label>
      <Input
        id={`budget-${key}`}
        inputMode="decimal"
        autoComplete="off"
        value={value[key]}
        onChange={(e) => set({ [key]: e.target.value })}
        onBlur={finish}
        onKeyDown={(e) => {
          if (e.key === 'Enter') finish();
        }}
        disabled={locks?.[key]}
        aria-invalid={invalid}
        aria-describedby={invalid ? `budget-${key}-error` : undefined}
      />
      {invalid ? (
        <p id={`budget-${key}-error`} className="text-xs text-destructive">{copy.invalid}</p>
      ) : null}
    </div>
    );
  };

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto_1fr]">
      {numberField('amount', copy.amount)}
      <div className="space-y-2">
        <Label htmlFor="budget-currency" className="text-[13px]">{copy.currency}</Label>
        <Select value={value.currency} onValueChange={(currency) => set({ currency })} disabled={locks?.currency}>
          <SelectTrigger id="budget-currency" className="w-full sm:w-24">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {currencyOptions(value.currency).map((code) => (
              <SelectItem key={code} value={code}>{code}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {numberField('hours', copy.hours)}
    </div>
  );
}
