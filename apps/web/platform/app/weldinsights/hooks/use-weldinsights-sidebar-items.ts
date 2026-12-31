import { useCallback } from 'react';
import { FileChartColumn } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import type { MenuGroupProps } from '@/components/app-sidebar-layout';
import { useInsightReports } from '@/hooks/queries/use-insights-queries';
import { useI18n } from '@/lib/i18n/provider';
import { usePathname } from '@/lib/router';
import { INSIGHTS_PATH, reportPath } from '../lib/paths';

/**
 * Adds the saved reports to the static WeldInsights menu, each one a click
 * away. A report with an entry of its own is marked there; Reports itself only
 * on the list. Outside WeldInsights (`enabled` false) nothing is loaded and
 * the menu is left alone.
 */
export function useWeldinsightsSidebarItems(enabled: boolean) {
  const { t } = useI18n();
  const pathname = usePathname();
  const canRead = useCan('weldinsights:dashboards:read');
  const { data: reports } = useInsightReports(enabled && canRead);

  const adjust = useCallback(
    (groups: MenuGroupProps[]): MenuGroupProps[] => {
      if (!enabled) return groups;
      const menu = groups.map((group) => ({
        ...group,
        // The list is only `/weldinsights` itself, not the parent of the overview and of every report.
        items: group.items.map((item) => (item.href === INSIGHTS_PATH ? { ...item, isActive: pathname === INSIGHTS_PATH } : item)),
      }));
      if (!reports?.length) return menu;
      const saved: MenuGroupProps = {
        group: t.weldinsights.reports.saved,
        items: reports.map(({ id, title }) => {
          const href = reportPath(id);
          return { title, href, icon: FileChartColumn, isActive: pathname === href || pathname.startsWith(`${href}/`) };
        }),
      };
      return [...menu, saved];
    },
    [enabled, reports, pathname, t],
  );

  return { adjust };
}
