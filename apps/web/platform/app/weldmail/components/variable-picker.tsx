/**
 * The toolbar button that inserts a `{{placeholder}}` at the caret, in compose
 * and in the email template editor.
 */
import { useState } from 'react';
import { Variable } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@weldsuite/ui/components/command';
import { useI18n } from '@/lib/i18n/provider';

// The variables a send fills in from the recipient's WeldCRM record.
const COMPOSE_VARIABLES = [
  { token: 'first_name', label: 'firstName' },
  { token: 'last_name', label: 'lastName' },
  { token: 'full_name', label: 'fullName' },
  { token: 'email', label: 'email' },
  { token: 'company', label: 'company' },
] as const;

export function VariablePicker({
  onInsert,
  onOpen,
  className,
  side = 'top',
  modal = false,
}: Readonly<{
  /** Called with the placeholder, `{{first_name}}`. */
  onInsert: (placeholder: string) => void;
  /** Called before the menu takes the focus, to remember the caret. */
  onOpen?: () => void;
  className?: string;
  side?: 'top' | 'bottom';
  /** Inside a dialog: keeps the menu clickable and the focus in it. */
  modal?: boolean;
}>) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <Popover
      modal={modal}
      open={open}
      onOpenChange={(next) => {
        if (next) onOpen?.();
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onMouseDown={(e) => e.preventDefault()}
          className={className}
          title={t.mail.toolbar.insertVariable}
          aria-label={t.mail.toolbar.insertVariable}
        >
          <Variable className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-0" align="start" side={side} onCloseAutoFocus={(e) => e.preventDefault()}>
        <Command>
          <CommandInput placeholder={t.mail.toolbar.searchVariables} />
          <CommandList>
            <CommandEmpty>{t.mail.toolbar.noVariablesFound}</CommandEmpty>
            <CommandGroup>
              {COMPOSE_VARIABLES.map((variable) => (
                <CommandItem
                  key={variable.token}
                  value={t.mail.toolbar.variables[variable.label]}
                  keywords={[variable.token]}
                  onSelect={() => {
                    setOpen(false);
                    onInsert(`{{${variable.token}}}`);
                  }}
                >
                  {t.mail.toolbar.variables[variable.label]}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
