import type { BoundSubscriptionStatus } from '@weldsuite/app-api-client/schemas/bound';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import { useI18n } from '@/lib/i18n/provider';

const TONES: Record<BoundSubscriptionStatus, SoftTone> = {
  subscribed: 'success',
  pending: 'warning',
  unsubscribed: 'neutral',
  cleaned: 'danger',
  complained: 'danger',
};

/** The state of one subscription: green when mail may go out, red when it never will. */
export function SubscriptionStatusBadge({ status }: Readonly<{ status: BoundSubscriptionStatus }>) {
  const { t } = useI18n();
  return <SoftBadge tone={TONES[status]}>{t.weldbound.contacts.statuses[status]}</SoftBadge>;
}
