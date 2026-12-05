'use client';

import { useId, useRef, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { applyLicence } from '@/actions/licence';
import { adminCopy } from '@/lib/i18n';
import { LICENCE_REASON_MAX, LICENCE_TOKEN_MAX, LICENCE_TOKEN_PREFIX, parseLicenceApply } from '@/lib/licence';
import { useRouter } from '@/lib/navigation';

/**
 * Paste a licence token and give a reason; the server verifies and stores it.
 * The token is trimmed (a paste carries a newline) and must start with
 * `wsl1.`; the reason needs 3 characters. A refusal from the server (bad
 * signature, unknown key, not valid yet) is shown under the form with the
 * server's own message, and the form keeps what was typed.
 */
export function LicenceApplyForm() {
  const t = adminCopy().licence.apply;
  const router = useRouter();
  const [token, setToken] = useState('');
  const [reason, setReason] = useState('');
  const [tokenTouched, setTokenTouched] = useState(false);
  const [reasonTouched, setReasonTouched] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const tokenRef = useRef<HTMLTextAreaElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const ids = { token: useId(), tokenError: useId(), reason: useId(), reasonError: useId() };

  const tokenProblem = token.trim() === '' || token.trim().startsWith(LICENCE_TOKEN_PREFIX) ? null : t.tokenInvalid;
  const reasonProblem = reason.length > 0 && reason.trim().length < 3 ? adminCopy().common.reasonTooShort : null;
  const tokenShown = tokenTouched && tokenProblem !== null;
  const reasonShown = reasonTouched && reasonProblem !== null;
  const ready = token.trim() !== '' && reason.trim() !== '';

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setServerError(null);
    const parsed = parseLicenceApply({ token, reason });
    if (!parsed.ok) {
      // Move focus to the first field that fails, so its error is read out.
      setTokenTouched(true);
      setReasonTouched(true);
      (tokenProblem !== null || token.trim() === '' ? tokenRef : reasonRef).current?.focus();
      return;
    }
    startTransition(async () => {
      const result = await applyLicence(parsed.data.token, parsed.data.reason);
      if (!result.ok) {
        setServerError(result.error);
        toast.error(result.error);
        return;
      }
      toast.success(t.success);
      setToken('');
      setReason('');
      setTokenTouched(false);
      setReasonTouched(false);
      // A failed reload leaves the old values on screen; the licence itself is stored.
      await router.refresh().catch(() => undefined);
    });
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4" aria-busy={isPending}>
      <div className="space-y-1.5">
        <Label htmlFor={ids.token} className="text-xs uppercase tracking-wide text-muted-foreground">
          {t.tokenLabel}
        </Label>
        <Textarea
          id={ids.token}
          ref={tokenRef}
          name="token"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          onBlur={() => setTokenTouched(true)}
          rows={5}
          maxLength={LICENCE_TOKEN_MAX}
          required
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={t.tokenPlaceholder}
          aria-invalid={tokenShown}
          aria-describedby={tokenShown ? ids.tokenError : undefined}
          className="font-mono text-xs break-all"
        />
        <p className="text-xs text-muted-foreground">{t.tokenHint}</p>
        {tokenShown && (
          <p id={ids.tokenError} className="text-xs text-destructive">
            {tokenProblem}
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={ids.reason} className="text-xs uppercase tracking-wide text-muted-foreground">
          {t.reasonLabel}
        </Label>
        <Textarea
          id={ids.reason}
          ref={reasonRef}
          name="reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          onBlur={() => setReasonTouched(true)}
          rows={2}
          maxLength={LICENCE_REASON_MAX}
          required
          autoComplete="off"
          placeholder={t.reasonPlaceholder}
          aria-invalid={reasonShown}
          aria-describedby={reasonShown ? ids.reasonError : undefined}
          className="resize-none"
        />
        {reasonShown && (
          <p id={ids.reasonError} className="text-xs text-destructive">
            {reasonProblem}
          </p>
        )}
      </div>

      {serverError && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {serverError}
        </p>
      )}

      <Button type="submit" disabled={!ready || isPending}>
        {isPending ? t.submitting : t.submit}
      </Button>
    </form>
  );
}
