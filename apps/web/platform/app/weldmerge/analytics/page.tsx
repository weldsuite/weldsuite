import { CircleCheck, CircleDot, GitMerge, GitPullRequest, Hourglass, Timer } from 'lucide-react';
import { AnalyticsOverviewPage } from '@/components/analytics/analytics-overview-page';
import { useI18n } from '@/lib/i18n/provider';

/** The icon of each KPI tile, by metric id. */
const ICONS = {
  'merge.merged': GitMerge,
  'merge.time_to_merge': Timer,
  'merge.open_pull_requests': GitPullRequest,
  'merge.issues_completed': CircleCheck,
  'merge.issue_time': Hourglass,
  'merge.open_issues': CircleDot,
};

/**
 * WeldMerge's Analytics overview (`/weldmerge/analytics`, ADR EVT-023): the pull requests merged, the
 * issues completed and how long both took, by repository, person and team
 * (`GET /api/merge/analytics/overview`).
 */
export default function MergeAnalyticsPage() {
  const { t } = useI18n();
  const ta = t.analytics;
  return (
    <AnalyticsOverviewPage
      app="weldmerge"
      apiPrefix="/api/merge/analytics"
      icons={ICONS}
      kpiHints={{
        'merge.open_pull_requests': ta.nowHint,
        'merge.open_issues': ta.nowHint,
      }}
    />
  );
}
