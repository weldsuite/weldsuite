import { useMemo } from 'react';
import { CalendarDays, Megaphone, Plus, Wallet } from 'lucide-react';
import { AnalyticsOverviewPage } from '@/components/analytics/analytics-overview-page';
import { useKeyedBreakdown } from '@/components/analytics/use-keyed-breakdown';
import { useI18n } from '@/lib/i18n/provider';

/** The icon of each KPI tile, by metric id. */
const ICONS = {
  'ads.active_campaigns': Megaphone,
  'ads.daily_budget': CalendarDays,
  'ads.lifetime_budget': Wallet,
  'ads.campaigns_created': Plus,
};

/**
 * WeldAds' Analytics overview (`/weldads/analytics`, ADR EVT-023): the
 * campaigns and what they may spend, by ad account and objective
 * (`GET /api/ads-analytics/overview`). WeldAds reads no results from an ad
 * platform, so there is no spend or click here. The objectives arrive as
 * their raw key and are named here.
 */
export default function AdsAnalyticsPage() {
  const { t } = useI18n();
  const ta = t.analytics;
  const rowLabels = useMemo(() => ({ objective: t.weldads.module.objectives }), [t]);
  const renderBreakdown = useKeyedBreakdown(rowLabels);
  return (
    <AnalyticsOverviewPage
      app="weldads"
      apiPrefix="/api/ads-analytics"
      icons={ICONS}
      kpiHints={{
        'ads.active_campaigns': ta.nowHint,
        'ads.daily_budget': ta.nowHint,
        'ads.lifetime_budget': ta.nowHint,
      }}
      renderBreakdown={renderBreakdown}
    />
  );
}
