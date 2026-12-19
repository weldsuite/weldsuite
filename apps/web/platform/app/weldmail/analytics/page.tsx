import { Clock, Inbox, MailQuestion, Send } from 'lucide-react';
import { AnalyticsOverviewPage } from '@/components/analytics/analytics-overview-page';
import { useI18n } from '@/lib/i18n/provider';

/** The icon of each KPI tile, by metric id. */
const ICONS = {
  'mail.received': Inbox,
  'mail.sent': Send,
  'mail.first_reply_time': Clock,
  'mail.unanswered_threads': MailQuestion,
};

/**
 * WeldMail's Analytics overview (`/weldmail/analytics`, ADR EVT-023): mail
 * received and sent, first reply time and the threads waiting for a reply,
 * per mailbox and by hour of the day, counted from the mailboxes the member
 * may open (`GET /api/mail-analytics/overview`).
 */
export default function MailAnalyticsPage() {
  const { t } = useI18n();
  return (
    <AnalyticsOverviewPage
      app="weldmail"
      apiPrefix="/api/mail-analytics"
      icons={ICONS}
      kpiHints={{ 'mail.unanswered_threads': t.analytics.nowHint }}
    />
  );
}
