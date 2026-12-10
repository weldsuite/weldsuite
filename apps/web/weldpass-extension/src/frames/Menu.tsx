/**
 * The inline menu (`menu.html`), framed into the page by the content script.
 * The page can't read it: it is an extension page in a cross-origin frame.
 *
 * It lists the saved logins for the field's frame (metadata only), the 2FA
 * codes on a one-time-code field, or a generated password on a sign-up or
 * change-password field. A pick goes to the worker, which reveals the login
 * and sends it to that frame alone; this page never sees a saved password.
 *
 * When the site runs its passkey autofill flow (a conditional
 * `navigator.credentials.get`), WeldPass's passkeys for it come first
 * (ADR PASS-013): a pick has the server sign, and the answer goes to the
 * page; this page never sees a key or a signature.
 */

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Fingerprint, KeyRound, RefreshCw, ShieldCheck, X } from 'lucide-react';
import {
  generatePassword,
  passwordStrength,
  type PasswordStrength,
} from '@weldsuite/app-api-client/schemas/weldpass-passwords';
import { t, type MessageKey } from '../lib/i18n';
import { frameParams, menuRequest } from '../lib/messaging';
import type { MenuContext, MenuItem, MenuOutcome, MenuPasskey } from '../lib/protocol';
import { serverLabel } from '../lib/server';
import { Brand, IconButton, cx } from '../popup/ui';
import { moveFocus, supportsTrackVisibility, useClickGuard } from './guard';

const { nonce, keyboard } = frameParams();

const OUTCOME: Record<Exclude<MenuOutcome, { ok: true }>['reason'], MessageKey> = {
  expired: 'menuExpired',
  refused: 'fillHostMismatch',
  'no-fields': 'fillNoFields',
  'page-changed': 'fillPageChanged',
  reverify: 'passkeyReverify',
  error: 'errorGeneric',
};

const STRENGTH: Record<PasswordStrength, MessageKey> = {
  strong: 'strengthStrong',
  fair: 'strengthFair',
  weak: 'strengthWeak',
};

type Run = () => Promise<MenuOutcome>;
type Act = (event: { isTrusted: boolean }, run: Run) => Promise<void>;

