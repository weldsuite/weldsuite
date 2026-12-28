import { ArrowRight } from 'lucide-react';
import type { AnalyticsMetricsResponse } from '@weldsuite/app-api-client/schemas/analytics';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { KpiRow, type KpiRowItem } from '@weldsuite/ui/components/kpi-row';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { formatKpiValue } from '@/components/analytics/analytics-format';
import { metricLabel } from '@/components/analytics/analytics-labels';
import { useAnalyticsMetrics } from '@/hooks/queries/use-analytics-queries';
import { getFirstPartyAppName } from '@/hooks/use-installed-apps';
import { getAppLucideIcon } from '@/lib/apps/app-registry';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { useWorkspaceFormat } from '@/lib/weldbooks/workspace-format';
import { InsightSectionSkeleton } from '../skeletons';
import type { InsightApp } from '../lib/insight-apps';

/** What a section draws from an app's answer: its headline metrics that have a value. */
export function headlineItems(
  data: AnalyticsMetricsResponse,
  labels: Parameters<typeof metricLabel>[0],
  locale: string,
): KpiRowItem[] {
  const previous = data.range.previous;
  return data.results.flatMap((result): KpiRowItem[] => {
    // A metric that failed, or that has no value, leaves its tile out; the others still show.
    if (result.error || !result.value) return [];
    const metric = data.metrics.find((entry) => entry.id === result.id);
    const formatted = formatKpiValue(locale, result.value);
    return [
      {
        key: result.id,
        label: metric ? metricLabel(labels, metric.labelKey, result.id) : result.id,
        value: formatted.primary,
        change: previous ? result.change : null,
        hint: formatted.secondary,
      },
    ];
  });
}

export interface InsightSectionProps {
  insight: InsightApp;
  range: string;
  compare: boolean;
}

/**
 * One app's section: its headline numbers as tiles with the change against the
 * previous period, and a link to the app's own Analytics overview. It asks its
 * app's route on its own (`POST <prefix>/metrics`, `headlines: true`), so it
 * has its own loading and error state and a slow app holds up no other.
 */
export function InsightSection({ insight, range, compare }: Readonly<InsightSectionProps>) {
  const { t } = useI18n();
  const { intlLocale: locale } = useDateLocale();
  // Draws the amounts again once the person's number format is known.
  useWorkspaceFormat();
  const { data, isPending, refetch } = useAnalyticsMetrics(insight.apiPrefix, { range, compare, headlines: true });

  const name = getFirstPartyAppName(insight.app) ?? insight.app;
  const Icon = getAppLucideIcon(insight.app);
  const headingId = `insights-${insight.app}`;

  let body;
  if (isPending) {
    body = <InsightSectionSkeleton tiles={4} />;
  } else if (!data) {
    body = (
      <ErrorState message={fillTemplate(t.weldinsights.sectionError, { app: name })} onRetry={() => void refetch()} />
    );
  } else {
    const items = headlineItems(data, t.analytics.metrics, locale);
    body =
      items.length > 0 ? (
        <KpiRow items={items} changeSuffix={t.analytics.vsPrevious} />
      ) : (
        <p className="text-sm text-muted-foreground">{t.weldinsights.sectionEmpty}</p>
      );
  }

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id={headingId} className="flex items-center gap-2 text-base font-semibold">
          <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          {name}
        </h2>
        <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
          <Link href={insight.analyticsHref}>
            {fillTemplate(t.weldinsights.openAnalytics, { app: name })}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </Button>
      </div>
      {body}
    </section>
  );
}
