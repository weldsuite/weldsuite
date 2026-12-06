import { useMemo, useState } from 'react';
import { CheckCircle2, RefreshCw, Send, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import { BOUND_MAX_TEST_EMAILS, type BoundCampaign } from '@weldsuite/app-api-client/schemas/bound';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { DateTimePicker } from '@weldsuite/ui/components/date-time-picker';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Label } from '@weldsuite/ui/components/label';
import { MultiSelect } from '@weldsuite/ui/components/multi-select';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import {
  useBoundAudienceCount,
  useBoundCampaignChecks,
  useScheduleBoundCampaign,
  useSendBoundTest,
} from '@/hooks/queries/use-bound-queries';
import { useDeskWorkspaceMembers } from '@/hooks/queries/use-desk-workspace-members';
import { useReachFormat } from '@/lib/reach/format';
import { boundErrorMessage } from '../../lib/format';
import { stepForCheck, type WizardStep } from './form';
import { SettingsLink } from './settings-link';

interface ReviewStepProps {
  campaign: BoundCampaign;
  /** The form has edits that are not saved: the checks and the send refer to the saved campaign. */
  dirty: boolean;
  onSave: () => Promise<boolean>;
  goToStep: (step: WizardStep) => void;
  canSend: boolean;
  canTest: boolean;
  onScheduled: (sendNow: boolean) => void;
}

const MIN_LEAD_MS = 60_000;

/** Where a failing check gets fixed: its wizard step, or Settings. */
function FixLink({ checkKey, goToStep }: Readonly<{ checkKey: string; goToStep: (step: WizardStep) => void }>) {
  const t = useTranslations();
  const step = stepForCheck(checkKey);
  if (!step) {
    return <SettingsLink className="text-sm font-medium underline underline-offset-2">{t('weldbound.campaigns.review.fixInSettings')}</SettingsLink>;
  }
  return (
    <Button type="button" variant="outline" size="sm" onClick={() => goToStep(step)}>
      {t('weldbound.campaigns.review.fix')}
    </Button>
  );
}

