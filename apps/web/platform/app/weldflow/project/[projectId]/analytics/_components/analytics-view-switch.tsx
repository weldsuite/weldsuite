import { useMemo } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import { usePathname } from '@/lib/router';
import { useProjectDelivery } from '@/hooks/queries/use-flow-agile-queries';
import { activeSubNavId, SubNavSwitch, type SubNavItem } from '@/app/weldflow/components/sub-nav';

/**
 * Sprints, Flow or Custom reports, first in the toolbar of every Analytics
 * page. Sprints is there for a project that plans in sprints, Flow for one that
 * works with item types (Scrum, Kanban, Hybrid); the others have no switch.
 */
export function AnalyticsViewSwitch({ projectId }: Readonly<{ projectId: string }>) {
  const { t } = useI18n();
  const pathname = usePathname();
  const delivery = useProjectDelivery(projectId);
  const basePath = `/weldflow/project/${projectId}/analytics`;
  const items = useMemo<SubNavItem[]>(
    () => [
      ...(delivery.usesSprints ? [{ id: 'sprints', label: t.flowAgile.views.sprints, path: '/sprints' }] : []),
      { id: 'flow', label: t.flowAgile.views.flow, path: '/flow' },
      { id: 'custom', label: t.flowAgile.views.customReports, path: '' },
    ],
    [t, delivery.usesSprints],
  );
  if (!delivery.usesItemTypes) return null;
  return (
    <SubNavSwitch
      label={t.flowAgileSprints.analytics.switchLabel}
      basePath={basePath}
      items={items}
      activeId={activeSubNavId(pathname, basePath, items)}
    />
  );
}
