/**
 * E-invoices of one entity (Settings → Entities → (entity) → WeldBooks,
 * edition feature `books-peppol`): register the company on the Peppol
 * network, see what is still missing for that, choose what happens with sent
 * and received e-invoices, check for new ones and leave the network again.
 */

import { useId, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Label } from '@weldsuite/ui/components/label';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import {
  isPeppolAvailable,
  useCheckPeppolInbox,
  useLeavePeppol,
  usePeppolState,
  useRegisterPeppol,
  useUpdatePeppolSettings,
} from '@/hooks/queries/use-weldbooks-peppol-queries';
import type { PeppolRegistration, PeppolSettings, PeppolState } from '@/lib/api/domains/weldbooks-peppol';
import { useI18n } from '@/lib/i18n/provider';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';

function messageOf(error: unknown): string | undefined {
  return error instanceof Error ? error.message : undefined;
}

/** What the company still lacks, with the way to its details. */
function MissingDetails({ state }: Readonly<{ state: PeppolState }>) {
  const { t } = useI18n();
  const copy = t.weldbooksPeppol.settings;
  const names = copy.missing as Readonly<Record<string, string>>;
  return (
    <InfoBanner variant="warning" title={copy.missingTitle} data-testid="peppol-missing">
      <ul className="list-disc pl-5">
        {state.missing.map((code) => (
          <li key={code}>{names[code] ?? code}</li>
        ))}
      </ul>
      <Button asChild variant="link" className="h-auto p-0">
        <Link to="/settings/entities/$id/edit" params={{ id: state.entityId }}>
          {copy.missingLink}
        </Link>
      </Button>
    </InfoBanner>
  );
}

function RegisterForm({ state, canEdit }: Readonly<{ state: PeppolState; canEdit: boolean }>) {
  const { t } = useI18n();
  const copy = t.weldbooksPeppol.settings;
  const reasons = t.weldbooksPeppol.reasons as Readonly<Record<string, string>>;
  const id = useId();
  const register = useRegisterPeppol();
  const [authorized, setAuthorized] = useState(false);
  const failed = state.registration?.status === 'failed' ? state.registration.error : null;

  const submit = () =>
    register.mutate(undefined, {
      onSuccess: (next) => {
        if (next.registration?.status === 'active') toast.success(copy.registered);
      },
      onError: (error) => toast.error(copy.registerFailed, { description: messageOf(error) }),
    });

  if (!canEdit) return <p className="text-sm text-muted-foreground">{copy.readOnly}</p>;
  return (
    <div className="space-y-4">
      {failed ? (
        <InfoBanner variant="danger" title={copy.registerFailed} data-testid="peppol-register-failed">
          {reasons[failed] ?? failed}
        </InfoBanner>
      ) : null}
      {state.missing.length > 0 || !state.participantId ? (
        <MissingDetails state={state} />
      ) : (
        <>
          <p className="text-sm">
            {copy.registerAs.replace('{name}', state.companyName ?? '').replace('{id}', state.participantId)}
          </p>
          <div className="flex items-start gap-2">
            <Checkbox
              id={id}
              checked={authorized}
              disabled={register.isPending}
              onCheckedChange={(checked) => setAuthorized(checked === true)}
            />
            <Label htmlFor={id} className="font-normal leading-snug">
              {copy.authorize}
            </Label>
          </div>
          <Button type="button" onClick={submit} disabled={!authorized || register.isPending}>
            {register.isPending ? copy.registering : copy.register}
          </Button>
        </>
      )}
    </div>
  );
}

function Choices({ settings, canEdit }: Readonly<{ settings: PeppolSettings; canEdit: boolean }>) {
  const { t } = useI18n();
  const copy = t.weldbooksPeppol.settings;
  const ids = useId();
  const save = useUpdatePeppolSettings();
  const change = (patch: Partial<PeppolSettings>) =>
    save.mutate(patch, { onError: (error) => toast.error(copy.saveFailed, { description: messageOf(error) }) });
  const choices = [
    { key: 'draftBills', label: copy.draftBills, hint: copy.draftBillsHint },
    { key: 'attachPdf', label: copy.attachPdf, hint: copy.attachPdfHint },
  ] as const;
  return (
    <fieldset className="space-y-3" disabled={!canEdit || save.isPending}>
      <legend className="sr-only">{copy.choices}</legend>
      {choices.map(({ key, label, hint }) => (
        <div key={key} className="flex items-start gap-2">
          <Checkbox
            id={`${ids}-${key}`}
            checked={save.isPending && save.variables?.[key] !== undefined ? save.variables[key] : settings[key]}
            disabled={!canEdit || save.isPending}
            onCheckedChange={(checked) => change({ [key]: checked === true })}
            aria-describedby={`${ids}-${key}-hint`}
          />
          <div>
            <Label htmlFor={`${ids}-${key}`} className="font-normal">
              {label}
            </Label>
            <p id={`${ids}-${key}-hint`} className="text-xs text-muted-foreground">
              {hint}
            </p>
          </div>
        </div>
      ))}
    </fieldset>
  );
}

