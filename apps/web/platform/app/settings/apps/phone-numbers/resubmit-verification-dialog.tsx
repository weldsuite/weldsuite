import { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { RegistrationCheck } from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Label } from '@weldsuite/ui/components/label';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { StepIndicator } from '@weldsuite/ui/components/step-indicator';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { getTranslations } from '@/lib/i18n';
import type { VoipPhoneNumber } from '@/lib/api/domains/call-intelligence';
import {
  parseRegistrationIncomplete,
  useRegistrationIdentities,
  useRegistrationRequirement,
  useResubmitVerification,
} from '@/hooks/queries/use-phone-number-registration-queries';
import { buildSteps, nextStep, previousStep, type PurchaseStep } from '@/lib/telephony/registration';
import {
  RegistrationStepBody,
  canLeaveStep,
  type RegistrationSelection,
  type RegistrationStep,
} from './new-number/registration-flow';
import { useDocumentProgress } from './new-number/use-document-progress';

/** DIDWW's reasons for rejecting the registration, and its comment. */
function RejectionBanner({ phone }: Readonly<{ phone: VoipPhoneNumber }>) {
  const t = getTranslations('settings').phoneNumbers.status;
  const reasons = phone.verificationRejectReasons ?? [];
  const comment = phone.verificationRejectComment;
  if (reasons.length === 0 && !comment) return null;
  return (
    <InfoBanner variant="danger" title={t.rejected}>
      {reasons.length > 0 ? (
        <>
          <p className="font-medium">{t.rejectReasons}</p>
          <ul className="list-disc pl-4">
            {reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </>
      ) : null}
      {comment ? (
        <p className="mt-1">
          <span className="font-medium">{t.rejectComment}: </span>
          {comment}
        </p>
      ) : null}
    </InfoBanner>
  );
}

/** The service description some requirements ask for with the submission. */
function ServiceDescriptionField({ value, onChange }: Readonly<{ value: string; onChange: (value: string) => void }>) {
  const t = getTranslations('settings').phoneNumbers.newNumber.confirm;
  return (
    <div className="space-y-2">
      <Label htmlFor="resubmit-service-description">{t.serviceDescriptionLabel}</Label>
      <Textarea
        id="resubmit-service-description"
        rows={3}
        maxLength={500}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <p className="text-xs text-muted-foreground">{t.serviceDescriptionHint}</p>
    </div>
  );
}

interface ResubmitBodyProps {
  phone: VoipPhoneNumber;
  onDone: () => void;
}

function ResubmitBody({ phone, onDone }: Readonly<ResubmitBodyProps>) {
  const t = getTranslations('settings').phoneNumbers;
  const tn = t.newNumber;
  const { data: requirement, isLoading, isError } = useRegistrationRequirement(phone.providerRequirementId ?? null);
  const { data: identities } = useRegistrationIdentities();
  const resubmit = useResubmitVerification();

  const [selection, setSelection] = useState<RegistrationSelection>({
    identityId: phone.registrationIdentityId ?? null,
    identityType: null,
    addressId: phone.registrationAddressId ?? null,
  });
  const [check, setCheck] = useState<RegistrationCheck | null>(null);
  const [serviceDescription, setServiceDescription] = useState('');
  const [step, setStep] = useState<RegistrationStep>('identity');

  // The identity type of the registration as it stands: the identity list says.
  useEffect(() => {
    if (selection.identityType || !selection.identityId) return;
    const known = identities?.find((i) => i.id === selection.identityId);
    if (known) setSelection((current) => ({ ...current, identityType: known.identityType }));
  }, [identities, selection.identityId, selection.identityType]);

  const steps = useMemo(
    () =>
      buildSteps({ registration: 'details' }, requirement ?? null, selection.identityType).filter(
        (s): s is RegistrationStep => s !== 'number' && s !== 'confirm',
      ),
    [requirement, selection.identityType],
  );
  const documents = useDocumentProgress(requirement ?? null, selection.identityType, selection.identityId, selection.addressId);

  const stepLabels = tn.steps as Record<string, string>;
  const isLast = step === steps[steps.length - 1];
  const needsDescription = requirement?.serviceDescriptionRequired ?? false;
  const canSend = check?.ok === true && (!needsDescription || serviceDescription.trim() !== '');

  const go = (target: PurchaseStep) => {
    if (target === 'check') setCheck(null);
    setStep(target as RegistrationStep);
  };

  const submit = () => {
    if (!selection.identityId || !selection.addressId) return;
    const description = serviceDescription.trim();
    const onetimeDocumentId = documents.progress?.onetime?.id;
    resubmit.mutate(
      {
        id: phone.id,
        input: {
          identityId: selection.identityId,
          addressId: selection.addressId,
          ...(description ? { serviceDescription: description } : {}),
          ...(onetimeDocumentId ? { onetimeDocumentId } : {}),
        },
      },
      {
        onSuccess: () => {
          toast.success(t.resubmit.submitted);
          onDone();
        },
        onError: (error) => {
          toast.error(t.resubmit.failed);
          // The server's check, or DIDWW, found something: show it at the steps it belongs to.
          const problems = parseRegistrationIncomplete(error);
          if (problems && problems.length > 0) {
            setCheck({ ok: false, problems });
            setStep('check');
          }
        },
      },
    );
  };

  if (!phone.providerRequirementId) return <InfoBanner variant="neutral">{t.resubmit.noRequirement}</InfoBanner>;
  if (isLoading) return <InlineSpinner />;
  if (isError || !requirement) return <ErrorBanner error={t.resubmit.loadFailed} />;

  return (
    <div className="@container space-y-5">
      <RejectionBanner phone={phone} />

      <StepIndicator
        steps={steps.map((id) => ({ id, label: stepLabels[id] ?? id }))}
        current={step}
        label={tn.steps.label}
        completedLabel={tn.steps.completed}
        attentionLabel={tn.steps.attention}
        onSelect={(id) => go(id as PurchaseStep)}
      />

      <div className="rounded-lg border border-border p-4">
        <RegistrationStepBody
          step={step}
          requirement={requirement}
          selection={selection}
          onSelectionChange={(next) => {
            if (next.identityId !== selection.identityId || next.addressId !== selection.addressId) setCheck(null);
            setSelection(next);
          }}
          areaName={null}
          searchCity={null}
          check={check}
          onCheckChange={setCheck}
          problems={check && !check.ok ? check.problems : []}
          onFix={go}
        />
      </div>

      {isLast && needsDescription ? (
        <ServiceDescriptionField value={serviceDescription} onChange={setServiceDescription} />
      ) : null}

      <DialogFooter className="gap-2 sm:justify-between">
        <Button type="button" variant="outline" disabled={step === steps[0]} onClick={() => go(previousStep(steps, step))}>
          {tn.nav.back}
        </Button>
        {isLast ? (
          <Button type="button" disabled={!canSend || resubmit.isPending} onClick={submit}>
            {resubmit.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {resubmit.isPending ? t.resubmit.submitting : t.resubmit.submit}
          </Button>
        ) : (
          <Button
            type="button"
            disabled={!canLeaveStep(step, selection, documents.complete, check)}
            onClick={() => go(nextStep(steps, step))}
          >
            {tn.nav.continue}
          </Button>
        )}
      </DialogFooter>
    </div>
  );
}

export interface ResubmitVerificationDialogProps {
  phone: VoipPhoneNumber | null;
  displayNumber: string;
  onOpenChange: (open: boolean) => void;
}

/**
 * Reopens the identity, address and document steps of a registration, filled
 * in, and sends them to the carrier: again after a rejection, or for the first
 * time when the submission at the purchase failed.
 */
export function ResubmitVerificationDialog({
  phone,
  displayNumber,
  onOpenChange,
}: Readonly<ResubmitVerificationDialogProps>) {
  const t = getTranslations('settings').phoneNumbers.resubmit;
  return (
    <Dialog open={phone !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{fillTemplate(t.title, { number: displayNumber })}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        {/* Inside the content, so a dialog opened again starts over. */}
        {phone ? <ResubmitBody phone={phone} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}
