import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { CheckCircle2, MonitorCheck } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { isApiError } from '@weldsuite/api-client';
import { VPN_CODE_PATTERN } from '@weldsuite/app-api-client/schemas/vpn';
import { Button } from '@weldsuite/ui/components/button';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { useVpnMutations, useVpnOffices, useWaitingComputer } from '@/hooks/queries/use-vpn-queries';
import { useI18n } from '@/lib/i18n/provider';
import { formatVpnCode } from '../lib/code';

const COMPLETE = new RegExp(`^${VPN_CODE_PATTERN}$`);

/** Asks for the code WeldVPN shows. */
function CodeForm({ onCode }: Readonly<{ onCode: (code: string) => void }>) {
  const { t } = useI18n();
  const texts = t.weldvpn.connect;
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  const [wrong, setWrong] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (COMPLETE.test(code)) return onCode(code);
    setWrong(true);
    field.current?.focus();
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor={id}>{texts.code}</Label>
        <Input
          ref={field}
          id={id}
          name="code"
          value={code}
          onChange={(event) => {
            setCode(formatVpnCode(event.target.value));
            setWrong(false);
          }}
          required
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="characters"
          spellCheck={false}
          enterKeyHint="go"
          aria-invalid={wrong}
          aria-describedby={`${id}-hint`}
          className="font-mono text-lg tracking-widest"
        />
        <p id={`${id}-hint`} role={wrong ? 'alert' : undefined} className={wrong ? 'text-sm text-destructive' : 'text-xs text-muted-foreground'}>
          {wrong ? texts.codeError : texts.codeHint}
        </p>
      </div>
      <Button type="submit" className="w-full">
        {texts.check}
      </Button>
    </form>
  );
}

/** Shows the computer behind `code`, asks what it is, and lets it in. */
function ConfirmForm({ code, onDone, onAnother }: Readonly<{ code: string; onDone: (name: string) => void; onAnother: () => void }>) {
  const { t } = useI18n();
  const texts = t.weldvpn.connect;
  const id = useId();
  const canManage = useCan('vpn:manage');
  const waiting = useWaitingComputer(code);
  const offices = useVpnOffices(canManage);
  const { approve } = useVpnMutations();
  const [use, setUse] = useState<'own' | 'gateway'>('own');
  const [officeId, setOfficeId] = useState('');
  const [missing, setMissing] = useState(false);

  if (waiting.isPending) return <InlineSpinner label={texts.checking} />;

  const isGone = (error: unknown) => isApiError(error) && error.status === 404;
  const another = (
    <Button type="button" variant="outline" className="w-full" onClick={onAnother} disabled={approve.isPending}>
      {texts.another}
    </Button>
  );
  if (!waiting.data) {
    return (
      <div className="space-y-4">
        <InfoBanner variant="danger">{isGone(waiting.error) ? texts.gone : t.weldvpn.errors.load}</InfoBanner>
        {another}
      </div>
    );
  }
  const { name } = waiting.data;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (use === 'gateway' && !officeId) return setMissing(true);
    approve.mutate({ code, officeId: use === 'gateway' ? officeId : undefined }, { onSuccess: () => onDone(name) });
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <div>
        <p className="font-medium">{texts.found.replace('{name}', name)}</p>
        <p className="mt-2 rounded-md bg-muted py-3 text-center font-mono text-2xl tracking-widest">{code}</p>
        <p className="mt-2 text-sm text-muted-foreground">{texts.warning}</p>
      </div>
      {canManage && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{texts.use}</legend>
          <RadioGroup value={use} onValueChange={(value) => setUse(value === 'gateway' ? 'gateway' : 'own')} aria-label={texts.use} className="gap-1">
            {(['own', 'gateway'] as const).map((option) => (
              <Label key={option} className="flex cursor-pointer items-start gap-3 rounded-md px-2 py-2.5 font-normal hover:bg-muted">
                <RadioGroupItem value={option} className="mt-0.5" />
                <span>
                  <span className="block">{texts[option]}</span>
                  <span className="block text-xs text-muted-foreground">{option === 'own' ? texts.ownHint : texts.gatewayHint}</span>
                </span>
              </Label>
            ))}
          </RadioGroup>
          {use === 'gateway' && (
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-office`}>{texts.office}</Label>
              <Select
                value={officeId}
                onValueChange={(value) => {
                  setOfficeId(value);
                  setMissing(false);
                }}
              >
                <SelectTrigger id={`${id}-office`} className="w-full" aria-invalid={missing} aria-describedby={missing ? `${id}-office-error` : undefined}>
                  <SelectValue placeholder={offices.data?.length === 0 ? texts.noOffice : texts.chooseOffice} />
                </SelectTrigger>
                <SelectContent>
                  {offices.data?.map((office) => (
                    <SelectItem key={office.id} value={office.id}>
                      {office.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {missing && (
                <p id={`${id}-office-error`} role="alert" className="text-sm text-destructive">
                  {texts.officeError}
                </p>
              )}
            </div>
          )}
        </fieldset>
      )}
      {approve.isError && (
        <div role="alert">
          <InfoBanner variant="danger">{isGone(approve.error) ? texts.gone : t.weldvpn.errors.save}</InfoBanner>
        </div>
      )}
      <div className="space-y-2">
        <Button type="submit" className="w-full" disabled={approve.isPending}>
          {approve.isPending ? texts.confirming : texts.confirm}
        </Button>
        {another}
      </div>
    </form>
  );
}

/** The page WeldVPN opens on a computer that wants to connect. */
export default function VpnConnectPage({ initialCode }: Readonly<{ initialCode?: string }>) {
  const { t } = useI18n();
  const texts = t.weldvpn.connect;
  const [code, setCode] = useState(() => {
    const given = formatVpnCode(initialCode ?? '');
    return COMPLETE.test(given) ? given : '';
  });
  const [done, setDone] = useState<string | null>(null);
  const result = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (done !== null) result.current?.focus();
  }, [done]);

  const body = () => {
    if (done !== null) {
      return (
        <div ref={result} tabIndex={-1} className="space-y-4 outline-none">
          <InfoBanner variant="success" icon={CheckCircle2} title={texts.done.replace('{name}', done)}>
            {texts.doneText}
          </InfoBanner>
          <Button asChild variant="outline" className="w-full">
            <Link to="/weldvpn">{texts.back}</Link>
          </Button>
        </div>
      );
    }
    if (code) return <ConfirmForm key={code} code={code} onDone={setDone} onAnother={() => setCode('')} />;
    return <CodeForm onCode={setCode} />;
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-10">
      <div className="mx-auto w-full max-w-md rounded-xl border bg-card p-6 shadow-sm">
        <div className="mb-5 flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <MonitorCheck aria-hidden className="size-5" />
          </span>
          <div className="space-y-1">
            <h1 className="text-lg font-semibold">{texts.title}</h1>
            <p className="text-sm text-muted-foreground">{texts.description}</p>
          </div>
        </div>
        {body()}
      </div>
    </div>
  );
}
