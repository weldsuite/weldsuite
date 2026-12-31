/**
 * Editable name/value rows for hidden fields and prefilled answers. The name
 * input offers the known names (question references, hidden fields) as
 * suggestions but takes any valid name.
 */

import { useId } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { useI18n } from '@/lib/i18n/provider';
import type { HiddenFieldValue } from './embed-snippet';

export function KeyValueRows({
  rows,
  onChange,
  suggestions,
}: Readonly<{
  rows: HiddenFieldValue[];
  onChange: (rows: HiddenFieldValue[]) => void;
  suggestions: string[];
}>) {
  const { t } = useI18n();
  const ts = t.weldformsResults.share.prefill;
  const listId = useId();

  const update = (index: number, patch: Partial<HiddenFieldValue>) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  return (
    <div className="space-y-2">
      {suggestions.length > 0 && (
        <datalist id={listId} aria-label={ts.suggestionsLabel}>
          {suggestions.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      )}
      {rows.length > 0 && (
        // Each field carries its own name for assistive tech.
        <div aria-hidden="true" className="flex gap-2 text-sm font-medium">
          <span className="flex-1">{ts.name}</span>
          <span className="flex-1">{ts.value}</span>
          <span className="w-9 shrink-0" />
        </div>
      )}
      {rows.map((row, index) => (
        <div key={index} className="flex items-center gap-2">
          <Input
            list={suggestions.length > 0 ? listId : undefined}
            value={row.name}
            onChange={(e) => update(index, { name: e.target.value })}
            placeholder={ts.namePlaceholder}
            aria-label={ts.name}
            className="min-w-0 flex-1"
            autoComplete="off"
          />
          <Input
            value={row.value}
            onChange={(e) => update(index, { value: e.target.value })}
            placeholder={ts.valuePlaceholder}
            aria-label={ts.value}
            className="min-w-0 flex-1"
            autoComplete="off"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="text-muted-foreground"
            aria-label={ts.removeRow}
            onClick={() => onChange(rows.filter((_, i) => i !== index))}
          >
            <X />
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={() => onChange([...rows, { name: '', value: '' }])}>
        <Plus />
        {ts.add}
      </Button>
    </div>
  );
}
