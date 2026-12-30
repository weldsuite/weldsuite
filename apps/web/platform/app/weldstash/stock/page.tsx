/**
 * Stock: what needs a person first, everything, or the older per-bin list
 * (`?view=bins`, which warehouse and low-stock links also open).
 */
import { useSearchParams } from '@/lib/router';
import { StashTabs } from '../components/section-tabs';
import StockBins from './stock-bins';
import { StockOverview } from './stock-overview';

export default function StashStockPage() {
  const params = useSearchParams();
  const view = params.get('view');
  if (view === 'bins' || params.get('warehouseId') || params.get('lowStockOnly') === 'true') {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <StashTabs group="stock" active="perLocation" />
        <div className="min-h-0 flex-1 overflow-y-auto">
          <StockBins />
        </div>
      </div>
    );
  }
  return <StockOverview view={view === 'all' ? 'all' : 'needs'} />;
}
