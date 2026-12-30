import { useMemo } from 'react';
import { Boxes, ClipboardCheck, PackageMinus, PackagePlus, PackageX, PackageSearch, Timer, Wallet } from 'lucide-react';
import { AnalyticsOverviewPage } from '@/components/analytics/analytics-overview-page';
import { useKeyedBreakdown } from '@/components/analytics/use-keyed-breakdown';
import { useI18n } from '@/lib/i18n/provider';

/** The icon of each KPI tile, by metric id. */
const ICONS = {
  'stash.units_in': PackagePlus,
  'stash.units_out': PackageMinus,
  'stash.stock_adjustments': Boxes,
  'stash.pick_lists_completed': ClipboardCheck,
  'stash.pick_time': Timer,
  'stash.stock_value': Wallet,
  'stash.low_stock_items': PackageSearch,
  'stash.out_of_stock_items': PackageX,
};

/**
 * WeldStash's Analytics overview (`/weldstash/analytics`, ADR EVT-023): units
 * in and out, stock adjustments, picking and the stock on hand now, read from
 * the stock ledger (`GET /api/stash-analytics/overview`). The adjustment type
 * rows arrive with their raw key and are named here.
 */
export default function StashAnalyticsPage() {
  const { t } = useI18n();
  const ta = t.analytics;
  const rowLabels = useMemo(() => ({ type: ta.adjustmentTypes }), [ta.adjustmentTypes]);
  const renderBreakdown = useKeyedBreakdown(rowLabels);
  return (
    <AnalyticsOverviewPage
      app="weldstash"
      apiPrefix="/api/stash-analytics"
      icons={ICONS}
      kpiHints={{
        'stash.stock_value': ta.nowHint,
        'stash.low_stock_items': ta.nowHint,
        'stash.out_of_stock_items': ta.nowHint,
      }}
      renderBreakdown={renderBreakdown}
    />
  );
}
