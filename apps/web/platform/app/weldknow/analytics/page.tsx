import { FileClock, FilePlus, FileText, Pencil } from 'lucide-react';
import { AnalyticsOverviewPage } from '@/components/analytics/analytics-overview-page';
import { useI18n } from '@/lib/i18n/provider';

/** The icon of each KPI tile, by metric id. */
const ICONS = {
  'know.pages_created': FilePlus,
  'know.edits': Pencil,
  'know.pages': FileText,
  'know.stale_pages': FileClock,
};

/**
 * WeldKnow's Analytics overview (`/weldknow/analytics`, ADR EVT-023): the pages made and edited, and
 * the ones nobody touched for half a year, in the spaces the member reads
 * (`GET /api/knowledge/analytics/overview`).
 */
export default function KnowAnalyticsPage() {
  const { t } = useI18n();
  const ta = t.analytics;
  return (
    <AnalyticsOverviewPage
      app="weldknow"
      apiPrefix="/api/knowledge/analytics"
      icons={ICONS}
      kpiHints={{
        'know.pages': ta.nowHint,
        'know.stale_pages': ta.nowHint,
      }}
    />
  );
}
