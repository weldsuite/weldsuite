import { useState } from 'react';
import { BarChart3, CalendarX2, Pause, Play, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import type { BoundCampaign } from '@weldsuite/app-api-client/schemas/bound';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import {
  useCancelBoundCampaign,
  usePauseBoundCampaign,
  useResumeBoundCampaign,
  useUnscheduleBoundCampaign,
} from '@/hooks/queries/use-bound-queries';
import { useReachFormat } from '@/lib/reach/format';
import { Link } from '@/lib/router';
import { CampaignStatusBadge } from '../status-badge';

type Action = 'pause' | 'resume' | 'cancel' | 'unschedule';

/** What can be done to a campaign in each status. */
export function allowedActions(status: BoundCampaign['status']): Action[] {
  switch (status) {
    case 'scheduled':
      return ['unschedule', 'cancel'];
    case 'sending':
      return ['pause', 'cancel'];
    case 'paused':
      return ['resume', 'cancel'];
    default:
      return [];
  }
}

/** The status of a campaign that is no longer a draft, with the actions its status allows (they need `bound_send:create`) and a link to its report. */
export function StatusPanel({ campaign, canSend }: Readonly<{ campaign: BoundCampaign; canSend: boolean }>) {
  const t = useTranslations();
  const format = useReachFormat();
  const pause = usePauseBoundCampaign();
  const resume = useResumeBoundCampaign();
  const cancel = useCancelBoundCampaign();
  const unschedule = useUnscheduleBoundCampaign();
  const [confirmingCancel, setConfirmingCancel] = useState(false);

  const run = async (action: Action) => {
    const mutations = { pause, resume, cancel, unschedule } as const;
    try {
      await mutations[action].mutateAsync(campaign.id);
      toast.success(t(`weldbound.campaigns.actions.${action}Done`));
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : t(`weldbound.campaigns.actions.${action}Failed`));
    }
  };

  const actions = canSend ? allowedActions(campaign.status) : [];
  const busy = pause.isPending || resume.isPending || cancel.isPending || unschedule.isPending;

  return (
    <section aria-label={t('weldbound.campaigns.statusPanel.title')} className="space-y-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <CampaignStatusBadge status={campaign.status} />
          <span className="text-sm text-muted-foreground">
            {campaign.status === 'scheduled' && campaign.scheduledAt && t('weldbound.campaigns.statusPanel.scheduledFor', { when: format.dateTime(campaign.scheduledAt) })}
            {campaign.status === 'sending' && campaign.startedAt && t('weldbound.campaigns.statusPanel.startedAt', { when: format.dateTime(campaign.startedAt) })}
            {campaign.status === 'paused' && campaign.pausedAt && t('weldbound.campaigns.statusPanel.pausedAt', { when: format.dateTime(campaign.pausedAt) })}
            {(campaign.status === 'sent' || campaign.status === 'cancelled' || campaign.status === 'failed') && campaign.finishedAt && t('weldbound.campaigns.statusPanel.finishedAt', { when: format.dateTime(campaign.finishedAt) })}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actions.includes('pause') && (
            <Button type="button" variant="outline" disabled={busy} onClick={() => void run('pause')}>
              <Pause aria-hidden />
              {t('weldbound.campaigns.actions.pause')}
            </Button>
          )}
          {actions.includes('resume') && (
            <Button type="button" variant="outline" disabled={busy} onClick={() => void run('resume')}>
              <Play aria-hidden />
              {t('weldbound.campaigns.actions.resume')}
            </Button>
          )}
          {actions.includes('unschedule') && (
            <Button type="button" variant="outline" disabled={busy} onClick={() => void run('unschedule')}>
              <CalendarX2 aria-hidden />
              {t('weldbound.campaigns.actions.unschedule')}
            </Button>
          )}
          {actions.includes('cancel') && (
            <Button type="button" variant="outline" className="text-destructive" disabled={busy} onClick={() => setConfirmingCancel(true)}>
              <XCircle aria-hidden />
              {t('weldbound.campaigns.actions.cancel')}
            </Button>
          )}
          <Button asChild variant="default">
            <Link href={`/weldbound/campaigns/${campaign.id}/report`}>
              <BarChart3 aria-hidden />
              {t('weldbound.campaigns.viewReport')}
            </Link>
          </Button>
        </div>
      </div>
      {campaign.status === 'paused' && (
        <InfoBanner variant="warning">
          {campaign.pauseReason ? t('weldbound.campaigns.statusPanel.pausedBecause', { reason: campaign.pauseReason }) : t('weldbound.campaigns.statusPanel.pausedPlain')}
        </InfoBanner>
      )}
      {campaign.status === 'failed' && <InfoBanner variant="danger">{campaign.pauseReason ?? t('weldbound.campaigns.statusPanel.failed')}</InfoBanner>}
      {!canSend && allowedActions(campaign.status).length > 0 && <InfoBanner variant="neutral">{t('weldbound.campaigns.statusPanel.noPermission')}</InfoBanner>}
      <ConfirmDialog
        open={confirmingCancel}
        onOpenChange={setConfirmingCancel}
        variant="destructive"
        title={t('weldbound.campaigns.actions.cancelTitle')}
        description={t('weldbound.campaigns.actions.cancelDescription', { name: campaign.name })}
        confirmLabel={t('weldbound.campaigns.actions.cancel')}
        onConfirm={async () => {
          await run('cancel');
          setConfirmingCancel(false);
        }}
      />
    </section>
  );
}
