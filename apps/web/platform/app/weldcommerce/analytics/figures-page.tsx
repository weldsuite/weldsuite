import { useMemo } from 'react';
import { Button } from '@weldsuite/ui/components/button';
import { CircleX, Package, PackageOpen, Receipt, ShoppingCart, Undo2, Wallet } from 'lucide-react';
import { AnalyticsOverviewPage } from '@/components/analytics/analytics-overview-page';
import { useKeyedBreakdown } from '@/components/analytics/use-keyed-breakdown';
import { countryOptions } from '@/components/address/countries';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';

/** The icon of each KPI tile, by metric id. */
const ICONS = {
  'commerce.revenue': Wallet,
  'commerce.orders': ShoppingCart,
  'commerce.average_order_value': Receipt,
  'commerce.units_sold': Package,
  'commerce.refunds': Undo2,
  'commerce.cancellation_rate': CircleX,
  'commerce.awaiting_fulfilment': PackageOpen,
};

/**
 * WeldCommerce's Analytics overview (`/weldcommerce/figures`, ADR EVT-023):
 * revenue, orders and what sells, by product, sales channel, source and
 * country, read from the orders (`GET /api/commerce-analytics/overview`).
 * Sources and countries arrive as their raw code and are named here.
 */
export default function CommerceFiguresPage() {
  const { t, language } = useI18n();
  const ta = t.analytics;
  const rowLabels = useMemo(
    () => ({
      source: t.commerce.orders.source,
      country: Object.fromEntries(countryOptions(language).map(({ code, name }) => [code, name])),
    }),
    [t, language],
  );
  const renderBreakdown = useKeyedBreakdown(rowLabels);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 justify-end border-b px-4 py-2">
        <Button asChild variant="ghost" size="sm">
          <Link href="/weldcommerce/analytics">{t.weldcommerceAssistant.analytics.backToQuestions}</Link>
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <AnalyticsOverviewPage
          app="weldcommerce"
          apiPrefix="/api/commerce-analytics"
          icons={ICONS}
          kpiHints={{
            'commerce.awaiting_fulfilment': ta.nowHint,
          }}
          renderBreakdown={renderBreakdown}
        />
      </div>
    </div>
  );
}
