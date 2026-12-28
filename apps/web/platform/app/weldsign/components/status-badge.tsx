import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import type { SignEnvelopeStatus } from '@weldsuite/app-api-client/schemas/weldsign';
import { useI18n } from '@/lib/i18n/provider';

/** Sent and in progress wait for signers; the others are over, or not started. */
const TONE: Record<SignEnvelopeStatus, SoftTone> = {
  draft: 'neutral',
  sent: 'warning',
  in_progress: 'warning',
  completed: 'success',
  declined: 'danger',
  voided: 'neutral',
  expired: 'neutral',
};

export function EnvelopeStatusBadge({ status }: Readonly<{ status: SignEnvelopeStatus }>) {
  const { t } = useI18n();
  return <SoftBadge tone={TONE[status]}>{t.weldsign.status[status]}</SoftBadge>;
}
