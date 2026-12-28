import { useMemo } from 'react';
import { BarChart3 } from 'lucide-react';
import { useWeldPanelWeb } from '@/hooks/queries/use-weldpanel-queries';
import { useCurrentProject } from '@/app/weldpanel/lib/use-current-project';
import { uiLocale } from '../common';
import { listWidget } from '../list-widget';

/** The most visited pages of the last 7 days, of the project WeldPanel last showed. */
export const weldpanelTopPagesWidget = listWidget({
  id: 'weldpanel-top-pages',
  module: 'weldpanel',
  icon: BarChart3,
  emptyKind: 'top-pages',
  columns: (h) => ({ title: h.page, meta: h.visitors }),
  useRows: (maxCount) => {
    const { project, isLoading: projectLoading, isError: projectFailed } = useCurrentProject();
    const projectId = project?.id ?? '';
    const spec = useMemo(
      () => ({
        kind: 'web' as const,
        projectId,
        dateRange: { preset: '7d' as const },
        limit: Math.min(maxCount, 20),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        panels: ['topPages' as const],
      }),
      [projectId, maxCount],
    );
    const query = useWeldPanelWeb(spec);
    const rows = (query.data?.result.topPages ?? []).slice(0, maxCount).map((p) => ({
      id: p.value,
      title: p.value,
      subtitle: project?.name,
      meta: p.visitors.toLocaleString(uiLocale()),
      href: '/weldpanel',
    }));
    return {
      rows,
      isLoading: projectLoading || (projectId !== '' && query.isLoading),
      isError: projectFailed || (projectId !== '' && query.isError),
    };
  },
});
