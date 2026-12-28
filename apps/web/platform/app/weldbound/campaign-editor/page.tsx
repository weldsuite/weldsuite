/**
 * The campaign wizard (`/weldbound/campaigns/new` and `/weldbound/campaigns/$campaignId`):
 * Audience, Content, Settings and Review. Everything is saved explicitly (Save
 * draft, or Next, which saves first); leaving with unsaved edits asks. Only a
 * draft is fully editable; a paused campaign keeps everything but subject and
 * content; any other status is read-only and shows its status with the
 * actions that status allows.
 */

import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { flushSync } from 'react-dom';
import { ChevronLeft, ChevronRight, Save } from 'lucide-react';
import { toast } from 'sonner';
import type { BoundCampaign } from '@weldsuite/app-api-client/schemas/bound';
import { useTranslations } from '@weldsuite/i18n/client';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { BoundCampaignEditorSkeleton } from '@/app/weldbound/skeletons';
import { cn } from '@weldsuite/ui/lib/utils';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import {
  useBoundCampaign,
  useBoundSettings,
  useBoundTopics,
  useCreateBoundCampaign,
  useUpdateBoundCampaign,
} from '@/hooks/queries/use-bound-queries';
import { useParams, useRouter, useSearchParams } from '@/lib/router';
import { UnsavedChangesGuard } from '@/components/shared/unsaved-changes-guard';
import { boundErrorMessage } from '../lib/format';
import { campaignEditability, CampaignStatusBadge } from '../campaigns/status-badge';
import { AudienceStep } from '../campaigns/wizard/audience-step';
import { ContentStep } from '../campaigns/wizard/content-step';
import {
  defaultForm,
  formFromCampaign,
  formsEqual,
  toCreateInput,
  toUpdateInput,
  type CampaignForm,
  type WizardStep,
} from '../campaigns/wizard/form';
import { ReviewStep } from '../campaigns/wizard/review-step';
import { SettingsStep } from '../campaigns/wizard/settings-step';
import { StatusPanel } from '../campaigns/wizard/status-panel';

const STEPS: readonly WizardStep[] = ['audience', 'content', 'settings', 'review'];

function isStep(value: string | null): value is WizardStep {
  return STEPS.some((step) => step === value);
}

/** The campaign's editor page, opened at `step` when one is given. */
function campaignPath(id: string, step?: WizardStep): string {
  const query = step ? `?step=${step}` : '';
  return `/weldbound/campaigns/${id}${query}`;
}

