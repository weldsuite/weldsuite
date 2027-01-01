import { useMemo } from 'react';
import { ChartNoAxesCombined } from 'lucide-react';
import { ANALYTICS_RANGE_PRESETS } from '@weldsuite/app-api-client/schemas/analytics';
import { AnalyticsRangePicker } from '@weldsuite/ui/components/analytics-range-picker';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { DashboardPage } from '@weldsuite/ui/components/page-layout';
import { useAnalyticsRangeState } from '@/components/analytics/use-analytics-range-state';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useI18n } from '@/lib/i18n/provider';
import { InsightSection } from '../components/insight-section';
import { useInsightApps } from '../hooks/use-insight-apps';
import { INSIGHTS_PATH } from '../lib/paths';
import { InsightsOverviewSkeleton } from '../skeletons';

/**
 * The overview (`/weldinsights/overview`, ADR EVT-023): the headline numbers of every
 * installed app the member can open and whose Analytics they may read, one
 * section each, for one range picked at the top (kept in the address like the
 * overviews do: `?range=&compare=`). There is no backend of its own: each
 * section asks its app's analytics route, in parallel.
 */
export default function InsightsOverviewPage() {
  const { t } = useI18n();
  const ta = t.analytics;
  useBreadcrumbs([{ label: t.weldinsights.title, href: INSIGHTS_PATH }, { label: t.weldinsights.overview }]);
  const { range, compare, setRange, setCompare } = useAnalyticsRangeState();
  const { apps, isLoading } = useInsightApps();

  const presets = useMemo(
    () => ANALYTICS_RANGE_PRESETS.map((value) => ({ value, label: ta.ranges[value] })),
    [ta],
  );

  if (isLoading) return <InsightsOverviewSkeleton />;

  return (
    <DashboardPage
      title={t.weldinsights.overview}
      description={t.weldinsights.description}
      actions={
        apps.length > 0 ? (
          <AnalyticsRangePicker
            value={range}
            onValueChange={setRange}
            presets={presets}
            compare={compare}
            onCompareChange={setCompare}
          />
        ) : undefined
      }
    >
      {apps.length === 0 ? (
        <EmptyState
          icon={ChartNoAxesCombined}
          title={t.weldinsights.empty.title}
          description={t.weldinsights.empty.description}
        />
      ) : (
        <div className="@container space-y-8">
          {apps.map((insight) => (
            <InsightSection key={insight.app} insight={insight} range={range} compare={compare} />
          ))}
        </div>
      )}
    </DashboardPage>
  );
}
