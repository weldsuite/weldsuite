import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Eye, EyeOff, Lock } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { accountingApi } from '@/lib/api/domains/weldbooks';
import { useI18n } from '@/lib/i18n/provider';
import { formatSsnInput, maskedSsn } from '@/lib/weldbooks/us-entity';

/** How long a revealed SSN stays on screen. */
export const SSN_REVEAL_SECONDS = 30;

/** The texts and the format of the number; a US SSN unless given. */
export interface SealedNumberKind {
  label: string;
  placeholder: string;
  help: string;
  willBeRemoved: string;
  revealFailed: string;
  /** Formats what the user has typed so far. */
  format: (value: string) => string;
  /** The stored number with only its known end readable. */
  mask: (last: string | null) => string;
  /** The number holds letters too, so no digits-only keyboard. */
  letters?: boolean;
}

interface SsnFieldProps {
  id: string;
  /** The entity whose stored SSN can be revealed; absent while creating one. */
  entityId?: string;
  hasSsn: boolean;
  last4: string | null;
  /** A new SSN typed into the field; empty keeps the stored one. */
  value: string;
  /** The stored SSN is removed when the form is saved. */
  clearSsn: boolean;
  onChange: (patch: { ssn?: string; clearSsn?: boolean }) => void;
  error?: string;
  disabled?: boolean;
  /** The member holds `tax_ids:reveal`. */
  canReveal: boolean;
  /** Another personal tax number stored the same way (the Dutch sole trader's omzetbelastingnummer). */
  kind?: SealedNumberKind;
}

/** The revealed number, held in this component's state alone and gone after 30 seconds. */
function useRevealedNumber(entityId: string | undefined, failed: string) {
  const [revealed, setRevealed] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [revealing, setRevealing] = useState(false);
  // A reveal answered after the user hid it, left the entity or unmounted is dropped.
  const requestId = useRef(0);

  const hide = useCallback(() => {
    requestId.current += 1;
    setRevealed(null);
    setSecondsLeft(0);
    setRevealing(false);
  }, []);

  useEffect(() => hide, [hide, entityId]);

  // One timer hides the number after 30 seconds whatever else happens; the other only updates the countdown.
  useEffect(() => {
    if (revealed === null) return;
    const expiresAt = Date.now() + SSN_REVEAL_SECONDS * 1000;
    const hideTimer = setTimeout(hide, SSN_REVEAL_SECONDS * 1000);
    const countdown = setInterval(() => {
      setSecondsLeft(Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)));
    }, 1000);
    return () => {
      clearTimeout(hideTimer);
      clearInterval(countdown);
    };
  }, [revealed, hide]);

  const reveal = async () => {
    if (!entityId) return;
    const mine = ++requestId.current;
    setRevealing(true);
    try {
      const res = await accountingApi.revealEntitySsn(entityId);
      if (mine !== requestId.current) return;
      setRevealed(res.data.ssn);
      setSecondsLeft(SSN_REVEAL_SECONDS);
    } catch (err) {
      if (mine === requestId.current) {
        toast.error(failed, { description: err instanceof Error ? err.message : undefined });
      }
    } finally {
      if (mine === requestId.current) setRevealing(false);
    }
  };

  return { revealed, secondsLeft, revealing, reveal, hide };
}

type RevealedNumber = ReturnType<typeof useRevealedNumber>;

function RevealButton({ number, disabled }: Readonly<{ number: RevealedNumber; disabled?: boolean }>) {
  const { t } = useI18n();
  const te = t.weldbooksUs.setup.entity;
  if (number.revealed !== null) {
    return (
      <Button type="button" variant="outline" size="sm" onClick={number.hide}>
        <EyeOff className="mr-1 h-4 w-4" aria-hidden />
        {te.ssnHide}
      </Button>
    );
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={number.revealing || disabled}
      onClick={() => void number.reveal()}
    >
      <Eye className="mr-1 h-4 w-4" aria-hidden />
      {number.revealing ? te.ssnRevealing : te.ssnReveal}
    </Button>
  );
}

/** The input for a new number; `onCancel` goes back to the stored one. */
function NumberInput({
  id,
  kind,
  value,
  error,
  disabled,
  describedBy,
  onChange,
  onCancel,
}: Readonly<{
  id: string;
  kind: SealedNumberKind;
  value: string;
  error?: string;
  disabled?: boolean;
  describedBy: string;
  onChange: (value: string) => void;
  onCancel?: () => void;
}>) {
  const { t } = useI18n();
  return (
    <div className="flex gap-2">
      <Input
        id={id}
        type="password"
        inputMode={kind.letters ? 'text' : 'numeric'}
        autoComplete="new-password"
        placeholder={kind.placeholder}
        value={value}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        onChange={(e) => onChange(kind.format(e.target.value))}
      />
      {onCancel ? (
        <Button type="button" variant="ghost" disabled={disabled} onClick={onCancel}>
          {t.weldbooksUs.setup.entity.ssnCancelNew}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Write-only SSN input. A stored SSN shows as `•••-••-1234`; the full number
 * comes back only on an explicit Reveal (logged by the server), is held in
 * this component's state alone, and disappears after 30 seconds.
 */
export function SsnField({
  id,
  entityId,
  hasSsn,
  last4,
  value,
  clearSsn,
  onChange,
  error,
  disabled,
  canReveal,
  kind: givenKind,
}: Readonly<SsnFieldProps>) {
  const { t } = useI18n();
  const te = t.weldbooksUs.setup.entity;
  const kind: SealedNumberKind = givenKind ?? {
    label: te.ssn,
    placeholder: te.ssnPlaceholder,
    help: te.ssnHelp,
    willBeRemoved: te.ssnWillBeRemoved,
    revealFailed: te.ssnRevealFailed,
    format: formatSsnInput,
    mask: maskedSsn,
  };
  const [replacing, setReplacing] = useState(false);
  const number = useRevealedNumber(entityId, kind.revealFailed);
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const showInput = !hasSsn || replacing;

  const cancelReplacing = () => {
    setReplacing(false);
    onChange({ ssn: '' });
  };

  const renderNumber = () => {
    if (showInput) {
      return (
        <NumberInput
          id={id}
          kind={kind}
          value={value}
          error={error}
          disabled={disabled}
          describedBy={error ? `${helpId} ${errorId}` : helpId}
          onChange={(ssn) => onChange({ ssn })}
          onCancel={hasSsn ? cancelReplacing : undefined}
        />
      );
    }
    if (clearSsn) {
      return (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">{kind.willBeRemoved}</span>
          <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => onChange({ clearSsn: false })}>
            {te.ssnKeep}
          </Button>
        </div>
      );
    }
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span
          id={id}
          className="inline-flex h-9 items-center gap-2 rounded-md border bg-muted/40 px-3 font-mono text-sm"
          data-testid="ssn-display"
        >
          <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
          {number.revealed ?? kind.mask(last4)}
        </span>
        {canReveal && entityId ? <RevealButton number={number} disabled={disabled} /> : null}
        <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => setReplacing(true)}>
          {te.ssnReplace}
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => onChange({ clearSsn: true })}>
          {te.ssnRemove}
        </Button>
      </div>
    );
  };

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{kind.label}</Label>
      {renderNumber()}
      {number.revealed !== null ? (
        <p className="text-xs text-muted-foreground" role="status">
          {te.ssnRevealedHint.replace('{seconds}', String(number.secondsLeft))}
        </p>
      ) : null}
      <p id={helpId} className="text-xs text-muted-foreground">
        {showInput ? kind.help : te.ssnStored}
      </p>
      {error ? <p id={errorId} className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
