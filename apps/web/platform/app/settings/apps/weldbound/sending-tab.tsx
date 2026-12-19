import type { BoundSendingTier } from '@weldsuite/app-api-client/schemas/bound';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Progress } from '@weldsuite/ui/components/progress';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import { useBoundSending } from '@/hooks/queries/use-bound-queries';
import { fill, useBoundFormat } from '@/app/weldbound/lib/format';
import { useI18n } from '@/lib/i18n/provider';
import { SettingsTabFormSkeleton } from '../skeletons';

const TIER_TONES: Record<BoundSendingTier, SoftTone> = {
  new: 'neutral',
  standard: 'success',
  trusted: 'success',
  restricted: 'warning',
  suspended: 'danger',
};

/** How much WeldBound may send, what has gone out, and whether the installation can send at all. */
export function SendingTab() {
  const { t } = useI18n();
  const tg = t.weldbound.settings.sending;
  const format = useBoundFormat();
  const sending = useBoundSending();

  if (sending.isPending) return <SettingsTabFormSkeleton />;
  if (sending.isError) return <ErrorState message={tg.loadFailed} onRetry={() => void sending.refetch()} />;

  const data = sending.data;
  const monthlyPercent =
    data.monthlyAllowance !== null && data.monthlyAllowance > 0
      ? Math.min(100, Math.round((data.sentThisMonth / data.monthlyAllowance) * 100))
      : 0;
  const dailyPercent =
    data.dailyLimit !== null && data.dailyLimit > 0
      ? Math.min(100, Math.round((data.sentToday / data.dailyLimit) * 100))
      : 0;

  return (
    <div className="max-w-3xl space-y-4">
      <div className="space-y-1">
        <h2 className="text-base font-semibold">{tg.title}</h2>
        <p className="text-sm text-muted-foreground">{tg.description}</p>
      </div>

      {!data.poolConfigured && (
        <InfoBanner variant="danger" title={tg.poolMissing.title}>
          {tg.poolMissing.description}
        </InfoBanner>
      )}
      {!data.linkDomain && (
        <InfoBanner variant="danger" title={tg.linkDomainMissing.title}>
          {tg.linkDomainMissing.description}
        </InfoBanner>
      )}
      {data.paused && (
        <InfoBanner variant="warning" title={tg.paused}>
          {data.pauseReason ? fill(tg.pausedReason, { reason: data.pauseReason }) : undefined}
        </InfoBanner>
      )}

      <SectionCard title={tg.level} contentClassName="space-y-5">
        <div className="space-y-1">
          <SoftBadge tone={TIER_TONES[data.tier]}>{tg.tiers[data.tier]}</SoftBadge>
          <p className="text-sm text-muted-foreground">{tg.tierHelp[data.tier]}</p>
        </div>

        <dl className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-2">
            <dt className="text-sm text-muted-foreground">{tg.sentToday}</dt>
            <dd className="space-y-1.5">
              <p className="text-lg font-semibold tabular-nums">
                {format.number(data.sentToday)}
                <span className="text-sm font-normal text-muted-foreground">
                  {' / '}
                  {data.dailyLimit === null ? tg.unlimited : format.number(data.dailyLimit)}
                </span>
              </p>
              {data.dailyLimit !== null && <Progress value={dailyPercent} aria-label={tg.sentToday} />}
            </dd>
          </div>
          <div className="space-y-2">
            <dt className="text-sm text-muted-foreground">{tg.sentThisMonth}</dt>
            <dd className="space-y-1.5">
              <p className="text-lg font-semibold tabular-nums">
                {format.number(data.sentThisMonth)}
                {data.monthlyAllowance !== null && (
                  <span className="text-sm font-normal text-muted-foreground">
                    {' / '}
                    {format.number(data.monthlyAllowance)}
                  </span>
                )}
              </p>
              {data.monthlyAllowance !== null && <Progress value={monthlyPercent} aria-label={tg.monthlyAllowance} />}
            </dd>
          </div>
          <div className="space-y-1">
            <dt className="text-sm text-muted-foreground">{tg.state}</dt>
            <dd>
              <SoftBadge tone={data.paused ? 'warning' : 'success'}>{data.paused ? tg.paused : tg.active}</SoftBadge>
            </dd>
          </div>
          <div className="space-y-1">
            <dt className="text-sm text-muted-foreground">{tg.linkDomain}</dt>
            <dd className="font-mono text-sm">{data.linkDomain ?? '—'}</dd>
          </div>
        </dl>

        {data.poolConfigured && <p className="text-sm text-muted-foreground">{tg.poolOk}</p>}
      </SectionCard>
    </div>
  );
}
