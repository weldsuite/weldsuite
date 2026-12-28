import { Megaphone } from 'lucide-react';
import { useWeldAdsCampaigns } from '@/hooks/queries/use-weldads-queries';
import { useI18n } from '@/lib/i18n/provider';
import { listWidget, money } from '../list-widget';

/** Ad campaigns, the running ones first, with what they spent. Campaigns edit in a dialog, so a row opens the list. */
export const weldadsCampaignsWidget = listWidget({
  id: 'weldads-campaigns',
  module: 'weldads',
  icon: Megaphone,
  emptyKind: 'ad-campaigns',
  columns: (h) => ({ title: h.campaign, status: h.status, meta: h.spend }),
  useRows: (maxCount) => {
    const { t } = useI18n();
    const tc = t.weldsuiteHome.cards;
    const query = useWeldAdsCampaigns({ limit: 100 });
    const campaigns = query.data?.data ?? [];
    const rows = [...campaigns]
      .sort((a, b) => Number(b.status === 'ACTIVE') - Number(a.status === 'ACTIVE'))
      .slice(0, maxCount)
      .map((c) => ({
        id: c.id,
        title: c.name || tc.untitled,
        subtitle: c.accountName ?? undefined,
        status:
          c.status === 'ACTIVE'
            ? { label: tc.campaignStatus.active, tone: 'success' as const }
            : { label: tc.campaignStatus.paused, tone: 'neutral' as const },
        meta: c.metrics?.spend ? money(c.metrics.spend, c.currency) : '—',
        href: '/weldads/campaigns',
      }));
    return { rows, isLoading: query.isLoading, isError: query.isError };
  },
});
