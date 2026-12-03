/**
 * "Template" on the add-item form, under the type choice: no template, or a
 * built-in or workspace one. The form passes only the chosen type's templates.
 */

import { useId } from 'react';
import { Label } from '@weldsuite/ui/components/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import type { TemplateChoice } from '@weldsuite/app-api-client/schemas/weldpass-templates';
import { usePasswordsT } from '../lib/use-passwords-t';
import { ItemIcon } from './item-type-icon';

/** Radix Select can't take an empty value, so "no template" has a name of its own. */
const BLANK = '__blank__';

function Choice({ choice }: Readonly<{ choice: TemplateChoice }>) {
  return (
    <SelectItem value={choice.id}>
      <span className="flex items-center gap-2">
        <ItemIcon type={choice.type} icon={choice.icon} className="text-muted-foreground" />
        {choice.name}
      </span>
    </SelectItem>
  );
}

export function TemplatePicker({
  value,
  choices,
  onChange,
  hint,
}: Readonly<{
  value: string | null;
  choices: readonly TemplateChoice[];
  onChange: (choice: TemplateChoice | null) => void;
  hint?: string;
}>) {
  const tp = usePasswordsT();
  const id = useId();
  const builtIn = choices.filter((choice) => choice.builtIn);
  const own = choices.filter((choice) => !choice.builtIn);
  // An id that isn't offered (a template deleted since) reads as "no template".
  const selected = value && choices.some((choice) => choice.id === value) ? value : BLANK;

  function select(next: string) {
    if (next === BLANK) {
      onChange(null);
      return;
    }
    // Inside a form, Radix echoes a value change through a hidden native
    // select; when the options change in the same render (switching type),
    // that echo reads back '' before the new option exists. Anything not
    // offered is such an echo, not a choice.
    const choice = choices.find((option) => option.id === next);
    if (choice) onChange(choice);
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{tp('templates.startFrom')}</Label>
      <Select value={selected} onValueChange={select}>
        <SelectTrigger id={id} aria-describedby={hint ? `${id}-hint` : undefined}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={BLANK}>{tp('templates.blank')}</SelectItem>
          {builtIn.length > 0 && (
            <>
              <SelectSeparator />
              <SelectGroup>
                <SelectLabel>{tp('templates.groupBuiltIn')}</SelectLabel>
                {builtIn.map((choice) => (
                  <Choice key={choice.id} choice={choice} />
                ))}
              </SelectGroup>
            </>
          )}
          {own.length > 0 && (
            <>
              <SelectSeparator />
              <SelectGroup>
                <SelectLabel>{tp('templates.groupWorkspace')}</SelectLabel>
                {own.map((choice) => (
                  <Choice key={choice.id} choice={choice} />
                ))}
              </SelectGroup>
            </>
          )}
        </SelectContent>
      </Select>
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}
