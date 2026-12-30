import { Button } from '@weldsuite/ui/components/button';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useSearchParams } from '@/lib/router';
import { StashTabs } from '../components/section-tabs';
import PackingList from './packing-list';
import { PackingStation } from './packing-station';

export default function StashPackingPage() {
  const copy = useI18n().t.weldstashAssistant.packing;
  if (useSearchParams().get('view') !== 'list') return <PackingStation />;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <StashTabs
        group="shipping"
        active="toPack"
        actions={
          <Button asChild variant="ghost" size="sm">
            <Link href="/weldstash/packing">{copy.backToStation}</Link>
          </Button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <PackingList />
      </div>
    </div>
  );
}
