/**
 * The passkey dialog (`passkey.html`, ADR PASS-013), framed into the page
 * when a site asks for a passkey and WeldPass can answer:
 *
 * - pick: the site wants a sign-in; WeldPass lists its passkeys for the site
 *   (metadata only). A pick has the server sign, and the answer goes to the
 *   page through the worker; this page never sees a key or a signature.
 * - save: the site wants a new passkey; the person picks where it goes (a
 *   saved login for the site, or a new login in a vault).
 *
 * Both offer the browser's own flow ("Use another device or security key").
 * Using or saving takes a trusted click on a frame that has been fully
 * visible for a moment (`guard.ts`); closing never needs one.
 *
 * Nothing here takes focus, and the content script doesn't focus the frame:
 * a site may ask for a passkey with no click at all (on page load), and a
 * dialog that took focus would turn the next Enter or Space the person typed
 * on the page into a pick. The person reaches it by clicking it or tabbing
 * to it.
 */

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { KeyRound, X } from 'lucide-react';
import { t, type MessageKey } from '../lib/i18n';
import { frameParams, passkeyRequest } from '../lib/messaging';
import type { PasskeyChoice, PasskeyContext, PasskeyOutcome } from '../lib/protocol';
import { Brand, Button, IconButton, Notice, cx } from '../popup/ui';
import { moveFocus, supportsTrackVisibility, useClickGuard } from './guard';

const { nonce } = frameParams();

type Failure = Exclude<PasskeyOutcome, { ok: true }>['reason'];

const OUTCOME: Record<Exclude<Failure, 'reverify' | 'exists'>, MessageKey> = {
  expired: 'passkeyExpired',
  refused: 'passkeyNone',
  'page-changed': 'fillPageChanged',
  error: 'errorGeneric',
};

type Run = () => Promise<PasskeyOutcome>;
type Act = (event: { isTrusted: boolean }, run: Run) => void;

export function Passkey() {
  const [context, setContext] = useState<PasskeyContext | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  /** The action the server refused until the person confirms at the sign-in server. */
  const [pending, setPending] = useState<{ run: Run } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const { armed, accept } = useClickGuard(root);

  useEffect(() => {
    passkeyRequest({ type: 'passkey:init', nonce }).then(
      (value) => setContext(value),
      () => setContext(null),
    );
  }, []);

  const perform = async (run: Run) => {
    setError(null);
    const outcome = await run();
    // Answered: the content script removes this frame.
    if (outcome.ok) return;
    if (outcome.reason === 'reverify') setPending({ run });
    else if (outcome.reason === 'exists') setContext((current) => (current?.mode === 'save' ? { ...current, exists: true } : current));
    else setError(context?.mode === 'save' && outcome.reason === 'refused' ? 'passkeyNotAllowed' : OUTCOME[outcome.reason]);
  };

  const guarded = async (event: { isTrusted: boolean }, task: () => Promise<void>) => {
    if (busy || !accept(event)) return;
    setBusy(true);
    try {
      await task();
    } catch {
      setError('errorGeneric');
    } finally {
      setBusy(false);
    }
  };

  const act: Act = (event, run) => void guarded(event, () => perform(run));

  const confirm = (event: { isTrusted: boolean }) =>
    void guarded(event, async () => {
      if (!pending) return;
      const result = await passkeyRequest({ type: 'passkey:reverify', nonce });
      if (!result.ok) {
        setError(result.reason === 'expired' ? 'passkeyExpired' : 'passkeyReverifyFailed');
        return;
      }
      setPending(null);
      await perform(pending.run);
    });

  // Closing and handing over to the browser only decline: no guard.
  const cancel = (exists = false) => void passkeyRequest({ type: 'passkey:cancel', nonce, exists }).catch(() => undefined);
  const native = () => void passkeyRequest({ type: 'passkey:native', nonce }).catch(() => undefined);

  // The frame is its own document: Escape anywhere in it closes, as a browser dialog does.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancel();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const disabled = !armed || busy;

  return (
    <div ref={root} className="flex h-full flex-col bg-background">
      <header className="flex items-center justify-between gap-2 border-b px-3 py-1.5">
        <Brand />
        <IconButton label={t('cancel')} onClick={() => cancel()}>
          <X className="size-3.5" aria-hidden />
        </IconButton>
      </header>

      <main className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
        <Body
          context={context}
          pending={pending !== null}
          disabled={disabled}
          act={act}
          confirm={confirm}
          acknowledge={() => cancel(true)}
        />
      </main>

      <footer className="flex flex-col gap-1 border-t px-3 py-2">
        <output aria-live="polite" className="min-h-4 text-xs text-destructive">
          {error ? t(error) : null}
        </output>
        {context && (
          <Button variant="ghost" className="self-start" onClick={native}>
            {t('passkeyOtherDevice')}
          </Button>
        )}
      </footer>
    </div>
  );
}

function Note({ children }: Readonly<{ children: ReactNode }>) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

function Body({
  context,
  pending,
  disabled,
  act,
  confirm,
  acknowledge,
}: Readonly<{
  context: PasskeyContext | null | undefined;
  pending: boolean;
  disabled: boolean;
  act: Act;
  confirm: (event: { isTrusted: boolean }) => void;
  acknowledge: () => void;
}>) {
  if (context === undefined) return <output className="block text-xs text-muted-foreground">{t('loading')}</output>;
  if (context === null) return <Note>{t('passkeyExpired')}</Note>;
  if (!supportsTrackVisibility()) return <Note>{t('menuUnsupported')}</Note>;
  if (pending) return <Reverify disabled={disabled} confirm={confirm} />;
  if (context.mode === 'pick') return <Pick context={context} disabled={disabled} act={act} />;
  if (context.exists) {
    return (
      <>
        <h1 className="text-sm font-semibold">{t('passkeySaveTitle', context.rpId)}</h1>
        <Notice>{t('passkeyExists')}</Notice>
        <Button variant="primary" className="self-end" onClick={acknowledge}>
          {t('passkeyExistsOk')}
        </Button>
      </>
    );
  }
  return <Save context={context} disabled={disabled} act={act} />;
}

