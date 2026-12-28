import { Send } from 'lucide-react';
import { useReachCampaigns } from '@/hooks/queries/use-reach-campaign-queries';
import { useI18n } from '@/lib/i18n/provider';
import { listWidget, shortDate } from '../list-widget';

/** Running outreach campaigns with how many were sent and replied. */
export const weldreachCampaignsWidget = listWidget({
  id: 'weldreach-campaigns',
  module: 'weldreach',
  icon: Send,
  emptyKind: 'outreach',
  columns: (h) => ({ title: h.campaign, meta: h.updated }),
  useRows: (maxCount) => {
    const { t, format } = useI18n();
    const tc = t.weldsuiteHome.cards;
    const query = useReachCampaigns('active');
    const rows = query.campaigns.slice(0, maxCount).map((c) => ({
      id: c.id,
      title: c.name || tc.untitled,
      subtitle: format(tc.sentReplied, { sent: c.stats.sent, replied: c.stats.replied }),
      meta: shortDate(c.updatedAt),
      href: `/weldreach/campaigns/${c.id}`,
    }));
    return { rows, isLoading: query.isLoading, isError: query.isError };
  },
});
