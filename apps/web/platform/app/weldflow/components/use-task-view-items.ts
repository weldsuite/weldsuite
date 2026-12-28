import { useMemo } from 'react';
import type { SubNavItem } from '@/app/weldflow/components/sub-nav';
import { useI18n } from '@/lib/i18n/provider';

/** The views of an agile project's Tasks tab: List, Backlog and Releases. */
export function useTaskViewItems(): SubNavItem[] {
  const { t } = useI18n();
  return useMemo(
    () => [
      { id: 'list', label: t.flowAgile.views.list, path: '' },
      { id: 'backlog', label: t.flowAgile.views.backlog, path: '/backlog' },
      { id: 'releases', label: t.flowReleases.view, path: '/releases' },
    ],
    [t],
  );
}
