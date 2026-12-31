/** Analytics: ask about the stock, or see the figures (`?view=figures`). */
import { Button } from '@weldsuite/ui/components/button';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useSearchParams } from '@/lib/router';
import { AskView } from './ask-view';
import Figures from './figures';

export default function StashAnalyticsPage() {
  const copy = useI18n().t.weldstashAssistant.analytics;
  if (useSearchParams().get('view') !== 'figures') return <AskView />;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 justify-end border-b px-4 py-2">
        <Button asChild variant="ghost" size="sm">
          <Link href="/weldstash/analytics">{copy.askPage}</Link>
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Figures />
      </div>
    </div>
  );
}
