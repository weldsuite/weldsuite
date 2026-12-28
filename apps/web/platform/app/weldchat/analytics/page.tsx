import { useMemo } from 'react';
import { Clock, MessageSquare, Paperclip, Phone, Reply } from 'lucide-react';
import { AnalyticsOverviewPage } from '@/components/analytics/analytics-overview-page';
import { useKeyedBreakdown } from '@/components/analytics/use-keyed-breakdown';
import { useI18n } from '@/lib/i18n/provider';

/** The icon of each KPI tile, by metric id. */
const ICONS = {
  'chat.messages': MessageSquare,
  'chat.replies': Reply,
  'chat.files': Paperclip,
  'chat.calls': Phone,
  'chat.call_minutes': Clock,
};

/**
 * WeldChat's Analytics overview (`/weldchat/analytics`, ADR EVT-023): the messages, files and calls in
 * the conversations the member sees, by channel; never by person
 * (`GET /api/chat-analytics/overview`).
 * The rows that arrive with a raw key are named here.
 */
export default function ChatAnalyticsPage() {
  const { t } = useI18n();
  const ta = t.analytics;
  const rowLabels = useMemo(() => ({ channel: ta.rowLabels.channel, channel_type: ta.rowLabels.channelType }), [ta]);
  const renderBreakdown = useKeyedBreakdown(rowLabels);
  return (
    <AnalyticsOverviewPage
      app="weldchat"
      apiPrefix="/api/chat-analytics"
      icons={ICONS}
      renderBreakdown={renderBreakdown}
    />
  );
}
