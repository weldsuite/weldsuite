import { DashboardPageSkeleton, ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { AnalyticsOverviewSkeleton } from '@weldsuite/ui/components/analytics-overview';

/** An app's Analytics overview while it loads: the title row with the range picker, then the tiles, charts and breakdowns. */
export function AnalyticsPageSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton description={false} actions={2}>
        <AnalyticsOverviewSkeleton />
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}
