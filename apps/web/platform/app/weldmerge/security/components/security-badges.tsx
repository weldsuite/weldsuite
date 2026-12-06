import { Flame } from 'lucide-react';
import { SeverityBadge } from '@weldsuite/ui/components/severity-badge';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import type {
  MergeFindingStatus,
  MergeScanConclusion,
  MergeScanStatus,
  MergeSeverity,
} from '@weldsuite/app-api-client/schemas/weldmerge-security';
import { useI18n } from '@/lib/i18n/provider';

/** A finding's severity, written out and coloured. */
export function MergeSeverityBadge({ severity, className }: Readonly<{ severity: MergeSeverity; className?: string }>) {
  const { t } = useI18n();
  return (
    <SeverityBadge severity={severity} className={className}>
      {t.weldmerge.security.severity[severity]}
    </SeverityBadge>
  );
}

/** Marks a finding the CISA lists as exploited in the wild. */
export function KnownExploitedBadge({ className }: Readonly<{ className?: string }>) {
  const { t } = useI18n();
  return (
    <SoftBadge tone="danger" className={className}>
      <Flame aria-hidden="true" />
      {t.weldmerge.security.findings.knownExploitedBadge}
    </SoftBadge>
  );
}

const SCAN_TONE: Record<MergeScanStatus, SoftTone> = {
  queued: 'neutral',
  running: 'neutral',
  succeeded: 'success',
  partial: 'warning',
  failed: 'danger',
  skipped: 'neutral',
  canceled: 'neutral',
};

/** The state of a scan. */
export function ScanStatusBadge({ status }: Readonly<{ status: MergeScanStatus }>) {
  const { t } = useI18n();
  return <SoftBadge tone={SCAN_TONE[status]}>{t.weldmerge.security.scanStatus[status]}</SoftBadge>;
}

const CONCLUSION_TONE: Record<MergeScanConclusion, SoftTone> = {
  success: 'success',
  failure: 'danger',
  neutral: 'neutral',
};

/** The conclusion of a pull request's check. */
export function ConclusionBadge({ conclusion }: Readonly<{ conclusion: MergeScanConclusion }>) {
  const { t } = useI18n();
  return <SoftBadge tone={CONCLUSION_TONE[conclusion]}>{t.weldmerge.security.conclusion[conclusion]}</SoftBadge>;
}

const STATUS_TONE: Record<MergeFindingStatus, SoftTone> = {
  open: 'warning',
  fixed: 'success',
  dismissed: 'neutral',
};

export function FindingStatusBadge({ status }: Readonly<{ status: MergeFindingStatus }>) {
  const { t } = useI18n();
  return <SoftBadge tone={STATUS_TONE[status]}>{t.weldmerge.security.status[status]}</SoftBadge>;
}
