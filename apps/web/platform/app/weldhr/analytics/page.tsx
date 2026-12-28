import { useMemo } from 'react';
import { HeartPulse, Palmtree, Thermometer, UserMinus, UserPlus, Users } from 'lucide-react';
import { AnalyticsOverviewPage } from '@/components/analytics/analytics-overview-page';
import { useKeyedBreakdown } from '@/components/analytics/use-keyed-breakdown';
import { useCurrentLegalEntity } from '@/hooks/use-current-legal-entity';
import { useI18n } from '@/lib/i18n/provider';

/** The icon of each KPI tile, by metric id. */
const ICONS = {
  'hr.headcount': Users,
  'hr.new_hires': UserPlus,
  'hr.leavers': UserMinus,
  'hr.absence_rate': HeartPulse,
  'hr.sick_reports': Thermometer,
  'hr.leave_days': Palmtree,
};

/**
 * WeldHR's Analytics overview (`/weldhr/analytics`, ADR EVT-023): headcount,
 * people who joined and left, sickness and leave
 * (`GET /api/weldhr/analytics/overview`), for the legal entity the member
 * works in. The employment types arrive as their raw key and are named here.
 */
export default function HrAnalyticsPage() {
  const { t } = useI18n();
  const ta = t.analytics;
  const { entityId } = useCurrentLegalEntity({ app: 'weldhr' });
  const filters = useMemo(() => ({ entityId: entityId ?? undefined }), [entityId]);
  const rowLabels = useMemo(() => ({ employment_type: t.weldhr.status.employmentType }), [t]);
  const renderBreakdown = useKeyedBreakdown(rowLabels);
  return (
    <AnalyticsOverviewPage
      app="weldhr"
      apiPrefix="/api/weldhr/analytics"
      icons={ICONS}
      kpiHints={{
        'hr.headcount': ta.nowHint,
      }}
      filters={filters}
      renderBreakdown={renderBreakdown}
    />
  );
}
