/**
 * `ActivityTab` — Activity tab for company / person object panels.
 *
 * Thin adapter over the legacy `ActivitySection` from `customer-detail/`,
 * which renders a grouped-by-day timeline of CRM activities (calls,
 * emails, meetings, notes, deal stage changes, etc.). The section itself
 * is presentational — we just need to fetch the activities for the
 * current entity and pass them in.
 *
 * `useActivities` already maps `customerId` (companies) to the right wire
 * param; persons are queried by `personId` (the column meeting activities and
 * person-linked activities are logged with). The `customer` prop is only required
 * by the section's TypeScript signature — it doesn't dereference any
 * fields on it for rendering, so a `{ id }`-only shim is safe.
 *
 * A person's timeline also shows their visits to the workspace's product, one
 * line per WeldPanel session (ADR PANEL-017), where WeldPanel's data can be
 * shown. They are read when the tab opens, never stored as activities; when
 * they can't be read the timeline shows without them.
 */

import { useMemo } from 'react';
import { useTranslations } from '@weldsuite/i18n/client';
import { useActivities } from '@/hooks/queries/use-activities-queries';
import { useWeldPanelCrmPersonUsage } from '@/hooks/queries/use-weldpanel-crm-links-queries';
import { timelineVisits } from '@/components/objects/person/visits';
import { ActivitySection } from '@/components/customer-detail/sections/activity-section';
import type { Activity, Customer } from '@/components/customer-detail/types';
import { useProductUsageAccess } from './use-product-usage-access';
import { ActivityIllustration, TabEmptyState } from './tab-empty-state';

interface ActivityTabProps {
  entityId: string;
  entityKind: 'company' | 'person';
  /** The person's name, for the lines of their visits. */
  personName?: string;
}

export function ActivityTab({ entityId, entityKind, personName = '' }: Readonly<ActivityTabProps>) {
  const t = useTranslations();
  const filter = entityKind === 'company' ? { customerId: entityId } : { personId: entityId };
  const { data, isLoading } = useActivities(filter);
  const showVisits = useProductUsageAccess() && entityKind === 'person';
  const usage = useWeldPanelCrmPersonUsage(entityId, showVisits);

  const activities = useMemo(() => (data?.data ?? []) as Activity[], [data]);
  const visits = useMemo(() => {
    const since = data?.pagination?.hasMore ? (activities.at(-1)?.createdAt ?? null) : null;
    return { by: personName, items: timelineVisits(usage.data, since) };
  }, [activities, data, usage.data, personName]);

  // Without activities, wait for the visits before calling the timeline empty.
  if (isLoading || (activities.length === 0 && usage.isLoading)) {
    return (
      <div className="px-3 py-6 text-sm text-muted-foreground text-center">
        {t('sweep.entities.loadingActivity')}
      </div>
    );
  }

  const totalCount = data?.pagination?.totalCount ?? activities.length;

  if (activities.length === 0 && visits.items.length === 0) {
    return (
      <TabEmptyState
        illustration={<ActivityIllustration />}
        bare
        title={t('sweep.weldcrm.activitySection.noActivitiesYet')}
        description={
          entityKind === 'person'
            ? t('sweep.weldcrm.activitySection.noActivitiesYetDescriptionPerson')
            : t('sweep.weldcrm.activitySection.noActivitiesYetDescriptionCompany')
        }
      />
    );
  }

  return (
    <ActivitySection
      customer={{ id: entityId } as Customer}
      activities={activities}
      totalCount={totalCount}
      visits={visits}
    />
  );
}
