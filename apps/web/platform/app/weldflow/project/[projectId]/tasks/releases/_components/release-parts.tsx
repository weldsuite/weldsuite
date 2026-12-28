/** What the releases list and a release's page share: status, target date and progress. */

import { Progress } from '@weldsuite/ui/components/progress';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import type { ProjectRelease, ReleaseProgress } from '@weldsuite/app-api-client/schemas/flow-agile';
import { dayToDate, isOverdue, releasePercent } from '@/app/weldflow/lib/releases';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';

export function releasesHref(projectId: string, releaseId?: string): string {
  const base = `/weldflow/project/${projectId}/tasks/releases`;
  return releaseId ? `${base}/${releaseId}` : base;
}

export function ReleaseStatusBadge({ release }: Readonly<{ release: Pick<ProjectRelease, 'status' | 'targetDate'> }>) {
  const { t } = useI18n();
  const copy = t.flowReleases;
  if (isOverdue(release, new Date())) return <SoftBadge tone="danger">{copy.overdue}</SoftBadge>;
  return <SoftBadge tone={release.status === 'released' ? 'success' : 'neutral'}>{copy.status[release.status]}</SoftBadge>;
}

/** The target date, or the day it was released. */
export function useReleaseDate(): (release: Pick<ProjectRelease, 'status' | 'targetDate' | 'releasedAt'>) => string | null {
  const { formatMedium } = useDateLocale();
  return (release) => {
    const day = release.status === 'released' ? release.releasedAt : dayToDate(release.targetDate);
    return day ? formatMedium(day) : null;
  };
}

export function ReleaseProgressBar({ progress, label }: Readonly<{ progress: ReleaseProgress; label: string }>) {
  const percent = releasePercent(progress);
  return (
    <span className="flex w-full items-center gap-2">
      <Progress value={percent} aria-label={label} className="h-1.5 min-w-10 flex-1" indicatorClassName={percent === 100 ? 'bg-emerald-600' : undefined} />
      <span aria-hidden className="w-9 flex-none text-right text-xs tabular-nums text-muted-foreground">
        {percent}%
      </span>
    </span>
  );
}
