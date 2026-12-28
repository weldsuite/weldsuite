import { useMemo } from 'react';
import { MailX, Percent, Reply, Send, Star, UserMinus } from 'lucide-react';
import { AnalyticsOverviewPage } from '@/components/analytics/analytics-overview-page';
import { useKeyedBreakdown } from '@/components/analytics/use-keyed-breakdown';
import { useI18n } from '@/lib/i18n/provider';

/** The icon of each KPI tile, by metric id. */
const ICONS = {
  'reach.sent': Send,
  'reach.replies': Reply,
  'reach.interested': Star,
  'reach.reply_rate': Percent,
  'reach.bounce_rate': MailX,
  'reach.unsubscribed': UserMinus,
};

/**
 * WeldReach's Analytics overview (`/weldreach/analytics`, ADR EVT-023): what
 * was sent and what came back, by campaign and mailbox
 * (`GET /api/reach/analytics/overview`), counted as the WeldReach overview
 * counts it. The reply labels arrive as their raw key and are named here.
 */
export default function ReachAnalyticsPage() {
  const { t } = useI18n();
  const rowLabels = useMemo(() => ({ label: t.reachEngage.labels }), [t]);
  const renderBreakdown = useKeyedBreakdown(rowLabels);
  return (
    <AnalyticsOverviewPage
      app="weldreach"
      apiPrefix="/api/reach/analytics"
      icons={ICONS}
      renderBreakdown={renderBreakdown}
    />
  );
}
