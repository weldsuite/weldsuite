import { useCallback } from 'react';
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
import type { AnalyticsBreakdown, AnalyticsSeries } from '@weldsuite/app-api-client/schemas/analytics';
import { AnalyticsOverviewPage, type AnalyticsRenderContext } from '@/components/analytics/analytics-overview-page';
import { useI18n } from '@/lib/i18n/provider';
import { StageConversionCard } from './components/stage-conversion-card';
import { useOwnerFilter } from './components/use-owner-filter';
import { WonLostCard } from './components/won-lost-card';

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

const DEALS_WON = 'crm.deals_won';
const DEALS_LOST = 'crm.deals_lost';
const STAGE_CONVERSION = 'crm.stage_conversion';

/**
 * WeldCRM's Analytics overview (`/weldcrm/analytics`, ADR EVT-023): won and
 * lost deals, win rate, deal size and sales cycle, the open pipeline, stage
 * conversion, new leads and their conversion, and completed activities,
 * counted from the deals, leads and activities the member's lists show
 * (`GET /api/crm-analytics/overview`), for one owner when picked.
 */
export default function CrmAnalyticsPage() {
  const { t } = useI18n();
  const ta = t.analytics;
  const { filters, control } = useOwnerFilter();

  const renderSeries = useCallback(
    (series: AnalyticsSeries, { overview, locale }: AnalyticsRenderContext) => {
      const lost = overview.series.find(({ metric }) => metric === DEALS_LOST);
      // Drawn with the deals won.
      if (series.metric === DEALS_LOST) return null;
      if (series.metric !== DEALS_WON || !lost) return undefined;
      return (
        <WonLostCard
          won={series}
          lost={lost}
          title={ta.weldcrm.wonAndLost}
          wonLabel={ta.weldcrm.won}
          lostLabel={ta.weldcrm.lost}
          locale={locale}
        />
      );
    },
    [ta],
  );

  const renderBreakdown = useCallback(
    (breakdown: AnalyticsBreakdown, { label, locale }: AnalyticsRenderContext) => {
      if (breakdown.metric !== STAGE_CONVERSION) return undefined;
      return (
        <StageConversionCard
          breakdown={breakdown}
          title={label}
          description={ta.weldcrm.stageConversionHint}
          movedOn={ta.weldcrm.movedOn}
          otherLabel={ta.other}
          emptyText={ta.noRows}
          locale={locale}
        />
      );
    },
    [ta],
  );

  return (
    <AnalyticsOverviewPage
      app="weldcrm"
      apiPrefix="/api/crm-analytics"
      icons={ICONS}
      kpiHints={{ 'crm.open_pipeline_value': ta.nowHint }}
      filters={filters}
      filterControls={control}
      renderSeries={renderSeries}
      renderBreakdown={renderBreakdown}
    />
  );
}
