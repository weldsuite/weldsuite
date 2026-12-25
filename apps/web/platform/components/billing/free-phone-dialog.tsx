/**
 * Asks somebody who signed up with an address of ours for a mobile number
 * and the code texted to it, before their workspace starts on Free. The
 * server decides who has to (`freePhone` of `GET /billing/plans-page`) and
 * which countries it texts to.
 */
import { useEffect, useId, useMemo, useRef, useState, type SyntheticEvent } from 'react';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { NativeSelect } from '@weldsuite/ui/components/native-select';
import { useSendFreeCode } from '@/hooks/queries/use-billing-queries';
import { localizedCountries } from '@/lib/constants/countries';
import { useI18n } from '@/lib/i18n/provider';

const CODE_LENGTH = 6;

/** The country of the browser's language when we text there, else the first. */
export function countryToStart(countries: readonly string[], languages: readonly string[]): string {
  const regions = languages.map((language) => language.split('-')[1]?.toUpperCase());
  return regions.find((region) => region && countries.includes(region)) ?? countries[0] ?? '';
}

/**
 * Fills in the code from the text message where the browser can read it
 * (WebOTP); elsewhere the field's `one-time-code` lets the keyboard offer it.
 * Listens again whenever `sent` changes: each code has its own message.
 */
function useTextedCode(sent: number, onCode: (code: string) => void) {
  const receive = useRef(onCode);
  useEffect(() => {
    receive.current = onCode;
  });
  useEffect(() => {
    if (sent === 0 || !('OTPCredential' in globalThis)) return undefined;
    const stop = new AbortController();
    navigator.credentials
      .get({ otp: { transport: ['sms'] }, signal: stop.signal } as CredentialRequestOptions)
      .then((credential) => {
        const code = (credential as { code?: string } | null)?.code;
        if (code) receive.current(code);
      })
      // Stopped, or refused by the person: they type the code.
      .catch(() => undefined);
    return () => stop.abort();
  }, [sent]);
}

export function FreePhoneDialog({
  open,
  onOpenChange,
  countries,
  starting,
  onConfirm,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  countries: readonly string[];
  /** The workspace is being put on Free, or already is. */
  starting: boolean;
  /** Starts on Free with the code; rejects with the server's reason. */
  onConfirm: (code: string) => Promise<unknown>;
}>) {
  const { t, format, language } = useI18n();
  const ts = t.settings.billing.trialGate;
  const tp = ts.freePhone;
  const id = useId();
  const sendCode = useSendFreeCode();
  const [country, setCountry] = useState(() => countryToStart(countries, navigator.languages));
  const [number, setNumber] = useState('');
  const [code, setCode] = useState('');
  /** How many codes were sent to this number; 0 while it is still asked for. */
  const [sent, setSent] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const names = useMemo(
    () => localizedCountries(language).filter((one) => countries.includes(one.code)),
    [language, countries],
  );
  const busy = sendCode.isPending || starting;

  const attempt = async (work: () => Promise<unknown>): Promise<boolean> => {
    setError(null);
    try {
      await work();
      return true;
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : tp.failed);
      return false;
    }
  };

  const send = async () => {
    if (await attempt(() => sendCode.mutateAsync({ number, country }))) {
      setCode('');
      setSent((count) => count + 1);
    }
  };
  const confirm = (typed: string) => attempt(() => onConfirm(typed));

  useTextedCode(open ? sent : 0, (texted) => {
    setCode(texted);
    if (!busy) confirm(texted).catch(() => undefined);
  });

  const askNumber = () => {
    setSent(0);
    setCode('');
    setError(null);
  };

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy) return;
    // Neither rejects: `attempt` shows what went wrong.
    if (sent > 0) void confirm(code);
    else void send();
  };

  const problem = error ? (
    <div id={`${id}-error`}>
      <InfoBanner variant="warning">{error}</InfoBanner>
    </div>
  ) : null;
  const errorId = error ? `${id}-error` : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{sent > 0 ? tp.codeTitle : tp.title}</DialogTitle>
            <DialogDescription>{sent > 0 ? format(tp.codeBody, { number }) : tp.body}</DialogDescription>
          </DialogHeader>
          {sent === 0 ? (
            <>
              <div className="space-y-2">
                <Label htmlFor={`${id}-country`}>{tp.country}</Label>
                <NativeSelect
                  id={`${id}-country`}
                  name="country"
                  autoComplete="country"
                  className="w-full"
                  value={country}
                  onChange={(event) => setCountry(event.target.value)}
                >
                  {names.map((one) => (
                    <option key={one.code} value={one.code}>
                      {one.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${id}-number`}>{tp.number}</Label>
                <p id={`${id}-privacy`} className="text-xs text-muted-foreground text-pretty">
                  {tp.privacy}
                </p>
                <Input
                  id={`${id}-number`}
                  name="tel"
                  type="tel"
                  autoComplete="tel"
                  required
                  maxLength={40}
                  value={number}
                  onChange={(event) => setNumber(event.target.value)}
                  aria-invalid={error !== null}
                  aria-describedby={[`${id}-privacy`, errorId].filter(Boolean).join(' ')}
                />
              </div>
            </>
          ) : (
            <div className="space-y-2">
              <Label htmlFor={`${id}-code`}>{tp.code}</Label>
              {/* One field, not six: the keyboard fills in a texted code only there. */}
              <Input
                key={sent}
                id={`${id}-code`}
                name="code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern={String.raw`\d{${CODE_LENGTH}}`}
                maxLength={CODE_LENGTH}
                required
                autoFocus
                className="font-mono text-lg tracking-[0.35em] md:text-lg"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                aria-invalid={error !== null}
                aria-describedby={errorId}
              />
              <output className="block text-xs text-muted-foreground">{sent > 1 && !error ? tp.resent : ''}</output>
              <div className="flex flex-wrap gap-x-4">
                <Button type="button" variant="link" className="h-auto px-0" disabled={busy} onClick={() => void send()}>
                  {tp.resend}
                </Button>
                <Button type="button" variant="link" className="h-auto px-0" disabled={busy} onClick={askNumber}>
                  {tp.change}
                </Button>
              </div>
            </div>
          )}
          {problem}
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              {sent > 0 && (starting ? ts.startingFree : tp.confirm)}
              {sent === 0 && (sendCode.isPending ? tp.sending : tp.send)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
