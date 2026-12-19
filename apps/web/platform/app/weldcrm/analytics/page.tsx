import {
  ArrowRightLeft,
  Handshake,
  Percent,
  Scale,
  Timer,
  Trophy,
  UserPlus,
  Wallet,
} from 'lucide-react';
import { AnalyticsOverviewPage } from '@/components/analytics/analytics-overview-page';
import { useI18n } from '@/lib/i18n/provider';

/** The icon of each KPI tile, by metric id. */
const ICONS = {
  'crm.won_value': Trophy,
  'crm.deals_won': Handshake,
  'crm.win_rate': Percent,
  'crm.average_deal_size': Scale,
  'crm.open_pipeline_value': Wallet,
  'crm.sales_cycle': Timer,
  'crm.new_leads': UserPlus,
  'crm.lead_conversion_rate': ArrowRightLeft,
};

/**
 * WeldCRM's Analytics overview (`/weldcrm/analytics`, ADR EVT-023): won
 * deals, win rate, deal size and sales cycle, the open pipeline, new leads
 * and their conversion, and completed activities, counted from the deals,
 * leads and activities the member's lists show (`GET /api/crm-analytics/overview`).
 */
export default function CrmAnalyticsPage() {
  const { t } = useI18n();
  return (
    <AnalyticsOverviewPage
      app="weldcrm"
      apiPrefix="/api/crm-analytics"
      icons={ICONS}
      kpiHints={{ 'crm.open_pipeline_value': t.analytics.nowHint }}
    />
  );
}
