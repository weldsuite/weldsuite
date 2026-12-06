import { useEffect, useRef } from 'react';
import { Loader2 } from 'lucide-react';
import type { RegistrationCheck } from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { getTranslations } from '@/lib/i18n';
import { useCheckRegistration } from '@/hooks/queries/use-phone-number-registration-queries';
import { problemStep, type PurchaseStep } from '@/lib/telephony/registration';

export interface CheckStepProps {
  requirementId: string;
  identityId: string;
  addressId: string;
  result: RegistrationCheck | null;
  onResult: (result: RegistrationCheck | null) => void;
  /** Goes back to the step a problem belongs to. */
  onFix: (step: PurchaseStep) => void;
}

/** Step: the carrier's dry run of the identity, address and documents against the requirement, before anything is paid. */
export function CheckStep({ requirementId, identityId, addressId, result, onResult, onFix }: Readonly<CheckStepProps>) {
  const t = getTranslations('settings').phoneNumbers.newNumber;
  const check = useCheckRegistration();
  const started = useRef(false);

  const run = () => {
    onResult(null);
    check.mutate(
      { requirementId, identityId, addressId },
      { onSuccess: (answer) => onResult(answer) },
    );
  };

  // Runs once on arrival; coming back from a fix runs it again because the step mounts again.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stepLabels = t.steps as Record<string, string>;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold">{t.check.title}</h2>
        <p className="text-sm text-muted-foreground">{t.check.description}</p>
      </div>

      {check.isPending ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {t.check.running}
        </div>
      ) : null}
      {check.isError ? <ErrorBanner error={t.check.failed} /> : null}

      {result?.ok ? <InfoBanner variant="success">{t.check.ok}</InfoBanner> : null}
      {result && !result.ok ? (
        <InfoBanner variant="danger" title={t.check.problemsTitle}>
          <ul className="space-y-2">
            {result.problems.map((problem) => {
              const step = problemStep(problem);
              return (
                <li key={`${problem.field ?? ''}:${problem.message}`} className="flex flex-wrap items-center gap-2">
                  <span>{problem.message}</span>
                  {step !== 'check' ? (
                    <Button type="button" variant="outline" size="sm" onClick={() => onFix(step)}>
                      {fillTemplate(t.check.fixIn, { step: stepLabels[step] ?? step })}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </InfoBanner>
      ) : null}

      {!check.isPending && (result || check.isError) ? (
        <Button type="button" variant="outline" size="sm" onClick={run}>
          {t.check.recheck}
        </Button>
      ) : null}
    </div>
  );
}
