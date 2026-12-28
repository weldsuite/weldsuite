import { useMemo } from 'react';
import { CircleDot, Clock, Timer, Users, Video } from 'lucide-react';
import { AnalyticsOverviewPage } from '@/components/analytics/analytics-overview-page';
import { useKeyedBreakdown } from '@/components/analytics/use-keyed-breakdown';
import { useI18n } from '@/lib/i18n/provider';

/** The icon of each KPI tile, by metric id. */
const ICONS = {
  'meet.meetings': Video,
  'meet.minutes': Clock,
  'meet.participants': Users,
  'meet.length': Timer,
  'meet.recorded': CircleDot,
};

/**
 * WeldMeet's Analytics overview (`/weldmeet/analytics`, ADR EVT-023): the meetings held, how long they
 * took and how many people were in them, by organizer and type of meeting
 * (`GET /api/meet-analytics/overview`).
 * The rows that arrive with a raw key are named here.
 */
export default function MeetAnalyticsPage() {
  const { t } = useI18n();
  const ta = t.analytics;
  const rowLabels = useMemo(() => ({ meeting_type: ta.rowLabels.meetingType }), [ta]);
  const renderBreakdown = useKeyedBreakdown(rowLabels);
  return (
    <AnalyticsOverviewPage
      app="weldmeet"
      apiPrefix="/api/meet-analytics"
      icons={ICONS}
      renderBreakdown={renderBreakdown}
    />
  );
}
