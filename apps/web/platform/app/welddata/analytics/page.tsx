import { ArrowRightLeft, Coins, Percent, Sparkles, UserPlus } from 'lucide-react';
import { AnalyticsOverviewPage } from '@/components/analytics/analytics-overview-page';

/** The icon of each KPI tile, by metric id. */
const ICONS = {
  'data.leads_saved': UserPlus,
  'data.converted': ArrowRightLeft,
  'data.conversion_rate': Percent,
  'data.enrichments': Sparkles,
  'data.credits': Coins,
};

/**
 * WeldData's Analytics overview (`/welddata/analytics`, ADR EVT-023): the leads saved and converted to
 * WeldCRM, and the enrichments and credits they took, by list and member
 * (`GET /api/welddata/analytics/overview`).
 */
export default function DataAnalyticsPage() {
  return <AnalyticsOverviewPage app="welddata" apiPrefix="/api/welddata/analytics" icons={ICONS} />;
}
