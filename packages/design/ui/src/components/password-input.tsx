import * as React from 'react';
import { Eye, EyeOff } from 'lucide-react';

import { Input } from '@weldsuite/ui/components/input';
import { cn } from '@weldsuite/ui/lib/utils';

export interface PasswordInputProps extends Omit<React.ComponentProps<'input'>, 'type'> {
  /** The toggle's name while the password is hidden ("Show password"). */
  showLabel: string;
  /** Its name while the password shows ("Hide password"). */
  hideLabel: string;
}

/**
 * A password field with a toggle that shows what was typed. Pass the
 * `autocomplete` the field needs: `current-password` for a password someone
 * enters, `new-password` for one they choose, so password managers fill or
 * suggest the right one. The toggle is a real button that comes right after
 * the field in the tab order, and never submits the form. It holds no
 * translations.
 */
export function PasswordInput({ showLabel, hideLabel, className, disabled, ...props }: Readonly<PasswordInputProps>) {
  const [visible, setVisible] = React.useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <div className="relative">
      <Input
        {...props}
        type={visible ? 'text' : 'password'}
        disabled={disabled}
        // Typed passwords are no prose: no spelling or capital fixes when shown as text.
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        className={cn('pr-10', className)}
      />
      <button
        type="button"
        onClick={() => setVisible((shown) => !shown)}
        disabled={disabled}
        aria-label={visible ? hideLabel : showLabel}
        aria-pressed={visible}
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 absolute inset-y-0 right-0 inline-flex min-h-6 min-w-9 items-center justify-center rounded-r-md outline-none focus-visible:ring-[3px] disabled:pointer-events-none disabled:opacity-50"
      >
        <Icon className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}
