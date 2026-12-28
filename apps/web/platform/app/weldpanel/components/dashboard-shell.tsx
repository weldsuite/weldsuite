/**
 * The frame of a WeldPanel page laid out as the WeldBooks dashboard: the bar
 * under the page header (period, comparison, filters on the left), then one
 * scrolling column with the headline chart, the figures and the lists in a
 * grid (`DASHBOARD_LIST_GRID`). The Overview and Frustration use it, so they
 * stay alike.
 */

import type { ReactNode } from 'react';
import { PageColumn } from '@weldsuite/ui/components/page-layout';

/**
 * The lists' grid: as "Your overview" on the WeldBooks dashboard, two across, a wider gap above. Measured by the
 * column (`PageColumn belowToolbar` is the container), as the side menu takes a part of the window.
 */
export const DASHBOARD_LIST_GRID = 'grid gap-x-12 gap-y-14 pt-10 *:min-w-0 @4xl:grid-cols-2';

/** `title` is the page's hidden heading; leave it out under a title row that already names the page (a page's performance report). */
export function DashboardShell({ title, toolbar, children }: Readonly<{ title?: string; toolbar: ReactNode; children: ReactNode }>) {
  return (
    <div className="flex h-full flex-col">
      {toolbar}
      <div className="flex-1 overflow-y-auto">
        {/* No title row, as on the WeldBooks dashboard: the breadcrumb names the page. */}
        {title && <h1 className="sr-only">{title}</h1>}
        <PageColumn belowToolbar className="space-y-14 pb-6">
          {children}
        </PageColumn>
      </div>
    </div>
  );
}
