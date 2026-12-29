import { useMemo } from 'react';
import { Clock, Hourglass, Percent, Phone, PhoneMissed, Timer } from 'lucide-react';
import { AnalyticsOverviewPage } from '@/components/analytics/analytics-overview-page';
import { useKeyedBreakdown } from '@/components/analytics/use-keyed-breakdown';
import { useI18n } from '@/lib/i18n/provider';

/** The icon of each KPI tile, by metric id. */
const ICONS = {
  'call.calls': Phone,
  'call.talk_minutes': Clock,
  'call.answer_rate': Percent,
  'call.missed': PhoneMissed,
  'call.call_length': Timer,
  'call.wait_time': Hourglass,
};

/**
 * WeldCall's Analytics overview (`/weldcall/analytics`, ADR EVT-023): the phone calls placed and
 * received, how long they took and how many were answered or missed, by
 * direction, member and department
 * (`GET /api/call-analytics/overview`).
 * The rows that arrive with a raw key are named here.
 */
export default function CallAnalyticsPage() {
  const { t } = useI18n();
  const ta = t.analytics;
  const rowLabels = useMemo(() => ({ direction: ta.rowLabels.direction }), [ta]);
  const renderBreakdown = useKeyedBreakdown(rowLabels);
  return (
    <AnalyticsOverviewPage
      app="weldcall"
      apiPrefix="/api/call-analytics"
      icons={ICONS}
      renderBreakdown={renderBreakdown}
    />
  );
}