/** The checks before sending, each with where to fix it when it fails. */
function ChecksList({ checks, goToStep }: Readonly<{ checks: ReturnType<typeof useBoundCampaignChecks>; goToStep: (step: WizardStep) => void }>) {
  const t = useTranslations();
  if (checks.isLoading) return <Skeleton className="h-32 w-full" />;
  if (checks.isError || !checks.data) {
    return <ErrorState message={t('weldbound.campaigns.review.checksFailed')} onRetry={() => void checks.refetch()} />;
  }
  return (
    <>
      <InfoBanner variant={checks.data.ok ? 'success' : 'danger'}>
        {checks.data.ok ? t('weldbound.campaigns.review.allOk') : t('weldbound.campaigns.review.someFailed')}
      </InfoBanner>
      <ul className="divide-y rounded-lg border">
        {checks.data.checks.map((check) => (
          <li key={check.key} className="flex items-start gap-3 p-3">
            {check.ok ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-green-600" aria-hidden /> : <XCircle className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{t(`weldbound.campaigns.review.checks.${check.key}`)}</p>
              <p className="text-sm text-muted-foreground">
                <span className="sr-only">{check.ok ? t('weldbound.campaigns.review.passed') : t('weldbound.campaigns.review.failed')}: </span>
                {check.message}
              </p>
            </div>
            {!check.ok && <FixLink checkKey={check.key} goToStep={goToStep} />}
          </li>
        ))}
      </ul>
    </>
  );
}

/** The last look before sending: the checks, a test send to team members, and sending now or at a chosen time. */
export function ReviewStep({ campaign, dirty, onSave, goToStep, canSend, canTest, onScheduled }: Readonly<ReviewStepProps>) {
  const t = useTranslations();
  const format = useReachFormat();
  const checks = useBoundCampaignChecks(campaign.id);
  const members = useDeskWorkspaceMembers();
  const sendTest = useSendBoundTest();
  const schedule = useScheduleBoundCampaign();
  const count = useBoundAudienceCount(
    campaign.topicId ? { topicId: campaign.topicId, listIds: campaign.audience.listIds, excludeListIds: campaign.audience.excludeListIds } : null,
  );

  const [testEmails, setTestEmails] = useState<string[]>([]);
  const [mode, setMode] = useState<'now' | 'later'>('now');
  const [when, setWhen] = useState<Date | undefined>();
  const [confirming, setConfirming] = useState(false);

  const memberOptions = useMemo(
    () =>
      (members.data ?? [])
        .filter((member) => member.email)
        .map((member) => ({ value: member.email, label: member.name, description: member.email, disabled: !testEmails.includes(member.email) && testEmails.length >= BOUND_MAX_TEST_EMAILS })),
    [members.data, testEmails],
  );

  const recipients = count.data?.count ?? campaign.recipientsTotal;
  const whenValid = mode === 'now' || (when !== undefined && when.getTime() > Date.now() + MIN_LEAD_MS);
  const canSchedule = canSend && !dirty && checks.data?.ok === true && whenValid && !schedule.isPending;

  const runTest = async () => {
    if (dirty && !(await onSave())) return;
    try {
      await sendTest.mutateAsync({ id: campaign.id, input: { emails: testEmails } });
      toast.success(t('weldbound.campaigns.review.testSent', { count: testEmails.length }));
    } catch (error) {
      toast.error(boundErrorMessage(error, t('weldbound.campaigns.review.testFailed')));
    }
  };

  const runSchedule = async () => {
    try {
      await schedule.mutateAsync({ id: campaign.id, input: { scheduledAt: mode === 'later' && when ? when.toISOString() : null } });
      toast.success(mode === 'later' ? t('weldbound.campaigns.review.scheduledDone') : t('weldbound.campaigns.review.sendingDone'));
      setConfirming(false);
      onScheduled(mode === 'now');
    } catch (error) {
      setConfirming(false);
      toast.error(boundErrorMessage(error, t('weldbound.campaigns.review.scheduleFailed')));
      void checks.refetch();
    }
  };

  return (
    <div className="max-w-3xl space-y-8">
      {dirty && (
        <InfoBanner
          variant="warning"
          action={
            <Button type="button" size="sm" variant="outline" onClick={() => void onSave()}>
              {t('weldbound.campaigns.review.saveFirst')}
            </Button>
          }
        >
          {t('weldbound.campaigns.review.unsaved')}
        </InfoBanner>
      )}

      <section aria-labelledby="weldbound-checks-title" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="weldbound-checks-title" className="text-base font-semibold">
            {t('weldbound.campaigns.review.checksTitle')}
          </h2>
          <Button type="button" variant="ghost" size="sm" disabled={checks.isFetching} onClick={() => void checks.refetch()}>
            <RefreshCw className={checks.isFetching ? 'animate-spin' : undefined} aria-hidden />
            {t('weldbound.campaigns.review.recheck')}
          </Button>
        </div>
        <ChecksList checks={checks} goToStep={goToStep} />
      </section>

      {canTest && (
        <section aria-labelledby="weldbound-test-title" className="space-y-3">
          <h2 id="weldbound-test-title" className="text-base font-semibold">
            {t('weldbound.campaigns.review.testTitle')}
          </h2>
          <p className="text-sm text-muted-foreground">{t('weldbound.campaigns.review.testHint', { max: BOUND_MAX_TEST_EMAILS })}</p>
          <div className="flex flex-wrap items-start gap-2">
            <div className="min-w-64 flex-1">
              <MultiSelect
                options={memberOptions}
                value={testEmails}
                onChange={(next) => setTestEmails(next.slice(0, BOUND_MAX_TEST_EMAILS))}
                disabled={members.isLoading}
                placeholder={t('weldbound.campaigns.review.testPlaceholder')}
                searchPlaceholder={t('weldbound.campaigns.review.testSearch')}
                emptyText={t('weldbound.campaigns.review.testNoMembers')}
                aria-label={t('weldbound.campaigns.review.testTitle')}
              />
            </div>
            <Button type="button" variant="outline" disabled={testEmails.length === 0 || sendTest.isPending} onClick={() => void runTest()}>
              <Send aria-hidden />
              {t('weldbound.campaigns.review.testSend')}
            </Button>
          </div>
        </section>
      )}

      <section aria-labelledby="weldbound-send-title" className="space-y-3">
        <h2 id="weldbound-send-title" className="text-base font-semibold">
          {t('weldbound.campaigns.review.sendTitle')}
        </h2>
        {canSend ? (
          <>
            <RadioGroup value={mode} onValueChange={(next) => setMode(next === 'later' ? 'later' : 'now')} className="gap-3">
              <div className="flex items-center gap-2">
                <RadioGroupItem id="weldbound-send-now" value="now" />
                <Label htmlFor="weldbound-send-now">{t('weldbound.campaigns.review.sendNow')}</Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem id="weldbound-send-later" value="later" />
                <Label htmlFor="weldbound-send-later">{t('weldbound.campaigns.review.sendLater')}</Label>
              </div>
            </RadioGroup>
            {mode === 'later' && (
              <div className="max-w-md space-y-1.5">
                <DateTimePicker value={when} onChange={setWhen} defaultTime="09:00" placeholder={t('weldbound.campaigns.review.pickDate')} timeLabel={t('weldbound.campaigns.review.pickTime')} />
                {when && !whenValid && <p className="text-sm text-destructive">{t('weldbound.campaigns.review.pastTime')}</p>}
              </div>
            )}
            <Button type="button" disabled={!canSchedule} onClick={() => setConfirming(true)}>
              <Send aria-hidden />
              {mode === 'later' ? t('weldbound.campaigns.review.schedule') : t('weldbound.campaigns.review.sendCampaign')}
            </Button>
            {!canSchedule && checks.data?.ok === false && <p className="text-sm text-muted-foreground">{t('weldbound.campaigns.review.fixFirst')}</p>}
          </>
        ) : (
          <InfoBanner variant="neutral">{t('weldbound.campaigns.review.noSendPermission')}</InfoBanner>
        )}
      </section>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={mode === 'later' ? t('weldbound.campaigns.review.confirmScheduleTitle') : t('weldbound.campaigns.review.confirmSendTitle')}
        description={
          mode === 'later' && when
            ? t('weldbound.campaigns.review.confirmScheduleDescription', { recipients: format.number(recipients), when: format.dateTime(when.toISOString()) })
            : t('weldbound.campaigns.review.confirmSendDescription', { recipients: format.number(recipients) })
        }
        confirmLabel={mode === 'later' ? t('weldbound.campaigns.review.schedule') : t('weldbound.campaigns.review.sendCampaign')}
        loading={schedule.isPending}
        onConfirm={runSchedule}
      />
    </div>
  );
}