export function Menu() {
  const [context, setContext] = useState<MenuContext | null | undefined>(undefined);
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  /** A passkey sign-in the server holds until the person confirms at the sign-in server. */
  const [pending, setPending] = useState<{ run: Run } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { armed, accept } = useClickGuard(root);

  useEffect(() => {
    menuRequest({ type: 'menu:init', nonce }).then(
      (value) => setContext(value),
      () => setContext(null),
    );
  }, []);

  useEffect(() => {
    if (keyboard && context) list.current?.querySelector<HTMLButtonElement>('button[data-item]')?.focus();
  }, [context]);

  const close = () => void menuRequest({ type: 'menu:close', nonce }).catch(() => undefined);

  // The frame is its own document: its keys are the menu's.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
      else moveFocus(event, list.current);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const act: Act = async (event, run) => {
    if (busy || !accept(event)) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await run();
      // Success: the worker closes the menu.
      if (outcome.ok) return;
      if (outcome.reason === 'reverify') setPending({ run });
      setError(OUTCOME[outcome.reason]);
    } catch {
      setError('errorGeneric');
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (event: { isTrusted: boolean }) => {
    if (busy || !pending || !accept(event)) return;
    setBusy(true);
    setError(null);
    let confirmed = false;
    try {
      const result = await menuRequest({ type: 'menu:reverify', nonce });
      confirmed = result.ok;
      if (!result.ok) setError(result.reason === 'expired' ? 'passkeyExpired' : 'passkeyReverifyFailed');
    } catch {
      setError('errorGeneric');
    } finally {
      setBusy(false);
    }
    if (!confirmed) return;
    const { run } = pending;
    setPending(null);
    await act(event, run);
  };

  return (
    <div ref={root} className="flex h-full flex-col bg-background">
      <header className="flex items-center justify-between gap-2 border-b px-3 py-1.5">
        <Brand />
        <IconButton label={t('close')} onClick={close}>
          <X className="size-3.5" aria-hidden />
        </IconButton>
      </header>

      {context?.crossOrigin && (
        <p className="border-b bg-warning/10 px-3 py-1.5 text-xs">
          {t('menuFrameOrigin', serverLabel(context.frameOrigin))}
        </p>
      )}

      <main className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {pending && (
          <div className="mb-1.5 flex flex-col gap-1.5 rounded-md border border-warning/40 bg-warning/10 p-2 text-xs">
            <span>{t('passkeyReverify')}</span>
            <button
              type="button"
              aria-disabled={!armed || busy || undefined}
              className="self-end rounded-md bg-primary px-2.5 py-1 font-medium text-primary-foreground hover:opacity-90"
              onClick={(event) => {
                if (armed && !busy) void confirm(event);
              }}
            >
              {t('passkeyReverifyButton')}
            </button>
          </div>
        )}
        <MenuBody context={context} list={list} disabled={!armed || busy} act={act} />
      </main>

      <footer className="min-h-6 border-t px-3 py-1 text-xs text-destructive">
        <output aria-live="polite">{error ? t(error) : null}</output>
      </footer>
    </div>
  );
}

function Note({ children }: Readonly<{ children: ReactNode }>) {
  return <p className="p-2 text-xs text-muted-foreground">{children}</p>;
}

function MenuBody({
  context,
  list,
  disabled,
  act,
}: Readonly<{
  context: MenuContext | null | undefined;
  list: RefObject<HTMLDivElement | null>;
  disabled: boolean;
  act: Act;
}>) {
  if (context === undefined) {
    return <output className="block p-2 text-xs text-muted-foreground">{t('loading')}</output>;
  }
  if (context === null) return <Note>{t('menuExpired')}</Note>;
  if (!supportsTrackVisibility()) return <Note>{t('menuUnsupported')}</Note>;
  if (context.blocked) return <Note>{t('fillInsecure')}</Note>;
  if (context.kind === 'new-password') {
    return (
      <Generated
        disabled={disabled}
        onUse={(event, password) => act(event, () => menuRequest({ type: 'menu:generated', nonce, password }))}
      />
    );
  }
  const totp = context.kind === 'one-time-code';
  const passkeys = context.passkeys ?? [];
  if (context.items.length === 0 && passkeys.length === 0) {
    return <Note>{totp ? t('menuNoTotp') : t('noMatches')}</Note>;
  }
  return (
    <div ref={list} className="flex flex-col gap-1">
      {passkeys.length > 0 && (
        <ul className="flex flex-col gap-0.5" aria-label={t('passkeyPickLabel')}>
          {passkeys.map((passkey) => (
            <li key={passkey.id}>
              <PasskeyItem
                passkey={passkey}
                disabled={disabled}
                onPick={(event) =>
                  act(event, () => menuRequest({ type: 'menu:passkey', nonce, passkeyId: passkey.id }))
                }
              />
            </li>
          ))}
        </ul>
      )}
      {context.items.length > 0 && (
        <LoginList context={context} totp={totp} disabled={disabled} act={act} />
      )}
    </div>
  );
}

function LoginList({
  context,
  totp,
  disabled,
  act,
}: Readonly<{ context: MenuContext; totp: boolean; disabled: boolean; act: Act }>) {
  return (
    <ul className="flex flex-col gap-0.5" aria-label={t('menuListLabel')}>
      {context.items.map((item) => (
        <li key={item.id}>
          <ItemButton
            item={item}
            totp={totp}
            disabled={disabled}
            onPick={(event) =>
              act(event, () =>
                menuRequest({
                  type: totp ? 'menu:totp' : 'menu:fill',
                  nonce,
                  itemId: item.id,
                  vaultId: item.vaultId,
                }),
              )
            }
          />
        </li>
      ))}
    </ul>
  );
}

function PasskeyItem({
  passkey,
  disabled,
  onPick,
}: Readonly<{ passkey: MenuPasskey; disabled: boolean; onPick: (event: { isTrusted: boolean }) => void }>) {
  return (
    <button
      type="button"
      data-item=""
      aria-disabled={disabled || undefined}
      onClick={(event) => {
        if (!disabled) onPick(event);
      }}
      className={cx(
        'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left',
        'hover:bg-muted focus-visible:bg-muted',
        disabled && 'cursor-default opacity-60',
      )}
    >
      <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-brand-tint text-foreground">
        <Fingerprint className="size-3.5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{passkey.title}</span>
        <span className="block truncate text-xs text-muted-foreground">{t('menuPasskeyFor', passkey.userName)}</span>
      </span>
    </button>
  );
}

function ItemButton({
  item,
  totp,
  disabled,
  onPick,
}: Readonly<{
  item: MenuItem;
  totp: boolean;
  disabled: boolean;
  onPick: (event: { isTrusted: boolean }) => void;
}>) {
  const Icon = totp ? ShieldCheck : KeyRound;
  const who = item.username || item.host || '—';
  return (
    <button
      type="button"
      data-item=""
      aria-disabled={disabled || undefined}
      onClick={(event) => {
        if (!disabled) onPick(event);
      }}
      className={cx(
        'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left',
        'hover:bg-muted focus-visible:bg-muted',
        disabled && 'cursor-default opacity-60',
      )}
    >
      <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-brand-tint text-foreground">
        <Icon className="size-3.5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{item.title}</span>
        <span className="block truncate text-xs text-muted-foreground">{totp ? t('menuTotpFor', who) : who}</span>
      </span>
    </button>
  );
}

function Generated({
  disabled,
  onUse,
}: Readonly<{
  disabled: boolean;
  onUse: (event: { isTrusted: boolean }, password: string) => void;
}>) {
  // Shown, so held in this page's state until it closes; never stored.
  const [password, setPassword] = useState(() => generatePassword({ length: 20 }));
  const strength = passwordStrength(password);
  return (
    <div className="flex flex-col gap-2 p-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-muted-foreground">{t('genPassword')}</span>
        <span className={cx('font-medium', strength === 'strong' ? 'text-success' : 'text-warning')}>
          {t(STRENGTH[strength])}
        </span>
      </div>
      <output className="block select-all break-all rounded-md border bg-card px-2.5 py-2 font-mono text-[13px]">
        {password}
      </output>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          className="inline-flex h-7 items-center gap-1.5 rounded-md border bg-card px-2.5 text-xs font-medium hover:bg-muted"
          onClick={() => setPassword(generatePassword({ length: 20 }))}
        >
          <RefreshCw className="size-3.5" aria-hidden />
          {t('genRegenerate')}
        </button>
        <button
          type="button"
          data-item=""
          aria-disabled={disabled || undefined}
          className={cx(
            'inline-flex h-7 items-center gap-1.5 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground',
            disabled ? 'cursor-default opacity-60' : 'hover:opacity-90',
          )}
          onClick={(event) => {
            if (!disabled) onUse(event, password);
          }}
        >
          <KeyRound className="size-3.5" aria-hidden />
          {t('menuUseGenerated')}
        </button>
      </div>
    </div>
  );
}
