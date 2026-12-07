import { Wrench } from 'lucide-react';
import type { VoipPhoneNumber } from '@/lib/api/domains/call-intelligence';
import { Button } from '@weldsuite/ui/components/button';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import { getTranslations } from '@/lib/i18n';
import {
  canSubmitVerification,
  needsAttention,
  numberLifecycle,
  type NumberLifecycle,
} from '@/lib/telephony/number-status';

type StatusStrings = ReturnType<typeof getTranslations<'settings'>>['phoneNumbers']['status'];

const TONE: Record<Exclude<NumberLifecycle, 'other'>, SoftTone> = {
  paused: 'warning',
  ordering: 'neutral',
  'not-submitted': 'warning',
  rejected: 'danger',
  'awaiting-verification': 'warning',
  active: 'success',
};

function lifecycleText(lifecycle: Exclude<NumberLifecycle, 'other'>, t: StatusStrings): string {
  switch (lifecycle) {
    case 'paused':
      return t.paused;
    case 'ordering':
      return t.ordering;
    case 'not-submitted':
      return t.notSubmitted;
    case 'rejected':
      return t.rejected;
    case 'awaiting-verification':
      return t.awaitingVerification;
    default:
      return t.active;
  }
}

/** The status of a number as a badge; nothing for a number that is neither on its way nor active. */
export function NumberStatusBadge({ phone }: Readonly<{ phone: VoipPhoneNumber }>) {
  const t = getTranslations('settings').phoneNumbers.status;
  const lifecycle = numberLifecycle(phone);
  if (lifecycle === 'other') return null;
  return <SoftBadge tone={TONE[lifecycle]}>{lifecycleText(lifecycle, t)}</SoftBadge>;
}

function hint(lifecycle: NumberLifecycle, t: StatusStrings): string | null {
  switch (lifecycle) {
    case 'paused':
      return t.pausedHint;
    case 'ordering':
      return t.orderingHint;
    case 'not-submitted':
      return t.notSubmittedHint;
    case 'awaiting-verification':
      return t.awaitingHint;
    default:
      return null;
  }
}

interface NumberAttentionSectionProps {
  phoneNumbers: readonly VoipPhoneNumber[];
  formatNumber: (phone: VoipPhoneNumber) => string;
  /** Opens the identity, address and document steps of a registration to send again. */
  onFix: (phone: VoipPhoneNumber) => void;
  canManage: boolean;
}

/**
 * The numbers that are on their way or need the customer: ordering, awaiting
 * the carrier's verification, rejected (with the carrier's reasons and the way
 * to fix it) and paused for an unpaid month.
 */
export function NumberAttentionSection({
  phoneNumbers,
  formatNumber,
  onFix,
  canManage,
}: Readonly<NumberAttentionSectionProps>) {
  const t = getTranslations('settings').phoneNumbers.status;
  const rows = phoneNumbers.filter(needsAttention);
  if (rows.length === 0) return null;

  return (
    <section className="mb-6 rounded-md border bg-muted/20 p-4" aria-label={t.statusColumn}>
      <div className="space-y-2">
        {rows.map((phone) => {
          const lifecycle = numberLifecycle(phone);
          const reasons = phone.verificationRejectReasons ?? [];
          return (
            <div key={phone.id} className="space-y-2 rounded border bg-background p-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-mono font-medium">{formatNumber(phone)}</span>
                  <NumberStatusBadge phone={phone} />
                  {hint(lifecycle, t) ? (
                    <span className="text-xs text-muted-foreground">{hint(lifecycle, t)}</span>
                  ) : null}
                </div>
                {canSubmitVerification(phone) && canManage ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => onFix(phone)}>
                    <Wrench className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    {lifecycle === 'rejected' ? t.fixAndResubmit : t.submitVerification}
                  </Button>
                ) : null}
              </div>
              {lifecycle === 'rejected' && (reasons.length > 0 || phone.verificationRejectComment) ? (
                <div className="space-y-1 text-sm">
                  {reasons.length > 0 ? (
                    <>
                      <p className="text-xs font-medium text-muted-foreground">{t.rejectReasons}</p>
                      <ul className="list-disc pl-4">
                        {reasons.map((reason) => (
                          <li key={reason}>{reason}</li>
                        ))}
                      </ul>
                    </>
                  ) : null}
                  {phone.verificationRejectComment ? (
                    <p>
                      <span className="text-xs font-medium text-muted-foreground">{t.rejectComment}: </span>
                      {phone.verificationRejectComment}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
