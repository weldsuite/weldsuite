/**
 * Custom fields as an editable list (ADR PASS-012): an item's, with their
 * values, or a template's, without. The list is controlled: every change
 * hands the whole new list to `onChange`.
 *
 * Rows are keyed by the field's id, so moving one keeps its inputs (and what
 * is typed in them) attached to it; the move is announced once, and focus
 * stays on the button that moved it.
 */

import { useEffect, useId, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, Plus, Trash2, Wand2 } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import {
  MAX_CUSTOM_FIELDS,
  MAX_CUSTOM_FIELD_LABEL,
  MAX_CUSTOM_FIELD_VALUE,
  WELDPASS_CUSTOM_FIELD_KINDS,
  type WeldPassCustomFieldKind,
} from '@weldsuite/app-api-client/schemas/weldpass-passwords';
import {
  newCustomFieldId,
  type CustomFieldFormValue,
} from '@weldsuite/app-api-client/schemas/weldpass-templates';
import { usePasswordsT, type PasswordsT } from '../lib/use-passwords-t';
import { PasswordGenerator } from './password-generator';

export interface CustomFieldErrors {
  label?: string;
  value?: string;
}

/** Inputs that hold identifiers, keys and addresses: no autocorrect or capitals. */
const VERBATIM = {
  autoComplete: 'off',
  autoCapitalize: 'off',
  autoCorrect: 'off',
  spellCheck: false,
} as const;

