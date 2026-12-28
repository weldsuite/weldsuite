'use client';

import * as React from 'react';
import { Input } from '@weldsuite/ui/components/input';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Label } from '@weldsuite/ui/components/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { Badge } from '@weldsuite/ui/components/badge';
import { Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import { calendarDayInputValue } from '@/lib/calendar-day';
import type { CustomFieldDefinition } from '@/hooks/use-custom-fields';
import { asText } from '@weldsuite/text';
import { MemberSelect } from '@/components/team/member-select';
import { FileFieldControl } from '@/components/custom-fields/file-field';

/**
 * One form control per custom-field type.
 *
 * Shared by the create dialog and the record detail editor so a field renders
 * and coerces identically in both — a value typed in one place and edited in
 * the other must round-trip through the same code, or the two drift on things
 * like empty-string-versus-null.
 */

interface FieldInputProps {
  /** Id of the control, which the field's label names. */
  id?: string;
  field: CustomFieldDefinition;
  value: unknown;
  onChange: (value: unknown) => void;
  disabled?: boolean;
  /** A file is on its way: the form waits with saving. */
  onUploadingChange?: (uploading: boolean) => void;
}

export function FieldInput({ id, field, value, onChange, disabled, onUploadingChange }: Readonly<FieldInputProps>) {
  switch (field.fieldType) {
    case 'textarea':
      return (
        <Textarea
          id={id}
          value={(value as string) ?? ''}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          rows={4}
        />
      );

    case 'number':
    case 'currency':
      return (
        <Input
          id={id}
          type="number"
          value={value === null || value === undefined ? '' : asText(value)}
          // Empty string clears the value rather than becoming NaN — the API
          // treats null as "clear this field".
          onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
          disabled={disabled}
        />
      );

    case 'rating': {
      const current = typeof value === 'number' ? value : 0;
      return (
        <div className="flex items-center gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              disabled={disabled}
              // Clicking the current rating clears it — otherwise a rating set
              // by mistake can never be unset.
              onClick={() => onChange(current === n ? null : n)}
              className="rounded p-0.5 transition-colors hover:bg-muted disabled:opacity-50"
              aria-label={`${n}`}
            >
              <Star
                className={cn(
                  'h-5 w-5',
                  n <= current ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground',
                )}
              />
            </button>
          ))}
        </div>
      );
    }

    case 'boolean':
      return (
        <Checkbox
          id={id}
          checked={!!value}
          onCheckedChange={(checked) => onChange(!!checked)}
          disabled={disabled}
        />
      );

    case 'date':
      return (
        <Input
          id={id}
          type="date"
          // Values can arrive as ISO timestamps; <input type="date"> wants the day.
          value={calendarDayInputValue(value)}
          onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
          disabled={disabled}
        />
      );

    case 'single_select':
      return (
        <Select
          value={(value as string) ?? ''}
          onValueChange={(next) => onChange(next === '__clear__' ? null : next)}
          disabled={disabled}
        >
          <SelectTrigger id={id}>
            <SelectValue placeholder="—" />
          </SelectTrigger>
          <SelectContent>
            {!field.required ? <SelectItem value="__clear__">—</SelectItem> : null}
            {(field.options ?? []).map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );

    case 'multi_select': {
      const selected = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div className="flex flex-wrap gap-1.5">
          {(field.options ?? []).map((option) => {
            const isOn = selected.includes(option.value);
            return (
              // A real <button>, not a clickable Badge: a div with onClick is
              // not focusable and exposes no pressed state, so a keyboard user
              // could not set or clear a multi-select field at all — making the
              // whole record form unusable without a pointer.
              <button
                key={option.value}
                type="button"
                disabled={disabled}
                aria-pressed={isOn}
                className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                onClick={() =>
                  onChange(
                    isOn
                      ? selected.filter((v) => v !== option.value)
                      : [...selected, option.value],
                  )
                }
              >
                <Badge variant={isOn ? 'default' : 'outline'} className="cursor-pointer select-none">
                  {option.label}
                </Badge>
              </button>
            );
          })}
        </div>
      );
    }

    case 'email':
      return (
        <Input
          id={id}
          type="email"
          value={(value as string) ?? ''}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
        />
      );

    case 'url':
      return (
        <Input
          id={id}
          type="url"
          value={(value as string) ?? ''}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          placeholder="https://"
        />
      );

    case 'phone':
      return (
        <Input
          id={id}
          type="tel"
          value={(value as string) ?? ''}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
        />
      );

    case 'user_ref':
      return (
        <MemberSelect
          id={id}
          value={asText(value ?? '')}
          onChange={(userId) => onChange(userId || null)}
          allowClear={!field.required}
          disabled={disabled}
        />
      );

    case 'file':
      return (
        <FileFieldControl
          id={id}
          label={field.name}
          value={value}
          onChange={onChange}
          onUploadingChange={onUploadingChange}
          disabled={disabled}
        />
      );

    default:
      return (
        <Input
          id={id}
          value={(value as string) ?? ''}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
        />
      );
  }
}

/** A labelled field row, grouped by the definition's `group` where present. */
export function FieldRow({
  field,
  value,
  onChange,
  disabled,
  onUploadingChange,
}: Readonly<Omit<FieldInputProps, 'id'>>) {
  const id = React.useId();
  // These are a row of buttons: nothing for a label to point at.
  const isGroup = field.fieldType === 'rating' || field.fieldType === 'multi_select';
  return (
    <div className="space-y-1.5">
      <Label htmlFor={isGroup ? undefined : id} className="flex items-center gap-1 text-sm">
        {field.name}
        {field.required ? <span className="text-destructive">*</span> : null}
      </Label>
      <FieldInput
        id={id}
        field={field}
        value={value}
        onChange={onChange}
        disabled={disabled}
        onUploadingChange={onUploadingChange}
      />
      {field.description ? (
        <p className="text-xs text-muted-foreground">{field.description}</p>
      ) : null}
    </div>
  );
}

/** Group definitions by their `group`, preserving each group's field order. */
export function groupFields(
  fields: CustomFieldDefinition[],
): Array<{ group: string | null; fields: CustomFieldDefinition[] }> {
  const groups = new Map<string, CustomFieldDefinition[]>();
  const ungrouped: CustomFieldDefinition[] = [];

  for (const field of [...fields].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))) {
    if (!field.group) {
      ungrouped.push(field);
      continue;
    }
    const list = groups.get(field.group) ?? [];
    list.push(field);
    groups.set(field.group, list);
  }

  return [
    ...(ungrouped.length > 0 ? [{ group: null, fields: ungrouped }] : []),
    ...[...groups.entries()].map(([group, groupFieldList]) => ({
      group,
      fields: groupFieldList,
    })),
  ];
}