function Reverify({
  disabled,
  confirm,
}: Readonly<{ disabled: boolean; confirm: (event: { isTrusted: boolean }) => void }>) {
  return (
    <>
      <Notice tone="warning">{t('passkeyReverify')}</Notice>
      <Button
        variant="primary"
        className="self-end"
        aria-disabled={disabled || undefined}
        onClick={(event) => {
          if (!disabled) confirm(event);
        }}
      >
        {t('passkeyReverifyButton')}
      </Button>
    </>
  );
}

function Pick({
  context,
  disabled,
  act,
}: Readonly<{ context: Extract<PasskeyContext, { mode: 'pick' }>; disabled: boolean; act: Act }>) {
  const list = useRef<HTMLUListElement>(null);
  return (
    <>
      <h1 className="text-sm font-semibold">{t('passkeyPickTitle', context.rpId)}</h1>
      {context.passkeys.length === 0 ? (
        <Note>{t('passkeyNone')}</Note>
      ) : (
        <ul
          ref={list}
          className="flex flex-col gap-0.5"
          aria-label={t('passkeyPickLabel')}
          onKeyDown={(event) => moveFocus(event, list.current)}
        >
          {context.passkeys.map((passkey) => (
            <li key={passkey.id}>
              <PasskeyButton
                passkey={passkey}
                disabled={disabled}
                onPick={(event) =>
                  act(event, () => passkeyRequest({ type: 'passkey:use', nonce, passkeyId: passkey.id }))
                }
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function PasskeyButton({
  passkey,
  disabled,
  onPick,
}: Readonly<{
  passkey: PasskeyChoice;
  disabled: boolean;
  onPick: (event: { isTrusted: boolean }) => void;
}>) {
  const who =
    passkey.userDisplayName && passkey.userDisplayName !== passkey.userName
      ? `${passkey.userName} (${passkey.userDisplayName})`
      : passkey.userName;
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
        <KeyRound className="size-3.5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{who || '—'}</span>
        <span className="block truncate text-xs text-muted-foreground">{passkey.itemTitle}</span>
      </span>
    </button>
  );
}

const NEW_LOGIN = 'new';

function Save({
  context,
  disabled,
  act,
}: Readonly<{ context: Extract<PasskeyContext, { mode: 'save' }>; disabled: boolean; act: Act }>) {
  const ids = useId();
  const [target, setTarget] = useState(() => context.logins[0]?.id ?? NEW_LOGIN);
  const [vaultId, setVaultId] = useState(
    () => (context.vaults.find((vault) => vault.personal) ?? context.vaults[0])?.id ?? '',
  );

  const login = context.logins.find((entry) => entry.id === target) ?? null;
  const who =
    context.userDisplayName && context.userDisplayName !== context.userName
      ? `${context.userName} (${context.userDisplayName})`
      : context.userName;

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled) return;
    act(event, () =>
      passkeyRequest({
        type: 'passkey:save',
        nonce,
        vaultId: login ? login.vaultId : vaultId,
        itemId: login ? login.id : null,
      }),
    );
  };

  return (
    <form className="flex flex-col gap-2" aria-labelledby={`${ids}-title`} onSubmit={onSubmit}>
      <div className="min-w-0">
        <h1 id={`${ids}-title`} className="truncate text-sm font-semibold">
          {t('passkeySaveTitle', context.rpId)}
        </h1>
        <p className="truncate text-xs text-muted-foreground">{who}</p>
      </div>

      {context.ownSignInServer && <Notice tone="warning">{t('passkeyOwnServer')}</Notice>}

      {context.logins.length > 0 && (
        <fieldset className="flex flex-col gap-1 text-xs">
          <legend className="mb-1 text-muted-foreground">{t('passkeySaveWhere')}</legend>
          {context.logins.map((entry) => (
            <label key={entry.id} className="flex min-w-0 items-center gap-2">
              <input
                type="radio"
                name="target"
                value={entry.id}
                checked={target === entry.id}
                onChange={() => setTarget(entry.id)}
                className="accent-primary"
              />
              <span className="min-w-0 truncate">
                {t('passkeySaveAddTo', entry.title)}
                {entry.username && <span className="text-muted-foreground"> · {entry.username}</span>}
              </span>
            </label>
          ))}
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="target"
              value={NEW_LOGIN}
              checked={target === NEW_LOGIN}
              onChange={() => setTarget(NEW_LOGIN)}
              className="accent-primary"
            />
            {t('passkeySaveNewLogin')}
          </label>
        </fieldset>
      )}

      {target === NEW_LOGIN && context.vaults.length > 1 && (
        <div className="flex flex-col gap-1 text-xs">
          <label htmlFor={`${ids}-vault`} className="text-muted-foreground">
            {t('fieldVault')}
          </label>
          <select
            id={`${ids}-vault`}
            name="vault"
            value={vaultId}
            onChange={(event) => setVaultId(event.target.value)}
            className="h-7 min-w-0 rounded-md border bg-card px-1.5 text-xs"
          >
            {context.vaults.map((vault) => (
              <option key={vault.id} value={vault.id}>
                {vault.personal ? t('personalVault') : vault.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <Button type="submit" variant="primary" className="self-end" aria-disabled={disabled || undefined}>
        <KeyRound className="size-3.5" aria-hidden />
        {t('passkeySave')}
      </Button>
    </form>
  );
}
