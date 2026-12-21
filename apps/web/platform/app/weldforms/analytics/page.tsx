import { useMemo } from 'react';
import { CheckCircle2, ClipboardList, Percent, Timer } from 'lucide-react';
import { AnalyticsOverviewPage } from '@/components/analytics/analytics-overview-page';
import { useKeyedBreakdown } from '@/components/analytics/use-keyed-breakdown';
import { useI18n } from '@/lib/i18n/provider';

/** The icon of each KPI tile, by metric id. */
const ICONS = {
  'forms.responses': CheckCircle2,
  'forms.started': ClipboardList,
  'forms.completion_rate': Percent,
  'forms.time_to_complete': Timer,
};

/**
 * WeldForms' Analytics overview (`/weldforms/analytics`, ADR EVT-023):
 * responses, starts, completion rate and time to complete, per form and per
 * source, over the forms whose responses the member may read
 * (`GET /api/forms-analytics/overview`). Source rows arrive with their raw key
 * and are named like the Insights tab of a form names them.
 */
export default function FormsAnalyticsPage() {
  const { t } = useI18n();
  const sources = t.weldformsResults.results.insights.sources;
  const rowLabels = useMemo(() => ({ source: sources }), [sources]);
  const renderBreakdown = useKeyedBreakdown(rowLabels);
  return (
    <AnalyticsOverviewPage
      app="weldforms"
      apiPrefix="/api/forms-analytics"
      icons={ICONS}
      renderBreakdown={renderBreakdown}
    />
  );
}
