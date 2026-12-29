import type { ReactNode } from 'react';
import { Progress } from '@weldsuite/ui/components/progress';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import type { PlanAllowances, PlanMeterUsage } from '@weldsuite/app-api-client/schemas/plan-limits';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import {
  formatMeterUsed,
  formatResetDate,
  formatThenTokens,
  formatUsagePeriod,
  meterHint,
  meterLabel,
  meterModeNote,
  meterPercent,
  meterTone,
  type MeterTone,
  type UsageMeterStrings,
} from './usage-meters';

const TONE_INDICATOR: Record<MeterTone, string> = {
  normal: 'bg-primary',
  warn: 'bg-amber-500',
  full: 'bg-destructive',
};

interface UsageMetersSectionProps {
  /** `meters` of `GET /api/billing/limits`. */
  meters: PlanMeterUsage[] | undefined;
  /** `usagePeriod` of the same answer. */
  period: { start: string; end: string } | undefined;
  /** `allowances` of the same answer: the "then N tokens per M" hint comes from it. */
  allowances: PlanAllowances | undefined;
  loading?: boolean;
}

/**
 * Settings → Billing → Usage: this month's use of every metered feature,
 * against the plan's allowance (ADR BILL-017). A row per meter the backend
 * counts; a key this release has no name for shows as it is.
 */
export function UsageMetersSection({ meters, period, allowances, loading = false }: Readonly<UsageMetersSectionProps>) {
  const { t, language, format } = useI18n();
  const ts = t.settings.billing.usageMeters;
  const intl = getIntlLocale(language);

  let body: ReactNode;
  if (loading) {
    body = (
      <div className="flex justify-center py-6">
        <InlineSpinner />
      </div>
    );
  } else if (!meters || meters.length === 0) {
    body = (
      <div className="border rounded-xl">
        <EmptyText>{ts.empty}</EmptyText>
      </div>
    );
  } else {
    body = (
      <ul className="border rounded-xl divide-y">
        {meters.map((usage) => (
          <li key={usage.meter}>
            <MeterRow usage={usage} allowances={allowances} ts={ts} intl={intl} />
          </li>
        ))}
      </ul>
    );
  }

  return (
    <section aria-labelledby="usage-meters-title">
      <h2 id="usage-meters-title" className="text-base font-semibold mb-1">
        {ts.title}
      </h2>
      <p className="text-sm text-muted-foreground mb-4">
        {period
          ? format(ts.periodResets, {
              period: formatUsagePeriod(period.start, intl),
              date: formatResetDate(period.end, intl),
            })
          : ts.description}
      </p>

      {body}
    </section>
  );
}

function MeterRow({
  usage,
  allowances,
  ts,
  intl,
}: Readonly<{ usage: PlanMeterUsage; allowances: PlanAllowances | undefined; ts: UsageMeterStrings; intl: string }>) {
  const { format } = useI18n();
  const name = meterLabel(ts, usage.meter);
  const hint = meterHint(ts, usage.meter);
  const used = formatMeterUsed(ts, usage, intl);
  const percent = meterPercent(usage);
  const modeNote = meterModeNote(ts, usage);
  const thenTokens = formatThenTokens(ts, usage.meter, allowances, intl);

  return (
    <div className="px-4 py-3 space-y-2">
      <div className="flex items-baseline justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-medium">{name}</p>
          {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
        </div>
        <p className="text-sm tabular-nums shrink-0">{used}</p>
      </div>

      {percent !== null ? (
        <Progress
          value={percent}
          aria-label={name}
          aria-valuetext={used}
          className="h-1.5 bg-secondary"
          indicatorClassName={cn(TONE_INDICATOR[meterTone(percent)])}
        />
      ) : null}

      {usage.tokensCharged > 0 ? (
        <p className="text-xs text-muted-foreground">
          {format(ts.tokensCharged, { tokens: new Intl.NumberFormat(intl).format(usage.tokensCharged) })}
        </p>
      ) : null}
      {thenTokens ? <p className="text-xs text-muted-foreground">{thenTokens}</p> : null}
      {modeNote ? <p className="text-xs text-muted-foreground">{modeNote}</p> : null}
    </div>
  );
}
