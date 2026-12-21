import { Ban, CheckCheck, Hourglass, Send, Timer } from 'lucide-react';
import { AnalyticsOverviewPage } from '@/components/analytics/analytics-overview-page';
import { useI18n } from '@/lib/i18n/provider';

/** The icon of each KPI tile, by metric id. */
const ICONS = {
  'sign.sent': Send,
  'sign.completed': CheckCheck,
  'sign.declined': Ban,
  'sign.time_to_sign': Timer,
  'sign.outstanding': Hourglass,
};

/**
 * WeldSign's Analytics overview (`/weldsign/analytics`, ADR EVT-023):
 * signature requests sent, completed and declined, the time to sign and the
 * requests still waiting, per sender. A member counts the requests they sent;
 * someone who may see every request counts the whole workspace
 * (`GET /api/sign-analytics/overview`).
 */
export default function SignAnalyticsPage() {
  const { t } = useI18n();
  return (
    <AnalyticsOverviewPage
      app="weldsign"
      apiPrefix="/api/sign-analytics"
      icons={ICONS}
      kpiHints={{ 'sign.outstanding': t.analytics.nowHint }}
    />
  );
}
