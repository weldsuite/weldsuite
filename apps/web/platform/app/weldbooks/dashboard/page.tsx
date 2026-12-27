import { WeldbooksDashboardSkeleton } from '@/app/weldbooks/skeletons';
import { PageColumn } from '@weldsuite/ui/components/page-layout';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useAccountingDashboard } from '@/hooks/queries/use-accounting-queries';
import { UndepositedFundsCallout } from '@/app/weldbooks/banking/components/undeposited-funds-callout';
import { useI18n } from '@/lib/i18n/provider';
import { TodaySection } from './components/today-section';
import { OverviewSection, OverviewToolbar, useOverviewControls } from './components/overview-section';
import { ActivityLists } from './components/activity-lists';
import { TodoCallout } from './components/todo-callout';

/**
 * The WeldBooks dashboard, laid out like Stripe's home: the "Today" block
 * (this year's running total and the balances to act on), "Your overview"
 * (cards over a chosen range and comparison), and the invoices falling due and
 * latest payments under it. No title row: the breadcrumb already names the
 * page. The overview's controls sit in the bar under the page header, which
 * stays put while the page scrolls.
 */
export default function AccountingDashboardPage() {
  const { t } = useI18n();
  const td = t.accounting.dashboard;
  const { data, isLoading, isError, refetch } = useAccountingDashboard();
  const overview = useOverviewControls();
  if (isLoading) return <WeldbooksDashboardSkeleton />;
  const dashboard = data?.data;
  if (isError && !dashboard) return <ErrorState className="m-6" onRetry={() => void refetch()} />;
  if (!dashboard)
    return (
      <PageColumn className="py-6 text-muted-foreground">
        {td.loadingMessage}
      </PageColumn>
    );

  return (
    <div className="flex h-full flex-col">
      <OverviewToolbar controls={overview} />
      <div className="flex-1 overflow-y-auto">
        <PageColumn belowToolbar className="space-y-14 pb-6">
          <UndepositedFundsCallout />
          <TodoCallout />
          <TodaySection dashboard={dashboard} />
          <OverviewSection dashboard={dashboard} controls={overview} />
          <ActivityLists dashboard={dashboard} />
        </PageColumn>
      </div>
    </div>
  );
}