export default function WeldBoundCampaignEditorPage() {
  const t = useTranslations();
  const router = useRouter();
  const search = useSearchParams();
  const { campaignId } = useParams<{ campaignId?: string }>();
  const isNew = !campaignId;

  const canCreate = useCan('bound_campaigns:create');
  const canUpdate = useCan('bound_campaigns:update');
  const canSend = useCan('bound_send:create');

  const campaignQuery = useBoundCampaign(campaignId);
  const settingsQuery = useBoundSettings(isNew);
  const topicsQuery = useBoundTopics(isNew);
  const create = useCreateBoundCampaign();
  const update = useUpdateBoundCampaign();
  const campaign = campaignQuery.data;

  const [initial, setInitial] = useState<CampaignForm | null>(null);
  const [form, setForm] = useState<CampaignForm | null>(null);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const stepParam = search.get('step');
  const [step, setStep] = useState<WizardStep>(isStep(stepParam) ? stepParam : 'audience');

  // A new campaign starts from the workspace's sender defaults and its default topic.
  const defaultsReady = isNew && !settingsQuery.isLoading && !topicsQuery.isLoading;
  useEffect(() => {
    if (!defaultsReady || initial) return;
    const base = defaultForm(settingsQuery.data, topicsQuery.data?.find((topic) => topic.isDefault && topic.archivedAt === null)?.id ?? null);
    setInitial(base);
    setForm(base);
  }, [defaultsReady, initial, settingsQuery.data, topicsQuery.data]);

  // An existing campaign loads once; later refetches (realtime, counters) must not overwrite what is being typed.
  useEffect(() => {
    if (campaign && loadedId !== campaign.id) {
      setForm(formFromCampaign(campaign));
      setLoadedId(campaign.id);
    }
  }, [campaign, loadedId]);

  const baseline = useMemo(() => (campaign ? formFromCampaign(campaign) : initial), [campaign, initial]);
  const dirty = Boolean(form && baseline && !formsEqual(form, baseline));

  const status = campaign?.status ?? 'draft';
  const editability = campaignEditability(status);
  const canEdit = isNew ? canCreate : canUpdate;
  const settingsEditable = canEdit && editability.settings;
  const contentEditable = canEdit && editability.content;

  useBreadcrumbs([
    { label: t('weldbound.title'), href: '/weldbound' },
    { label: t('weldbound.nav.campaigns'), href: '/weldbound/campaigns' },
    { label: campaign?.name || form?.name || t('weldbound.pages.newCampaign') },
  ]);

  const patch = (change: Partial<CampaignForm>) => setForm((current) => (current ? { ...current, ...change } : current));

  const savingRef = useRef(false);
  /** Saves the form (creates the campaign the first time). `true` when there is nothing left to save. */
  const save = async (nextStep?: WizardStep): Promise<boolean> => {
    if (!form || savingRef.current) return false;
    if (!dirty && !isNew) return true;
    if (!form.name.trim()) {
      setStep('audience');
      toast.error(t('weldbound.campaigns.nameRequired'));
      return false;
    }
    savingRef.current = true;
    try {
      if (isNew) {
        const res = await create.mutateAsync(toCreateInput(form));
        flushSync(() => setLeaving(true));
        toast.success(t('weldbound.campaigns.created'));
        router.replace(campaignPath(res.data.id, nextStep));
      } else if (campaign) {
        const sent = form;
        const res = await update.mutateAsync({ id: campaign.id, input: toUpdateInput(form, campaign.status) });
        // Take the server's version (key order, sanitised HTML) unless more was typed while saving.
        setForm((current) => (current && formsEqual(current, sent) ? formFromCampaign(res.data) : current));
        toast.success(t('weldbound.campaigns.saved'));
      }
      return true;
    } catch (error) {
      toast.error(boundErrorMessage(error, t('weldbound.campaigns.saveFailed')));
      return false;
    } finally {
      savingRef.current = false;
    }
  };

  const goTo = async (next: WizardStep) => {
    // Review looks at the saved campaign, so leaving edits behind would show stale checks.
    if (next === 'review' && canEdit && editability.settings && (dirty || isNew)) {
      const ok = await save(next);
      if (!ok) return;
    }
    setStep(next);
  };

  if (isNew ? !defaultsReady || !form : campaignQuery.isLoading || (campaign && !form)) return <BoundCampaignEditorSkeleton />;
  if (!isNew && (campaignQuery.isError || !campaign || !form)) {
    return (
      <div className="p-6">
        <ErrorState message={t('weldbound.campaigns.loadOneFailed')} onRetry={() => void campaignQuery.refetch()} />
      </div>
    );
  }
  if (!form) return null;

  const stepIndex = STEPS.indexOf(step);
  const nextStep = STEPS[stepIndex + 1];
  const previousStep = STEPS[stepIndex - 1];
  const saving = create.isPending || update.isPending;

  return (
    <div className="mx-auto flex h-full w-full max-w-[1600px] flex-col">
      <UnsavedChangesGuard dirty={dirty && !leaving} />
      <div className="flex-1 space-y-5 overflow-y-auto p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="min-w-0 truncate text-2xl font-semibold">{form.name || t('weldbound.pages.newCampaign')}</h1>
          {campaign && <CampaignStatusBadge status={campaign.status} />}
          {dirty && <span className="text-sm text-muted-foreground">{t('common.unsavedChanges.badge')}</span>}
        </div>

        <EditorNotices campaign={campaign} canEdit={canEdit} canSend={canSend} settingsEditable={editability.settings} />

        <StepNav step={step} onSelect={(item) => void goTo(item)} />

        {step === 'audience' && <AudienceStep form={form} onChange={patch} disabled={!settingsEditable} />}
        {step === 'content' && <ContentStep form={form} onChange={patch} editable={contentEditable} />}
        {step === 'settings' && <SettingsStep form={form} onChange={patch} disabled={!settingsEditable} />}
        {step === 'review' && (
          <ReviewSection
            campaign={campaign}
            dirty={dirty}
            onSave={() => save()}
            goToStep={(next) => void goTo(next)}
            canSend={canSend}
            canTest={canUpdate}
          />
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-background px-4 py-3 sm:px-6">
        <Button type="button" variant="outline" disabled={!previousStep} onClick={() => previousStep && void goTo(previousStep)}>
          <ChevronLeft aria-hidden />
          {t('common.actions.back')}
        </Button>
        <div className="flex items-center gap-2">
          {canEdit && editability.settings && (
            <Button type="button" variant="outline" disabled={saving || (!dirty && !isNew)} onClick={() => void save()}>
              <Save aria-hidden />
              {saving ? t('weldbound.editor.saving') : t('weldbound.campaigns.saveDraft')}
            </Button>
          )}
          {nextStep && (
            <Button type="button" onClick={() => void goTo(nextStep)}>
              {t('common.actions.next')}
              <ChevronRight aria-hidden />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** The status panel of a campaign past draft, and why its form is (partly) read-only. */
function EditorNotices({
  campaign,
  canEdit,
  canSend,
  settingsEditable,
}: Readonly<{ campaign: BoundCampaign | undefined; canEdit: boolean; canSend: boolean; settingsEditable: boolean }>) {
  const t = useTranslations();
  if (!canEdit) {
    return (
      <>
        {campaign && campaign.status !== 'draft' && <StatusPanel campaign={campaign} canSend={canSend} />}
        <InfoBanner variant="neutral">{t('weldbound.campaigns.readOnlyPermission')}</InfoBanner>
      </>
    );
  }
  if (!campaign) return null;
  return (
    <>
      {campaign.status !== 'draft' && <StatusPanel campaign={campaign} canSend={canSend} />}
      {campaign.status === 'paused' && <InfoBanner variant="info">{t('weldbound.campaigns.pausedEditNote')}</InfoBanner>}
      {!settingsEditable && <InfoBanner variant="info">{t('weldbound.campaigns.lockedNote')}</InfoBanner>}
    </>
  );
}

/** The four steps, each a button that saves first when it leads to Review. */
function StepNav({ step, onSelect }: Readonly<{ step: WizardStep; onSelect: (step: WizardStep) => void }>) {
  const t = useTranslations();
  return (
    <nav aria-label={t('weldbound.campaigns.steps.label')}>
      <ol className="flex flex-wrap gap-2">
        {STEPS.map((item, index) => {
          const current = item === step;
          return (
            <li key={item}>
              <button
                type="button"
                aria-current={current ? 'step' : undefined}
                onClick={() => onSelect(item)}
                className={cn(
                  'flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                  current ? 'border-primary bg-primary/10 text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                <span className={cn('flex size-5 items-center justify-center rounded-full text-xs', current ? 'bg-primary text-primary-foreground' : 'bg-muted')} aria-hidden>
                  {index + 1}
                </span>
                {t(`weldbound.campaigns.steps.${item}`)}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Review: the checks and the send controls for a saved draft, otherwise why there are none. */
function ReviewSection({
  campaign,
  ...props
}: Readonly<Omit<ComponentProps<typeof ReviewStep>, 'campaign' | 'onScheduled'> & { campaign: BoundCampaign | undefined }>) {
  const t = useTranslations();
  const router = useRouter();
  if (!campaign) return <InfoBanner variant="neutral">{t('weldbound.campaigns.review.saveFirstNew')}</InfoBanner>;
  if (campaign.status !== 'draft') {
    return (
      <InfoBanner variant="neutral">
        {t('weldbound.campaigns.review.notDraft', { status: t(`weldbound.campaigns.status.${campaign.status}`) })}
      </InfoBanner>
    );
  }
  return (
    <ReviewStep
      {...props}
      campaign={campaign}
      onScheduled={(sendNow) => {
        if (sendNow) router.push(`/weldbound/campaigns/${campaign.id}/report`);
      }}
    />
  );
}