export function CustomFieldsEditor({
  fields,
  onChange,
  withValues = true,
  errors,
  max = MAX_CUSTOM_FIELDS,
}: Readonly<{
  fields: readonly CustomFieldFormValue[];
  onChange: (next: CustomFieldFormValue[]) => void;
  /** False for a template: its fields have no values. */
  withValues?: boolean;
  errors?: (index: number) => CustomFieldErrors | undefined;
  max?: number;
}>) {
  const tp = usePasswordsT();
  const baseId = useId();
  const domId = (fieldId: string, part: string) => `${baseId}-${fieldId}-${part}`;
  const addId = `${baseId}-add`;

  const [announcement, setAnnouncement] = useState('');
  // The element to focus once the list has re-rendered.
  const focusAfterRender = useRef<string[] | null>(null);

  useEffect(() => {
    const candidates = focusAfterRender.current;
    if (!candidates) return;
    focusAfterRender.current = null;
    for (const id of candidates) {
      const element = document.getElementById(id) as HTMLElement | null;
      if (element && !(element as HTMLButtonElement).disabled) {
        element.focus();
        return;
      }
    }
  });

  const nameOf = (field: CustomFieldFormValue) =>
    field.label.trim() || tp('customFields.unnamed');

  function update(index: number, change: Partial<CustomFieldFormValue>) {
    onChange(fields.map((field, i) => (i === index ? { ...field, ...change } : field)));
  }

  function move(index: number, by: -1 | 1) {
    const target = index + by;
    if (target < 0 || target >= fields.length) return;
    const next = [...fields];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    // At the top or bottom its own button is disabled: the other one takes focus.
    const here = by < 0 ? 'up' : 'down';
    const other = by < 0 ? 'down' : 'up';
    focusAfterRender.current = [domId(moved.id, here), domId(moved.id, other)];
    setAnnouncement(
      tp('customFields.moved', {
        label: nameOf(moved),
        position: target + 1,
        count: next.length,
      }),
    );
    onChange(next);
  }

  function remove(index: number) {
    const next = fields.filter((_, i) => i !== index);
    const after = next[index] ?? next[index - 1];
    focusAfterRender.current = after ? [domId(after.id, 'remove')] : [addId];
    onChange(next);
  }

  function add() {
    if (fields.length >= max) return;
    const field: CustomFieldFormValue = {
      id: newCustomFieldId(fields),
      label: '',
      kind: 'text',
      value: '',
    };
    focusAfterRender.current = [domId(field.id, 'label')];
    onChange([...fields, field]);
  }

  return (
    <div className="space-y-3">
      <p role="status" className="sr-only">
        {announcement}
      </p>

      {fields.length > 0 && (
        <ol className="space-y-3">
          {fields.map((field, index) => {
            const fieldErrors = errors?.(index);
            const name = nameOf(field);
            const labelErrorId = domId(field.id, 'label-error');
            return (
              <li key={field.id} className="space-y-2 rounded-md border p-3">
                <div className="flex items-start gap-2">
                  <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[minmax(0,1fr)_11rem]">
                    <div className="space-y-1">
                      <Label htmlFor={domId(field.id, 'label')} className="sr-only">
                        {tp('customFields.label')}
                      </Label>
                      <Input
                        id={domId(field.id, 'label')}
                        value={field.label}
                        placeholder={tp('customFields.labelPlaceholder')}
                        maxLength={MAX_CUSTOM_FIELD_LABEL}
                        autoComplete="off"
                        aria-invalid={fieldErrors?.label ? true : undefined}
                        aria-describedby={fieldErrors?.label ? labelErrorId : undefined}
                        onChange={(event) => update(index, { label: event.target.value })}
                      />
                      {fieldErrors?.label && (
                        <p id={labelErrorId} className="text-xs text-destructive">
                          {fieldErrors.label}
                        </p>
                      )}
                    </div>
                    <Select
                      value={field.kind}
                      onValueChange={(kind) =>
                        update(index, { kind: kind as WeldPassCustomFieldKind })
                      }
                    >
                      <SelectTrigger
                        className="w-full"
                        aria-label={`${tp('customFields.kind')}: ${name}`}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {WELDPASS_CUSTOM_FIELD_KINDS.map((kind) => (
                          <SelectItem key={kind} value={kind}>
                            {tp(`customFields.kinds.${kind}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex shrink-0 items-center">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      id={domId(field.id, 'up')}
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                      aria-label={tp('customFields.moveUp', { label: name })}
                      title={tp('customFields.moveUp', { label: name })}
                    >
                      <ArrowUp className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      id={domId(field.id, 'down')}
                      disabled={index === fields.length - 1}
                      onClick={() => move(index, 1)}
                      aria-label={tp('customFields.moveDown', { label: name })}
                      title={tp('customFields.moveDown', { label: name })}
                    >
                      <ArrowDown className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      id={domId(field.id, 'remove')}
                      onClick={() => remove(index)}
                      aria-label={tp('customFields.remove', { label: name })}
                      title={tp('customFields.remove', { label: name })}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                {withValues && (
                  <CustomFieldValueInput
                    tp={tp}
                    id={domId(field.id, 'value')}
                    field={field}
                    name={name}
                    error={fieldErrors?.value}
                    onChange={(value) => update(index, { value })}
                  />
                )}
              </li>
            );
          })}
        </ol>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          id={addId}
          onClick={add}
          disabled={fields.length >= max}
        >
          <Plus className="mr-1.5 h-4 w-4" />
          {tp('customFields.add')}
        </Button>
        {fields.length >= max && (
          <p className="text-xs text-muted-foreground">{tp('customFields.limit', { max })}</p>
        )}
      </div>
    </div>
  );
}

/** A field's value, edited the way its kind wants it. */
function CustomFieldValueInput({
  tp,
  id,
  field,
  name,
  error,
  onChange,
}: Readonly<{
  tp: PasswordsT;
  id: string;
  field: CustomFieldFormValue;
  /** The field's label, or the "unnamed" fallback: the input's accessible name. */
  name: string;
  error?: string;
  onChange: (value: string) => void;
}>) {
  const [shown, setShown] = useState(false);
  const [generating, setGenerating] = useState(false);
  const errorId = `${id}-error`;

  const common = {
    id,
    value: field.value,
    maxLength: MAX_CUSTOM_FIELD_VALUE,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? errorId : undefined,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onChange(event.target.value),
  };

  let input: React.ReactNode;
  switch (field.kind) {
    case 'multiline':
      input = <Textarea rows={3} {...common} />;
      break;
    case 'hidden':
      input = (
        <div className="flex gap-2">
          <Input
            {...common}
            {...VERBATIM}
            type={shown ? 'text' : 'password'}
            // Not the person's own password: keep the browser from filling one in.
            autoComplete="new-password"
            className="font-mono"
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => setShown((value) => !value)}
            aria-pressed={shown}
            aria-label={tp(shown ? 'customFields.hide' : 'customFields.show', { label: name })}
            title={tp(shown ? 'customFields.hide' : 'customFields.show', { label: name })}
          >
            {shown ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => setGenerating((open) => !open)}
            aria-expanded={generating}
            aria-label={tp('generator.open')}
            title={tp('generator.open')}
          >
            <Wand2 className="h-4 w-4" />
          </Button>
        </div>
      );
      break;
    case 'url':
      input = <Input {...common} {...VERBATIM} inputMode="url" placeholder="https://" />;
      break;
    case 'email':
      input = <Input {...common} {...VERBATIM} inputMode="email" />;
      break;
    case 'phone':
      input = <Input {...common} {...VERBATIM} type="tel" inputMode="tel" />;
      break;
    case 'date':
      input = <Input {...common} type="date" className="w-auto" />;
      break;
    default:
      input = <Input {...common} autoComplete="off" />;
  }

  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="sr-only">
        {name}
      </Label>
      {input}
      {field.kind === 'hidden' && generating && (
        <PasswordGenerator
          onCancel={() => setGenerating(false)}
          onUse={(generated) => {
            onChange(generated);
            setShown(true);
            setGenerating(false);
          }}
        />
      )}
      {error && (
        <p id={errorId} className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
