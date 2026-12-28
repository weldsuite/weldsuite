import { Megaphone, Link2, BarChart3 } from 'lucide-react';
import { getTranslations } from '@/lib/i18n';
import {
  useWeldAdsAccounts,
  useWeldAdsCampaigns,
} from '@/hooks/queries/use-weldads-queries';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { KpiCardLink } from '@/components/kpi-card-link';

function useOverviewCounts() {
  const accounts = useWeldAdsAccounts();
  const campaigns = useWeldAdsCampaigns({ limit: 1 });
  const failed = [accounts, campaigns].filter((query) => query.isError && !query.data);
  return {
    // A dash for what could not be loaded: 0 would read as "you have none".
    accounts: accounts.data?.length ?? '—',
    selectedAccounts: accounts.data?.filter((a) => a.isSelected).length ?? '—',
    campaigns: campaigns.data?.pagination?.totalCount ?? '—',
    accountsLoading: accounts.isLoading,
    campaignsLoading: campaigns.isLoading,
    retry: failed.length > 0 ? () => failed.forEach((query) => void query.refetch()) : null,
  };
}

export default function WeldAdsOverviewPage() {
  const t = getTranslations('weldads').module;
  const counts = useOverviewCounts();

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">{t.overviewTitle}</h1>
        <p className="text-muted-foreground">{t.overviewDescription}</p>
      </div>
      {counts.retry && <ErrorState onRetry={counts.retry} />}
      <div className="grid gap-4 md:grid-cols-3">
        <KpiCardLink
          label={t.accountsTitle}
          value={counts.accounts}
          loading={counts.accountsLoading}
          href="/weldads/accounts"
          icon={Link2}
        />
        <KpiCardLink
          label={t.selectedAccounts}
          value={counts.selectedAccounts}
          loading={counts.accountsLoading}
          href="/weldads/accounts"
          icon={BarChart3}
        />
        <KpiCardLink
          label={t.campaignsTitle}
          value={counts.campaigns}
          loading={counts.campaignsLoading}
          href="/weldads/campaigns"
          icon={Megaphone}
        />
      </div>
    </div>
  );
}
