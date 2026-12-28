/**
 * `SelectPropertyRow` — a Details-tab row whose value is picked from a fixed
 * list (Lifecycle stage, Language, …). Same icon + label + value geometry as
 * `PropertyRow`, with a searchable popover instead of a free-text editor.
 *
 * A stored value that isn't in `options` (e.g. legacy free text saved before
 * the field became a picker) still renders as plain text, and can be replaced
 * or cleared from the list.
 */

import { useState, type ComponentType } from 'react';
import { useTranslations } from '@weldsuite/i18n/client';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@weldsuite/ui/components/command';
import { ClearPickerItem, PickerCheck, PickerFooter, PickerScrollArea } from '@weldsuite/ui/components/picker-menu';
import { setFieldPlaceholder } from './set-field-placeholder';

export interface SelectPropertyOption {
  value: string;
  label: string;
}

export interface SelectPropertyRowProps {
  icon: ComponentType<{ className?: string }>;
  label: string;
  value: string | null | undefined;
  options: SelectPropertyOption[];
  /** The value's name, for when it is not among the options. */
  valueLabel?: string | null;
  /** Called with the picked value, or `null` when the user clears the field. */
  onChange: (next: string | null) => void;
  /**
   * For options that come from the server a page at a time: called with the
   * typed text (`''` when the list closes), and `options` are shown as given.
   */
  onSearchChange?: (query: string) => void;
  /** With `onSearchChange`: the next options are on their way. */
  searching?: boolean;
  /** Placeholder when empty. Falls back to "Set {label}…" (`setFieldPlaceholder`). */
  placeholder?: string;
}

export function SelectPropertyRow({
  icon: Icon,
  label,
  value,
  valueLabel,
  options,
  onChange,
  onSearchChange,
  searching = false,
  placeholder,
}: Readonly<SelectPropertyRowProps>) {
  const st = useTranslations();
  const [open, setOpen] = useState(false);
  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (!next) onSearchChange?.('');
  };
  const selected = value ? options.find((o) => o.value === value) : undefined;
  const display = selected?.label ?? (value ? valueLabel : null) ?? value ?? '';

  return (
    <div className="grid grid-cols-[120px_minmax(0,1fr)_auto] gap-2 items-center group/row min-h-[32px]">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Icon className="h-4 w-4" />
        <span>{label}</span>
      </div>
      <Popover open={open} onOpenChange={changeOpen}>
        <PopoverTrigger asChild>
          {/* No hover box: the value (or placeholder) underlines on hover,
              like the task panel's due date and repeat values. */}
          <button
            type="button"
            aria-label={label}
            className="group/field text-sm min-w-0 justify-self-start min-h-[32px] py-1 text-left cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {display ? (
              <span className="text-foreground break-words [overflow-wrap:anywhere] group-hover/field:underline">{display}</span>
            ) : (
              <span className="text-muted-foreground group-hover/field:underline">
                {placeholder ?? setFieldPlaceholder(st, label)}
              </span>
            )}
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-56 p-0" align="start">
          <Command shouldFilter={!onSearchChange}>
            <CommandInput placeholder={st('sweep.entities.searchEllipsisPlaceholder')} onValueChange={onSearchChange} />
            <CommandList className="max-h-none overflow-visible">
              <PickerScrollArea>
                <CommandEmpty>{searching ? st('common.ui.table.loading') : st('sweep.entities.noResults')}</CommandEmpty>
                <CommandGroup>
                  {options.map((opt) => (
                    <CommandItem
                      key={opt.value}
                      // Filtering here matches the label; without it the id keeps two people with one name apart.
                      value={onSearchChange ? opt.value : opt.label}
                      onSelect={() => {
                        if (opt.value !== value) onChange(opt.value);
                        changeOpen(false);
                      }}
                    >
                      <span className="truncate">{opt.label}</span>
                      <PickerCheck selected={opt.value === value} />
                    </CommandItem>
                  ))}
                </CommandGroup>
              </PickerScrollArea>
              {value ? (
                <PickerFooter>
                  <ClearPickerItem
                    label={st('sweep.entities.clear')}
                    onSelect={() => {
                      onChange(null);
                      changeOpen(false);
                    }}
                  />
                </PickerFooter>
              ) : null}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      <div />
    </div>
  );
}
