/**
 * "Choose your new email address" on the sign-up form, for somebody without
 * one: the name before our own domain, looked up while it is typed.
 */

import { useEffect, useState } from 'react';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { checkNewAddress, type NewAddressRefusal } from '@/lib/auth/oidc/sign-in-api';
import { getTranslations } from '@/lib/i18n';

export type NewAddressStatus =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'available'; email: string }
  | { kind: NewAddressRefusal };

/** Typing pauses this long before the name is looked up. */
const PAUSE_MS = 400;

/** Whether `name` can be had. A look-up that fails says nothing: signing up checks again. */
export function useNewAddressStatus(name: string): NewAddressStatus {
  const [found, setFound] = useState<{ name: string; status: NewAddressStatus } | null>(null);
  const typed = name.trim();
  useEffect(() => {
    if (!typed) return;
    let current = true;
    const timer = setTimeout(() => {
      checkNewAddress(typed)
        .then((answer): NewAddressStatus => (answer.available ? { kind: 'available', email: answer.email } : { kind: answer.reason }))
        .catch((): NewAddressStatus => ({ kind: 'idle' }))
        .then((status) => {
          if (current) setFound({ name: typed, status });
        });
    }, PAUSE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [typed]);
  if (!typed) return { kind: 'idle' };
  return found?.name === typed ? found.status : { kind: 'checking' };
}

export interface NewAddressFieldProps {
  /** Without the `@`. */
  domain: string;
  name: string;
  status: NewAddressStatus;
  disabled: boolean;
  className: string;
  onNameChange: (name: string) => void;
}

export function NewAddressField({ domain, name, status, disabled, className, onNameChange }: Readonly<NewAddressFieldProps>) {
  const t = getTranslations('common').auth.register.newAddress;
  const refused = status.kind === 'invalid' || status.kind === 'reserved' || status.kind === 'taken';
  const message = {
    idle: '',
    checking: t.checking,
    available: status.kind === 'available' ? t.available.replace('{email}', status.email) : '',
    invalid: t.invalid,
    reserved: t.reserved,
    taken: t.taken,
  }[status.kind];
  let tone = 'text-gray-500';
  if (refused) tone = 'text-red-600';
  else if (status.kind === 'available') tone = 'text-green-700';

  return (
    <div>
      <Label htmlFor="newAddress" className="mb-2 block text-gray-900">{t.addressLabel}</Label>
      <p id="newAddress-hint" className="mb-2 text-xs text-gray-500">{t.addressHint}</p>
      <div className="flex items-center gap-2">
        <Input
          id="newAddress"
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={40}
          placeholder={t.addressPlaceholder}
          value={name}
          // An address typed or filled in whole: the domain is already there.
          onChange={(e) => onNameChange(e.target.value.split('@')[0])}
          required
          disabled={disabled}
          aria-describedby="newAddress-hint newAddress-domain newAddress-status"
          aria-invalid={refused}
          className={className}
        />
        {/* What a password manager saves: signing in takes the whole address. */}
        <input type="email" name="username" autoComplete="username" value={name.trim() ? `${name.trim()}@${domain}` : ''} readOnly hidden />
        <span id="newAddress-domain" className="shrink-0 text-[14px] text-gray-900">@{domain}</span>
      </div>
      <output id="newAddress-status" htmlFor="newAddress" className={`mt-1 block min-h-4 text-xs break-words ${tone}`}>
        {message}
      </output>
    </div>
  );
}