function RegisteredView({
  state,
  registration,
  canEdit,
}: Readonly<{ state: PeppolState; registration: PeppolRegistration; canEdit: boolean }>) {
  const { t } = useI18n();
  const copy = t.weldbooksPeppol.settings;
  const { formatDate, formatDateTime } = useWeldbooksFormat();
  const check = useCheckPeppolInbox();
  const leave = useLeavePeppol();
  const [confirmOpen, setConfirmOpen] = useState(false);

  const checkNow = () =>
    check.mutate(undefined, {
      onSuccess: (received) =>
        toast.success(received === 0 ? copy.nothingNew : copy.received.replace('{count}', String(received))),
      onError: (error) => toast.error(copy.checkFailed, { description: messageOf(error) }),
    });
  const confirmLeave = () =>
    leave.mutate(undefined, {
      onSuccess: () => {
        toast.success(copy.left);
        setConfirmOpen(false);
      },
      onError: (error) => {
        setConfirmOpen(false);
        toast.error(copy.leaveFailed, { description: messageOf(error) });
      },
    });

  return (
    <div className="space-y-5" data-testid="peppol-registered">
      <div className="flex flex-wrap items-center gap-2">
        <SoftBadge tone="success">{copy.active}</SoftBadge>
        <span className="text-sm font-medium">{registration.participantId}</span>
        {registration.registeredAt ? (
          <span className="text-xs text-muted-foreground">
            {copy.since.replace('{date}', formatDate(registration.registeredAt))}
          </span>
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground">{copy.shareId}</p>
      <Choices settings={state.settings} canEdit={canEdit} />
      {canEdit ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="outline" size="sm" onClick={checkNow} disabled={check.isPending}>
              {check.isPending ? copy.checking : copy.check}
            </Button>
            {registration.receivedCheckedAt ? (
              <span className="text-xs text-muted-foreground">
                {copy.lastChecked.replace('{time}', formatDateTime(registration.receivedCheckedAt))}
              </span>
            ) : null}
          </div>
          <div className="border-t pt-4">
            <Button type="button" variant="outline" size="sm" onClick={() => setConfirmOpen(true)}>
              {copy.leave}
            </Button>
          </div>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">{copy.readOnly}</p>
      )}
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={copy.leaveTitle}
        description={copy.leaveDescription}
        confirmLabel={copy.leave}
        cancelLabel={copy.stay}
        variant="destructive"
        loading={leave.isPending}
        onConfirm={confirmLeave}
      />
    </div>
  );
}

export function PeppolCard() {
  // Without an access point there is nothing to register with.
  if (!isPeppolAvailable()) return null;
  return <PeppolCardBody />;
}

function PeppolCardBody() {
  const { t } = useI18n();
  const copy = t.weldbooksPeppol.settings;
  const canEdit = useCan('entities:update');
  const query = usePeppolState();
  const state = query.data;
  if (state && (!state.configured || (!state.available && !state.registration))) return null;

  let body: React.ReactNode;
  if (!state) {
    body = query.isError ? (
      <ErrorState message={copy.loadFailed} retryLabel={copy.retry} onRetry={() => void query.refetch()} />
    ) : (
      <InlineSpinner />
    );
  } else if (state.registration?.status === 'active') {
    body = <RegisteredView state={state} registration={state.registration} canEdit={canEdit} />;
  } else {
    body = <RegisterForm state={state} canEdit={canEdit} />;
  }
  return (
    <Card data-testid="peppol-card">
      <CardHeader>
        <CardTitle>{copy.title}</CardTitle>
        <CardDescription>{copy.description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {state?.sandbox ? <InfoBanner variant="info">{copy.sandbox}</InfoBanner> : null}
        {body}
      </CardContent>
    </Card>
  );
}
