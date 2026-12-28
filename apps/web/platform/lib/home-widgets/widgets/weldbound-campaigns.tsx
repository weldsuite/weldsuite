import { Mails } from 'lucide-react';
import type { SoftTone } from '@weldsuite/ui/components/soft-badge';
import { useBoundCampaigns } from '@/hooks/queries/use-bound-queries';
import { useI18n } from '@/lib/i18n/provider';
import { listWidget, shortDate } from '../list-widget';

const STATUS_TONE: Record<string, SoftTone> = {
  draft: 'neutral',
  scheduled: 'neutral',
  sending: 'warning',
  paused: 'warning',
  sent: 'success',
  cancelled: 'neutral',
  failed: 'danger',
};

/** The latest email campaigns with their status and open rate; a sent one opens its report. */
export const weldboundCampaignsWidget = listWidget({
  id: 'weldbound-campaigns',
  module: 'weldbound',
  icon: Mails,
  emptyKind: 'email-campaigns',
  columns: (h) => ({ title: h.campaign, status: h.status, meta: h.date }),
  useRows: (maxCount) => {
    const { t, format } = useI18n();
    const tc = t.weldsuiteHome.cards;
    const query = useBoundCampaigns({ limit: 20 });
    const campaigns = query.data?.pages.flatMap((p) => p.data) ?? [];
    const rows = campaigns.slice(0, maxCount).map((c) => {
      const editable = c.status === 'draft' || c.status === 'scheduled';
      const opened = c.deliveredCount > 0 ? Math.round((c.openedCount / c.deliveredCount) * 100) : null;
      return {
        id: c.id,
        title: c.name || tc.untitled,
        subtitle: opened === null ? (c.subject ?? undefined) : format(tc.openRate, { percent: opened }),
        status: { label: tc.boundStatus[c.status], tone: STATUS_TONE[c.status] ?? 'neutral' },
        meta: shortDate(c.finishedAt ?? c.startedAt ?? c.scheduledAt ?? c.updatedAt),
        href: editable ? `/weldbound/campaigns/${c.id}` : `/weldbound/campaigns/${c.id}/report`,
      };
    });
    return { rows, isLoading: query.isLoading, isError: query.isError };
  },
});
