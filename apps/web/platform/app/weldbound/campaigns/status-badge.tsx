import { useTranslations } from '@weldsuite/i18n/client';
import type { BoundCampaignStatus } from '@weldsuite/app-api-client/schemas/bound';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';

const TONES: Record<BoundCampaignStatus, SoftTone> = {
  draft: 'neutral',
  scheduled: 'warning',
  sending: 'success',
  paused: 'warning',
  sent: 'success',
  cancelled: 'neutral',
  failed: 'danger',
};

export function CampaignStatusBadge({ status }: Readonly<{ status: BoundCampaignStatus }>) {
  const t = useTranslations();
  return <SoftBadge tone={TONES[status]}>{t(`weldbound.campaigns.status.${status}`)}</SoftBadge>;
}

/** Edits to name, audience and settings are only allowed in a draft; a paused campaign allows everything but subject and content. */
export function campaignEditability(status: BoundCampaignStatus): { settings: boolean; content: boolean } {
  if (status === 'draft') return { settings: true, content: true };
  if (status === 'paused') return { settings: true, content: false };
  return { settings: false, content: false };
}

/** A campaign that is sending or paused cannot be deleted. */
export function canDeleteCampaign(status: BoundCampaignStatus): boolean {
  return status !== 'sending' && status !== 'paused';
}

/** The report is worth polling only while mail is going out. */
export function isLiveCampaign(status: BoundCampaignStatus | undefined): boolean {
  return status === 'sending' || status === 'scheduled';
}
