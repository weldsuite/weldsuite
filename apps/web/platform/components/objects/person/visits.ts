/** The visits of a WeldCRM person's WeldPanel users as lines in the person's Activity timeline: one per visit. */

import type { PanelCrmPersonUsageDto } from '@weldsuite/app-api-client/schemas/weldpanel-crm-links';
import type { TimelineVisit } from '@/components/customer-detail/types';

export function recordingHref(projectId: string, sessionId: string): string {
  return `/weldpanel/recordings/${encodeURIComponent(sessionId)}?project=${encodeURIComponent(projectId)}`;
}

/**
 * `since` is the oldest activity loaded when there are more: a visit from
 * before it would stand above activities the timeline doesn't show.
 */
export function timelineVisits(usage: PanelCrmPersonUsageDto | undefined, since: string | null): TimelineVisit[] {
  const oldest = since === null ? -Infinity : Date.parse(since);
  return (usage?.people ?? [])
    .flatMap((entry) =>
      entry.visits.map((visit) => ({
        id: `visit:${entry.projectId}:${visit.sessionId}`,
        createdAt: visit.startedAt,
        pageviews: visit.pageviews,
        durationSeconds: visit.durationSeconds,
        entryPage: visit.entryPage,
        recordingHref: visit.hasRecording ? recordingHref(entry.projectId, visit.sessionId) : null,
      })),
    )
    .filter((visit) => Date.parse(visit.createdAt) >= oldest);
}
